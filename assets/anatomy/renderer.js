// A single depth-tested draw. The low-power path uses the very same
// triangles in a small software depth buffer when WebGL is unavailable.
import {STRIDE} from './robot.js';
const EYE=138;
const VERTEX=String.raw`
attribute vec3 position, normal, enamel;
attribute vec4 part;
uniform mat3 orbit;
uniform vec4 lens;
uniform float opened;
varying vec3 p, n, albedo, local;
varying vec4 type;
void main() {
  type=part;
  local=position;
  p=orbit*position;
  n=orbit*normal;
  albedo=enamel;
  float d=138.-p.z;
  vec2 projected=138.*p.xy*lens.xy+d*lens.zw;
  gl_Position=vec4(projected,-p.z,d);
  if((part.y==1. && opened>=1.) || (part.y==2. && opened<=0.)) gl_Position=vec4(2.,2.,2.,1.);
}`;
const FRAGMENT=String.raw`
precision highp float;
varying vec3 p, n, albedo, local;
varying vec4 type;
uniform float opened, chosen, hover;
float hash(vec2 s) {
  vec3 a=fract(s.xyx*vec3(.1031,.1030,.0973));
  a+=dot(a,a.yzx+33.33);
  return fract((a.x+a.y)*a.z);
}
void main() {
  vec3 N=normalize(n);
  vec3 V=normalize(vec3(0.,0.,138.)-p);
  vec3 L=normalize(vec3(-.55,.87,.70));
  vec3 H=normalize(L+V);
  float boundary=26.-46.*opened;
  if(type.y>.5 && type.y<1.5 && local.y>boundary) discard;
  float cyan=abs(local.y-boundary)<.28 && opened>0. && opened<1. ? .66:0.;
  float facing=max(0.,dot(N,V));
  float diffuse=max(dot(N,L),0.);
  float rim=pow(1.-facing,3.);
  float right=max(0.,dot(normalize(vec3(.78,.48,-.43)),N));
  float metal=type.z;
  float spec=pow(max(dot(N,H),0.),mix(10.,46.,metal));
  float seam=1.-.17*exp(-abs(local.y-2.9)*.85)-.15*exp(-abs(local.y+18.)*.57);
  float texel=hash(floor(local.xy*1.9+local.z*.79));
  float grain=hash(floor(local.xy*vec2(6.,15.)+local.z*4.3));
  vec3 base=albedo*(.946+.072*texel+.035*grain);
  vec3 lit=(base*(vec3(.45,.5,.58)+max(N.y,0.)*.17+vec3(.83,.73,.61)*diffuse))*seam;
  lit+=vec3(.37,.79,.92)*right*(.26+.27*metal);
  lit+=vec3(1.,.86,.68)*spec*(.2+.43*metal);
  lit+=vec3(.4,.64,.78)*rim*(.12+.28*metal);
  lit=mix(lit,albedo*(1.+.19*type.w),type.w);
  if(abs(type.x-chosen)<.2) lit+=vec3(.035,.055,.064)+rim*vec3(.14,.21,.22);
  if(abs(type.x-hover)<.2) lit+=vec3(.12,.1,.055)+rim*vec3(.27,.20,.08);
  lit+=cyan*vec3(.2,.86,.85);
  float edge=type.y<1.5 && local.z>9. ? max(0.,1.-length(vec2(abs(local.x)-6.,local.y-14.2))*.32):0.;
  lit+=edge*vec3(.22,.125,.013);
  gl_FragColor=vec4(lit,1.);
}`;
export function camera(width,height,s) {
  const {yaw,pitch,zoom}=s;
  const x=Math.cos(yaw), y=Math.sin(yaw), a=Math.cos(pitch), b=Math.sin(pitch);
  const r=[x,b*y,-a*y,0,a,b,y,-b*x,a*x];
  const scale=Math.min(width/68,height/68)*zoom, cy=height*.49;
  const center=width*.5;
  function point([u,v,w]) {
    const z=r[2]*u+r[5]*v+r[8]*w;
    const f=scale*EYE/(EYE-z);
    return [center+f*(r[0]*u+r[6]*w),cy-f*(r[1]*u+r[4]*v+r[7]*w),z];
  }
  return {r,point,width,height,scale,center,cy};
}

