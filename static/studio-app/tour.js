// One visible card owns at most two players. On a long pair the only
// audio transferred is the original eight-second cut of each side.
export function tour(card, clock, canCut) {
  const sides = card._order;
  const seek = card._seek;
  let players = [], index = 0, sequence = 0;
  let start = 0, span = 0, duration = 0, offset = 0;
  let dragging = false, closed = false, ready = false;
  let request = new AbortController();
  const mark = (text, current = -1) => {
    card._now.textContent = text;
    card._pads.forEach((pad,j) => pad.setAttribute('aria-pressed',String(j === current)));
  };
  const show = (pos) => {
    if (!seek) return;
    seek.value = String(Math.floor(pos));
    seek.setAttribute('aria-valuetext',clock(pos)+' of '+clock(duration));
    card._time.textContent = clock(pos)+' / '+clock(duration);
  };
  const clear = () => {
    sequence++;
    ready = false;
    request.abort();
    for (const audio of players) {
      audio.onended = audio.ontimeupdate = audio.onerror = null;
      audio.pause();
      if (audio.src.startsWith('blob:')) URL.revokeObjectURL(audio.src);
      audio.removeAttribute('src');
      audio.load();
    }
    players = [];
  };
  const play = (i) => {
    if (closed) return;
    index = i;
    if (!ready) return;
    const ticket = ++sequence;
    players.forEach((a,j) => { if (j !== i) a.pause(); });
    const audio = players[i];
    audio.currentTime = Math.max(0,start-offset);
    mark('Loading…');
    audio.play().then(() => {
      if (ticket === sequence) mark(players.length > 1 ? 'Playing '+(i+1) : 'Playing',i);
    }).catch(() => {
      if (ticket === sequence) mark('Tap to play');
    });
  };
  function createPlayer(src, i) {
    const audio = new Audio();
    audio.preload = 'metadata';
    const next = () => {
      if (ready && !closed && index === i && audio === players[i]) play((i+1)%players.length);
    };
    audio.onended = next;
    audio.ontimeupdate = () => {
      if (closed || !ready || index !== i || audio.paused || dragging) return;
      const pos = offset+audio.currentTime;
      show(pos);
      if (pos >= start+span && !audio.ended) next();
    };
    audio.src = src;
    return audio;
  }
  const read = async (src, at, signal) => {
    const r = await fetch(src+'?cue='+at,{signal,redirect:'error',cache:'no-store'});
    if (!r.ok) throw Error('Unavailable');
    return r;
  };
  const load = async (position) => {
    clear();
    if (closed) return;
    const {signal} = request = new AbortController();
    mark('Loading…');
    try {
      const internal = canCut && sides.length === 2 && sides.every((s) =>
        /^\/(?:media\/[0-9a-f]{16}|[0-9]{4}-[0-9]{2}-[0-9]{2}-[\w-]+\/(?:before|new))\/[\w-]+\.m4a$/.test(s.src));
      if (!duration && internal) {
        const sizes = await Promise.all(sides.map(async ({src}) => (await (await read(src,'info',signal)).json()).seconds));
        if (signal.aborted) return;
        duration = Math.min(...sizes);
      }
      const cut = internal && duration > 20;
      if (!cut) {
        players = sides.map(({src},i) => createPlayer(src,i));
        await Promise.all(players.map((a) => new Promise((resolve,reject) => {
          if (a.readyState >= 1) return resolve();
          a.addEventListener('loadedmetadata',resolve,{once:true,signal});
          a.addEventListener('error',reject,{once:true,signal});
        })));
        if (signal.aborted) return;
        duration = Math.min(...players.map((a) => a.duration));
      }
      if (!Number.isFinite(duration) || duration <= 0) throw Error('Unavailable');
      start = Math.max(0,Math.min(position ?? sides[0].start_s ?? (duration>20 ? Math.round(duration*.3) : 0),duration-1));
      span = sides.length > 1 && duration > 20 ? 8 : duration;
      offset = cut ? start : 0;
      if (seek) {
        seek.max = String(Math.floor(duration));
        seek.disabled = false;
        show(start);
        seek.oninput = () => { dragging = true; show(Number(seek.value)); };
        seek.onchange = () => {
          dragging = false;
          if (cut) load(Number(seek.value));
          else { start = Math.max(0,Math.min(Number(seek.value),duration-1)); play(index); }
        };
      }
      if (cut) {
        const parts = await Promise.all(sides.map(async ({src}) => {
          const r = await read(src,Math.round(start*1000),signal);
          if (r.headers.get('content-type') !== 'audio/mp4' || !(Number(r.headers.get('content-length')) <= 1048576)) throw Error('Wrong format');
          return r.blob();
        }));
        if (signal.aborted) return;
        players = parts.map((blob,i) => createPlayer(URL.createObjectURL(blob),i));
      }
      for (const a of players) a.onerror = () => { if (!closed) { clear(); mark('Tap to retry'); } };
      ready = true;
      play(index);
    } catch {
      if (!signal.aborted) { clear(); mark('Tap to retry'); }
    }
  };
  load();
  return {
    card,
    jump(i) {
      if (closed || !sides[i]) return;
      index = i;
      if (!ready && request.signal.aborted) load(start || undefined);
      else play(i);
    },
    stop() {
      closed = true;
      clear();
      if (seek) { seek.oninput = seek.onchange = null; seek.disabled = true; }
      card._tour = null;
      mark('');
    },
  };
}
