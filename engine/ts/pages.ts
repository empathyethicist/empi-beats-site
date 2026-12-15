// Bounded pages for long projects. The Rust clock advances only when
// every audible track is ready for the entire audio quantum.
const PAGE_FRAMES = 128 * 1024;
type StereoPage = { left: Float32Array; right: Float32Array };
type PageRequest = { lane: number; page: number; generation: number };

class ProjectPages {
  private lanes: number[] = [];
  private generation = 0;
  private end = 0;
  private first = -1;
  private next = -1;
  private pages = new Map<number, StereoPage>();
  private pending = new Set<number>();
  private left = new Float32Array(128);
  private right = new Float32Array(128);
  private port: MessagePort;
  private stalled = false;

  constructor(port: MessagePort) { this.port = port; }
  listen(core: EngineCore, lanes: number[], generation: number, end: number): void {
    // Unroute old inputs before they can repeat the last block.
    for (const lane of this.lanes) core.inputLane(16+lane,-1);
    this.generation = generation;
    this.lanes = lanes;
    this.end = end;
    this.first = this.next = -1;
    this.pending.clear();
    for (const key of this.pages.keys()) if (!lanes.includes(key % 16)) this.pages.delete(key);
    for (const lane of lanes) core.inputLane(16+lane,lane);
  }
  receive(c: PageRequest & StereoPage): void {
    const key = c.page*16+c.lane;
    if (c.generation !== this.generation || !this.pending.delete(key)) return;
    this.pages.set(key,{ left:c.left, right:c.right });
  }
  private plan(frame: number, loopStart: number, loopEnd: number) {
    const page = Math.floor(frame/PAGE_FRAMES);
    const boundary = Math.min(this.end,loopEnd || this.end,(page+1)*PAGE_FRAMES);
    const ahead = boundary-frame < PAGE_FRAMES/2 ?
      (loopEnd && boundary === loopEnd ? Math.floor(loopStart/PAGE_FRAMES) : boundary < this.end ? page+1 : -1) : -1;
    if (this.first === page && this.next === ahead) return;
    this.first = page;
    this.next = ahead;
    for (const set of [this.pages, this.pending]) for (const key of set.keys()) {
      const p = Math.floor(key/16);
      if (p !== page && p !== ahead) set.delete(key);
    }
    for (const p of [page,ahead]) {
      if (p < 0 || p*PAGE_FRAMES >= this.end) continue;
      for (const lane of this.lanes) {
        const k = p*16+lane;
        if (this.pages.has(k) || this.pending.has(k)) continue;
        this.pending.add(k);
        this.port.postMessage({ op:'request', generation:this.generation, lane, page:p });
      }
    }
  }
  private ready(ok: boolean): boolean {
    if (this.stalled === ok) {
      this.stalled = !ok;
      this.port.postMessage({ op:'waiting', waiting:!ok, generation:this.generation });
    }
    return ok;
  }
  stage(core: EngineCore, n: number, playing: boolean, loopStart: number, loopEnd: number): boolean {
    const frame = core.frame;
    if (n > this.left.length) {
      this.left = new Float32Array(n);
      this.right = new Float32Array(n);
    }
    if (playing) this.plan(frame,loopStart,loopEnd);
    for (const lane of this.lanes) {
      let t = frame, i = 0;
      while (playing && i < n && t < this.end) {
        const page = Math.floor(t/PAGE_FRAMES);
        const data = this.pages.get(page*16+lane);
        if (!data) return this.ready(false);
        const start = t-page*PAGE_FRAMES;
        const count = Math.min(n-i,PAGE_FRAMES-start,this.end-t,loopEnd ? loopEnd-t : n);
        if (count < 1) return this.ready(false);
        for (let j=0;j<count;j++) {
          this.left[i+j] = data.left[start+j] || 0;
          this.right[i+j] = data.right[start+j] || 0;
        }
        t += count;
        i += count;
        if (loopEnd && t >= loopEnd) t = loopStart;
      }
      if (i < n) { this.left.fill(0,i,n); this.right.fill(0,i,n); }
      core.input(16+lane,this.left,this.right,n);
    }
    return this.ready(true);
  }
}