function hardware(gl,data) {
  function compile(type,source) {
    const shader=gl.createShader(type);
    gl.shaderSource(shader,source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader,gl.COMPILE_STATUS)) throw Error('Cannot initialize scene shading');
    return shader;
  }
  const program=gl.createProgram();
  for (const [type,source] of [[gl.VERTEX_SHADER,VERTEX],[gl.FRAGMENT_SHADER,FRAGMENT]]) {
    const shader=compile(type,source);
    gl.attachShader(program,shader);gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if(!gl.getProgramParameter(program,gl.LINK_STATUS)) throw Error('Cannot link scene');
  gl.useProgram(program);
  const buffer=gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER,buffer);
  gl.bufferData(gl.ARRAY_BUFFER,data,gl.STATIC_DRAW);
  for(const [key,offset,size] of [['position',0,3],['normal',3,3],['enamel',6,3],['part',9,4]]) {
    const slot=gl.getAttribLocation(program,key);
    gl.enableVertexAttribArray(slot);
    gl.vertexAttribPointer(slot,size,gl.FLOAT,false,STRIDE*4,offset*4);
  }
  const loc=key=>gl.getUniformLocation(program,key);
  const orbit=loc('orbit'),lens=loc('lens'), opened=loc('opened'), chosen=loc('chosen'), hover=loc('hover');
  gl.enable(gl.DEPTH_TEST);
  gl.clearColor(0,0,0,0);
  return (cam,s)=>{
    gl.viewport(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight);
    gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
    gl.uniformMatrix3fv(orbit,false,cam.r);
    gl.uniform4f(lens,2*cam.scale/cam.width,2*cam.scale/cam.height,0,1-2*cam.cy/cam.height);
    gl.uniform1f(opened,s.open);
    gl.uniform1f(chosen,s.chosen);
    gl.uniform1f(hover,s.hover);
    gl.drawArrays(gl.TRIANGLES,0,data.length/STRIDE);
  };
}

// Project once on a pointer hit or software frame. A front-facing triangle
// must cover the tapped point and be closer than every other triangle.
function visit(data,cam,open,paint) {
  const {r,center,cy,scale}=cam, f=scale*EYE;
  for(let i=0;i<data.length;i+=STRIDE*3) {
    if ((data[i+10]===1 && data[i+1]>26-46*open) || (data[i+10]===2 && open===0)) continue;
    const u=data[i+3], v=data[i+4], w=data[i+5];
    const nz=r[2]*u+r[5]*v+r[8]*w;
    if (nz*EYE<=(u*data[i]+v*data[i+1]+w*data[i+2])) continue;
    const x=data[i],y=data[i+1],z=data[i+2];
    const a=1/(EYE-(r[2]*x+r[5]*y+r[8]*z));
    const ax=center+f*a*(r[0]*x+r[6]*z),ay=cy-f*a*(r[1]*x+r[4]*y+r[7]*z);
    const j=i+STRIDE, k=j+STRIDE;
    const b=1/(EYE-(r[2]*data[j]+r[5]*data[j+1]+r[8]*data[j+2]));
    const bx=center+f*b*(r[0]*data[j]+r[6]*data[j+2]),by=cy-f*b*(r[1]*data[j]+r[4]*data[j+1]+r[7]*data[j+2]);
    const c=1/(EYE-(r[2]*data[k]+r[5]*data[k+1]+r[8]*data[k+2]));
    const cx=center+f*c*(r[0]*data[k]+r[6]*data[k+2]),qy=cy-f*c*(r[1]*data[k]+r[4]*data[k+1]+r[7]*data[k+2]);
    paint(i,ax,ay,a,bx,by,b,cx,qy,c,r[0]*u+r[6]*w,r[1]*u+r[4]*v+r[7]*w,nz);
  }
}
export function hit(data,cam,open,x,y) {
  let depth=0,part=-1;
  visit(data,cam,open,(i,ax,ay,a,bx,by,b,cx,cy,c)=>{
    if(x<Math.min(ax,bx,cx)||x>Math.max(ax,bx,cx)||y<Math.min(ay,by,cy)||y>Math.max(ay,by,cy)) return;
    const det=(by-cy)*(ax-cx)+(cx-bx)*(ay-cy);
    if(Math.abs(det)<1e-8) return;
    const u=((by-cy)*(x-cx)+(cx-bx)*(y-cy))/det;
    const v=((cy-ay)*(x-cx)+(ax-cx)*(y-cy))/det;
    const z=u*a+v*b+(1-u-v)*c;
    if(u>=0 && v>=0 && u+v<=1 && z>depth) {depth=z;part=data[i+9];}
  });
  return part;
}

