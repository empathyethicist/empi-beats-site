import {model} from './robot.js';
import {renderer, hit} from './renderer.js';
const byId=id=>document.getElementById(id);
const panel=byId('anatomy');
const systems=JSON.parse(byId('anatomy-parts').textContent);
const parts=[...panel.querySelectorAll('[data-part]')];
const wires=[...byId('anatomy-lines').children];
const reduced=matchMedia('(prefers-reduced-motion:reduce)');
const clip=(n,low,high)=>Math.max(low,Math.min(high,n));
const wrap=rad=>Math.atan2(Math.sin(rad),Math.cos(rad));
const positions=[[0,.115],[1,.218],[0,.361],[0,.59],[0,.844],[1,.419],[1,.754]];
const initial={yaw:-.27,pitch:.14,zoom:1,open:0};
const state={...initial,chosen:0,hover:-1};
let engine,canvas,data,cam,held,frame=0,target,inside=false,seen=true;

function render() {
  frame=0;
  if (!seen || document.hidden) return;
  if (target) {
    const t=clip((performance.now()-target.at)/target.duration,0,1);
    const k=t*t*(3-2*t);
    for (const key of Object.keys(initial)) state[key]=target.from[key]+k*(target.to[key]-target.from[key]);
    if (t===1) target=null;
    else request();
  }
  cam=engine.paint(state);
  if (!cam) return;
  const width=cam.width, height=cam.height;
  for (const [i,part] of systems.entries()) {
    const button=parts[i],wire=wires[i];
    const [right,y]=positions[i];
    const p=state.open>.5?part.inside:part.anchor;
    // Both ears and both hands are selectable. Keep labels on the margin
    // while the attachment points move in the robot's frame of reference.
    let [px,py,z]=cam.point(p);
    if (i===1 || i===4) {
      const other=cam.point([-p[0],p[1],p[2]]);
      if ((right && other[0]>px) || (!right && other[0]<px)) [px,py,z]=other;
    }
    if (i===2 && state.open<.5 && Math.abs(wrap(state.yaw))<1.4) [px,py,z]=cam.point([-12.4,8.7,8.4]);
    const pad=width<400?6:12;
    const x=right?width-pad-button.offsetWidth:pad+button.offsetWidth;
    const tip=clip(px,5,width-5), top=clip(py,5,height-5);
    const mid=x+(tip-x)*.46;
    const [path,dot]=wire.children;
    path.setAttribute('d','M'+x+' '+(y*height)+' H'+mid+' L'+tip+' '+top);
    dot.setAttribute('cx',tip);
    dot.setAttribute('cy',top);
    wire.classList.toggle('picked',i===state.chosen || i===state.hover);
    wire.style.opacity=held?.drag?'0':i===state.chosen?'1':Math.abs(wrap(state.yaw))>1.31 || z<0?'.13':'.76';
  }
}
function request() {
  if(!frame && seen && !document.hidden) frame=requestAnimationFrame(render);
}
function settle(values) {
  const to={...state,...values};
  to.yaw=state.yaw+wrap(to.yaw-state.yaw);
  target={to,from:{...state},at:performance.now(),duration:engine.gl?480:350};
  if (reduced.matches) {target=null;Object.assign(state,to);}
  request();
}
function focus(i,turn=true) {
  const part=systems[i];
  state.chosen=i;state.hover=-1;
  for (const [k,b] of parts.entries()) b.setAttribute('aria-pressed',String(k===i));
  byId('selected-part').textContent=part.label;
  byId('part-count').textContent=(i+1)+' / '+systems.length;
  byId('organ-heading').textContent=part.name;
  byId('organ-text').textContent=part.summary;
  byId('organ-example').textContent=part.example;
  byId('systems-title').textContent='Engineering · '+part.systems.length+' systems';
  const info=byId('organ-systems');
  info.replaceChildren();
  for (const [id,key,description] of part.systems) {
    const title=document.createElement('h4'),body=document.createElement('p');
    title.textContent=key; title.dataset.system=id;
    body.textContent=description;
    info.append(title,body);
  }
  if (turn) {
    const [yaw,pitch]=inside && part.insideAim || part.aim;
    settle({yaw,pitch,zoom:1.045,open:inside?1:0});
  } else request();
}
function mode(open) {
  inside=open;
  byId('outside').setAttribute('aria-pressed',String(!open));
  byId('inside').setAttribute('aria-pressed',String(open));
  panel.toggleAttribute('data-cutaway',open);
  focus(state.chosen);
}
function spin(delta) {
  settle({yaw:state.yaw+delta,open:inside?1:0});
}
function point(e) {
  const rect=canvas.getBoundingClientRect();
  return [e.clientX-rect.left,e.clientY-rect.top];
}
function pick(e) {
  return cam?hit(data,cam,state.open,...point(e)):-1;
}
function bind() {
  for(const [i,b] of parts.entries()) {
    const [right,y]=positions[i];
    b.style[right?'right':'left']='clamp(6px, 1.9%, 12px)';
    b.style.top=y*100+'%';
    b.onclick=()=>focus(i);
  }
  byId('previous-part').onclick=()=>focus((state.chosen+systems.length-1)%systems.length);
  byId('next-part').onclick=()=>focus((state.chosen+1)%systems.length);
  byId('inside').onclick=()=>mode(true);
  byId('outside').onclick=()=>mode(false);
  byId('orient').onclick=()=>{mode(false);focus(0,false);settle(initial);};
  byId('spin-left').onclick=()=>spin(-Math.PI/4);
  byId('spin-right').onclick=()=>spin(Math.PI/4);
  canvas.onkeydown=e=>{
    const moves={
      ArrowLeft:()=>spin(-Math.PI/8),ArrowRight:()=>spin(Math.PI/8),
      ArrowUp:()=>settle({pitch:clip(state.pitch+.15,-.95,.95)}),
      ArrowDown:()=>settle({pitch:clip(state.pitch-.15,-.95,.95)}),
      '+':()=>settle({zoom:clip(state.zoom+.1,.75,1.36)}),
      '-':()=>settle({zoom:clip(state.zoom-.1,.75,1.36)}),
      Home:()=>byId('orient').click(),Enter:()=>mode(!inside),
    };
    if(Object.hasOwn(moves,e.key)){e.preventDefault();moves[e.key]();}
  };
  canvas.onpointerdown=e=>{
    if (!e.isPrimary || e.button!==0) return;
    target=null;state.open=Number(inside);
    held={id:e.pointerId,start:point(e),yaw:state.yaw,pitch:state.pitch,drag:false};
    canvas.setPointerCapture(e.pointerId);request();
  };
  let hoverTick;
  canvas.onpointermove=e=>{
    if (!held) {
      if (e.pointerType==='mouse' && !hoverTick && engine.gl) hoverTick=requestAnimationFrame(()=>{
        hoverTick=0; const id=pick(e);
        if(state.hover!==id){state.hover=id;request();}
      });
      return;
    }
    if (held.id!==e.pointerId || !cam) return;
    const [x,y]=point(e);
    const dx=x-held.start[0], dy=y-held.start[1];
    if(!held.drag && Math.hypot(dx,dy)<5) return;
    held.drag=true;
    state.yaw=held.yaw+dx*5.25/cam.width;
    state.pitch=clip(held.pitch+dy*2.5/cam.height,-1.1,1.1);
    state.hover=-1;
    request();
  };
  canvas.onpointerup=e=>{
    if (!held || held.id!==e.pointerId) return;
    if (!held.drag) {
      const i=pick(e);
      if (i!==-1) focus(i);
    }
    held=null;request();
  };
  canvas.onpointerleave=()=>{cancelAnimationFrame(hoverTick);hoverTick=0;state.hover=-1;request();};
  canvas.onlostpointercapture=canvas.onpointercancel=()=>{held=null;request();};
  new ResizeObserver(request).observe(canvas);
  new IntersectionObserver(([entry])=>{seen=entry.isIntersecting;if(seen)request();}).observe(canvas);
  document.addEventListener('visibilitychange',request);
  window.addEventListener('pageshow',request);
}
try {
  data=model();
  engine=renderer(byId('body-map'),data,request);canvas=engine.canvas;
  bind();focus(0,false);
  panel.dataset.ready='true';
  render();
} catch {
  canvas?.remove();
  panel.removeAttribute('data-ready');
  // Keep the full text available even when the browser blocks graphics.
  const copy=panel.nextElementSibling;
  if (copy?.tagName==='NOSCRIPT') {
    const template=document.createElement('template');
    template.innerHTML=copy.textContent;
    panel.after(template.content);
  }
}
