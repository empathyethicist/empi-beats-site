import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gzipSync} from 'node:zlib';
import {model,STRIDE} from '../assets/anatomy/robot.js';
import {camera,hit,renderer} from '../assets/anatomy/renderer.js';
const parts=JSON.parse(readFileSync(new URL('../data/empi_anatomy.json',import.meta.url)));
const mesh=model();

test('All fifteen Atlas systems have one home on the robot',()=>{
  assert.deepEqual(parts.flatMap(p=>p.systems.map(s=>s[0])).sort((a,b)=>a-b),Array.from({length:15},(_,i)=>i+1));
  assert.equal(parts.length,7);
  assert.equal(mesh.length%(STRIDE*3),0);
  assert.ok(mesh.every(Number.isFinite));
  assert.ok(mesh.byteLength<5*1024*1024);
});

test('The actual closest surface matches every selected panel at phone and desktop sizes',()=>{
  for(const [width,height] of [[273,307],[360,390],[622,523]]) for(const open of [0,1]) {
    parts.forEach((p,i)=>{
      const [yaw,pitch]=open&&p.insideAim||p.aim;
      const cam=camera(width,height,{yaw,pitch,zoom:1.045});
      const [x,y]=cam.point(open?p.inside:p.anchor);
      assert.equal(hit(mesh,cam,open,x,y),i,p.id+' '+open);
      assert.equal(hit(mesh,cam,open,1,1),-1);
    });
  }
});
test('A software-only display still renders depth, rotation and the cutaway',()=>{
  let frame;
  const ctx={
    createImageData:(width,height)=>({width,height,data:new Uint8ClampedArray(width*height*4)}),
    putImageData:im=>{frame=Buffer.from(im.data);},
  };
  const canvas={dataset:{},addEventListener(){},clientWidth:340,clientHeight:390,getContext:v=>v==='2d'?ctx:null};
  const old=global.window;
  try {
    global.window={devicePixelRatio:1};
    const e=renderer(canvas,mesh,()=>{});
    const state={yaw:-.23,pitch:.13,zoom:1,open:0,chosen:0};
    e.paint(state);
    const first=frame;
    assert.equal(canvas.dataset.engine,'software');
    assert.ok(first.some(v=>v!==0));
    e.paint({...state,open:1});
    assert.notDeepEqual(frame,first);
    e.paint({...state,yaw:Math.PI});
    assert.notDeepEqual(frame,first);
  } finally {if(old)global.window=old;else delete global.window;}
});
test('Anatomy loads locally as a small self-contained page',{skip:!process.env.TEST_STUDY_BUILD},()=>{
  const html=readFileSync(new URL('../public/how-it-works/index.html',import.meta.url),'utf8');
  assert.equal((html.match(/class="body-part"/g)||[]).length,7);
  assert.equal((html.match(/id="anatomy"/g)||[]).length,1);
  assert.doesNotMatch(html,/<script [^>]*src="https?:|\/api\/|EMPI_STUDIO_LIVE_DIR|\.m4a|\.wav/);
  assert.ok(gzipSync(html).length<32*1024);
  assert.match(html,/id="rehearsal"/);
});