function software(canvas,data) {
  const ctx=canvas.getContext('2d');
  let image,depth;
  return (cam,s)=>{
    const W=canvas.width,H=canvas.height;
    if (!image || image.width!==W || image.height!==H) {
      image=ctx.createImageData(W,H);depth=new Float32Array(W*H);
    }
    const pixels=image.data;
    pixels.fill(0);depth.fill(0);
    visit(data,camera(W,H,s),s.open,(i,ax,ay,a,bx,by,b,cx,cy,c,nx,ny,nz)=>{
      const x0=Math.max(0,Math.floor(Math.min(ax,bx,cx))),x1=Math.min(W-1,Math.ceil(Math.max(ax,bx,cx)));
      const y0=Math.max(0,Math.floor(Math.min(ay,by,cy))),y1=Math.min(H-1,Math.ceil(Math.max(ay,by,cy)));
      const det=(by-cy)*(ax-cx)+(cx-bx)*(ay-cy);
      if (Math.abs(det)<.00001 || x0>x1 || y0>y1) return;
      const key=Math.max(0,-.44*nx+.7*ny+.56*nz), rim=Math.max(0,.76*nx+.49*ny-.4*nz);
      const shine=Math.pow(Math.max(0,-.25*nx+.4*ny+.88*nz),24)*.39;
      const emit=data[i+12], focus=s.chosen===data[i+9] ? .048 : 0;
      const lit=(base,d,k)=>255*((1-emit)*(base*(.48+.15*ny+key*d)+rim*k+shine)+emit*base*1.16+focus);
      const red=lit(data[i+6],.86,.11),green=lit(data[i+7],.76,.33),blue=lit(data[i+8],.72,.41);
      const ux=(by-cy)/det,uy=(cx-bx)/det,vx=(cy-ay)/det,vy=(ax-cx)/det;
      for(let y=y0;y<=y1;y++) {
        let u=(x0+.5-cx)*ux+(y+.5-cy)*uy,v=(x0+.5-cx)*vx+(y+.5-cy)*vy;
        for(let x=x0;x<=x1;x++,u+=ux,v+=vx) {
          if (u<0 || v<0 || u+v>1) continue;
          const z=u*a+v*b+(1-u-v)*c, k=y*W+x;
          if(z<=depth[k]) continue;
          depth[k]=z;
          pixels[k*4]=red;pixels[k*4+1]=green;pixels[k*4+2]=blue;pixels[k*4+3]=255;
        }
      }
    });
    ctx.putImageData(image,0,0);
  };
}
export function renderer(canvas,data,recover) {
  let draw, gl;
  try {
    gl=canvas.getContext('webgl',{antialias:true,alpha:true,depth:true,powerPreference:'low-power'});
    if(gl) draw=hardware(gl,data);
  } catch {
    // A browser cannot give the same canvas a 2-D and a GL context.
    const other=canvas.cloneNode(false);canvas.replaceWith(other);canvas=other;gl=null;
  }
  if (!draw) draw=software(canvas,data);
  canvas.dataset.engine=gl?'webgl':'software';
  canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();});
  canvas.addEventListener('webglcontextrestored',()=>{draw=hardware(gl,data);recover();});
  return {
    canvas, gl:!!gl,
    paint(s) {
      const width=canvas.clientWidth,height=canvas.clientHeight;
      if (!width || !height) return null;
      const ratio=Math.min(gl?1.85:1.3,window.devicePixelRatio||1,Math.sqrt((gl?980000:360000)/(width*height)));
      const w=Math.round(width*ratio),h=Math.round(height*ratio);
      if(canvas.width!==w || canvas.height!==h) {canvas.width=w;canvas.height=h;}
      const cam=camera(width,height,s);
      if (!gl?.isContextLost()) draw(cam,s);
      return cam;
    },
  };
}
