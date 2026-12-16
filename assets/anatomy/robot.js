// EMPI, built in the proportions of the official 64-pixel portrait.
// Y is up. Front faces +Z. The casing and the model of the systems inside
// occupy separate depths, so both views can turn all the way around.
const TAU=2*Math.PI;
const sub=(a,b)=>a.map((v,i)=>v-b[i]);
function normal(a,b,c) {
  const [x,y,z]=sub(b,a),[u,v,w]=sub(c,a);
  const n=[y*w-z*v,z*u-x*w,x*v-y*u], d=Math.hypot(...n);
  return n.map(q=>q/(d||1));
}
function color(s) {
  return [0,2,4].map(i=>parseInt(s.slice(i,i+2),16)/255);
}
export const STRIDE=13;
export function model() {
  const data=new Float32Array(30000*3*STRIDE);
  let pos=0;
  // Define material, part, and which side of the removable cover it belongs to.
  let part=0,layer=0;
  function area(p,l=0) {part=p;layer=l;}
  function tri(a,b,c,col,metal,lit,n=normal(a,b,c)) {
    for (const v of [a,b,c]) {
      data[pos++]=v[0];data[pos++]=v[1];data[pos++]=v[2];
      data[pos++]=n[0];data[pos++]=n[1];data[pos++]=n[2];
      data[pos++]=col[0];data[pos++]=col[1];data[pos++]=col[2];
      data[pos++]=part;data[pos++]=layer;data[pos++]=metal;data[pos++]=lit;
    }
  }
  function quad(a,b,c,d,col,m,l) {
    const n=normal(a,b,c);
    tri(a,b,c,col,m,l,n);tri(a,c,d,col,m,l,n);
  }
  // Extrude a convex plate with actual machined edges. The same mesh is
  // used for the rendering, the depth test, and point selection.
  function plate(cx,cy,cz,points,depth,col,bevel=0,metal=.52,lit=0,axis=2) {
    const rgb=color(col), hw=Math.max(...points.map(p=>Math.abs(p[0]))),hh=Math.max(...points.map(p=>Math.abs(p[1])));
    const b=Math.min(depth*.43,hw*.45,hh*.45,bevel);
    const ring=(z,k)=>points.map(([x,y])=>{
      const a=x*(1-k/hw),q=y*(1-k/hh);
      if (axis===0) return [cx+z,cy+q,cz-a];
      if (axis===1) return [cx+a,cy+z,cz-q];
      return [cx+a,cy+q,cz+z];
    });
    const h=depth*.5;
    const rings=b?[ring(-h,b),ring(-h+b,0),ring(h-b,0),ring(h,b)]:[ring(-h,0),ring(h,0)];
    const back=rings[0],front=rings.at(-1);
    for (let i=1;i<front.length-1;i++) {
      tri(front[0],front[i],front[i+1],rgb,metal,lit);
      tri(back[0],back[i+1],back[i],rgb,metal,lit);
    }
    for(let i=1;i<rings.length;i++) {
      const a=rings[i-1],z=rings[i];
      for(let j=0;j<a.length;j++) {
        const next=(j+1)%a.length;
        quad(a[j],a[next],z[next],z[j],rgb,metal,lit);
      }
    }
  }
  function box(x,y,z,w,h,d,c,b=0,r=0,m=.46,l=0) {
    const a=w/2,f=h/2;
    r=Math.min(r,a*.92,f*.92);
    const pts=r?[[-a+r,-f],[a-r,-f],[a,-f+r],[a,f-r],[a-r,f],[-a+r,f],[-a,f-r],[-a,-f+r]]:
      [[-a,-f],[a,-f],[a,f],[-a,f]];
    plate(x,y,z,pts,d,c,b,m,l);
  }
  function disc(x,y,z,r,h,c,axis=2,l=0,n=16) {
    plate(x,y,z,Array.from({length:n},(_,i)=>[r*Math.cos(TAU*i/n),r*Math.sin(TAU*i/n)]),h,c,.16,.67,l,axis);
  }
  const iron='182c38', black='0a1a25',dark='482c20',bronze='87502e',brass='db9250',gold='ffca71',peak='ffdd96';
  const teal='226765',glass='103d49',mint='66dfce',light='b9fff4',blue='669ada',red='da3038',wine='7e1729';
  const sides=[-1,1];
  function screw(x,y,z) {
    disc(x,y,z,.39,.32,dark,2,0,8);
    disc(x,y,z+.18,.27,.12,peak,2,0,8);
    box(x,y,z+.25,.35,.09,.04,dark);
  }
  function trace(x,y,z,w,h,c=gold) {box(x,y,z,w,h,.09,c,0,0,.2,.14);}
  function heart(cx,cy,z,k) {
    // Two halves of EMPI's signature heart. The left carries the traces
    // and the human silhouette. The right is a red enamel inset.
    for(const sign of sides) {
      const points=[[0,-6.9],[2.8,-4.7],[6.8,-.7],[7.6,1],[7.6,3.5],[6.7,5.3],[5.1,6.45],[2.9,6.45],[1.6,5.95],[0,4.6]];
      const outline=points.map(([x,y])=>[x*sign*k,y*k]);
      if(sign<0) outline.reverse();
      const half=(scale,at,d,c,shine,lit)=>plate(cx,cy,z+at*k,outline.map(a=>a.map(v=>v*scale)),k*d,c,.16*k,shine,lit);
      half(1.07,0,1.1,black,.4,0);
      half(1.01,.53,.56,mint,.85,.06);
      half(.94,.86,.44,sign===1?wine:black,.3,0);
      half(.885,1.11,.52,sign===1?red:teal,.22,sign===1?.27:.04);
    }
    const deco=(x,y,w,h,c,l=0)=>box(cx+x*k,cy+y*k,z+1.43*k,w*k,h*k,.12*k,c,0,0,.15,l);
    for(const [x,y,w,h] of [[-4.6,3,2,.18],[-5.6,2.2,.17,1.8],[-4.4,1.36,2.6,.18],[-4.4,4.25,.18,1.7],[-3.45,4.35,.17,2],[-2.4,4.1,.17,2.25],[-5.6,.3,1.4,.17],[-4.8,-.48,.2,1.4],[-3.8,-1.2,2.2,.17],[-1.25,-2.7,2,.18],[-1,-3.68,.18,2.12],[-2,-2.98,.17,1.32]]) deco(x,y,w,h,brass);
    for(const [x,y] of [[-5.62,2.92],[-4.78,-1.1],[-1,-4.2],[-2.4,4.67]])deco(x,y,.5,.5,peak,.15);
    const silhouette=[[-5,-1.85],[-4.9,-1.3],[-3.5,-.58],[-3.5,.25],[-3.92,1.1],[-3.92,2.58],[-3.45,3.22],[-2.22,3.22],[-1.7,2.58],[-1.7,1.13],[-2.13,.28],[-2.1,-.68],[-.63,-1.49],[-.63,-5.23]];
    // Build head and shoulders separately to keep convex facets.
    plate(cx,cy,z+1.58*k,silhouette.slice(4,10).reverse().map(([x,y])=>[x*k,y*k]),.23*k,iron,0,.2);
    box(cx-2.8*k,cy+.34*k,z+1.59*k,1.42*k,1.65*k,.16*k,iron);
    plate(cx,cy,z+1.59*k,[[-4.9,-1.5],[-.63,-5.23],[-.63,-1.49],[-2.12,-.55],[-3.43,-.55]].map(([x,y])=>[x*k,y*k]),.18*k,iron,0,.2);
    deco(3.7,4.75,1.97,.36,'ff9592',.4);
    deco(4.9,4.35,.62,.36,'ff807d',.35);
    deco(5.46,3.75,.32,.87,'ff756e',.29);
  }

  // 0 brain, 1 ears, 2 memory, 3 heart, 4 hands, 5 voice, 6 power.
  area(0);
  box(0,14,-2,27.8,20.1,12,bronze,.78,2.1);
  box(0,14,-7.7,25.1,18,.94,dark,.24,1.4);
  box(0,14,-8.18,23.9,17,.54,brass,.21,1.4);
  box(0,14,4.16,26.1,18.6,1.25,iron,.51,1.55);
  box(0,14,4.78,24.2,16.7,.72,glass,.28,1.45);
  area(5);
  disc(0,24.5,0,2.6,1.65,iron,1);
  box(0,26.65,0,2.96,4.42,3,teal,.34,.26);
  box(0,28.87,0,3.3,1.34,3.32,mint,.32,.43,.25,.58);
  box(0,29.47,0,2.49,.46,2.43,light,.12,.16,.25,.83);
  area(0,1);
  box(0,14,6.27,27.95,20.12,4.64,bronze,.64,2.15);
  box(0,14,8.4,26.3,18.35,1.65,dark,.33,2);
  box(0,14,9.07,25.2,17.22,1.06,brass,.38,2.02);
  box(0,19.56,9.64,20.45,1.79,.94,iron,.21,.45);
  box(0,19.6,10.07,19.25,1.05,.31,teal,.12,.12);
  box(0,20.95,9.64,18.96,.38,.31,gold,.12);
  for (const a of sides) {
    area(0,1);
    box(a*6.03,14.8,9.79,8.63,10.35,1.32,black,.26,.9);
    box(a*6.03,14.85,10.46,7.78,9.24,.83,glass,.23,.52);
    box(a*6.03,18.94,10.95,7.11,.39,.18,mint,.04,0,.33,.29);
    box(a*6,14.2,10.97,4.38,4.38,.55,'ab5f18',.14,.31);
    box(a*6,14.2,11.32,3.72,3.72,.38,'ffbf1b',.14,.14,.3,.82);
    box(a*6,14.2,11.56,2.94,2.94,.25,'ffea4a',.09,.1,.08,.92);
    box(a*6+.72,14.92,11.71,1.32,1.25,.12,'fffbc7',0,0,0,1);
    for(const y of [13,17]) box(a*11.48,y,9.73,1.7,1.73,.41,teal,.17,.19);
    for(const y of [7.64,20.49]) screw(a*10.54,y,9.6);
    area(1);
    disc(a*13.9,14.1,.62,5.45,1.24,dark,0);
    disc(a*14.8,14.1,.62,4.7,1.6,iron,0);
    disc(a*15.79,14.1,.62,4.23,.73,teal,0);
    disc(a*16.24,14.1,.62,3.71,.5,brass,0);
    disc(a*16.64,14.1,.62,3.18,.4,black,0);
    disc(a*16.93,14.1,.62,2.46,.5,teal,0);
    disc(a*17.21,14.1,.62,1.49,.32,mint,0,.33);
    area(2);
    for (let i=0;i<6;i++) box(a*9.41,10.4+i*1.42,-8.5,2.38,.52,.24,iron,.08,.14);
  }
  area(0,1);
  box(0,14.54,9.89,2.67,7.96,.83,'cc7f42',.32,.41);
  area(5,1);
  box(0,7.38,9.74,12.38,2.25,.8,iron,.23,.4);
  box(0,7.52,10.15,11.38,1.48,.24,teal,.08,.19);
  for (let i=0;i<13;i++) box((i-6)*.84,7.5,10.34,.42,.41+.55*Math.abs(Math.sin(i*1.3)),.14,i%3?mint:light,0,0,.1,.53);

  // Signal board visible behind the visor.
  area(0,2);
  for(const a of sides) {
    for(let k=0;k<8;k++) {
      const y=20.7-k*1.01;
      trace(a*8.45,y,5.25,5.75,.12,k%3?brass:mint);
      trace(a*(10.96-k*.21),y-.27,5.27,.15,.67);
      disc(a*11.05,y,5.27,.19,.15,mint,2,.48,6);
    }
    box(a*3.05,16.85,5.85,5.7,7.21,1.5,black,.36,.79);
    box(a*3.05,16.85,6.7,4.99,6.48,.55,mint,.2,.65,.37,.24);
    box(a*3.05,16.85,7.04,4.4,5.96,.41,teal,.15,.46);
    for(let i=0;i<4;i++){
      box(a*3.05,15.06+i*1.13,7.4,3.59,.5,.47,i%2===0?'72ffe1':'42c3d1',.11,.18,.2,.54);
      box(a*(1.47+i*1.06),20.79,5.8,.38,.72,.33,gold,.1);
    }
    area(1,2);
    disc(a*9.02,17.75,5.83,2.42,1.34,dark);
    disc(a*9.02,17.75,6.65,1.89,.55,gold);
    disc(a*9.02,17.75,7.05,1.4,.57,black);
    disc(a*9.02,17.75,7.38,.75,.33,mint,2,.4);
    area(2,2);
    for(let k=0;k<3;k++) {
      const y=9.28+k*1.92;
      box(a*8.34,y,5.9,5.82,1.72,1.61,iron,.18,.41);
      box(a*8.34,y,6.83,5.14,1.05,.55,blue,.15,.21,.38,.15);
      for(let j=0;j<4;j++) box(a*(6.85+j*.92),y,7.19,.62,.55,.19,j!==k?glass:light,0,.11,.3,j===k?.7:.01);
    }
    area(0,2);
  }
  area(5,2);
  box(0,9.6,5.84,9.66,4.77,1.33,iron,.27,.62);
  for(let i=0;i<11;i++){
    const height=1.2+2.2*Math.abs(Math.sin(i*1.06));
    box((i-5)*.78,8+height/2,6.9,.44,height,.77,brass,.16,.08);
    box((i-5)*.78,8+height,6.96,.49,.36,.77,gold,.1,.05,.2,.66);
  }

  // Neck, chest, front plate, power pack, and exposed circuits.
  area(5);
  disc(0,3.08,0,5.86,4.14,iron,1);
  disc(0,2.69,0,5.93,1.52,bronze,1);
  disc(0,3.47,0,5.88,.39,mint,1,.19);
  area(6);
  box(0,-8.15,-1.74,30.7,19.86,11.77,bronze,.82,2.32);
  box(0,-8.15,-7.8,28.48,17.71,1.54,dark,.44,2.12);
  box(0,-8.15,-8.55,26.9,16.42,.55,'b46f39',.22,1.74);
  box(0,-8.15,4.04,29.39,18.44,1.16,iron,.49,2.23);
  box(0,-7.89,4.72,26.93,16.74,.77,glass,.28,1.62);
  for(const a of sides) {
    for(let i=0;i<4;i++) box(a*8.8,-13.38+1.07*i,-9.02,5.5,.48,.56,iron,.11,.07);
    for(const y of [-14,-2.46]) screw(a*11.45,y,-8.93);
    disc(a*4,-11.1,-9.13,1.12,.8,dark);
    disc(a*4,-11.1,-9.63,.79,.42,a===1?red:iron);
  }
  area(6,1);
  box(0,-8.15,6.09,30.74,19.92,4.61,bronze,.63,2.33);
  box(0,-8.15,8.35,29.36,18.62,1.11,dark,.34,2.36);
  box(0,-8.15,8.97,28.22,17.53,.85,brass,.22,2.16);
  box(0,-16.75,8.77,23.56,1.21,.94,teal,.21,.21);
  box(0,-.21,9.48,22.4,.3,.17,gold,.02);
  for(const a of sides) {
    box(a*10.4,-7.85,9.51,1.2,12.45,.18,'c07740',.06,.17);
    for(const y of [-3.5,-7.2])box(a*13.01,y,9.42,1.8,2.01,.24,teal,.07,.11);
    for(const y of [-14,-1.55]) screw(a*11.25,y,9.41);
  }
  area(3,1);
  heart(0,-8,9.88,1);
  area(3,2);
  disc(0,-7.6,5.39,6.64,1,black);
  disc(0,-7.6,6.02,6.11,.61,teal);
  disc(0,-7.6,6.51,5.71,.43,iron);
  heart(0,-7.6,6.96,.62);
  for(const a of sides) {
    area(6,2);
    for (let k=0;k<7;k++) {
      const y=-13.45+k*1.48;
      trace(a*7.48,y,5.19,10.2,.11,k%2?brass:mint);
      trace(a*(10+k*.21),y+.49,5.24,.17,1.12);
    }
    box(a*9.51,-8.2,5.95,4.23,12.87,1.9,black,.34,.61);
    box(a*9.51,-8.2,6.91,3.43,11.9,.7,bronze,.22,.41);
    for(let i=0;i<7;i++) {
      box(a*9.51,-12.82+i*1.54,7.44,2.62,1.16,.46,i===6?dark:i===5?gold:mint,.15,.18,.31,i<6?.32:0);
    }
    for(let i=0;i<6;i++) disc(a*(1.22+i*.93),-14.94,5.39,.23,.33,i%2?mint:gold,2,.44,8);
  }

  // Shoulder pivots, articulated wrists and three fingers with opposing thumbs.
  for (const a of sides) {
    area(4);
    disc(a*16.46,-4.4,0,3.85,4.36,iron,0);
    disc(a*17.22,-4.4,0,3.48,4.22,'b86c37',0);
    disc(a*19.81,-4.4,0,2.46,1.2,dark,0);
    disc(a*20.72,-4.4,0,1.62,.84,brass,0);
    disc(a*21.32,-4.4,0,1.1,.61,teal,0);
    box(a*18.12,-10.7,0,3.77,11.87,3.84,iron,.45,.52);
    for(const y of [-9.41,-14.85]) {
      box(a*18.12,y,.21,4.7,4.63,5.14,bronze,.39,.73);
      box(a*18.12,y,2.72,3.41,4.08,.67,brass,.21,.33);
      box(a*18.12,y,-2.48,2.86,3.12,.43,teal,.16,.36);
    }
    disc(a*18.12,-12.11,.21,2.13,4.32,iron,0);
    disc(a*20.43,-12.11,.21,1.39,.46,gold,0);
    disc(a*18.12,-17.7,.72,2.23,2.33,iron,1);
    disc(a*18.12,-17.67,.72,2.47,.68,mint,1,.1);
    box(a*18.21,-20.19,1.38,6.76,5.5,5.88,iron,.61,1.28);
    box(a*18.21,-19.92,3.18,6.06,4.12,3.01,teal,.58,1.09);
    box(a*18.21,-19.03,4.79,3.07,.37,.21,mint,.08,.08);
    box(a*15.19,-21,2,2.63,3.53,4.3,glass,.51,.67);
    for(let k=0;k<3;k++){
      const x=a*(16.91+k*1.79);
      box(x,-22.81+.38*Math.abs(1-k),1.31,1.65,2.25,4.6,teal,.32,.5);
      box(x,-23.23+.38*Math.abs(1-k),3.24,1.29,1.24,1.06,glass,.22,.34);
    }
    // Legs and boot soles.
    area(6);
    const leg=a*6.61;
    box(leg,-21.01,-.48,7.19,8.2,7.1,dark,.56,.77);
    box(leg,-21.17,.16,6.28,6.94,7.3,'b36b3e',.43,.73);
    box(leg,-21.17,3.9,4.73,4.62,.6,bronze,.26,.41);
    box(leg,-26.23,1.05,10.35,4.35,11.47,iron,.51,.79);
    box(leg,-26,.98,9.51,3.57,11.84,teal,.48,.73);
    box(leg,-25.07,5.08,7.55,.89,3.65,'60b4a6',.21,.38);
    box(leg,-28.05,1,10.03,1.14,11.98,black,.23,.47);
    for(let i=0;i<4;i++) box(leg,-28.54,-3.31+i*2.81,8.62,.38,1.4,iron,.07);
  }
  area(2);
  box(0,14,-8.64,14.47,11.44,.85,iron,.21,1.31);
  box(0,14,-9.16,12.93,9.96,.53,teal,.19,1);
  for(let k=0;k<3;k++) {
    box(0,11.45+k*2.61,-9.71,10.36,1.78,.98,black,.28,.36);
    for(let j=0;j<6;j++) box(4.1-j*1.64,11.45+k*2.61,-10.24,1.18,.57,.16,j>k+1?glass:mint,0,0,.24,.39);
  }
  // Pixel lettering milled into the back panel.
  area(3);
  box(0,-4.86,-9.18,19.71,6.77,.84,iron,.26,.85);
  const letters=['11111000111010001111','1000111011101011000110001','1111010001111101000010000','1111100100001000010011111']; // EMPI
  for(const [i,char] of letters.entries()) {
    const cols=[4,5,5,5][i];
    for(let j=0;j<cols*5;j++) if (char[j]==='1') box(8.4-(i*6+j%cols)*.76,-3.32-Math.floor(j/cols)*.78,-9.76,.73,.74,.41,gold,.055,0,.18,.15);
  }
  if(pos>data.length) throw Error('Mesh size exceeded');
  return data.subarray(0,pos);
}
