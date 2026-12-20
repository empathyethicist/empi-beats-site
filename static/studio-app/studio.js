'use strict';
import { pads, appAction } from './pads.js';
import { StudioPlayer, tempoMap } from './player.js';
import { tour, samplerPreview } from './tour.js';
import { accounts } from './account.js';
import { liveStudio, activeJam, freshBeat, jamStatus } from './live.js';
// EMPI Studio — the Founder's room: hear a project, see what EMPI did on the bar grid, solo and
// mute lanes, leave a note on a bar, answer EMPI's blind listens, open any project.
(() => {
  const $ = (s, r = document) => r.querySelector(s);
  pads(()=>live?.tempo() || S.project?.bpm);
  if (globalThis.empiApp?.postMessage) {
    for (const link of document.querySelectorAll('#export a[download], #android-download')) {
      link.addEventListener('click',e=>{
        if (e.isTrusted && appAction('save',link.href)) e.preventDefault();
      });
    }
  }
  const website = document.documentElement.hasAttribute('data-listening');
  let publicRoom = website, artist = false, live;
  const clock = (seconds)  => Math.floor(seconds/60)+':'+String(Math.floor(seconds%60)).padStart(2,'0');
  const LANES = ['kick', 'snare', 'hats', 'bass', 'music', 'chords', 'lead'];
  const LANE_NAME = { master:'Stereo', kick: 'Kick', snare: 'Snare', hats: 'Hats', bass: 'Bass', music: 'Music', chords: 'Chords', lead: 'Lead' };
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const api = async (p, init) => { const r = await fetch(p, init); if (r.status===401 && website && !/^\/api\/(?:node|jam)/.test(p)) { location.replace('/studio/?view=asks'+(focusKey?'&focus='+focusKey:'')); throw Error('Sign in again'); } const j = await r.json().catch(() => ({})); if (!r.ok || j.ok === false) throw new Error(j.error || `HTTP ${r.status}`); return j; };
  const el = (tag, attrs = {}, ...kids) => { const n = document.createElement(tag); for (const [k, v] of Object.entries(attrs)) { if (k === 'text') n.textContent = v; else if (v === true) n.setAttribute(k, ''); else if (v != null && v !== false) n.setAttribute(k, v); } n.append(...kids); return n; };

  const S = { project: null, map: null, sections: [], totalBars: 0, duration: 0, playing: false, loop: false,
    mute:new Set(), solo:new Set(), player:null, raf:0, pos:0, draws:[], opening:0, library:[] };
  const status = (message) => { $('#stream-status').textContent = message; $('#stream-status').hidden = !message; };
  const shortDate = (p) => new Date(p.date+'T12:00:00').toLocaleDateString([], { dateStyle:'medium' });
  function recordingButton(p) {
    const b = el('button', {type:'button'},el('b',{text:p.title}),
      el('small',{text:shortDate(p)+' · '+clock(p.seconds)+' · '+p.id.slice(-3)}));
    b.addEventListener('click',() => { $('#library').close(); open(p.id); });
    return el('li',{class:'project','data-id':p.id},b);
  }

  function searchLibrary() {
    if (!publicRoom) return S.songs && showSongs();
    const q = $('#search-tracks').value.trim().toLowerCase();
    const results = S.library.filter((p) => (p.title+' '+p.id+' '+p.date).toLowerCase().includes(q));
    $('#search-summary').textContent = results.length+' of '+S.library.length+' recordings';
    $('#project-list').replaceChildren(...results.map(recordingButton));
    for (const item of $('#project-list').children) item.setAttribute('aria-current',String(S.project?.id === item.dataset.id));
  }
  $('#search-tracks').addEventListener('input',searchLibrary);

  async function recording(id) {
    const info = S.library.find((p) => p.id === id);
    if (!info) throw Error('Unknown recording');
    const wave = await api('./waves/'+id+'.json');
    return { ...info, recording:true, lanes:[], duration:wave.seconds,
      display:{lane:'master',env:Array.from(atob(wave.peaks),(c) => c.charCodeAt(0)/255),env_step:wave.step} };
  }

  // ---- library ----
  // The index is newest first. Missing song IDs are unique legacy takes.
  function songLibrary(projects) {
    const genres = {lofi:'Lo-fi',boom_bap:'Boom-bap',house:'House',rnb:'R&B',trap:'Trap',
      dnb:'Drum & bass',drill:'UK drill',uk_garage:'UK garage',jersey_club:'Jersey club'};
    const songs = new Map(), counts = new Map();
    for (const p of projects) {
      const key = p.song ? 'song/'+p.song : 'take/'+p.id;
      if (!songs.has(key)) songs.set(key, {takes:[]});
      const song = songs.get(key);
      song.takes.push(p);
      if (p.certified === true && !song.certified) song.certified = p;
    }
    const rows = [...songs.values()];
    const oldest = song => song.takes.at(-1);
    // A new variation must not renumber the other works in its genre.
    for (const row of [...rows].sort((a,b)=>String(oldest(a).made_at).localeCompare(String(oldest(b).made_at)))) {
      const p = oldest(row), name = (p.genre || 'Studio').replaceAll('_',' ');
      row.genre = p.hybrid || /^Hybrid:/.test(p.title) ? 'Hybrids' :
        genres[p.genre] || name[0].toUpperCase()+name.slice(1);
      const number = (counts.get(row.genre) || 0)+1;
      counts.set(row.genre,number);
      row.working = (row.genre === 'Hybrids' ? 'Hybrid' : row.genre)+' '+String(number).padStart(2,'0');
      row.primary = row.certified || row.takes[0];
      row.title = row.certified?.title || row.working;
    }
    return rows;
  }

  function takeName(p, number) {
    const originalNumber = /\(take (\d+)\)$/i.exec(p.title)?.[1];
    return 'Take '+(originalNumber || number)+(p.version && p.version !== 'original' ? ' · '+p.version : '');
  }

  function songRow(song) {
    const {primary, takes, title, genre} = song;
    function button(p, name, detail) {
      const b = el('button',{type:'button'},el('b',{text:name}),el('small',{text:detail}));
      b.addEventListener('click',()=>{ $('#library').close(); open(p.id); });
      return el('li',{class:'project','data-id':p.id,'aria-current':String(S.project?.id === p.id)},b);
    }
    const date = p => new Date(p.made_at).toLocaleDateString([], {dateStyle:'medium'});
    const info = [song.certified ? genre : null, primary.bpm ? primary.bpm+' BPM' : null,
      date(primary), !song.certified && genre === 'Hybrids' ? primary.title.replace(/^Hybrid: /,'') : null];
    const row = button(primary,title,info.filter(Boolean).join(' · '));
    row.classList.add('song');
    if (takes.length > 1) {
      const versions = takes.map((p,i) => button(p,takeName(p,takes.length-i),
        [p.certified ? 'Certified' : 'In development',p.bpm ? p.bpm+' BPM' : null,date(p)].filter(Boolean).join(' · ')));
      const history = el('details',{class:'take-history'},el('summary',{text:takes.length+' takes','aria-label':'Show '+takes.length+' takes of '+title}),
        el('ol',{class:'project-list'},...versions));
      if (primary.id !== S.project?.id && takes.some(p=>p.id === S.project?.id)) history.open = true;
      row.append(history);
    }
    return row;
  }

  function showSongs() {
    const q = $('#search-tracks').value.trim().toLowerCase();
    const genre = $('#project-genre').value;
    const rows = S.songs.filter(r => (!genre || genre === r.genre) &&
      [r.title,r.working,r.genre,...r.takes.flatMap(p=>[p.title,p.genre,p.version,p.id,p.bpm])].join(' ').toLowerCase().includes(q));
    const list = $('#project-list');
    list.replaceChildren();
    const n = rows.reduce((sum,r)=>sum+r.takes.length,0);
    $('#search-summary').textContent = rows.length+' song'+(rows.length === 1 ? '' : 's')+' · '+n+' take'+(n === 1 ? '' : 's');
    if (!rows.length) {
      list.append(el('li',{class:'empty',text:'No matching projects.'}));
      return;
    }
    const certified = rows.filter(r=>r.certified).sort((a,b)=>b.primary.made_at.localeCompare(a.primary.made_at));
    const drafts = rows.filter(r=>!r.certified).sort((a,b)=>a.genre.localeCompare(b.genre));
    function section(name,songs) {
      if (songs.length) list.append(el('li',{class:'collection'},el('h3',{text:name}),
        el('ol',{class:'project-list'},...songs.map(songRow))));
    }
    section('Certified by EMPI',certified);
    section('In development',drafts);
    if (!certified.length && !genre && !q) list.append(el('li',{class:'cert-hint',
      text:'EMPI names a take and moves it to the top when it passes both musical and engineering checks.'}));
  }

  function setSongs(projects) {
    S.songs = songLibrary(projects);
    const search = $('#search-tracks'), select = $('#project-genre');
    search.placeholder = 'Find a song or take';
    search.setAttribute('aria-label',search.placeholder);
    search.hidden = select.hidden = $('#search-summary').hidden = false;
    const last = select.value;
    const genres = [...new Set(S.songs.map(row=>row.genre))].sort((a,b)=>a.localeCompare(b));
    select.replaceChildren(el('option',{value:'',text:'All genres'}),...genres.map(g=>el('option',{value:g,text:g})));
    if (genres.includes(last)) select.value = last;
    showSongs();
  }
  $('#project-genre').addEventListener('change',showSongs);

  async function loadLibrary() {
    const list = $('#project-list');
    try {
      if (publicRoom) {
        S.library = (await api('./catalog.json')).filter((p) => /^p\d{8}-\d{3}$/.test(p.id));
        searchLibrary();
        return S.library;
      }
      const { projects = [] } = await api('/api/projects');
      // The assigned artist sees just the shared title and tempo. Their
      // private projection contains neither song history nor a verdict.
      if (artist) {
        list.replaceChildren(...projects.map(p=>songRow({primary:p,takes:[p],title:p.title})));
        return projects;
      }
      setSongs(projects);
      if (!projects.length) list.replaceChildren(el('li',{class:'empty',text:'EMPI’s first recorded take will appear here.'}));
      return projects;
    } catch (e) { list.replaceChildren(el('li', { class: 'state', text: `The library did not load (${e.message}). Check the studio server and try again.` })); return []; }
  }

  // Opening a second Studio link on a phone can reuse the same document.
  // Keep a note, artist contribution or live room bound to its own take.
  function listenForLinks() {
    const target = () => {
      const id = /^#p=([a-z0-9-]+)$/.exec(location.hash)?.[1];
      if (publicRoom) return S.library.find(p=>p.id===id)?.id;
      return /^[0-9a-f]{16}$/.test(id) ? id : undefined;
    };
    let pending;
    function follow() {
      if (!pending || document.querySelector('dialog[open]')) return;
      const {id,ticket} = pending;
      pending = null;
      if (ticket===S.opening && id===target() && id!==S.project?.id) open(id);
    }
    window.addEventListener('hashchange',()=>{
      const id = target();
      pending = id ? {id,ticket:S.opening} : null;
      follow();
    });
    document.addEventListener('close',follow,true);
    return target();
  }

  // ---- project ----
  async function open(id) {
    $('#open-export').disabled = true;
    stashDraft();
    $('#note-form').hidden=true;
    const ticket = ++S.opening;
    stop(); S.player?.dispose(); S.player = null; S.project = null;
    S.mixChannel=null;
        S.pos = 0; S.mute.clear(); S.solo.clear(); S.draws = []; S.blk = -1;
    S.map = null; S.sections = []; S.duration = 0; S.loop = false;
    $('#loop').setAttribute('aria-pressed','false'); $('#play').disabled = true;
    $('#lanes').replaceChildren(); $('#strip').replaceChildren(); status('');
    $('#notes').replaceChildren(); $('#facts').replaceChildren(); $('#monitor-controls').replaceChildren();
    const main = $('#main'); main.setAttribute('aria-busy', 'true');
    try {
      const p = publicRoom ? await recording(id) : await api('/api/projects/'+id);
      if (ticket !== S.opening) return;
      S.project = p; if ($("#jam").open) jamProject(); history.replaceState(null, '', `#p=${id}`);
      document.querySelectorAll('.project').forEach((n) => n.setAttribute('aria-current', String(n.dataset.id === id)));
      const ramps = (((p.session || {}).stages || {}).fluidity || {}).tempo?.ramps || [];
      S.map = tempoMap(p.bpm || 90, ramps);
      const form = p.sections || {}; const bars = form.section_bars || 4; const labels = form.sections || [];
      S.sections = []; labels.forEach((k, i) => { const last = S.sections[S.sections.length - 1]; if (last && last.kind === k) last.bars += bars; else S.sections.push({ kind: k, start: i * bars + 1, bars }); });
      S.totalBars = labels.length * bars; S.duration = S.map.secOfBar(S.totalBars + 1);
      if (publicRoom) {
        const seconds = p.duration;
        const step = seconds <= 15 ? 2 : seconds <= 60 ? 5 : 15;
        S.duration = seconds; S.totalBars = Math.ceil(seconds);
        S.map = { secOfBar:(i) => Math.min(seconds,i-1), barAt:(s) => Math.floor(s)+1 };
        for (let t=0;t<seconds;t+=step) {
          const span = seconds-t < 1.5*step ? seconds-t : step;
          S.sections.push({kind:clock(t),start:t+1,bars:span});
          if (span !== step) break;
        }
        $('#track-story').href = 'https://empibeats.com/music/'+id+'/';
        const index = S.library.findIndex((r) => r.id === id);
        $('#next-up').replaceChildren(...[...S.library.slice(index+1),...S.library.slice(0,index)].slice(0,3).map(recordingButton));
        try { localStorage.setItem('empi-last-recording',id); } catch { /* browser storage disabled */ }
      }
      S.player = new StudioPlayer(p, (waiting) => { if (ticket === S.opening) status(waiting ? 'Buffering…' : ''); },
        (message) => { if (ticket === S.opening) { stop(); status(message); } });
      S.player.onDuration=seconds=>{
        if (ticket!==S.opening || publicRoom) return;
        S.duration=seconds;
        renderStrip(p); renderLanes(p); updateMode();
      };
      renderHead(p); renderStrip(p); renderLanes(p); monitor(p);
      if (!publicRoom && !artist) { $('#open-export').disabled=false; renderChanges(p); loadNotes(id); buildNoteLanes(); }
      $('#play').disabled = false; $('#mt').scrollLeft = 0;
      updateMode(); tick(true); live?.projectChanged();
    } catch (e) {
      if (ticket !== S.opening) return;
      $('#title').textContent = 'This project did not open';
      $('#facts').replaceChildren(el('div', {}, el('dt', { text: 'Why' }), el('dd', { text: e.message })));
    } finally { if (ticket === S.opening) main.setAttribute('aria-busy', 'false'); }
  }

  function renderHead(p) {
    const song = !publicRoom && S.songs?.find(row=>row.takes.some(t=>t.id === p.id));
    const certified = p.certification?.take === p.id;
    $('#title').textContent = certified || !song ? p.title : song.working;
    const ramps = (((p.session || {}).stages || {}).fluidity || {}).tempo?.ramps || [];
    const facts = publicRoom ? [['Format','Stereo mix'],['Length',clock(p.duration)],['Made',shortDate(p)]] :
      [['Format',p.lanes.length ? p.lanes.length+' stems' : 'Stereo mix'],['Tempo', ramps.length ? `${p.bpm} to ${ramps[ramps.length - 1].to_bpm} BPM` : `${p.bpm} BPM`], ['Made', new Date(p.made_at).toLocaleDateString([], { dateStyle: 'medium' })]];
    if (!publicRoom && song) {
      const number = song.takes.length-song.takes.findIndex(t=>t.id === p.id);
      facts.unshift([certified ? 'Certified by EMPI' : 'In development',takeName({...p,version:null},number)]);
    }
    if (p.producer && p.producer.aggregate != null) facts.push(['Producer', p.producer.aggregate.toFixed(2)]);
    const flags = (p.ear && p.ear.flags) || [];
    if (!publicRoom && !artist) facts.push(['Ear', flags.length ? `${flags.length} note${flags.length > 1 ? 's' : ''}` : 'clean']);
    $('#facts').replaceChildren(...facts.map(([k, v]) => el('div', { class: k === 'Ear' && flags.length ? 'flag' : null, title: k === 'Ear' && flags.length ? flags.join('\n') : null }, el('dt', { text: k }), el('dd', { text: v }))));
  }

  function renderStrip(p) {
    const strip = $('#strip'); strip.replaceChildren();
    for (const s of S.sections) {
      const t0 = S.map.secOfBar(s.start);
      const t1 = s===S.sections.at(-1) ? S.duration : S.map.secOfBar(s.start + s.bars);
      const b = el('button', { type: 'button', class: 'sec', 'data-kind': s.kind, style: `flex:${(t1 - t0).toFixed(3)} 1 0`, 'aria-label': publicRoom ? 'Play from '+s.kind+' elapsed' : `${s.kind}, bars ${s.start} to ${s.start + s.bars - 1}` }, el('span', { text: s.kind }));
      b.addEventListener('click', () => seek(t0, true));
      strip.append(b);
      b.title = s.kind;
      // A section's name shows when it fits; a narrow chip keeps its colour (hooks warm) and its tooltip.
      requestAnimationFrame(() => { const sp = b.querySelector('span'); if (sp.scrollWidth > b.clientWidth - 2) b.setAttribute('data-quiet', ''); else b.removeAttribute('data-quiet'); });
    }
  }

  function renderLanes(p) {
    S.draws=[];
    const list = $('#lanes'); list.replaceChildren();
    const sound = {};
    for (const c of p.changes || []) if (c.kind === 'sound' && c.lane) sound[c.lane] = c.text.replace(/^[a-z]+: /, '');
    const orch = (((p.session || {}).stages || {}).chords || {}).orchestra || {};
    const inst = (o) => (o && o.instrument ? String(o.instrument).split(':').pop().replace(/_/g, ' ') + (o.morph && o.morph.length ? `, ${o.morph.join(' ')}` : '') : null);
    sound.bass = sound.bass || inst(orch.bass); sound.chords = sound.chords || inst(orch.chords); sound.lead = sound.lead || inst(orch.melody);
    sound.music = sound.music || 'risers, impacts, counter-melody';
    const byLane = Object.fromEntries(p.lanes.map((l) => [l.lane, l]));
    if (p.recording) {
      const canvas = el('canvas',{'aria-label':'Stereo waveform',role:'img'});
      const track = el('div',{class:'mt-track',role:'slider',tabindex:'0','aria-label':'Playback position',
        'aria-valuemin':0,'aria-valuemax':Math.ceil(S.duration),'aria-valuenow':0},canvas);
      track.addEventListener('keydown',(e) => {
        const positions = { ArrowLeft:now()-1, ArrowRight:now()+1, Home:0, End:S.duration-.1 };
        if (!Object.hasOwn(positions,e.key)) return;
        e.preventDefault(); seek(positions[e.key]);
      });
      track.addEventListener('click',(e) => { const rect = canvas.getBoundingClientRect(); seek((e.clientX-rect.left)/rect.width * S.duration,true); });
      const head = el('div',{class:'mt-head'},el('span',{class:'mt-name'},el('i',{class:'lane-sw'}),'Stereo'));
      list.append(el('li',{class:'mt-row','data-lane':'master',style:'--lane:var(--lane-master)'},head,track));
      S.draws.push(() => drawTrack(canvas,p.display,'master')); redraw(); return;
    }
    if (!p.lanes.length) { list.append(el('li', { class: 'empty', text: 'This project has no separate lanes; the full mix plays.' })); return; }
    for (const l of LANES) {
      const lane = byLane[l]; if (!lane) continue;
      if (lane.silent===true) {
        const head=el('div',{class:'mt-head'},el('span',{class:'mt-name'},el('i',{class:'lane-sw'}),LANE_NAME[l]));
        const track=el('div',{class:'mt-track'},el('span',{class:'rest-label',text:'No audio in this take'}));
        list.append(el('li',{class:'mt-row','data-rest':'','data-lane':l,style:'--lane:var(--lane-'+l+')'},head,track));
        continue;
      }
      const m = el('button', { type: 'button', class: 'tog', 'aria-pressed': 'false', 'aria-label': `Mute ${LANE_NAME[l]}`, text: 'M' });
      const s = el('button', { type: 'button', class: 'tog', 'aria-pressed': 'false', 'aria-label': `Solo ${LANE_NAME[l]}`, text: 'S' });
      m.addEventListener('click', () => { toggle(S.mute, l); m.setAttribute('aria-pressed', String(S.mute.has(l))); updateMode(); });
      s.addEventListener('click', () => { toggle(S.solo, l); s.setAttribute('aria-pressed', String(S.solo.has(l))); updateMode(); });
      // Tap a part's name to hear it alone; tap again for the full mix.
      const name = el('button', { type: 'button', class: 'mt-name', 'aria-pressed': 'false', 'aria-label': `Hear ${LANE_NAME[l]} alone${sound[l] ? ` (${sound[l]})` : ''}` },
        el('i', { class: 'lane-sw', 'aria-hidden': 'true' }), el('span', { text: LANE_NAME[l] }));
      name.addEventListener('click', () => {
        const only = S.solo.size === 1 && S.solo.has(l);
        S.solo.clear(); if (!only) S.solo.add(l);
        document.querySelectorAll('.mt-name').forEach((n) => n.setAttribute('aria-pressed', String(n === name && !only)));
        document.querySelectorAll('.mt-head .tog[aria-label^="Solo"]').forEach((t) => t.setAttribute('aria-pressed', String(S.solo.has(t.closest('.mt-row').dataset.lane))));
        updateMode();
      });
      const head = el('div', { class: 'mt-head', title: sound[l] || '' }, name, el('span', { class: 'ms' }, m, s));
      const canvas = el('canvas', { 'aria-label': `${LANE_NAME[l]}${sound[l] ? `: ${sound[l]}` : ''}`, role: 'img' });
      const track = el('div', { class: 'mt-track' }, canvas);
      // Tap a track to play from there.
      track.addEventListener('click', (e) => { if (e.target.closest('.mt-mark')) return; const r = track.getBoundingClientRect(); seek((e.clientX - r.left) / r.width * S.duration, true); });
      for (const c of (p.changes || []).filter((c) => c.lane === l && c.bar > 1)) {
        const mk = el('button', { type: 'button', class: 'mt-mark', style: `left:${(S.map.secOfBar(c.bar) / S.duration * 100).toFixed(3)}%`, 'aria-label': `Bar ${c.bar}: ${c.text}`, title: `Bar ${c.bar}: ${c.text}` });
        mk.addEventListener('click', () => seek(S.map.secOfBar(c.bar), true));
        track.append(mk);
      }
      list.append(el('li', { class: 'mt-row', 'data-lane': l, style: `--lane: var(--lane-${l})` }, head, track));
      S.draws.push(() => drawTrack(canvas, lane, l));
    }
    redraw();
  }

  // A lane's sound as rounded clips (where it plays) with its waveform inside, on the song's timeline.
  function drawTrack(canvas, lane, l) {
    const env = lane.env || []; const step = lane.env_step || 0.25;
    const w = canvas.clientWidth; const h = canvas.clientHeight; if (!w || !h) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    const g = canvas.getContext('2d'); g.scale(dpr, dpr); g.clearRect(0, 0, w, h);
    const cs = getComputedStyle(canvas); const color = cs.getPropertyValue(`--lane-${l}`).trim() || '#d49050'; const ink = cs.getPropertyValue('--color-paper').trim() || '#0a0f1a';
    const xOf = (t) => (t / S.duration) * w;
    if (l === 'master') {
      // A finished stereo file is one continuous recording. Retain short
      // attacks even when multiple waveform bins share a phone pixel.
      const gradient = g.createLinearGradient(0,0,0,h);
      gradient.addColorStop(0,'#c0f6ff'); gradient.addColorStop(.46,color); gradient.addColorStop(1,'#549fb4');
      g.fillStyle = gradient;
      for (let x=0;x<w;x++) {
        const a = Math.floor(env.length*x/w), b = Math.max(a+1,Math.floor(env.length*(x+1)/w));
        let v = 0; for (let i=a;i<b;i++) v=Math.max(v,env[i] || 0);
        const amp = Math.max(.6,Math.pow(v,.74)*(h*.5-4));
        g.fillRect(x,h*.5-amp,1,2*amp);
      }
      g.fillStyle = 'rgba(240,250,252,.55)'; g.fillRect(0,h*.5,w,1);
      return;
    }
    // clips: runs where the lane sounds, short gaps bridged
    const on = env.map((v) => v > 0.04); const clips = []; let start = -1; let gap = 0;
    on.forEach((v, i) => { if (v) { if (start < 0) start = i; gap = 0; } else if (start >= 0 && ++gap > 8) { clips.push([start, i - gap + 1]); start = -1; gap = 0; } });
    if (start >= 0) clips.push([start, env.length]);
    const r = Math.min(10, h / 4);
    for (const [a, b] of clips) {
      const x0 = xOf(a * step); const x1 = Math.max(x0 + 3, xOf(b * step));
      // The part, solid where it plays; its waveform drawn into it.
      g.globalAlpha = 0.9; g.fillStyle = color; g.beginPath(); g.roundRect(x0, 1, x1 - x0, h - 2, r); g.fill();
      g.save(); g.beginPath(); g.roundRect(x0, 1, x1 - x0, h - 2, r); g.clip();
      g.globalAlpha = 0.45; g.fillStyle = ink; g.beginPath();
      const mid = h / 2; const amp = (h / 2 - 5);
      for (let x = Math.floor(x0); x <= x1; x++) { const v = env[Math.min(env.length - 1, Math.floor((x / w) * S.duration / step))] || 0; const y = Math.max(0.5, v * amp); g.rect(x, mid - y, 1, y * 2); }
      g.fill(); g.restore();
    }
    g.globalAlpha = 1;
  }
  function redraw() { for (const d of S.draws) d(); }

  // EMPI's face: excited while the music plays, thoughtful when he has something to ask, otherwise listening.
  function face(mood) { return el('img', { class: 'face', src: `img/empi-${mood}.png`, alt: '', width: '40', height: '40' }); }
  let asking = 0;
  function mood() {
    const m = S.playing ? 'excited' : asking ? 'thoughtful' : 'neutral';
    const a = $('#avatar'); if (!a.src.endsWith(`empi-${m}.png`)) { a.src = `img/empi-${m}.png`; a.alt = m === 'excited' ? 'EMPI, playing' : m === 'thoughtful' ? 'EMPI, with a question for you' : 'EMPI, listening'; }
  }
  function toggle(set, v) { if (set.has(v)) set.delete(v); else set.add(v); }

  function renderChanges(p) {
    const list = $('#changes'); list.replaceChildren();
    const items = (p.changes || []).filter((c) => c.kind !== 'sound' || true);
    if (!items.length) { list.append(el('li', { class: 'empty', text: 'Nothing recorded for this render.' })); return; }
    for (const c of items) {
      const b = el('button', { type: 'button', 'aria-label': `Play from bar ${c.bar}: ${c.text}` }, face('neutral'), el('div', { class: 'bubble' }, el('span', { class: 'bar-at', text: `Bar ${c.bar}` }), el('p', { text: c.text })));
      b.addEventListener('click', () => seek(S.map.secOfBar(c.bar), true));
      list.append(el('li', { class: 'change' }, b));
    }
    for (const f of (p.ear && p.ear.flags) || []) list.append(el('li', { class: 'change' }, face('thoughtful'), el('div', { class: 'bubble' }, el('span', { class: 'bar-at', text: 'My ear' }), el('p', { text: f }))));
  }

  async function loadNotes(id) {
    const list = $('#notes'); list.replaceChildren();
    try {
      const { feedback = [], replies = [] } = await api(`/api/feedback?project=${id}`);
      if (id !== S.project?.id) return;
      if (!feedback.length && !list.children.length) list.append(el('li', { class: 'empty', text: 'Start typing to pin a message to the bar you hear.' }));
      for (const f of feedback) { addNote(f); const r = replies.find((x) => x.to === `${f.project}:${f.at}`); if (r) addReply(r); }
      list.scrollTop=list.scrollHeight;
    } catch (e) { if (id!==S.project?.id) return; list.append(el('li', { class: 'state', text: `Notes did not load (${e.message}).` })); }
  }
  const VERDICT = { love: 'Love it', fine: 'Fine', fix: 'Needs work' };
  // EMPI's answer to a note: what it understood and what it will do.
  function addReply(r) {
    const bubble = el('div', { class: 'bubble' }, el('span', { class: 'bar-at', text: 'EMPI' }), el('p', { text: r.text }));
    const li = el('li', { class: 'change reply' }, face(r.options ? 'thoughtful' : 'excited'), bubble);
    // When EMPI is unsure what you meant, it asks; one tap answers, and it remembers your words.
    if (r.options && r.options.length) {
      const opts = el('div', { class: 'choice options', role: 'group', 'aria-label': 'What you meant' });
      for (const o of r.options) {
        const b = el('button', { type: 'button', class: 'opt', text: o });
        b.addEventListener('click', async () => {
          opts.querySelectorAll('button').forEach((x) => { x.disabled = true; });
          try { const j = await api('/api/clarify', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ to: r.to, choice: o }) });
            li.replaceWith(el('li', { class: 'change reply' }, face('excited'), el('div', { class: 'bubble' }, el('span', { class: 'bar-at', text: 'EMPI' }), el('p', { text: j.reply.text })))); }
          catch (e) { opts.querySelectorAll('button').forEach((x) => { x.disabled = false; }); bubble.append(el('p', { class: 'form-state', 'data-error': '', text: `Not sent (${e.message}).` })); }
        });
        opts.append(b);
      }
      bubble.append(opts);
    }
    $('#notes').append(li);
  }
  function addNote(f) {
    const list = $('#notes'); list.querySelector('.empty')?.remove();
    const context=['You','Bar '+f.bar,f.lane && LANE_NAME[f.lane],f.live_loop && 'Pass '+f.live_loop.pass].filter(Boolean);
    list.append(el('li', {class:'note'},el('div',{class:'bubble'},
      el('span',{class:'bar-at',text:context.join(' · ')}),
      f.verdict ? el('p',{class:'v',text:VERDICT[f.verdict]}) : '',
      f.text ? el('p',{text:f.text}) : '')));
  }

  // ---- audio ----
  // A listening adjustment lives in this player's strip. It never overwrites
  // the master or changes EMPI's arrangement, intent or next decision.
  function monitor(p) {
    const panel = $('#monitor');
    panel.hidden = !publicRoom && !$('#mt').hasAttribute('data-mixer');
    const container = $('#monitor-controls'); container.replaceChildren();
    const channel = el('select',{'aria-label':'Channel'});
    for (const key of S.player.names) channel.append(el('option',{value:key,text:key==='master'?'Stereo mix':LANE_NAME[key]}));
    if (p.lanes.length) {
      container.append(channel);
      channel.addEventListener('change', () => {
        S.solo.clear(); S.mute.clear();
        S.mixChannel=channel.value==='master'?null:channel.value;
        updateMode(); refresh();
      });
    }
    const controls = [];
    const fields = [['gainDb','Level',-24,6,.5],['pan','Pan',-1,1,.02],['lowDb','120 Hz',-9,9,.5],
      ['midDb','1 kHz',-9,9,.5],['highDb','8 kHz',-9,9,.5]];
    for (const [key,title,min,max,step] of fields) {
      const input = el('input',{type:'range',min,max,step,value:0,'aria-label':title});
      const output = el('output',{'aria-hidden':'true'});
      const label = el('label',{},el('span',{text:title}),input,output);
      container.append(label); controls.push({input,output,key});
      input.addEventListener('input',() => {
        const k = channel.value;
        S.player.set(k,{...S.player.settings[k],[key]:Number(input.value)});
        refresh();
      });
      input.addEventListener('dblclick',() => { input.value = '0'; input.dispatchEvent(new Event('input')); });
    }
    function refresh() {
      for (const {input,output,key} of controls) {
        const v = S.player.settings[channel.value]?.[key] || 0;
        input.value = v;
        const pos = (num) => (num - Number(input.min))/(Number(input.max)-Number(input.min))*100+'%';
        input.style.setProperty('--rest',pos(0));
        input.style.setProperty('--point',pos(v));
        output.textContent = key === 'pan' ? (v === 0 ? 'C' : Math.round(Math.abs(v)*100)+(v>0?' R':' L')) :
          (v>0?'+':'')+v.toFixed(1)+' dB';
        input.setAttribute('aria-valuetext',output.textContent);
      }
    }
    S.monitorChannel = (key) => { channel.value = key; refresh(); };
    $('#reset-mix').onclick = () => { S.player.set(channel.value,Object.fromEntries(fields.map(([k]) => [k,0]))); refresh(); };
    refresh();
  }
  const lanesMode = () => !!S.mixChannel || S.mute.size > 0 || S.solo.size > 0;
  function audible(l) { return S.solo.size ? S.solo.has(l) : !S.mute.has(l); }
  function updateMode() {
    // The status line shows only when you hear something other than the full mix.
    const solo = [...S.solo]; const mode = $('#mode');
    mode.textContent = solo.length === 1 && !S.mute.size ? `Hearing ${LANE_NAME[solo[0]]} alone. Tap it again for the full mix.` : lanesMode() ? 'Hearing the parts you chose (without the room and master).' : '';
    mode.hidden = !mode.textContent;
    document.querySelectorAll('.mt-row').forEach((n) => { if (lanesMode() && !audible(n.dataset.lane)) n.setAttribute('data-silent', ''); else n.removeAttribute('data-silent'); });
    document.querySelectorAll('.mt-row[data-lane]').forEach((row) => {
      const key = row.dataset.lane;
      row.querySelector('.mt-name[aria-pressed]')?.setAttribute('aria-pressed',String(S.solo.has(key)));
      row.querySelector('[aria-label^="Mute"]')?.setAttribute('aria-pressed',String(S.mute.has(key)));
      row.querySelector('[aria-label^="Solo"]')?.setAttribute('aria-pressed',String(S.solo.has(key)));
    });
    S.monitorChannel?.(S.mixChannel || solo[0] || selectedNames()[0] || 'master');
    const names=selectedNames();
    if (S.playing && names.join()!==S.player.wanted?.join()) S.player.select(names);
    else tick(true);
  }
  function selectedNames() {
    return lanesMode() ? S.player.names.filter(l=>l!=='master' && audible(l)) : ['master'];
  }
  function now() { return S.playing && S.player?.playing ? S.player.seconds : S.pos; }
  // The last return belongs to the last written bar. A note, loop
  // or jump there must never create an extra bar or jump to the intro.
  function writtenBar(t) { return Math.max(1,Math.min(S.totalBars,S.map.barAt(t))); }
  function loopRange(t) {
    const s = sectionAt(writtenBar(t));
    return S.loop && s ? [S.map.secOfBar(s.start),S.map.secOfBar(s.start+s.bars)] : null;
  }
  async function play() {
    if (!S.project || !S.player || S.playing) return;
    const player = S.player;
    if (S.pos >= S.duration-.05) S.pos = 0;
    S.playing = true; mood(); $('.transport').setAttribute('data-playing',''); $('#play').setAttribute('aria-label','Pause');
    try {
      await player.play(S.pos,selectedNames(),S.duration,loopRange(S.pos));
      if (S.playing && S.player === player) { cancelAnimationFrame(S.raf); tick(); }
    } catch (e) {
      if (S.player === player && player.request && e.name !== 'AbortError') {
        stop(); status('Playback paused. Check your connection and tap play to retry.');
      }
    }
  }
  function stop() {
    if (S.playing) S.pos = now();
    S.playing = false; mood(); S.player?.pause(); cancelAnimationFrame(S.raf);
    $('.transport').removeAttribute('data-playing'); $('#play').setAttribute('aria-label','Play');
    if (S.project) tick(true);
  }
  function seek(t, andPlay) {
    if (!S.project) return;
    const was = S.playing;
    if (was) stop();
    S.pos = Math.max(0,Math.min(S.duration-.051,t));
    if (andPlay || was) play(); else tick(true);
  }
  function sectionAt(bar) { return S.sections.find((s) => bar >= s.start && bar < s.start + s.bars) || S.sections[0]; }

  let lastDisplay = -1, heldPeak = 0, lastPeak = 0, lastFrame = 0;
  function tick(once) {
    const t = now(); if (S.playing) S.pos = t; const bar = S.map ? Math.min(S.totalBars, S.map.barAt(t)) : 1; const sec = sectionAt(bar);
    const strip = $('#strip'); const x = S.duration ? (t / S.duration) * strip.clientWidth : 0;
    if (S.playing && $('#mt').hasAttribute('data-zoom')) { const mt = $('#mt'); const head = $('.mt-head') ? $('.mt-head').offsetWidth : 0; const vis = mt.clientWidth - head; if (x < mt.scrollLeft || x > mt.scrollLeft + vis - 24) mt.scrollLeft = Math.max(0, x - vis / 3); }
    $('#playhead').style.transform = `translateX(${x.toFixed(1)}px)`;
    const stamp = publicRoom ? Math.floor(t) : bar;
    if (once || lastDisplay !== stamp) {
      lastDisplay = stamp;
      if (!editing && !publicRoom && !artist) $('#note-bar').textContent='Bar '+bar;
      $('#bar-now').textContent = publicRoom ? clock(t) : String(bar);
      $('#bar-now').setAttribute('aria-label',publicRoom ? clock(t) : 'Bar '+bar);
      if (publicRoom) {
        const track = $('#lanes [role=slider]');
        track?.setAttribute('aria-valuenow',String(Math.floor(t)));
        track?.setAttribute('aria-valuetext',clock(t));
      }
      $('#section-now').textContent = publicRoom ? clock(S.duration) : (sec?.kind || '');
      document.querySelectorAll('.sec').forEach((n,i) => n.setAttribute('aria-current',String(S.sections[i] === sec)));
    }
    if (!$('#monitor').hidden) {
      const peak = S.playing ? S.player.engine?.state.master.peak || 0 : 0;
      const at = performance.now();
      if (peak > heldPeak || at-lastPeak > 600 || !S.playing) {
        heldPeak = peak; lastPeak = at;
        $('#level').textContent = peak > .0001 ? (20*Math.log10(peak)).toFixed(1)+' dBFS' : '−∞ dBFS';
        $('#level').toggleAttribute('data-error',peak>1);
      }
      $('#level-fill').style.transform = 'scaleX('+Math.min(1,Math.max(0,(20*Math.log10(peak || 1e-7)+60)/60))+')';
    }
    if (S.playing && publicRoom && S.loop && S.player.range && (t>=S.player.range[1]-.015 || S.player.audio?.ended)) {
      S.player.audio.currentTime = S.player.range[0]; if (S.player.audio.paused) S.player.audio.play().catch(stop);
    } else if (S.playing && !S.loop && (t>=S.duration || S.player.audio?.ended)) { stop(); return; }
    if (!once && S.playing) S.raf = requestAnimationFrame(frame);
  }

  // The engine runs at the device rate. Cap display updates independently.
  function frame(ms) {
    if (!S.playing) return;
    if (ms-lastFrame < 32) S.raf = requestAnimationFrame(frame);
    else { lastFrame = ms; tick(); }
  }

  // ---- note ----
  const drafts=new Map(), composer=$('#note-form');
  let editing;
  function buildNoteLanes() {
    const parts=$('#note-lanes');
    parts.replaceChildren(new Option('Mix',''));
    for (const {lane} of S.project.lanes||[]) parts.add(new Option(LANE_NAME[lane],lane));
    composer.hidden=false;
    $('#note-bar').textContent='Bar '+writtenBar(now());
  }
  function stashDraft() {
    if (editing) {
      const fields=new FormData(composer);
      if ([...fields.values()].some(v=>v.trim())) drafts.set(editing.key,{fields,editing});
      else drafts.delete(editing.key);
    }
    editing=null;
    composer.reset();
    $('#note-state').textContent='';
  }
  function pinBar() {
    if (!S.project || !S.map || editing) return;
    const bar=writtenBar(now()), key=S.project.id+':'+bar;
    editing={key,project:S.project.id,bar};
    $('#note-bar').textContent='Bar '+bar;
    if (!$('#note-lanes').value) $('#note-lanes').value=(S.solo.size===1?[...S.solo][0]:S.mixChannel) || '';
  }
  function openNote() {
    if (!S.project || !S.map || composer.hidden || $('#note-send').disabled) return;
    if (editing && editing.bar!==writtenBar(now()) && !$('#note-text').value) stashDraft();
    pinBar();
    const draft=drafts.get(editing.key);
    if (draft) {
      for (const [name,value] of draft.fields) composer.elements.namedItem(name).value=value;
      drafts.delete(editing.key);
    }
    $('#note-text').focus({preventScroll:true});
    composer.scrollIntoView({block:'center',behavior:reduceMotion?'instant':'smooth'});
  }
  composer.addEventListener('input',()=>{
    if (!$('#note-text').value && !$('#note-lanes').value && !composer.elements.verdict.value) {
      editing=null;
      $('#note-bar').textContent='Bar '+writtenBar(now());
    } else pinBar();
  });
  $('#note-lanes').addEventListener('change',pinBar);
  $('#note-text').onkeydown=e=>{
    if (e.key==='Enter' && !e.shiftKey && !e.isComposing) {e.preventDefault();composer.requestSubmit();}
  };
  $('#note-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (composer.hidden || $('#note-send').disabled) return;
    pinBar();
    const view=editing;
    if (!view || view.project!==S.project?.id) return;
    const f = new FormData(e.target); const btn = $('#note-send'); const st = $('#note-state');
    const body = { project: view.project, bar: view.bar, lane: f.get('lane') || null, verdict: f.get('verdict') || null, text: (f.get('text') || '').trim() };
    if (!body.verdict && !body.text) { st.textContent = 'Pick how it is, or say something.'; st.setAttribute('data-error', ''); return; }
    btn.disabled = true; $('#note-text').readOnly=true; btn.textContent = 'Sending';
    try {
      const r = await api('/api/feedback', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
      if (drafts.get(view.key)?.editing===view || view===editing) drafts.delete(view.key);
      if (body.project!==S.project?.id) return;
      addNote(r.record);
      if (r.reply) addReply(r.reply);
      if (view!==editing) return;
      const list=$('#notes');
      list.scrollTop=list.scrollHeight;
      st.textContent=r.reply?'':'Sent to EMPI';
      st.removeAttribute('data-error');
      editing=null;
      e.target.reset();
      $('#note-bar').textContent='Bar '+writtenBar(now());
      if (composer.getBoundingClientRect().bottom>$('.transport').getBoundingClientRect().top)
        composer.scrollIntoView({block:'end'});
    }
    catch (err) { if (view!==editing) return; st.textContent = `Not sent (${err.message}). Try again.`; st.setAttribute('data-error', ''); }
    finally { btn.disabled = false; $('#note-text').readOnly=false; btn.textContent = 'Send'; }
  });

  // EMPI’s Listen Room. One decision per swipe. Pairs shuffle here.
  // Matched trios already have a blind order shared across passages.
  const HEART = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 21s-7.5-4.6-9.6-9.2C.9 8.4 3 4.5 6.6 4.5c2.1 0 3.6 1.2 4.4 2.6h2c.8-1.4 2.3-2.6 4.4-2.6 3.6 0 5.7 3.9 4.2 7.3C19.5 16.4 12 21 12 21z"/></svg>';
  let feedTour = null;
  // A mini seek slider under the pads: where the stretch starts (a pair keeps 1 and 2 on the same stretch).
  function seekRow(card) {
    const input = el('input', { type: 'range', class: 'ask-seek', min: '0', max: '1', step: '1', value: '0', 'aria-label': 'Position', disabled: '' });
    const time = el('span', { class: 'ask-time', 'aria-hidden': 'true', text: '0:00' });
    card._seek = input; card._time = time;
    return el('div', { class: 'ask-seek-row' }, input, time);
  }
  // A sample the acquisition pipeline could not clear alone: one record, what is missing, and the Founder's call.
  // The same card as the blind pairs (one pad, three answers in the thumb row): Not this, Later, heart Use it.
  function sampleCard(a) {
    // A piece EMPI already uses as traditional asks for a check; anything else asks for approval.
    const title = a.check === 'traditional' ? `Traditional? ${a.title}` : `Use this record? ${a.title}`;
    const card = el('section', { class: 'ask-card', 'aria-label': title });
    const who = (a.people || []).map((p) => `${p.name}${p.died ? ` (died ${p.died})` : ''}`).join(', ');
    const facts = el('p', { class: 'ask-facts', text: [a.label, a.published ? `published ${a.published}` : null, who || null].filter(Boolean).join('. ') });
    const why = el('p', { class: 'ask-why', text: a.check ? `${(a.missing || []).join('; ').replace(/^./, (c) => c.toUpperCase())}.` : `EMPI could not clear it alone: ${(a.missing || []).join('; ')}.` });
    const pick = (a.why || []).length ? el('p', { class: 'ask-pick', text: `Why EMPI likes it: ${a.why.join('; ').toLowerCase()}.` }) : null;
    const now = el('p', { class: 'ask-now', 'aria-live': 'polite', text: '' });
    const out = el('p', { class: 'form-state ask-out', 'aria-live': 'polite' });
    let hear;
    const archive = /^https:\/\/(?:www\.loc\.gov|dl\.ndl\.go\.jp)\//.test(a.url)
      ? el('a', { class:'pill',href:a.url,target:'_blank',rel:'noopener noreferrer',text:'Hear it at the archive' })
      : null;
    if (a.listen) {
      const pad = el('button', { type: 'button', class: 'ask-pad ask-pad-one', 'aria-pressed': 'false', 'aria-label': 'Play the record' }, el('span', { text: 'Play' }));
      pad.addEventListener('click', () => tapTour(card,0));
      card._order = [{ src: a.listen, label: 'the record' }]; card._pads = [pad]; card._now = now;
      hear = el('div', { class: 'ask-hear' }, el('div', { class: 'ask-pads ask-pads-one' }, pad), seekRow(card), now);
      if (archive) { archive.hidden = true; hear.append(archive); card._archive = archive; }
    } else hear = archive || el('p',{class:'ask-why',text:'No listening copy yet.'});
    const answers = el('div', { class: 'ask-answers' });
    const next = () => { const n = card.nextElementSibling; setTimeout(() => { if (n?.isConnected && (!card._order || visibleCard === card)) n.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); }, 1200); };
    const decide = (decision) => async () => {
      answers.querySelectorAll('button').forEach((x) => { x.disabled = true; });
      try {
        await api('/api/sample-decision', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ source: a.source, source_id: a.source_id, decision }) });
        out.textContent = a.check ? (decision === 'approve' ? 'Confirmed. EMPI keeps using it.' : 'Withdrawn. EMPI stops using it.')
          : decision === 'approve' ? 'Approved. EMPI fetches it on its next dig.' : 'Left out. EMPI will not use it.';
        card.dataset.done = ''; askDone(a); next();
      } catch (e) { out.textContent = `Not saved (${e.message}).`; answers.querySelectorAll('button').forEach((x) => { x.disabled = false; }); }
    };
    const no = el('button', { type: 'button', class: 'ask-heart ask-no', 'aria-label': 'Not this one' }); no.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M6 6l12 12M18 6L6 18"/></svg>'; no.append(el('span', { text: 'Not this' })); no.addEventListener('click', decide('reject'));
    const later = el('button', { type: 'button', class: 'pill ask-same', text: 'Later' }); later.addEventListener('click', () => { out.textContent = 'Still waiting for you.'; next(); });
    const yes = el('button', { type: 'button', class: 'ask-heart', 'aria-label': 'Use it' }); yes.innerHTML = HEART; yes.append(el('span', { text: 'Use it' })); yes.addEventListener('click', decide('approve'));
    answers.append(no, later, yes);
    card.append(...[el('h3', { class: 'ask-title', text: title }), facts, hear, pick, why, answers, out].filter(Boolean));
    return card;
  }
  // A guest artist's notes part: no audio yet (EMPI voices it once it is used), so a plain call.
  function guestNotesCard(a) {
    const title = `${a.guest.name}’s ${a.role} for ${a.project_title}`;
    const card = el('section', { class: 'ask-card', 'aria-label': title });
    const out = el('p', { class: 'form-state ask-out', 'aria-live': 'polite' }); const answers = el('div', { class: 'ask-answers' });
    const decide = (decision) => async () => {
      answers.querySelectorAll('button').forEach((x) => { x.disabled = true; });
      try { await api('/api/guest-decision', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ project: a.project, part: a.part, decision }) });
        out.textContent = decision === 'use' ? 'Used. EMPI voices it in the next render.' : 'Left out.'; card.dataset.done = ''; askDone(a); }
      catch (e) { out.textContent = `Not saved (${e.message}).`; answers.querySelectorAll('button').forEach((x) => { x.disabled = false; }); }
    };
    const no = el('button', { type: 'button', class: 'ask-heart ask-no', 'aria-label': 'Not this part' }); no.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M6 6l12 12M18 6L6 18"/></svg>'; no.append(el('span', { text: 'Not this' })); no.addEventListener('click', decide('not_this'));
    const later = el('button', { type: 'button', class: 'pill ask-same', text: 'Later' }); later.addEventListener('click', () => { out.textContent = 'Still waiting for you.'; });
    const yes = el('button', { type: 'button', class: 'ask-heart', 'aria-label': 'Use it' }); yes.innerHTML = HEART; yes.append(el('span', { text: 'Use it' })); yes.addEventListener('click', decide('use'));
    answers.append(no, later, yes);
    card.append(el('h3', { class: 'ask-title', text: title }), el('p', { class: 'ask-facts', text: `${a.notes} note${a.notes === 1 ? '' : 's'} from bar ${a.start_bar}. From ${a.guest.name}, answered for by ${a.guest.operator}.` }), answers, out);
    return card;
  }
  function askCard(a) {
    if (a.kind === 'sample_approval') return sampleCard(a);
    if (a.kind === 'guest_part' && !a.b) return guestNotesCard(a);
    const trio = a.kind === 'listening_trio';
    let title; let sides; let send;
    if (trio) {
      title = a.question;
      sides = [...'ABC'].map(letter => ({letter, src:a.url+'/'+letter+'.flac', start_s:0}));
      send = (_, choice) => api(a.url, { method:'POST', headers:{'content-type':'application/json'},
        body:JSON.stringify({choice}) });
    } else if (a.kind === 'note_followup') {
      // Done: before/after. The take he noted against the one EMPI made since, from just before his bar.
      title = `${a.title}, bar ${a.bar}${a.lane ? ` (${a.lane})` : ''}: you said “${a.note}”. Which is better?`;
      sides = [{ ...a.a }, { ...a.b }];
      send = (o, choice) => api('/api/note-followup', { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ note_project: a.note_project, note_at: a.note_at, first: o[0].id, choice }) });
    } else if (a.kind === 'guest_part') {
      // Blind: the mix with and without the guest's part, from where it starts. Hearting "with" uses it.
      title = `${a.project_title}: with or without a guest ${a.role}?`;
      sides = [{ id: 'without', src: a.a, label: 'without the part' }, { id: 'with', src: a.b, label: `with ${a.guest.name}’s ${a.role}` }];
      send = (o, choice) => api('/api/guest-decision', { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ project: a.project, part: a.part, decision: choice !== 'same' && o[choice === 'first' ? 0 : 1].id === 'with' ? 'use' : 'not_this' }) });
    } else if (a.kind === 'blind_pair') {
      title = `${GENRE_NAME[a.genre] || a.genre}: the last version or the new one?`;
      sides = [{ id: 'before', src: a.a, label: 'the last version' }, { id: 'new', src: a.b, label: 'the new version' }];
      send = (o, choice) => api('/api/verdict', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ review: a.review, genre: a.genre, first: o[0].id, second: o[1].id, choice }) });
    } else if (a.kind === 'version_pair') {
      title = `${a.title}: two versions`;
      sides = [{ ...a.a }, { ...a.b }];
      send = (o, choice) => api('/api/version-verdict', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ song: a.song, first: o[0].id, second: o[1].id, choice }) });
    } else if (a.kind === 'sampler_pair') {
      title = `${GENRE_NAME[a.genre] || a.genre} ${a.voice}: as it plays, or EMPI’s take?`;
      sides = [{ ...a.a }, { ...a.b }];
      send = (o, choice) => api('/api/sampler-verdict', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session: a.session, first: o[0].id, second: o[1].id, choice }) });
    } else {
      return el('section', { class: 'ask-card' }, el('h3', { text: `${(GENRE_NAME[a.genre] || a.genre || '')} ${a.voice || ''}: EMPI could not decide between two sounds.` }),
        el('a', { class: 'pill', href: '/feed/', text: 'Hear both in the Sound feed' }));
    }
    const order = trio || (crypto.getRandomValues(new Uint8Array(1))[0] & 1) ? sides : [sides[1], sides[0]];
    const name = i => order[i].letter || String(i+1);
    const card = el('section', { class: trio ? 'ask-card ask-trio' : 'ask-card', 'aria-label': title });
    const pads = order.map((s, i) => {
      const b = el('button', { type:'button', class:'ask-pad', 'aria-pressed':'false',
        'aria-label':(trio?'Play or pause ':'Play ')+name(i) }, el('span', { text:name(i) }));
      b.addEventListener('click', () => tapTour(card,i));
      return b;
    });
    const now = el('p', { class: 'ask-now', 'aria-live': 'polite', text: '' });
    const out = el('p', { class: 'form-state ask-out', 'aria-live': 'polite' });
    const answers = el('div', { class: 'ask-answers' });
    const answer = (choice) => async () => {
      answers.querySelectorAll('button').forEach((x) => { x.disabled = true; });
      try {
        const r = await send(order, choice);
        const kept = r && r.adopted && r.adopted.kept ? ' EMPI keeps that for the next takes.' : '';
        out.textContent = trio ? (choice === 'none' ? 'Saved “No preference” for this passage.' : `You chose ${choice} for this passage.`)
          : `${choice === 'same' ? 'Same.' : `You chose ${choice === 'first' ? 1 : 2}.`} 1 was ${order[0].label}, 2 was ${order[1].label}.${kept}`;
        card.dataset.done = ''; askDone(a);
        const next = card.nextElementSibling;
        setTimeout(() => { if (next?.isConnected && visibleCard === card) next.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); }, 1400);
      } catch (e) {
        if (trio) { out.textContent = 'Reopen the Listen Room to check whether your choice was saved.'; return; }
        out.textContent = `Not saved (${e.message}).`;
        answers.querySelectorAll('button').forEach((x) => { x.disabled = false; });
      }
    };
    const heart = i => {
      const b = el('button', { type:'button', class:'ask-heart', 'aria-label':trio ? 'Choose '+name(i) : name(i)+' is better' });
      b.innerHTML = HEART;
      b.append(el('span', { text:name(i) }));
      b.addEventListener('click', answer(trio ? name(i) : i === 0 ? 'first' : 'second'));
      return b;
    };
    const same = el('button', { type:'button', class:'pill ask-same', text:trio?'No preference':'Same' });
    same.addEventListener('click', answer(trio?'none':'same'));
    if (trio) {
      card.append(el('p',{class:'ask-facts',text:`Rough mix · Bars ${a.start}–${a.end}`}));
      answers.append(heart(0),heart(1),heart(2),same);
    } else answers.append(heart(0), same, heart(1));
    card.append(el('h3', { class: 'ask-title', text: title }), el('div', { class: 'ask-pads' }, ...pads), seekRow(card), now, answers, out);
    if (trio) card.append(el('p',{class:'ask-facts',text:'Same letters in each passage. Swipe up for the next one.'}));
    card._order = order; card._pads = pads; card._now = now;
    return card;
  }
  let cuts = false;
  function tapTour(card,index) {
    if (card._tour) card._tour.jump(index);
    else { visibleCard = card; startTour(card,index); }
  }
  function startTour(card,index = 0) {
    stopTour();
    if (document.hidden || !$('#asks').open || !card.isConnected || !card._order) return;
    card._tour = feedTour = tour(card,clock,cuts,index);
  }
  function stopTour() { if (feedTour) feedTour.stop(); feedTour = null; }
  // Two kinds of asks share the feed: blind taste (pairs) and samples to approve; the filter shows one kind or both.
  const askGroup = (a) => (a.kind === 'sample_approval' ? 'samples' : 'taste');
  let focusKey = new URLSearchParams(location.search).get('focus');
  if (!/^[a-f0-9]{32}$/.test(focusKey)) focusKey = null;
  let askItems = []; let askFilter = 'all';
  try { askFilter = localStorage.getItem('empi-ask-filter') || 'all'; } catch (_) { /* no storage */ }
  function askCounts() {
    const open = askItems.filter((a) => !a._done);
    const n = { all: open.length, taste: open.filter((a) => askGroup(a) === 'taste').length, samples: open.filter((a) => askGroup(a) === 'samples').length };
    document.querySelectorAll('[data-ask-n]').forEach((x) => { x.textContent = String(n[x.dataset.askN]); });
    asking = n.all; mood(); const c = $('#ask-count'); c.textContent = String(n.all); if (n.all) c.removeAttribute('data-zero'); else c.setAttribute('data-zero', '');
  }
  function askDone(a) { a._done = true; askCounts(); }
  document.querySelectorAll('[data-ask-filter]').forEach((b) => b.addEventListener('click', () => {
    askFilter = b.dataset.askFilter; try { localStorage.setItem('empi-ask-filter', askFilter); } catch (_) { /* no storage */ }
    stopTour(); renderAsks();
  }));
  // The sample guidelines as a listening checklist: the same questions EMPI measures, and how often its ranking
  // has matched the Founder's answers (GET /api/sample-guidelines).
  let guidelines = null;
  function howWePick() {
    const card = el('section', { class: 'ask-card ask-guide', 'aria-label': 'How we pick samples' });
    card.append(el('h3', { class: 'ask-title', text: 'How we pick samples' }), el('p', { class: 'ask-facts', text: 'Listen for these. EMPI measures the same things.' }));
    const list = el('ol', { class: 'ask-guide-list' });
    for (const c of (guidelines && guidelines.criteria) || []) list.append(el('li', { text: c.ask }));
    card.append(list);
    const l = guidelines && guidelines.learned;
    const n = l && l.labels ? l.labels.use + l.labels.not : 0;
    card.append(el('p', { class: 'ask-facts', text: !n ? 'Each Use it or Not this teaches EMPI your ear.'
      : l.agreement == null ? `${n} answers so far. EMPI needs both kinds before it can compare.` : `EMPI’s ranking matches your answers ${Math.round(l.agreement * 100)}% of the time (${n} answers).` }));
    // EMPI digs when it wants to: its last choice and why, in its own words (appetite.py).
    const ap = guidelines && guidelines.appetite;
    if (ap) card.append(el('p', { class: 'ask-pick', text: `${ap.want ? 'EMPI is digging' : 'EMPI is not digging right now'}: ${ap.reasons[0]}.` }));
    return card;
  }
  // How the Producer hears the Founder: how often it prefers what he picked blind (tools/producer_calibration.js).
  let calibration = null;
  const DIM_WORDS = { pocket: 'pocket', frequency_clarity: 'clarity', density_balance: 'density', timing_intention: 'timing', timbral_coherence: 'sound coherence', energy_arc: 'energy arc' };
  function producerHears() {
    const c = calibration; const card = el('section', { class: 'ask-card ask-guide', 'aria-label': 'How the Producer hears you' });
    const off = Object.entries(c.by_dimension || {}).filter(([, v]) => v.votes >= 3).sort((x, y) => x[1].toward_founder - y[1].toward_founder).slice(0, 2)
      .map(([d, v]) => `${DIM_WORDS[d] || d} (${Math.round(v.toward_founder * 100)}% with you)`);
    card.append(el('h3', { class: 'ask-title', text: 'How the Producer hears you' }),
      el('p', { class: 'ask-facts', text: `It prefers what you picked blind ${Math.round(c.agreement * 100)}% of the time (${c.votes} votes).` }),
      ...(off.length ? [el('p', { class: 'ask-pick', text: `Most out of step: ${off.join(', ')}.` })] : []),
      el('p', { class: 'ask-facts', text: 'The Producer only changes when you say so.' }));
    return card;
  }
  // A long title or larger type can make a card taller than the screen.
  // The card at the viewport centre owns playback, regardless of its height.
  function followCards(feed) {
    let frame = 0;
    function update() {
      frame = 0;
      if (!$('#asks').open || document.hidden) return;
      const r = feed.getBoundingClientRect();
      const card = document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.closest('.ask-card');
      const next = card?._order && card.parentElement === feed ? card : null;
      if (visibleCard === next && feedTour?.card === next) return;
      visibleCard = next;
      if (next) startTour(next);
      else stopTour();
    }
    function queue() { if (!frame) frame = requestAnimationFrame(update); }
    const size = new ResizeObserver(queue);
    size.observe(feed);
    feed.addEventListener('scroll',queue,{passive:true});
    window.addEventListener('pageshow',queue);
    queue();
    return { disconnect() {
      cancelAnimationFrame(frame);
      feed.removeEventListener('scroll',queue);
      window.removeEventListener('pageshow',queue);
      size.disconnect();
    } };
  }
  let feedSeen = null, feedRequest = 0, visibleCard = null;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopTour();
    else if (visibleCard && $('#asks').open) startTour(visibleCard);
  });
  window.addEventListener('pagehide',stopTour);
  async function loadAsks() {
    const request = ++feedRequest;
    try {
      const active = $('#asks').open;
      const focus = active && focusKey;
      const [data,guide,report] = await Promise.all([api('/api/asks'+(focus ? '?focus='+focus : '')),
        active && api('/api/sample-guidelines').catch(()=>null),
        active && api('/api/producer-calibration').catch(()=>null)]);
      if (feedRequest !== request) return;
      askItems = data.asks || [];
      cuts = data.cue_seconds === 8;
      askCounts();
      if (!active || !$('#asks').open) return;
      $('#asks-h').textContent = focus && !data.focused ? 'Already answered or closed' : 'EMPI’s Listen Room';
      if (focus) { askFilter = 'all'; focusKey = null; }
      guidelines = guide;
      calibration = report;
      renderAsks();
    }
    catch (e) { if (feedRequest !== request) return; $('#ask-feed').replaceChildren(el('section', { class: 'ask-card' }, el('p', { class: 'ask-title', text: `Could not load what EMPI is asking (${e.message}).` }))); }
  }
  function renderAsks() {
    stopTour();
    visibleCard = null;
    if (feedSeen) feedSeen.disconnect();
    const feed = $('#ask-feed'); feed.replaceChildren(); feed.scrollTop = 0;
    document.querySelectorAll('[data-ask-filter]').forEach((x) => x.setAttribute('aria-pressed', String(x.dataset.askFilter === askFilter)));
    {
      const asks = askItems.filter((a) => !a._done && (askFilter === 'all' || askGroup(a) === askFilter)); const n = asks.length;
      if (askFilter === 'samples' && guidelines) feed.append(howWePick());
      if (askFilter === 'taste' && calibration && calibration.votes) feed.append(producerHears());
      if (!n) { feed.append(el('section', { class: 'ask-card' }, el('p', { class: 'ask-title', text: askFilter === 'samples' ? 'No samples waiting for you.' : 'Nothing waiting. EMPI will ask when it is unsure.' }))); return; }
      for (const a of asks) feed.append(askCard(a));
      feed.append(el('section', { class: 'ask-card' }, el('p', { class: 'ask-title', text: 'That’s everything EMPI was unsure about.' })));
      feedSeen = followCards(feed);
    }
  }

  // EMPI's sampler: its sessions, newest first, each with what it kept and why, and clips in context.
  const GENRE_NAME = { boom_bap: 'Boom-bap', lofi: 'Lo-fi', trap: 'Trap', house: 'House', rnb: 'R&B', dnb: 'Drum & bass',
    drill:'UK drill', afrobeats:'Afrobeats', amapiano:'Amapiano', jersey_club:'Jersey club', uk_garage:'UK garage', phonk:'Phonk' };
  const samples = samplerPreview();
  let samplerRequest = 0;
  document.addEventListener('visibilitychange',()=>{ if (document.hidden) samples.pause(); });
  window.addEventListener('pagehide',samples.stop);
  // The Founder's word on a session or flip: what to keep, what to leave alone, what to aim for (sampler_notes.js).
  function samplerNote(x) {
    const form = el('form', { class: 'sampler-note' });
    const id = `note-${x.id}`;
    const input = el('input', { id, name: 'text', maxlength: 500, autocomplete: 'off', placeholder: 'Note for EMPI…' });
    const send = el('button', { type: 'submit', class: 'pill', text: 'Send' });
    const reply = el('p', { class: 'form-state', 'aria-live': 'polite' });
    const choices = el('div', { class: 'pick' });
    const post = async (text) => {
      if (send.disabled) return;
      send.disabled=true; input.readOnly=true;
      choices.replaceChildren(); reply.textContent = 'Sending…';
      try {
        const r = await api('/api/sampler-note', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session: x.id, text }) });
        reply.textContent = r.reply; input.value = '';
        for (const o of r.options || []) { const b = el('button', { type: 'button', class: 'pill', text: o.label }); b.addEventListener('click', () => post(o.text)); choices.append(b); }
      } catch (e) { reply.textContent = `Not sent (${e.message}).`; }
      finally {send.disabled=false; input.readOnly=false;}
    };
    form.addEventListener('submit', (e) => { e.preventDefault(); if (input.value.trim()) post(input.value.trim()); });
    form.append(el('label', { for: id, class: 'sr-only', text: 'Tell EMPI about this' }), input, send);
    return el('div', {}, form, reply, choices);
  }

  const sampler=$('#sampler'),player=$('#sampler-player'),saved=$('#sample-saved');
  const auto=$('#sample-auto'),notice=$('#sample-result');
  let sessions=[],currentSample=null,onlySaved=false,swipe=null;
  const messages=new Map();
  const pending=new Set();
  const favorites=()=>sessions.filter(x=>x.hearts?.length);
  const playlist=()=>onlySaved?favorites():sessions;

  function updateSampler() {
    const count=favorites().length;
    saved.textContent='Favorites'+(count?' · '+count:'');
    saved.disabled=!count;
    saved.setAttribute('aria-pressed',String(onlySaved));
    const rows=playlist();
    $('#sample-position').textContent=(rows.indexOf(currentSample)+1)+' / '+rows.length;
    $('#sample-prev').disabled=$('#sample-next').disabled=rows.length<2;
    for (const b of player.querySelectorAll('.sample-heart')) {
      b.setAttribute('aria-pressed',String(!!currentSample.hearts?.includes(b.dataset.pad)));
      b.disabled=pending.has(currentSample.id);
    }
  }

  async function heart(x,pad,label) {
    if (pending.has(x.id)) return;
    const favorite=!x.hearts?.includes(pad);
    pending.add(x.id);
    notice.removeAttribute('data-error');
    notice.textContent='';
    updateSampler();
    try {
      const r=await api('/api/sampler-heart',{method:'POST',headers:{'content-type':'application/json'},
        body:JSON.stringify({session:x.id,pad,favorite})});
      if (r.session!==x.id || !Array.isArray(r.hearts) || r.hearts.includes(pad)!==favorite) throw Error();
      const row=sessions.find(s=>s.id===x.id);
      if (row) row.hearts=r.hearts;
      if (onlySaved && !currentSample?.hearts?.length) onlySaved=false;
      if (row && currentSample===row) notice.textContent=favorite?label+' saved for EMPI':label+' removed';
    } catch {
      if (currentSample?.id===x.id) {
        samples.pause();
        notice.setAttribute('data-error','');
        notice.textContent='Heart unconfirmed. Reopen to check.';
      }
    } finally {
      pending.delete(x.id);
      if (currentSample) updateSampler();
    }
  }

  // The heart and play surfaces are separate buttons on one physical pad.
  function key(x,button,pad,label) {
    const b=el('button',{class:'sample-heart',type:'button','data-pad':pad,
      'aria-label':'Favorite '+label,title:'Favorite '+label+' for EMPI to use again'});
    b.innerHTML=HEART;
    b.addEventListener('click',()=>heart(x,pad,label));
    return el('div',{class:'sample-key'},button,b);
  }

  function stepSample(by,play=false) {
    const rows=playlist();
    if (!currentSample || rows.length<2) return;
    const index=(rows.indexOf(currentSample)+by+rows.length)%rows.length;
    showSample(rows[index],play);
  }

  function showSample(x,play=false) {
    samples.stop();
    currentSample=x;
    notice.textContent='';
    const r=x.result,k=r.kept,flipped=x.kind==='flip',genre=GENRE_NAME[x.genre] || x.genre;
    const styles={loop:'Loop',chop:'Chop and rearrange',stabs:'Stabs',break:'Break, re-cut'};
    $('#sample-title').textContent=flipped?genre+' · '+(styles[x.style] || x.style):genre+' · '+x.voice;
    const sentence=text=>text.charAt(0).toUpperCase()+text.slice(1);
    const line=flipped?sentence(k.said)+'.':r.decision==='keep'?'EMPI kept '+k.said+'.':
      r.decision==='ask'?'EMPI wants your take on '+k.said+'.':'EMPI preferred the original kit sound.';
    const detail=flipped
      ? 'Rhythm similarity '+Math.round(x.source_match*100)+'% · Harmony kept '+Math.round((x.harmony_kept??0)*100)+'%'
      : 'EMPI tried '+x.tried+' sounds looking for '+(x.want.join(', ') || 'the kit')+'.';
    const words=el('details',{class:flipped?'sample-flip':'sample-kit'},el('summary',{},el('span',{text:line})),
      el('p',{text:sentence(r.why)+'.'}));
    const copy=$('#sample-words');
    copy.replaceChildren(words);
    if (flipped) {
      copy.prepend(el('h4',{class:'sample-caption',text:'What EMPI tried'}));
      copy.append(el('p',{class:'sample-facts',text:detail}));
    } else words.append(el('p',{text:detail}));
    if (!messages.has(x.id)) messages.set(x.id,samplerNote(x));
    const notes=messages.get(x.id);
    $('#sample-message').replaceChildren(notes);
    const bank=$('.sample-bank',player),audition=$('.sample-auditions',player);
    bank.replaceChildren();audition.replaceChildren();
    const message=$('.sample-status',player);
    let after;
    const advance=kind=>{
      if (!auto.checked || document.hidden || !sampler.open || currentSample!==x ||
          notes.contains(document.activeElement) || $('input',notes).value || words.open || pending.has(x.id)) return;
      notice.textContent='';
      if (kind==='original' && after) samples.select(after);
      else if (playlist().length>1) stepSample(1,true);
    };
    const pad=(kind,label,src,segments)=>{
      const button=el('button',{type:'button',class:'sample-pad '+kind,'aria-pressed':'false'},
        el('span',{class:'sample-icon','aria-hidden':'true'}),label);
      const view={button,label:flipped?label.toLowerCase():label,src,message,segments,best:x.best,
        buttons:[],onEnd:()=>advance(kind)};
      button.addEventListener('click',()=>{notice.textContent='';samples.select(view);});
      if (kind!=='tried') bank.append(key(x,button,kind==='original'?'before':'after',label));
      else {
        const choices=el('div',{class:'sample-choices',role:'group','aria-label':'Jump to a sound'});
        for (const [i,s] of segments.entries()) {
          const b=el('button',{type:'button',class:'sample-pad',text:String(i+1),
            'aria-label':'Play sound '+(i+1)+' of '+segments.length+(x.best?.[i]?.said?' · '+x.best[i].said:'')});
          b.addEventListener('click',()=>{notice.textContent='';samples.select(view,s.start);});
          choices.append(key(x,b,'sound-'+(i+1),'Sound '+(i+1)));
          view.buttons.push(b);
        }
        audition.append(button,choices);
      }
      return view;
    };
    const before=pad('original',flipped?'The record':'Before',x.clips.before);
    if (x.clips.after) after=pad('flip',flipped?'The flip':r.decision==='keep'?'After':'EMPI’s pick',x.clips.after);
    if (x.clips.tour?.segments?.length) pad('tried','What EMPI tried',x.clips.tour.clip,x.clips.tour.segments);
    updateSampler();
    sampler.scrollTop=0;
    if (play) samples.select(before);
  }

  $('#sample-prev').addEventListener('click',()=>stepSample(-1));
  $('#sample-next').addEventListener('click',()=>stepSample(1));
  saved.addEventListener('click',()=>{
    onlySaved=!onlySaved;
    if (playlist().includes(currentSample)) updateSampler();
    else showSample(playlist()[0]);
  });
  sampler.addEventListener('keydown',e=>{
    if (e.target.closest('input,textarea,select') || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key==='ArrowLeft' || e.key==='ArrowRight') {
      e.preventDefault();
      stepSample(e.key==='ArrowLeft'?-1:1);
    }
  });
  player.addEventListener('touchstart',e=>{
    swipe=e.touches.length===1 && !e.target.closest('input,textarea,summary')?e.touches[0]:null;
  },{passive:true});
  player.addEventListener('touchcancel',()=>{swipe=null;});
  player.addEventListener('touchend',e=>{
    if (!swipe) return;
    const dx=e.changedTouches[0].clientX-swipe.clientX,dy=e.changedTouches[0].clientY-swipe.clientY;
    swipe=null;
    if (Math.abs(dx)>50 && Math.abs(dx)>1.5*Math.abs(dy)) stepSample(dx<0?1:-1);
  },{passive:true});

  async function loadSampler() {
    const ticket=++samplerRequest;
    const status=$('#sample-load');
    saved.disabled=true; saved.textContent='Favorites'; saved.setAttribute('aria-pressed','false');
    player.hidden=true; auto.checked=false; onlySaved=false;
    status.textContent='Loading sounds…';
    try {
      const r=await api('/api/sampler');
      if (ticket!==samplerRequest) return;
      sessions=r.sessions || [];
    } catch {
      if (ticket!==samplerRequest) return;
      const retry=el('button',{type:'button',class:'pill',text:'Try again'});
      retry.addEventListener('click',loadSampler);
      status.replaceChildren('Couldn’t load sounds. ',retry);
      return;
    }
    if (!sessions.length) {status.textContent='No sampler sessions yet.';return;}
    status.textContent='';
    player.hidden=false;
    showSample(sessions[0]);
  }
  sampler.addEventListener('close',()=>{
    samplerRequest++;
    samples.stop();
    sessions=[]; currentSample=swipe=null;
    messages.clear();
    for (const node of player.querySelectorAll('.sample-bank,.sample-auditions,#sample-message,#sample-words,#sample-result,#sample-title')) node.replaceChildren();
    player.hidden=true;
  });

  // The versions of the open song, newest first; tap one to open it.
  async function loadVersions() {
    const list = $('#version-list'); list.replaceChildren();
    const song = S.project && S.project.song;
    const { projects = [] } = await api('/api/projects');
    const mine = projects.filter((p) => p.song && p.song === song);
    if (mine.length < 2) { list.append(el('li', { class: 'empty', text: 'Only one version so far. EMPI will make more and ask you to compare them.' })); return; }
    for (const p of mine) {
      const b = el('button', { type: 'button', class: 'pill', text: `${takeName(p,mine.length-mine.indexOf(p))}${p.certified ? ' · Certified' : ''}${p.id === S.project.id ? ' (open)' : ''}` });
      b.addEventListener('click', () => { $('#versions').close(); open(p.id); });
      list.append(el('li', {}, b));
    }
  }

  // ---- the live jam (the EMPI Performance Node, through the Studio server) ----
  const ROLE_WORDS = { lead: 'Lead', follow: 'Follow', drop: 'Drop', trade: 'Trade', fill: 'Fill' };
  const INTENT_WORDS = { following_dylan: 'following you', taking_lead: 'taking the lead', holding_groove: 'holding the groove', preparing_drop: 'dropping out',
    preparing_fill: 'playing a fill', trading_phrase: 'trading phrases', recovering: 'steadying the groove', safe_loop_active: 'keeping a safe loop', switching_layer: 'moving' };
  let jamRequest, jamTimer = 0, jamErrorUntil = 0, jamBusy=false, jamLast=null, jamBeatAt=0;
  async function jamSteer(op, value) {
    try { const r = await api('/api/jam', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op, value }) }); if (!r.ok) throw new Error(r.error || 'refused'); }
    catch (e) { $('#jam-state').textContent = `Not sent (${e.message}).`; jamErrorUntil = Date.now() + 6000; }
  }
  function intentText(i) {
    const words = INTENT_WORDS[i.type] || i.type.replace(/_/g, ' ');
    const why = i.why === 'cue' || i.why === 'manual' ? ' (you asked)' : i.why === 'song_form' ? ' (the song moves on)' : '';
    return i.type === 'switching_layer' ? `Moving to the ${i.section} at bar ${i.at_bar+1}${why}.` : `EMPI is ${words} from bar ${i.at_bar+1}${why}.`;
  }
  async function jamPoll() {
    if (jamBusy || !$('#jam').open || document.hidden || $('#asks').open) return;
    jamBusy=true;
    clearTimeout(jamTimer);
    jamRequest=new AbortController();
    const {signal}=jamRequest;
    const timeout=setTimeout(()=>jamRequest.abort(),3000);
    try {
      const j = await api('/api/jam',{signal,cache:'no-store'});
      if (signal.aborted) return;
      const view=jamStatus(j,jamLast,Date.now()-jamBeatAt);
      if ('beat_age_ms' in j || 'playing' in j) jamBeatAt=0;
      else if (freshBeat(j,jamLast)) jamBeatAt=Date.now();
      jamLast=j;
      const b=view.beat;
      if (Date.now() > jamErrorUntil && $('#jam-state').textContent!==view.label) $('#jam-state').textContent=view.label;
      const hits=b && j.muted!==true ? j.hits || [] : [];
      const drums={kick:'Kick',snare:'Snare',hat:'Hat',open_hat:'Open hat'};
      $('#jam-hits').textContent=hits.slice(-6).map(h=>(h.who==='performer'?'You · ':'')+drums[h.cls]).join('  /  ');
      if (b && typeof j.auto==='boolean') $('#jam-auto').setAttribute('aria-pressed',String(j.auto));
      const facts = $('#jam-facts'); facts.replaceChildren();
      if (b) for (const [k, v] of [['Section', b.section || 'none yet'], ['Bar', String(b.bar+1)], ['Beat',String(b.beat+1)], ['Tempo', `${b.bpm} BPM`], ['EMPI', ROLE_WORDS[b.role] || b.role], ['Link', b.link_peers ? `${b.link_peers} other app${b.link_peers > 1 ? 's' : ''}` : 'alone']])
        facts.append(el('div', {}, el('dt', { text: k }), el('dd', { text: v })));
      if (b) { $('#jam-parts').setAttribute('aria-pressed', String(!!b.parts)); for (const x of $('#jam-roles').querySelectorAll('button')) x.setAttribute('aria-pressed', String(x.dataset.role === b.role)); }
      const list = $('#jam-intents'); list.replaceChildren();
      for (const i of (b && j.intents || []).slice(-4).reverse()) list.append(el('li', { class: 'change' }, el('div', { class: 'bubble' }, el('p', { text: intentText(i) }))));
      $('#jam-start').hidden = true; $('#jam-mic-label').hidden = true; $('#jam-pair').hidden = true;
    } catch (e) {
      jamLast=null;jamBeatAt=0;
      $('#jam-hits').textContent='';
      $('#jam-facts').replaceChildren(); $('#jam-intents').replaceChildren();
      if (signal.aborted) {
        $('#jam-state').textContent='Waiting for a fresh beat.';
        return;
      }
      // When idle, offer one tap to start EMPI.
      if (Date.now() < jamErrorUntil) return;
      try {
        const n = await (await fetch('/api/node',{signal,cache:'no-store'})).json();
        $('#jam-pair').hidden = n.paired !== false;
        if (n.paired === false) { $('#jam-state').textContent = 'Pair EMPI’s machine once, and the Studio can start it and jam with it.'; $('#jam-start').hidden = true; $('#jam-mic-label').hidden = true; return; }
        if (n.error) throw new Error(n.error);
        $('#jam-state').textContent = n.running ? 'EMPI is starting. A moment.' : `${n.name || 'EMPI'} is not playing.`;
        $('#jam-start').hidden = n.running; $('#jam-mic-label').hidden = n.running;
      } catch (e2) { $('#jam-state').textContent = e2.message; $('#jam-start').hidden = true; $('#jam-mic-label').hidden = true; }
    } finally {
      clearTimeout(timeout); jamBusy=false;
      if ($('#jam').open && !document.hidden && !$('#asks').open) jamTimer=setTimeout(jamPoll,jamLast?.beat?500:2500);
    }
  }
  function openJam() {
    stop();
    const roles = $('#jam-roles'); roles.replaceChildren();
    for (const [r, label] of Object.entries(ROLE_WORDS)) { const b = el('button', { type: 'button', class: 'pill', text: label, 'aria-pressed': 'false' }); b.dataset.role = r; b.addEventListener('click', () => jamSteer('role', r)); roles.append(b); }
    jamProject();
    $('#jam-start').hidden=true; $('#jam-mic-label').hidden=true; $('#jam-pair').hidden=true;
    $('#more').close(); $('#jam').showModal(); jamPoll();
  }
  function jamProject() {
    const secs = $('#jam-sections'); secs.replaceChildren();
    const labels = [...new Set(((S.project && S.project.sections && S.project.sections.sections) || []))];
    for (const l of labels) { const b = el('button', { type: 'button', class: 'pill', text: l }); b.addEventListener('click', () => jamSteer('goto', l)); secs.append(b); }
    // Only a take with live parts can be loaded into the node (takes rendered before live parts have none).
    const load = $('#jam-load');
    load.disabled = !S.project?.has_live_parts;
    load.textContent = !S.project ? 'No project loaded' : load.disabled ? 'No live parts for this take' : 'Load synth parts';
  }

  // ---- wiring ----
  $('#play').addEventListener('click', () => (S.playing ? stop() : play()));
  $('#to-section').addEventListener('click', () => { const sec = sectionAt(S.map ? writtenBar(now()) : 1); if (sec) seek(S.map.secOfBar(sec.start)); });
  $('#loop').addEventListener('click', (e) => {
    if (!S.player) return;
    S.loop=!S.loop;
    const range=loopRange(now());
    if (range && now()>=range[1]) seek(range[0]);
    else S.player.loop(range);
    e.currentTarget.setAttribute('aria-pressed', String(S.loop));
  });
  $('#open-note').addEventListener('click', openNote);
  $('#mixer').addEventListener('click', (e) => { const mt = $('#mt'); const on = !mt.hasAttribute('data-mixer'); if (on) mt.setAttribute('data-mixer', ''); else mt.removeAttribute('data-mixer');
    if (!on && S.mixChannel) { S.mixChannel=null;updateMode(); }
    $('#monitor').hidden = !on;
    e.currentTarget.setAttribute('aria-pressed', String(on)); requestAnimationFrame(() => { redraw(); tick(true); }); });
  $('#zoom').addEventListener('click', (e) => { const mt = $('#mt'); const z = !mt.hasAttribute('data-zoom'); if (z) mt.setAttribute('data-zoom', ''); else mt.removeAttribute('data-zoom');
    e.currentTarget.setAttribute('aria-pressed', String(z)); e.currentTarget.textContent = z ? 'Zoom out' : 'Zoom in'; requestAnimationFrame(() => { redraw(); tick(true); }); });
  let rz = 0; window.addEventListener('resize', () => { cancelAnimationFrame(rz); rz = requestAnimationFrame(() => { redraw(); tick(true); }); });
  // Only the button submits. Reopening Projects after a dropped connection
  // reads the last reservation, including a session that outlived this page.
  function describeChoice({genre,bpm,hybrid,roles}) {
    const name=g=>({lofi:'Lo-fi',boom_bap:'Boom-bap',rnb:'R&B',dnb:'Drum & bass',
      drill:'UK drill',uk_garage:'UK garage'})[g] || g[0].toUpperCase()+g.slice(1).replaceAll('_',' ');
    if (!hybrid) return 'Single style · '+name(genre)+' · '+bpm+' BPM';
    const groups=new Map();
    for (const part of ['drums','kit','bass','harmony','melody','orchestra']) {
      const owner=roles[part];
      if (!groups.has(owner)) groups.set(owner,[]);
      groups.get(owner).push(part==='orchestra'?'orchestration':part);
    }
    const list=new Intl.ListFormat('en-GB');
    return ['Hybrid',bpm+' BPM',...[...groups].map(([g,parts])=>name(g)+' '+list.format(parts))].join(' · ');
  }

  function ideaRow(idea) {
    const row=el('article');
    const labels={choosing:'Choosing a direction',practicing:'Rehearsing',saving:'Saving the take',
      saved:'Saved',practice:'Practice only · No recording',interrupted:'Session interrupted'};
    const time=new Date(idea.started).toLocaleString([],{dateStyle:'short',timeStyle:'short'});
    row.append(el('b',{text:idea.title || labels[idea.phase] || 'Private idea'}));
    if (idea.choice) row.append(el('span',{text:describeChoice(idea.choice)}));
    const count=idea.attempts;
    row.append(el('small',{text:[time,count && count+' take'+(count===1?'':'s'),
      idea.choice?.source==='practice' && 'Revisiting an open lesson'].filter(Boolean).join(' · ')}));
    if (idea.project) {
      const button=el('button',{class:'pill',type:'button',text:'Open project','aria-label':'Open project '+idea.title});
      button.onclick=()=>{ $('#library').close(); open(idea.project); };
      row.append(button);
    }
    return row;
  }

  const invite=$('#surprise'), join=$('#idea-live'), library=$('#library');
  let founder=false, latestIdea, previousKey, timer, revision=0;
  function watchIdeas(ms) {
    clearTimeout(timer);
    if (library.open && !document.hidden) timer=setTimeout(()=>readIdeas(),ms);
  }
  async function readIdeas(submit=false) {
    if (!founder || !library.open || (submit && (invite.disabled || latestIdea===undefined))) return;
    const ticket=++revision;
    clearTimeout(timer);
    invite.disabled=true;
    const status=$('#idea-status');
    if (submit) status.textContent='Asking Empi…';
    const request={cache:'no-store',redirect:'error',signal:globalThis.AbortSignal?.timeout?.(12000)};
    if (submit) Object.assign(request,{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({after:latestIdea?.id || null})});
    try {
      const reply=await fetch('/account/surprise',request);
      if (ticket!==revision) return;
      if (reply.status===403) {
        $('#idea-latest').replaceChildren();
        $('#idea-results').hidden=join.hidden=true;
        status.textContent='Sign in with your Founder passkey to start an idea.';
        return;
      }
      if (!reply.ok) throw Error();
      const {latest,previous,blocked,wait_ms}=await reply.json();
      if (ticket!==revision) return;
      if (!Array.isArray(previous)) throw Error();
      const saved=latest?.project && latest.project!==latestIdea?.project;
      const results=$('#idea-results');
      results.hidden=!latest;
      if (latest && (blocked==='busy' || submit || latestIdea!==undefined && latestIdea?.id!==latest.id)) {
        results.open=true;
      }
      const messages={busy:'Empi is working. You can close Projects and come back.',
        live:'The Studio is live. Try again when the session ends.',
        storage:'The Studio needs more space before another session.',
        rest:'Empi is resting. Try again in about '+Math.max(1,Math.ceil(wait_ms/60000))+' min.'};
      const message=messages[blocked] || '';
      if (message!==status.textContent) status.textContent=message;
      if (JSON.stringify(latest)!==JSON.stringify(latestIdea)) {
        $('#idea-latest').replaceChildren(...(latest ? [ideaRow(latest)] : []));
        if (latest) {
          const label=latest.choice?.hybrid?'Hybrid':latest.choice?'Single style':null;
          const phase={saved:'Saved',practice:'Practice only',interrupted:'Interrupted'}[latest.phase];
          $('#idea-results > summary').textContent=['Latest idea',label,phase].filter(Boolean).join(' · ');
          if (!message && results.open && phase) status.textContent=latest.title?'Your project is ready.':'';
        }
      }
      if (previousKey!==latest?.id) {
        $('#idea-history').hidden=!previous.length;
        $('#idea-history ol').replaceChildren(...previous.map(i=>el('li',{},ideaRow(i))));
        previousKey=latest?.id;
      }
      latestIdea=latest;
      invite.disabled=!!blocked;
      join.hidden=blocked!=='busy' || !live?.canJoin();
      if (saved) loadLibrary();
      if (blocked==='busy' || blocked==='live') watchIdeas(2500);
      if (blocked==='rest') watchIdeas(Math.min(wait_ms+1000,60000));
    } catch {
      if (ticket!==revision) return;
      status.textContent='Checking the connection. You can leave Projects and come back.';
      join.hidden=true;
      watchIdeas(5000);
    }
  }
  invite.addEventListener('click',()=>readIdeas(true));
  join.addEventListener('click',()=>{
    if (!live.canJoin()) return readIdeas();
    library.close();
    live.joinActive();
  });
  library.addEventListener('close',()=>{
    ++revision;
    clearTimeout(timer);
    invite.disabled=true;
    $('#idea-results').open=$('#idea-history').open=false;
  });
  document.addEventListener('visibilitychange',()=>{
    if (!document.hidden && library.open) readIdeas();
    else clearTimeout(timer);
  });
  $('#open-library').addEventListener('click', async () => {
    library.showModal();
    if (founder) readIdeas();
    if (!publicRoom) await loadLibrary();
  });
  // Everything that isn't the arrangement lives behind ⋯ so the song gets the screen.
  let connectionCheck=0;
  $('#open-more').addEventListener('click', async () => {
    $('#more').showModal();
    if (!globalThis.empiApp?.postMessage) return;
    const status=$('#more-route'), check=++connectionCheck;
    status.hidden=false;
    status.textContent='Checking connection…';
    try {
      // Measure the current HTTPS path. Having a VPN is insufficient.
      const r=await fetch('/account/session',{cache:'no-store',redirect:'error',signal:globalThis.AbortSignal?.timeout?.(5000)});
      if (check!==connectionCheck) return;
      if (!r.ok || !r.headers.get('content-type')?.startsWith('application/json')) throw Error();
      status.textContent=r.headers.get('x-empi-route')==='mesh'?'Connected · Private mesh':'Connected · Studio tunnel';
    } catch {
      if (check===connectionCheck) status.textContent='Studio connection unavailable';
    }
  });
  $('#open-export').addEventListener('click', async () => {
    const p = S.project;
    if (!p || publicRoom || artist) return;
    const base = '/api/projects/'+p.id+'/';
    const sheet = $('#export'), state = $('#export-status');
    $('#export-title').textContent = p.title;
    for (const [id,file] of [['stems','stems.zip'],['master-wav','master.wav'],['daw','dawproject'],['ddex','ddex.xml']]) {
      const link = $('#'+id);
      link.href = base+file;
      link.hidden = id!=='ddex';
    }
    state.textContent='Checking original recordings…';
    $('#more').close();
    sheet.showModal();
    try {
      const info = await api(base+'downloads');
      if (p!==S.project || !sheet.open) return;
      $('#stems').hidden = $('#daw').hidden = !info.stems;
      $('#master-wav').hidden = !info.master;
      if (info.stems) {
        const mb = Math.max(0.1,info.bytes/1e6);
        $('#stems-info').textContent = info.stems+' dry tracks · 24-bit FLAC · ZIP, about '+mb.toFixed(1)+' MB';
      }
      state.textContent = info.stems ? 'Choose one file to download. Large projects take a moment to prepare.' :
        'The original tracks are unavailable for this take.';
    } catch { state.textContent='Couldn’t check the recordings. Reopen Export project to retry.'; }
  });
  $('#open-changes').addEventListener('click', () => { $('#more').close(); $('#changes-sheet').showModal(); });
  $('#open-jam').addEventListener('click', openJam);
  function pauseJam() {
    clearTimeout(jamTimer); jamRequest?.abort();
    jamLast=null;jamBeatAt=0;
    $('#jam-facts').replaceChildren(); $('#jam-intents').replaceChildren();
    $('#jam-hits').textContent=''; $('#jam-state').textContent='Waiting for a fresh beat.';
  }
  $('#jam').addEventListener('close', () => { pauseJam(); $('#jam-mic').checked=false; });
  $('#jam-asks').addEventListener('click',()=>$('#open-asks').click());
  $('#asks').addEventListener('close',jamPoll);
  document.addEventListener('visibilitychange',()=>{if (!document.hidden) jamPoll(); else if ($('#jam').open) pauseJam();});
  $('#jam-start').addEventListener('click', async (e) => {
    const b = e.currentTarget; b.disabled = true; $('#jam-state').textContent = 'Starting EMPI. The first time it builds its instruments, which takes a minute.';
    jamErrorUntil = Date.now() + 120000;
    const mic=$('#jam-mic').checked; $('#jam-mic').checked=false;
    try { await api('/api/node', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'start', mic }) }); jamErrorUntil = 0; jamPoll(); }
    catch (err) { jamErrorUntil = Date.now() + 6000; $('#jam-state').textContent = `EMPI did not start (${err.message}).`; }
    finally { b.disabled = false; }
  });
  $('#jam-pair').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const r = await api('/api/node/pair', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: $('#jam-code').value.trim() }) });
      $('#jam-code').value = ''; $('#jam-pair').hidden = true; $('#jam-state').textContent = `Paired with ${r.name || 'EMPI'}.`; jamErrorUntil = Date.now() + 2000;
    } catch (err) { $('#jam-state').textContent = `Not paired (${err.message}).`; jamErrorUntil = Date.now() + 6000; }
  });
  $('#jam-stop').addEventListener('click', async () => {
    try { await api('/api/node', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ op: 'stop' }) }); $('#jam-state').textContent = 'EMPI stopped.'; jamErrorUntil = Date.now() + 3000; }
    catch (err) { $('#jam-state').textContent = `Not stopped (${err.message}).`; }
  });
  $('#jam-load').addEventListener('click', () => S.project && jamSteer('load', S.project.id));
  $('#jam-parts').addEventListener('click', (e) => jamSteer('parts', e.currentTarget.getAttribute('aria-pressed') !== 'true'));
  $('#jam-auto').addEventListener('click', (e) => { const on = e.currentTarget.getAttribute('aria-pressed') !== 'true'; e.currentTarget.setAttribute('aria-pressed', String(on)); jamSteer('auto', on); });
  $('#open-sampler').addEventListener('click', () => { $('#more').close(); stop(); stopTour(); loadSampler(); $('#sampler').showModal(); });
  $('#open-versions').addEventListener('click', () => { $('#more').close(); loadVersions(); $('#versions').showModal(); });
  // Guest artists: invite an AI artist (an MCP connector link, shown once), see who plays, revoke.
  // The invite to hand over: share it (phone share sheet), copy it, open its page, or scan it.
  let inviteFor = '';
  function showInvite(name, link,person=false) {
    accounts.inviteType(person);
    $('#invite-explainer').textContent = person ? 'This private link works once within 24 hours. Only send it to '+name+'.'
      : 'Send this private link to the artist’s operator to connect their AI app.';
    $('#guest-page').hidden = person;
    $('#guest-url').setAttribute('aria-label',person?'Personal invite':'Connector link');
    inviteFor = name; $('#guest-url').value = link; $('#guest-page').href = link; $('#guest-copy').textContent = 'Copy link'; $('#guest-invite').hidden = false;
    $('#guest-share').hidden = !navigator.share && !globalThis.empiApp?.postMessage;
    const box = $('#guest-qr'); box.replaceChildren();
    if (window.qrcode) { const q = qrcode(0, 'M'); q.addData(link); q.make(); box.innerHTML = q.createSvgTag({ cellSize: 4, margin: 0, scalable: true }); }
  }
  $('#guest-share').addEventListener('click', e=>{
    if (!e.isTrusted) return;
    const url=$('#guest-url').value;
    if (appAction('share',url)) return;
    navigator.share?.({ title:'Play with EMPI', text: accounts.isPersonal() ? inviteFor+', join my project in EMPI’s Studio with your own passkey.' : inviteFor+', open this link to connect your AI artist to EMPI Beats.', url }).catch(()=>{});
  });
  const ago = (iso) => { const m = Math.round((Date.now() - Date.parse(iso)) / 60000); return m < 2 ? 'just now' : m < 60 ? `${m} min ago` : m < 2880 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`; };
  async function loadGuests() {
    const list = $('#guest-list'); list.replaceChildren();
    try {
      const { guests = [] } = await api('/api/guests');
      for (const g of guests) {
        const state = g.status === 'revoked' ? 'removed' : g.last_seen ? `connected, last seen ${ago(g.last_seen)}${g.client ? ` (${g.client})` : ''}` : 'not connected yet';
        const li = el('li', {}, el('span', { text: `${g.name} (${g.roles.join(', ')}), answered for by ${g.operator}: ${state}` }));
        if (g.status !== 'revoked') {
          const nl = el('button', { class: 'pill', type: 'button', text: 'New link' });
          nl.addEventListener('click', async () => { nl.disabled = true; try { const r = await api(`/api/guests/${g.id}/new-link`, { method: 'POST' }); showInvite(g.name, r.connector_url); loadGuests(); } catch (e) { nl.disabled = false; } });
          li.append(nl);
          const b = el('button', { class: 'pill', type: 'button', text: 'Remove' });
          b.addEventListener('click', async () => { b.disabled = true; try { await api(`/api/guests/${g.id}/revoke`, { method: 'POST' }); loadGuests(); } catch (e) { b.disabled = false; } });
          li.append(b);
        }
        list.append(li);
      }
    } catch (e) { list.append(el('li', { text: `Could not load guests (${e.message}).` })); }
  }
  $('#open-guests').addEventListener('click', () => { $('#more').close(); $('#guest-invite').hidden = true; accounts.invitations(S.project,showInvite); loadGuests(); $('#guests').showModal(); });
  $('#guest-form').addEventListener('submit', async (e) => {
    e.preventDefault(); const f = new FormData(e.target); const st = $('#guest-state');
    try {
      const r = await api('/api/guests', { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: f.get('name'), operator: f.get('operator'), roles: f.getAll('roles') }) });
      showInvite(r.guest.name, r.connector_url); st.textContent = `${r.guest.name} is invited.`; st.removeAttribute('data-error');
      e.target.reset(); loadGuests();
    } catch (err) { st.textContent = `Not invited (${err.message}).`; st.setAttribute('data-error', ''); }
  });
  $('#guest-copy').addEventListener('click', async () => { try { await navigator.clipboard.writeText($('#guest-url').value); $('#guest-copy').textContent = 'Copied'; } catch (_) { $('#guest-url').select(); } });
  for (const id of ['#mixer', '#zoom']) $(id).addEventListener('click', () => $('#more').close());
  $('#open-asks').addEventListener('click', () => {
    stop();
    if (publicRoom) { accounts.signin(true); return; }
    if (artist) { accounts.contribute(S.project); return; }
    $('#asks').showModal(); loadAsks();
  });
  $('#asks').addEventListener('close', () => {
    feedRequest++;
    stopTour();
    if (feedSeen) feedSeen.disconnect();
    feedSeen = visibleCard = null;
    $('#ask-feed').replaceChildren();
  });
  document.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => { b.closest('dialog').close(); }));
  document.addEventListener('keydown', (e) => { if (e.code === 'Space' && !e.target.closest('input, textarea, button, dialog')) { e.preventDefault(); S.playing ? stop() : play(); } });
  if (reduceMotion) document.documentElement.setAttribute('data-reduced', '');

  (async () => {
    const params = new URLSearchParams(location.search);
    const account = await accounts.connect();
    if (params.get('view')==='pads' && !document.querySelector('dialog[open]')) $('#open-pads').click();
    const showAsks = params.get('view') === 'asks';
    const pinned=/^[a-f0-9]{32}$/.test(params.get('room'))?params.get('room'):null;
    publicRoom = website && (!account || params.get('view')==='recordings');
    artist = !publicRoom && account?.role === 'artist';
    founder=website && !publicRoom && account?.role==='founder';
    $('#surprises').hidden=!founder;
    document.documentElement.toggleAttribute('data-listening',publicRoom);
    // The first tap should reach the right menu, even on a cold phone launch.
    for (const id of ['open-library','open-asks','open-more']) document.getElementById(id).disabled = false;
    if (!publicRoom && (showAsks || params.has('enroll'))) history.replaceState(null,'',location.pathname+location.hash);
    if (publicRoom) {
      $('#open-library').textContent = 'Recordings';
      $('#library-h').textContent = 'Recordings';
      $('#ask-count').hidden = $('#open-note').hidden = $('.panes').hidden = true;
      $('#open-archive').hidden = $('#search-tracks').hidden = $('#search-summary').hidden = $('#listening').hidden = false;
      for (const item of $('#more .more-list').children) if (!['install','install-help','zoom','open-pads'].includes(item.id)) item.hidden = true;
      $('#loop').setAttribute('aria-label','Loop this interval');
      $('#to-section').setAttribute('aria-label','Back to the start of this interval');
      if ((showAsks || pinned) && !$('#entry').open) accounts.signin();
      const rows = await loadLibrary();
      let last;
      try { last = localStorage.getItem('empi-last-recording'); } catch { /* no storage */ }
      const target = listenForLinks() || last;
      const first = rows.find((p) => p.id === target) || rows[0];
      if (first) open(first.id);
      else { $('#title').textContent = 'No recordings available'; $('#main').setAttribute('aria-busy','false'); }
      return;
    }
    if (artist) {
      $('#open-asks').textContent = 'Your part';
      $('#open-note').hidden = $('.panes').hidden = true;
      for (const item of $('#more .more-list').children) {
        if (!['public-studio','install','install-help','mixer','zoom','signout','open-pads'].includes(item.id)) item.hidden = true;
      }
    }
    live=liveStudio({
      stop,artist,pinned,groups:async()=>{
        const {projects}=await api('/api/projects');
        const people=website?(await api('/account/artists')).artists:null;
        return {projects,people};
      },asks:()=>$('#open-asks').click(),
      onAuth:()=>location.replace(pinned?'/studio/?room='+pinned:'/studio/?view=asks'+(focusKey?'&focus='+focusKey:'')),
      openProject:async(id,bar)=>{await open(id);if(S.project?.id===id && S.map) seek(S.map.secOfBar(bar));},
    });
    const watching=live.start();
    const projects = await loadLibrary();
    const want = listenForLinks();
    if (want || projects[0]) open(want || projects[0].id);
    else { $('#title').textContent = 'No projects yet'; $('#main').setAttribute('aria-busy', 'false'); $('#facts').replaceChildren(el('div', {}, el('dt', { text: 'Next' }), el('dd', { text: 'EMPI’s next render opens here' }))); }
    const joined=await watching;
    if (!artist) {
      const available=()=>!joined && !document.hidden && !S.playing && !drafts.size &&
        !document.querySelector('dialog[open]') && ![...document.querySelectorAll('textarea')].some(t=>t.value.trim());
      if (pinned && !joined && !artist) {
        const info=$('#rejoin');
        info.hidden=false;info.textContent='Session unavailable · Return to Studio';
        info.onclick=()=>location.replace('/studio/');
      }
      if (!pinned && available() && await activeJam() && available()) openJam();
      if (!joined && showAsks && !document.querySelector('dialog[open]')) $('#open-asks').click();
      else loadAsks();
    }
  })();
})();

// Installable app: the shell works offline; live data always comes from the network (sw.js).
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js', { scope: './' }).catch(() => {});
