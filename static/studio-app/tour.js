// Only the visible card owns audio. Keep an eight-second A/B cut in RAM.
// If a file cannot be cut, the browser can seek the original by byte range.
export function tour(card, clock, canCut, initial = 0, timeout = 14000) {
  const sides = card._order;
  const seek = card._seek;
  let players = [], index = sides[initial] ? initial : 0, sequence = 0;
  let lengths, starts = [], duration = 0, position, span, cut = false, direct = !canCut;
  let dragging = false, closed = false, ready = false, paused = false;
  let request = new AbortController(), timer, attempts = 0, lastTime = 0;
  const mark = (text, current = -1) => {
    card._now.textContent = text;
    if (card._archive && (current >= 0 || !text)) card._archive.hidden = true;
    if (sides.length === 1) {
      card._pads[0].setAttribute('aria-label',current === 0 ? 'Pause the record' : 'Play the record');
      card._pads[0].querySelector?.('span')?.replaceChildren(current === 0 ? 'Pause' : 'Play');
    }
    card._pads.forEach((pad,j) => pad.setAttribute('aria-pressed',String(j === current)));
  };
  const show = (pos) => {
    if (!seek) return;
    seek.value = String(Math.floor(pos));
    seek.setAttribute('aria-valuetext',clock(pos)+' of '+clock(duration));
    card._time.textContent = clock(pos)+' / '+clock(duration);
  };
  function clear() {
    sequence++;
    ready = paused = dragging = false;
    clearTimeout(timer);
    request.abort();
    for (const audio of players) {
      audio.onended = audio.ontimeupdate = audio.onerror = audio.onwaiting = audio.onplaying = null;
      audio.pause();
      if (audio.src?.startsWith('blob:')) URL.revokeObjectURL(audio.src);
      audio.removeAttribute('src');
      audio.load();
    }
    players = [];
    if (seek) { seek.oninput = seek.onchange = null; seek.disabled = true; }
  }
  function failed() {
    if (closed || request.signal.aborted) return;
    clear();
    if (cut || (!players.length && sides.length > 1)) direct = true;
    if (attempts++ === 0) {
      mark('Reconnecting…');
      timer = setTimeout(() => load(position),400);
    } else {
      if (card._archive) card._archive.hidden = false;
      mark(sides.length === 1 ? 'Audio unavailable. Tap Play to retry.' : 'Audio unavailable. Tap 1 or 2 to retry.');
    }
  }
  function watch() {
    clearTimeout(timer);
    timer = setTimeout(failed,timeout);
  }
  function play(i, resume = false) {
    if (closed) return;
    index = i;
    if (!ready) return;
    const ticket = ++sequence;
    paused = false;
    players.forEach((a,j) => { if (j !== i) a.pause(); });
    const audio = players[i];
    if (!resume) audio.currentTime = cut ? 0 : starts[i];
    lastTime = audio.currentTime;
    mark('Loading…');
    watch();
    audio.play().then(() => {
      if (ticket === sequence) mark(players.length > 1 ? 'Playing '+(i+1) : 'Playing',i);
    }).catch((error) => {
      if (ticket !== sequence) return;
      if (error?.name !== 'NotAllowedError') return failed();
      clearTimeout(timer);
      mark('Tap to play');
    });
  }
  function createPlayer(src, i) {
    const audio = new Audio();
    audio.preload = 'metadata';
    const current = () => ready && !closed && !paused && index === i && audio === players[i];
    const next = () => {
      if (current()) play((i+1)%players.length);
    };
    audio.onended = next;
    audio.onerror = () => { if (audio === players[i]) failed(); };
    audio.onwaiting = () => { if (current()) mark('Buffering…'); };
    audio.onplaying = () => {
      if (current()) mark(players.length > 1 ? 'Playing '+(i+1) : 'Playing',i);
    };
    audio.ontimeupdate = () => {
      if (!current() || audio.paused) return;
      const elapsed = audio.currentTime - (cut ? 0 : starts[i]);
      if (audio.currentTime > lastTime) {
        watch();
        lastTime = audio.currentTime;
        if (elapsed >= Math.min(1,span*.5)) attempts = 0;
      }
      if (dragging) return;
      show(Math.min(duration,position+Math.max(0,elapsed)));
      if (elapsed >= span && !audio.ended) next();
    };
    audio.src = src;
    return audio;
  }
  const read = async (src, at, signal) => {
    const r = await fetch(src+'?cue='+at,{signal,redirect:'error',cache:'no-store'});
    if (!r.ok) throw Error('Unavailable');
    return r;
  };
  function locate(sizes, target) {
    duration = Math.min(...sizes);
    if (!Number.isFinite(duration) || duration <= 0) throw Error('Unavailable');
    const bounded = (x,d) => Math.max(0,Math.min(x,Math.max(0,d-1)));
    position = bounded(target ?? sides[0].start_s ?? (duration>20 ? Math.round(duration*.3) : 0),duration);
    // Follow-ups at different tempos start at the same musical bar.
    starts = sides.map((side,i) => bounded(position+(side.start_s || 0)-(sides[0].start_s || 0),sizes[i]));
    span = Math.min(sides.length > 1 && duration > 20 ? 8 : duration,...sizes.map((d,i)=>d-starts[i]));
  }
  async function load(target) {
    clear();
    if (closed) return;
    const {signal} = request = new AbortController();
    mark('Loading…');
    watch();
    cut = false;
    try {
      const internal = !direct && sides.length === 2 && sides.every((s) =>
        /^\/(?:media\/[0-9a-f]{16}|[0-9]{4}-[0-9]{2}-[0-9]{2}-[\w-]+\/(?:before|new))\/[\w-]+\.m4a$/.test(s.src));
      if (internal) {
        try {
          const sizes = lengths || await Promise.all(sides.map(async ({src}) => (await (await read(src,'info',signal)).json()).seconds));
          if (signal.aborted) return;
          lengths = sizes;
          locate(sizes,target);
          cut = duration > 20;
          if (cut) {
            const parts = await Promise.all(sides.map(async ({src},i) => {
              const r = await read(src,Math.round(starts[i]*1000),signal);
              const size = Number(r.headers.get('content-length'));
              if (r.headers.get('content-type') !== 'audio/mp4' || !(size > 0 && size <= 1048576)) throw Error('Wrong format');
              const data = await r.blob();
              if (data.size !== size) throw Error('Incomplete');
              return data;
            }));
            if (signal.aborted) return;
            players = parts.map((blob,i) => createPlayer(URL.createObjectURL(blob),i));
          }
        } catch {
          if (signal.aborted) return;
          direct = true;
          return load(target);
        }
      }
      if (!cut) {
        players = sides.map(({src},i) => createPlayer(src,i));
        await Promise.all(players.map(a => new Promise((resolve,reject) => {
          if (a.readyState >= 1) return resolve();
          a.addEventListener('loadedmetadata',resolve,{once:true,signal});
          a.addEventListener('error',reject,{once:true,signal});
          signal.addEventListener('abort',reject,{once:true});
        })));
        if (signal.aborted) return;
        locate(players.map(a=>a.duration),target);
      }
      if (seek) {
        seek.max = String(Math.floor(duration));
        seek.disabled = false;
        show(position);
        seek.oninput = () => { dragging = true; show(Number(seek.value)); };
        seek.onchange = () => {
          dragging = false;
          const value = Number(seek.value);
          if (cut) load(value);
          else { locate(players.map(a=>a.duration),value); play(index); }
        };
      }
      ready = true;
      play(index);
    } catch {
      if (!signal.aborted) failed();
    }
  }
  load();
  return {
    card,
    jump(i) {
      if (closed || !sides[i]) return;
      index = i;
      if (!ready) {
        if (request.signal.aborted) { attempts = 0; load(position); }
        else players.forEach(a => { if (!a.readyState) a.load(); });
        return;
      }
      if (players.length === 1 && !players[0].paused) {
        sequence++;
        clearTimeout(timer);
        players[0].pause();
        paused = true;
        mark('Paused. Tap to resume.');
      } else play(i,paused);
    },
    stop() {
      closed = true;
      clear();
      card._tour = null;
      mark('');
    },
  };
}
