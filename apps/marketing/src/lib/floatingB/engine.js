'use strict';
// The S engine. One silhouette (a signed distance field with a position u along the stroke),
// seven ways of drawing it. Everything comes out as vector primitives in a 1000-unit square, so
// the canvas you see and the SVG you export are the same shapes.
const TAU=Math.PI*2,clamp=(v,a=0,b=1)=>v<a?a:v>b?b:v,lerp=(a,b,t)=>a+(b-a)*t;
const smooth=t=>{t=clamp(t);return t*t*(3-2*t)};
const hash=(a,b=0)=>{let h=Math.imul(a+1013,0x45d9f3b)^Math.imul(b+7919,0x2545f491);h=Math.imul(h^(h>>>15),0x45d9f3b);return((h^(h>>>13))>>>0)/4294967296};
const bump=(p,w)=>{const d=Math.abs((((p%1)+1.5)%1)-.5);return smooth(1-d/w)};
const outExpo=t=>t>=1?1:1-Math.pow(2,-10*t),inCubic=t=>t*t*t;

/* ---------- silhouette ---------- */
const SEG=150,GN=201,GS=1000/(GN-1);
// Two superellipse bowls joined by the straight line tangent to both. It passes through the
// centre, so the S is point-symmetric. n=1 gives a zigzag (the bolt), 2 a circle, 4 a squircle.
function spine(g){
  const ry=g.h/4*(1-g.dg*.55),c=g.h/2-ry,rx=g.w/2,e=2/g.n,top=[],a0=-(g.wr-.5)*Math.PI*.9;
  const sp=(v)=>Math.sign(v)*Math.pow(Math.abs(v),e);
  const at=a=>[rx*sp(Math.cos(a)),-c-ry*sp(Math.sin(a))];
  let best=-1,aT=Math.PI*1.5;
  for(let a=Math.PI;a<Math.PI*1.5-.02;a+=.01){const p=at(a),q=-p[0]/Math.max(1e-6,-p[1]);if(p[1]<-1e-6&&q>best){best=q;aT=a}}
  for(let a=a0;a<aT;a+=.012)top.push(at(a));top.push(at(aT));
  const all=top.concat(top.map(p=>[-p[0],-p[1]]).reverse());
  return resample(all.map(([x,y])=>place(x,y,g)),SEG);
}
function place(x,y,g){x-=y*g.sl;const r=g.ro*Math.PI/180,C=Math.cos(r),S=Math.sin(r);return[500+x*C-y*S,500+x*S+y*C]}
function resample(p,n){const L=[0];for(let i=1;i<p.length;i++)L.push(L[i-1]+Math.hypot(p[i][0]-p[i-1][0],p[i][1]-p[i-1][1]));
  const T=L[L.length-1],o=[];let j=0;for(let i=0;i<n;i++){const s=T*i/(n-1);while(j<p.length-2&&L[j+1]<s)j++;const f=(s-L[j])/(L[j+1]-L[j]||1);o.push([lerp(p[j][0],p[j+1][0],f),lerp(p[j][1],p[j+1][1],f)])}o.len=T;return o}
const swell=(u,g)=>1-g.sw*Math.pow(Math.abs(2*u-1),1.6);

const BOLT='M269.69 290.552C269.445 292.12 269.984 293.787 271.307 294.914C271.895 295.453 272.63 295.796 273.415 295.894C273.807 295.943 274.199 295.992 274.591 295.894L310.516 296.286C328.16 296.531 336.589 318.145 323.651 330.202L123.148 518.109C108.052 532.273 84.1841 516.492 91.2907 497.034L153.681 327.506C154.809 324.271 154.76 323.046 154.367 321.87C153.632 319.566 151.574 317.949 149.27 317.606L114.473 317.214C96.8289 317.018 88.399 295.404 101.289 283.298L301.841 95.3912C316.887 81.3252 340.755 97.0576 333.649 116.466L270.082 289.376Z';
const FS=['M10.7325 35.7776C10.6525 35.9776 10.6225 36.1976 10.6425 36.4176C10.6925 36.7676 10.8925 37.1476 11.0425 37.3076C15.8125 41.8076 22.9325 42.4176 28.3525 39.0976L28.4125 39.1976C27.5125 39.7576 26.6625 40.4276 25.8825 41.1976L14.0025 52.9076C11.5925 55.2776 7.73251 55.2576 5.35251 52.8376L0.292506 47.6976C0.0825058 47.4876 -0.0174942 47.2076 0.00250582 46.9576C0.00250582 46.7076 0.102506 46.4676 0.292506 46.2776L9.17251 37.5076C9.50251 36.9976 9.59251 36.6676 9.59251 36.5076C9.56251 36.1576 9.36251 35.7376 9.18251 35.5176L6.75251 33.0576C2.17251 28.4176 3.63251 22.3576 8.28251 17.7776L26.0225 0.267574C26.6525 -0.362426 27.2525 0.227574 27.8125 0.927574L35.5825 10.6376C35.6025 10.8376 35.5225 11.0476 35.3825 11.1876L11.0425 35.3076Z'];
function outline(d,k,cx,cy){const p=document.createElementNS('http://www.w3.org/2000/svg','path');p.setAttribute('d',d);const L=p.getTotalLength(),o=[];for(let i=0;i<170;i++){const q=p.getPointAtLength(L*i/170);o.push([500+(q.x-cx)*k,500+(q.y-cy)*k])}return o}
function polySD(x,y,p){let d=1e9,s=1;for(let i=0,j=p.length-1;i<p.length;j=i++){const a=p[i],b=p[j],ex=b[0]-a[0],ey=b[1]-a[1],wx=x-a[0],wy=y-a[1],t=clamp((wx*ex+wy*ey)/(ex*ex+ey*ey||1)),dx=wx-ex*t,dy=wy-ey*t;d=Math.min(d,dx*dx+dy*dy);const c1=y>=a[1],c2=y<b[1],c3=ex*wy>ey*wx;if((c1&&c2&&c3)||(!c1&&!c2&&!c3))s=-s}return s*Math.sqrt(d)}
// The pixel bolt from Figma (Deside, node 468:21387), visible layers only: 13.1px squares on a 14.5 grid in a 1000 frame,
// square (i,j) has its top left at 290.498+14.5i, 116.502+14.5j. Its shape for the other patterns is these cells with the
// gaps closed (dilate, then erode, by one cell).
const PIX={x:290.498,y:116.502,p:14.5,s:13.1,cx:500.048,cy:500.052,w:419.1,h:767.1,rows:["........................###..", ".......................#.#.#.", "......................#######", ".....................#.#.#.##", "....................#########", "...................#.#.#.#.#.", "..................##########.", ".................#.#.#.#.##..", "................#.#.###.###..", "...............#.#.#.#.#.##..", "..............###.########...", ".............#.#.#.#.#.#.#...", "............#.#.###.######...", "...........#.#.#.#.#.#.##....", "..........#.#.#.#.#######....", ".........#.#.#.#.#.#.#.##....", "........#.#.#.#.#.#.####.....", ".........#.#.#.#.#.#.#.#.....", "......#.#.#.#.###.######.....", ".......#.#.#.#.#.#.#.#.#.....", "....#.#.#.#.#.#.###.###......", ".........#...#.#.#.#.##......", "..#.#.#.#.#.#.#.#.#####......", "...#...#...#.#.#.#.#.##......", "#.#.#.#.#.#.#.#.#.#.#######..", ".....#...#...#.#.#.#.#.#.#.#.", "#.#.#.#.#.#.#.###.###########", "...#...#.#.#.#.#.#.#.#.#.#.##", "..#.#.#.#.#.#.#.###.#########", ".........#...#.#.#.#.#.#.#.#.", "......#.#.#.#.#.#.#########..", ".......#...#.#.#.#.#.#.#.#...", "......#.#.#.#.#.#.#.###.#....", ".........#...#.#.#.#.#.#.....", "......#.#.#.#.###.###.#......", ".......#.#.#.#.#.#.#.#.......", "....#.#.#.#.#.#.###.#........", ".........#...#.#.#.#.........", "....#.#.#.#.#.#.#.#..........", ".......#...#.#.#.#...........", "....#.#.#.#.#.#.#............", ".........#...#.#.............", "..#.#.#.#.#.#.#..............", ".......#.#.#.#...............", "..#.#.#.#.#.#................", ".........#...................", "..#.#.#.#.#..................", "...#...#.....................", "#.#.#.#.#....................", ".............................", "#.#.#.#......................", ".............................", "..#.#........................"]};
let pixShape=null;
function pixField(){if(pixShape)return pixShape;const R=PIX.rows,H=R.length,W=R[0].length,P=3,on=(i,j)=>R[j]?.[i]==='#';
  const grow=(f,v)=>(i,j)=>{for(let b=-1;b<=1;b++)for(let a=-1;a<=1;a++)if(f(i+a,j+b)===v)return v;return!v};
  const d1=grow(on,true),M=new Map();for(let j=-P;j<H+P;j++)for(let i=-P;i<W+P;i++)M.set(i+','+j,d1(i,j));
  const dil=(i,j)=>M.get(i+','+j)||false,ins=(i,j)=>grow(dil,false)(i,j),IN=new Set(),A=[],B=[];
  for(let j=-P;j<H+P;j++)for(let i=-P;i<W+P;i++)if(ins(i,j))IN.add(i+','+j);
  const has=(i,j)=>IN.has(i+','+j);
  for(let j=-P;j<H+P;j++)for(let i=-P;i<W+P;i++){const n=[has(i-1,j),has(i+1,j),has(i,j-1),has(i,j+1)];if(has(i,j)&&n.includes(false))A.push([i,j]);if(!has(i,j)&&n.includes(true))B.push([i,j])}
  return pixShape={has,A,B}}
function pixSD(x,y){const f=pixField(),g=(PIX.p-PIX.s)/2,cx=(x-PIX.x+g)/PIX.p,cy=(y-PIX.y+g)/PIX.p,inn=f.has(Math.floor(cx),Math.floor(cy));let d=1e9;
  for(const[a,b]of inn?f.B:f.A){const dx=Math.max(a-cx,0,cx-a-1),dy=Math.max(b-cy,0,cy-b-1),q=dx*dx+dy*dy;if(q<d)d=q}return(inn?-1:1)*Math.sqrt(d)*PIX.p}
// Frame (Figma) coordinates to the lab's, with the bolt's own width, height, lean and rotation.
function pixPlace(x,y,g){const k=g.h/PIX.h,kx=k*g.w/PIX.w,y0=(y-PIX.cy)*k,x0=(x-PIX.cx)*kx-y0*g.sl,r=g.ro*Math.PI/180;return[500+x0*Math.cos(r)-y0*Math.sin(r),500+x0*Math.sin(r)+y0*Math.cos(r),Math.min(k,kx)]}
let pixDens=null; // -1 = too far from the shape to ever light
function pixDensity(){if(pixDens)return pixDens;const R=PIX.rows,f=pixField(),M=new Map();
  for(let j=-2;j<R.length+2;j++)for(let i=-2;i<R[0].length+2;i++){let v=-1;
    if(f.has(i,j)){let n=0;for(let b=-2;b<=2;b++)for(let a=-2;a<=2;a++)if(R[j+b]?.[i+a]==='#')n++;v=n/25}
    else for(let b=-1;b<=1;b++)for(let a=-1;a<=1;a++)if(f.has(i+a,j+b))v=.15;
    M.set(i+','+j,v)}
  return pixDens=(i,j)=>M.get(i+','+j)??-1}
let polys=null;
function getPolys(){if(polys)return polys;const a=outline(FS[0],8.4,26.69,40.01);return polys={bolt:[outline(BOLT,1.62,212.2,306.7)],figma:[a,a.map(([x,y])=>[1000-x,1000-y])]}}
const gridCache=new Map();
function field(g){ // sd, u and side on a 201x201 grid
  const key=[g.form,g.w,g.h,g.wt,g.n,g.dg,g.sl,g.ro,g.wr,g.sw,g.cap,g.sys==='disc'].join();let f=gridCache.get(key);if(f)return f;
  const sd=new Float32Array(GN*GN),U=new Float32Array(GN*GN),V=new Int8Array(GN*GN);let pts=spine(g);
  if(g.form!=='spine'){const px=g.form==='pixels',P=px?null:getPolys()[g.form],k=g.h/(px?PIX.h:620),kx=k*g.w/(px?PIX.w:400),c0=px?PIX.cx:500,c1=px?PIX.cy:500;
    for(let j=0,q=0;j<GN;j++)for(let i=0;i<GN;i++,q++){const X=i*GS-500,Y=j*GS-500,r=-g.ro*Math.PI/180,x0=X*Math.cos(r)-Y*Math.sin(r),y0=X*Math.sin(r)+Y*Math.cos(r),x=c0+(x0+y0*g.sl)/kx,y=c1+y0/k;
      let d=1e9;if(px)d=pixSD(x,y);else for(const p of P)d=Math.min(d,polySD(x,y,p));sd[q]=d*k-(g.wt-150)*.25;U[q]=clamp((y-165)/670);V[q]=x+y>1000?1:-1}
  }else{if(g.sys==='disc'){const a=pts[0],z=pts[pts.length-1];pts=[[a[0]+1400,a[1]-g.sl*200],...pts,[z[0]-1400,z[1]+g.sl*200]]} // the arms run out to the rim
    const n=pts.length-1,ax=new Float64Array(n),ay=new Float64Array(n),ex=new Float64Array(n),ey=new Float64Array(n),il=new Float64Array(n);
    for(let s=0;s<n;s++){ax[s]=pts[s][0];ay[s]=pts[s][1];ex[s]=pts[s+1][0]-ax[s];ey[s]=pts[s+1][1]-ay[s];il[s]=1/(ex[s]*ex[s]+ey[s]*ey[s]||1)}
    for(let j=0,q=0;j<GN;j++)for(let i=0;i<GN;i++,q++){const x=i*GS,y=j*GS;let b=1e18,bs=0,bt=0;
      for(let s=0;s<n;s++){const wx=x-ax[s],wy=y-ay[s];let t=(wx*ex[s]+wy*ey[s])*il[s];t=t<0?0:t>1?1:t;const dx=wx-ex[s]*t,dy=wy-ey[s]*t,d=dx*dx+dy*dy;if(d<b){b=d;bs=s;bt=t}}
      const u=(bs+bt)/n;let d=Math.sqrt(b)-g.wt/2*swell(u,g);
      if(g.cap){const raw=((x-ax[bs])*ex[bs]+(y-ay[bs])*ey[bs])*il[bs],L=1/Math.sqrt(il[bs]);let over=-1e9;if(bs===0)over=-raw*L;if(bs===n-1)over=Math.max(over,(raw-1)*L);if(over>0)d=Math.max(d,over)}
      sd[q]=d;U[q]=u;V[q]=ex[bs]*(y-ay[bs])-ey[bs]*(x-ax[bs])>0?1:-1}}
  f={sd,U,V,pts};gridCache.set(key,f);if(gridCache.size>60)gridCache.delete(gridCache.keys().next().value);return f}
let boltF=null;const BOLTG={form:'bolt',w:400,h:620,wt:150,n:2,dg:0,sl:0,ro:0,wr:.5,sw:0,cap:0};
const BOLTSPINE=resample([[612,200],[385,500],[615,500],[388,800]],SEG);

/* ---------- frame state ---------- */
let F,B,M=1,S_,T=0,ca=1,sa=0; // field, bolt field, morph, settings, phase, screen angle
function bil(A,x,y){x=clamp(x/GS,0,GN-1.001);y=clamp(y/GS,0,GN-1.001);const i=x|0,j=y|0,f=x-i,h=y-j,q=j*GN+i;return(A[q]*(1-f)+A[q+1]*f)*(1-h)+(A[q+GN]*(1-f)+A[q+GN+1]*f)*h}
let wx=0,wy=0;const toW=(x,y)=>{x-=500;y-=500;wx=500+x*ca-y*sa;wy=500+x*sa+y*ca};
function sdf(x,y){toW(x,y);if(wx<0||wy<0||wx>1000||wy>1000)return 200;const d=bil(F.sd,wx,wy);return M<1?lerp(bil(B.sd,wx,wy),d,M):d}
function uat(x,y){toW(x,y);return F.U[Math.round(clamp(wy,0,1000)/GS)*GN+Math.round(clamp(wx,0,1000)/GS)]}
function vat(x,y){toW(x,y);return F.V[Math.round(clamp(wy,0,1000)/GS)*GN+Math.round(clamp(wx,0,1000)/GS)]}
function tone(x,y){toW(x,y);const a=S_.fa*Math.PI/180,s=((wx-500)*Math.cos(a)+(wy-500)*Math.sin(a))/(S_.h*1.05)+.5;return 1-S_.fd*(1-clamp(s))}
// Motion at a point: dx slides it, p is how present it is, g is the pulse passing through (0..1).
let dx=0,pr=1,gl=0,sz=1;
const cellStep=()=>S_.form==='pixels'&&S_.fx?PIX.p*S_.h/PIX.h:(S_.cell||14.5); // one grid cell, in frame units
 // slide, presence, pulse, and scale (only pixel patterns use it)
const along=(x,y)=>{toW(x,y);return clamp((wy-500)/S_.h+.5)}; // 0 at the top of the mark, 1 at the bottom
function move(x,y,i,j){dx=0;pr=1;gl=0;sz=1;const m=S_.mo,A=S_.am;
  if(m==='current')gl=bump(uat(x,y)-T,.2)*A;
  else if(m==='scan'){toW(x,y);gl=bump((wx*.75+wy*.25)/1300-T+.1,.17)*A}
  // Error: three ways for the bolt itself to say no (the site's monitor used to shake for it). Each
  // happens in the first part of the loop and then rests, like the site's 2.4 s error loop.
  // shake: the whole bolt shakes its head in whole-cell steps, dying down; lower rows lag a touch.
  else if(m==='errshake'){const e=T/.32-along(x,y)*.012;if(e>0&&e<1){dx=Math.round(Math.sin(e*TAU*3)*2.4*(1-e)*A/.8)*cellStep();gl=.5*A*(1-e)*(1-e)}}
  // wag: a finger-wag. The bolt pivots on its bottom tip and the top swings, a stepped pixel shear.
  else if(m==='errwag'){const e=T/.4;if(e<1){dx=Math.round(Math.sin(e*TAU*2.5)*3.4*(1-e)*(1-along(x,y))*A/.8)*cellStep();gl=.35*A*(1-e)*(1-along(x,y))}}
  // glitchy wag: the wag, stuttering (each pose held for a few frames), with bands of 2-3 rows
  // tearing an extra 1-2 cells sideways, a few squares blinking out, and torn rows flashing. The
  // glitches fade as the wag settles, so it comes to rest clean.
  else if(m==='errglitch'){const tick=Math.floor(T*48),e=tick/48/.42,u=along(x,y),row=j??Math.round(u*53);
    if(e<1){const f=1-e,band=Math.floor((row+hash(tick,7)*3)/3),h=hash(band,tick),tear=h>1-.22*f?(hash(band,tick+99)>.5?1:-1)*(1+(h>1-.07*f)):0;
      dx=(Math.round(Math.sin(e*TAU*2.5)*3.4*f*(1-u)*A/.8)+tear)*cellStep();gl=.35*A*f*(1-u)+(tear?.3*A:0);
      if(hash((i||0)+row*61,tick)<.07*f*A/.8)pr=0}}
  // short: the power fails. Squares drop out in Bayer order, flicker back once, die, then recharge
  // from the bottom up.
  else if(m==='errshort'){const u=along(x,y),L=T<.04?1-T/.04*.85:T<.07?.95:T<.12?.95*(1-(T-.07)/.05):T<.22?0:clamp((T-.22)/.25*1.5-(1-u)*.5);
    pr=bayer(i||0,j||0)<clamp(1-(1-L)*A/.8)?1:0;gl=0}
  // Scan + lens: Scan's band, and the squares under it jump one whole grid cell left and swell a
  // little, as if the band were a lens over the bolt. The lens edge breaks up in Bayer order.
  else if(m==='lens'){toW(x,y);const b=bump((wx*.75+wy*.25)/1300-T+.1,.17),step=cellStep();
    gl=b*A;if(b*A>bayer(i||0,j||0)*.5+.2)dx=-step;sz=1+.1*A*b}
  else if(m==='drift'){const e=Math.sin(TAU*(T+y/820)),f=Math.sin(TAU*(2*T-y/430));dx=A*(e*62+f*22);gl=A*.6*smooth((e-.55)/.45)}
  else if(m==='twinkle'){const h=hash(i,j);gl=A*Math.pow(Math.max(0,Math.sin(TAU*(T*(1+(hash(j,i)*3|0))+h))),5)}
  // Strike: a front runs down the mark. It is dithered, not a line: each pixel's own Bayer rank
  // pushes it earlier or later, so the edge breaks up like the pattern does. Lit pixels swell a
  // little and fade behind the front (all gone by 2/3 of the loop); then a few pixels twinkle.
  else if(m==='strike'){const f=-.25+1.5*smooth(clamp((T-.06)/.28)),l=along(x,y)+(bayer(i,j)-.5)*.16,b=f-l;
    const g=(b<0?0:Math.exp(-b/.1))*(1-smooth((T-.36)/.3)),h=hash(i,j);gl=A*Math.max(g,.7*Math.pow(Math.max(0,Math.sin(TAU*(2*T+h))),40));sz=1+.3*A*g*g*smooth(b/.02)}
  // Resolve: pixels arrive in Bayer order, top first (rank r), hold, then leave last-in-first-out.
  else if(m==='resolve'){const r=.6*bayer(i,j)+.4*along(x,y),w=.05,inn=clamp((T/.42*(1+w)-r)/w),out=clamp(((1-(T-.78)/.2)*(1+w)-r)/w);
    pr=Math.min(inn,T<.78?1:clamp(out));gl=A*(1-clamp((T/.42*(1+w)-r)/.18));sz=1+.25*A*(1-inn)*inn*4}
  else if(m==='assemble'){const dir=y<500?1:-1,k=Math.abs(y-500)/500,h=hash(i,j);const a=outExpo(clamp((T-.02-k*.14-h*.1)/.42)),b=inCubic(clamp((T-.78-(1-k)*.06-h*.04)/.12));
    dx=dir*((1-a)*720-b*720)*(.4+.6*A);pr=Math.min(1,a*1.15)*(1-b);gl=A*(1-a)*.9+b*A}
}
/* ---------- the seven systems ---------- */
const R=(x,y,w,h,r,a=0)=>({t:'r',x,y,w,h,r,a}),C=(x,y,r,a=0)=>({t:'c',x,y,r,a});
function runs(y,fn=sdf){const o=[];let pv=fn(-200,y),st=pv<0?-200:null;for(let x=-196;x<=1200;x+=4){const v=fn(x,y);if((v<0)!==(pv<0)){const e=x-4*v/(v-pv);if(v<0)st=e;else if(st!==null){o.push([st,e]);st=null}}pv=v}return o}
const SYS={
lines(s,out){ // scanlines of the S; the top half streaks right, the bottom half left
  const n=Math.round(s.rows),p=(s.h+s.wt)*1.02/n,y0=500-p*(n-1)/2;
  for(let k=0;k<n;k++){const y=y0+k*p,dir=k<(n-1)/2?1:-1,kk=Math.min(k,n-1-k),rr=runs(y);if(!rr.length)continue;
    rr.forEach((r,ri)=>{let[a,b]=r;if(b-a<p*.3)return;const mid=(a+b)/2,tn=tone(mid,y);move(mid,y,k,0);if(pr<.02)return;
      const base=p*s.fill*tn,hh=Math.min(p*.98,base*(1+gl*.5)),rad=hh/2*s.rnd,g=gl,D=dx,st=s.mo==='assemble'?1+(1-pr)*1.4:1;
      const last=dir>0?ri===rr.length-1:ri===0,put=(x,w,yy,h,rd)=>{w*=st;if(w>1)out.push(R(x+D,yy,w,h*Math.min(1,pr*1.4),Math.min(rd,w/2),g))};
      const gap=p*(1-s.fill)+4;
      if(last){ // chips break off the leading end, then a thin tail carries on
        let c=Math.round(s.chips*(.35+hash(kk,3)*.9)),len=hh*(.95+hash(kk,9)*.8);
        while(c-->0&&b-a>len*2.1+gap){if(dir>0){put(b-len,len,y-hh/2,hh,rad);b-=len+gap}else{put(a,len,y-hh/2,hh,rad);a+=len+gap}len*=1.35}
        const tl=s.tail*(.25+.75*hash(kk,5))*(1+g*.9);
        if(tl>6&&s.chips<.5){const th=hh*s.thin;put(dir>0?b-rad-2:a-tl,tl+rad+2,dir>0?y-hh/2:y+hh/2-th,th,th/2)}}
      put(a,b-a,y-hh/2,hh,rad)})}
},
weave(s,out){ // checkerboard that melts together at the corners, solid where the tone is high
  const ch=s.cell,cw=ch*s.asp,nx=Math.ceil(620/cw),ny=Math.ceil(620/ch),W=2*nx+1,st=new Float32Array(W*(2*ny+1)),ac=new Float32Array(st.length),sh=new Float32Array(2*ny+1);
  const id=(i,j)=>i<-nx||i>nx||j<-ny||j>ny?-1:(j+ny)*W+i+nx,on=(i,j)=>{const q=id(i,j);return q>=0&&st[q]>=.999};
  for(let j=-ny;j<=ny;j++){const y=500+j*ch;for(let i=-nx;i<=nx;i++){const x=500+i*cw,d=sdf(x,y),q=id(i,j),ck=((i+j)&1)===0;if(d>s.sp+2)continue;move(x,y,i,j);sh[j+ny]=s.mo==='drift'?Math.round(dx/(2*cw))*2*cw:0;
      const tn=tone(x,y)+gl*.75;let v=0;if(d<0)v=tn>1-s.solid?1:ck?clamp(.35+tn*1.15):0;else if(ck)v=clamp(.62*(1-d/(s.sp+1)),.2,.62)*(hash(i+50,j+50)<.8?1:0);
      ac[q]=gl;st[q]=pr<.98?Math.min(v,pr*.98):v}}
  const r=Math.min(cw,ch)/2*s.rnd;
  for(let j=-ny;j<=ny;j++)for(let i=-nx;i<=nx;i++){const q=id(i,j),v=st[q],x=500+i*cw+sh[j+ny],y=500+j*ch,x0=x-cw/2,y0=y-ch/2;
    const L=on(i-1,j),Rt=on(i+1,j),U=on(i,j-1),D=on(i,j+1);
    if(v>=.999){const c=[!(L||U||on(i-1,j-1)),!(Rt||U||on(i+1,j-1)),!(Rt||D||on(i+1,j+1)),!(L||D||on(i-1,j+1))].map(k=>k?r:0);out.push(R(x0-.25,y0-.25,cw+.5,ch+.5,c,ac[q]))}
    else{if(v>.06){let X=x;if(s.mo==='assemble'){move(x,y,i,j);X+=dx}out.push(R(X-cw*v/2,y-ch*v/2,cw*v,ch*v,Math.min(r,ch*v/2),ac[q]))}
      if(r>1){const f=(a,b,X,Y,sx,sy)=>{if(a&&b)out.push({t:'f',x:X,y:Y,r:r*.9,sx,sy,a:ac[q]})};f(L,U,x0,y0,1,1);f(Rt,U,x0+cw,y0,-1,1);f(Rt,D,x0+cw,y0+ch,-1,-1);f(L,D,x0,y0+ch,1,-1)}}}
},
dots(s,out){ // halftone: the size of each dot is the tone
  const p=s.cell,py=s.hex?p*.866:p,n=Math.ceil(640/p),m=Math.ceil(640/py);
  for(let j=-m;j<=m;j++)for(let i=-n;i<=n;i++){const x=500+(i+(s.hex&&(j&1)?.5:0))*p,y=500+j*py,d=sdf(x,y);if(d>s.sp)continue;move(x,y,i,j);if(pr<.03)continue;
    let v=d<0?tone(x,y)*lerp(1,clamp(-d/(s.wt*.5)),s.edge):.24*(1-d/(s.sp+1));v=clamp(v+gl*.55*(d<0?1:.4),0,1);
    if(s.lv>=2){const L=Math.round(s.lv);v=Math.ceil(v*L-.02)/L}v=Math.max(v,d<0?.16:0)*pr;const r=p*.5*s.fill*v;if(r<.7)continue;
    out.push(s.sq?R(x-r+dx,y-r,2*r,2*r,r*s.rnd,gl):C(x+dx,y,r,gl))}
},
dither(s,out){ // ordered (Bayer 8x8) dither inside a pixel-clean silhouette
  // The shape comes first: a cell is in the S when its centre is. Cells within `keep` steps of an
  // outside cell are the solid edge, drawn whole. Inside it the tone is the mass of each cell,
  // split between how many pixels (density) and how big they are: area = v^mix, density = v^(1-mix),
  // so area x density is always v.
  if(s.fx&&s.form==='pixels'){ // the Figma pixels exactly, each one still free to move
    PIX.rows.forEach((r,j)=>{for(let i=0;i<r.length;i++){if(r[i]!=='#')continue;const[x,y,k]=pixPlace(PIX.x+PIX.p*i+PIX.s/2,PIX.y+PIX.p*j+PIX.s/2,s);move(x,y,i,j);if(pr<.03)continue;
      const q=PIX.p*k*s.fill*Math.min(pr*sz,pr>.99?sz:1);if(q>=.5)out.push(R(x-q/2+dx,y-q/2,q,q,q/2*s.rnd,gl))}});
    // A passing pulse also fills the empty cells, the way it raises the density of a generated dither:
    // an empty cell switches on when its local density (on cells in the 5x5 around it; 0.15 just outside
    // the shape) plus 0.6 x pulse passes its Bayer threshold. At rest nothing is added.
    if(S_.am>0&&S_.mo!=='resolve'&&S_.mo!=='errshort'){const D=pixDensity();for(let j=-2;j<PIX.rows.length+2;j++)for(let i=-2;i<PIX.rows[0].length+2;i++){if(PIX.rows[j]?.[i]==='#')continue;const v=D(i,j);if(v<0||S_.ins&&!pixField().has(i,j))continue; // Stay inside: only cells within B's outline
      const[x,y,k]=pixPlace(PIX.x+PIX.p*i+PIX.s/2,PIX.y+PIX.p*j+PIX.s/2,s);move(x,y,i,j);if(gl<.01||pr<.03||v+gl*.6<=bayer(i,j))continue;
      const q=PIX.p*k*s.fill*pr*sz;out.push(R(x-q/2+dx,y-q/2,q,q,q/2*s.rnd,gl))}}
    return}
  const p=s.cell,n=Math.ceil(620/p),b=p*s.fill,W=2*n+1,K=Math.round(s.keep||0),mix=s.mix||0,D=new Float32Array(W*W);
  for(let j=-n;j<=n;j++)for(let i=-n;i<=n;i++)D[(j+n)*W+i+n]=sdf(500+i*p,500+j*p);
  const inside=(i,j)=>i>=-n&&i<=n&&j>=-n&&j<=n&&D[(j+n)*W+i+n]<0;
  const onEdge=(i,j)=>{for(let a=-K;a<=K;a++)for(let c=-K+Math.abs(a);c<=K-Math.abs(a);c++)if(!inside(i+a,j+c))return true;return false};
  for(let j=-n;j<=n;j++)for(let i=-n;i<=n;i++){const x=500+i*p,y=500+j*p,d=D[(j+n)*W+i+n];if(d>s.sp)continue;move(x,y,i,j);if(pr<.03)continue;
    const px=(q,g)=>{q*=pr*sz;if(q>=1.2)out.push(R(x-q/2+dx,y-q/2,q,q,q/2*s.rnd,g))};
    if(K&&d<0&&onEdge(i,j)){px(b,gl);continue}
    let v=clamp((d<0?tone(x,y)*lerp(1,clamp(-d/(s.wt*.5)+.15),s.edge):.3*(1-d/(s.sp+1)))+gl*.6);if(v<=0)continue;
    const A=v**mix;v=v**(1-mix);
    // Even steps: snap the density to 1, 1/2, 1/4... Only these make a Bayer matrix draw a perfectly
    // regular lattice, and each level holds the one below it, so bands nest. The tone is spaced
    // exponentially first (density 2^-x, x linear), so every step gets a band of the same width.
    if(s.ev>=1){const e=Math.max(0,Math.round((1-v)*(Math.round(s.ev)+.5)));v=e>Math.round(s.ev)?0:2**-e}
    if(v>lerp(bayer(i,j),hash(i+99,j+99),s.grain))px(b*Math.sqrt(A),gl)}
},
strands(s,out){ // parallel offsets of the spine, staggered so each end is swept
  const n=Math.round(s.rows),P=M<1?F.pts.map((p,i)=>[lerp(BOLTSPINE[i][0],p[0],M),lerp(BOLTSPINE[i][1],p[1],M)]):F.pts,N=P.length,pitch=s.wt/Math.max(1,n-1);
  for(let k=0;k<n;k++){const f=n>1?k/(n-1):.5,v0=(f-.5)*s.wt*lerp(.62,1,M),sw=pitch*lerp(.62,1,M)*s.fill*lerp(1,1-s.thin,s.fd>0?f:Math.abs(2*f-1));let a=s.stag*f*.34,b=1-s.stag*(1-f)*.34,off=0,al=1;
    if(s.mo==='assemble'){const e=outExpo(clamp((T-.02-f*.16)/.5)),x=inCubic(clamp((T-.76-f*.08)/.15));const a0=a,b0=b;b=lerp(a0,b0,e);a=lerp(a0,b0,x);if(b-a<.004)continue}
    const pts=[];for(let i=0;i<N;i++){const p=P[Math.max(0,i-1)],q=P[Math.min(N-1,i+1)],tx=q[0]-p[0],ty=q[1]-p[1],l=Math.hypot(tx,ty)||1,u=i/(N-1);let v=v0*swell(u,s);
      if(s.mo==='drift')v+=s.am*pitch*1.3*Math.sin(TAU*(T+f*.7+u*1.2));
      const X=P[i][0]-ty/l*v,Y=P[i][1]+tx/l*v;let ok=true,lim=(Math.abs(v)-3)**2;if(Math.abs(v)>4)for(let m=0;m<N;m+=2){const ex=P[m][0]-X,ey=P[m][1]-Y;if(ex*ex+ey*ey<lim){ok=false;break}}
      if(ok)pts.push([X,Y,u])}
    const cut=(a,b,g)=>{if(b-a<.006)return;const o=[];for(let i=1;i<pts.length;i++){const p=pts[i-1],q=pts[i];if(q[2]<a||p[2]>b)continue;const f0=clamp((a-p[2])/(q[2]-p[2])),f1=clamp((b-p[2])/(q[2]-p[2]));if(!o.length)o.push([lerp(p[0],q[0],f0),lerp(p[1],q[1],f0)]);o.push([lerp(p[0],q[0],f1),lerp(p[1],q[1],f1)])}if(o.length>1)out.push({t:'s',pts:o,w:sw,cap:s.rnd>.5,a:g})};
    if(['current','scan','twinkle'].includes(s.mo)){ // a lit dash runs down each strand with a gap either side
      const lag=s.mo==='current'?f*.12:s.mo==='scan'?0:hash(k,2),len=.16*s.am+.02,gp=sw*.9/P.len0+.012,h=-.25+1.5*((T+lag)%1);cut(a,Math.min(b,h-len-gp),0);cut(Math.max(a,h-len),Math.min(b,h),1);cut(Math.max(a,h+gp),b,0)}
    else cut(a,b,0)}
},
signal(s,out){ // full-width lines that step up and thicken where they cross the S
  const n=Math.round(s.rows),Rr=s.frame/2,p=2*Rr/n;
  for(let k=0;k<n;k++){const y=500-Rr+p*(k+.5),hw=s.round?Math.sqrt(Math.max(0,Rr*Rr-(y-500)**2)):Rr,lo=500-hw,hi=500+hw;if(hw<p*.4)continue;
    move(500,y,k,0);if(pr<.02)continue;const D=dx*.7,P=pr,t1=Math.max(1.5,p*s.thin),put=(a,b,yy,h,g)=>{a=Math.max(a,lo);b=Math.min(b,hi);if(b-a>1)out.push(R(500+(a-500)*P,yy,(b-a)*P,h,Math.min(h/2*s.rnd,(b-a)/2),g))};
    let x=lo;for(const[a0,b0]of runs(y)){const a=a0+D,b=b0+D;if(b-a<p*.35||b<lo||a>hi)continue;move((a0+b0)/2,y,k,1);const t2=Math.max(t1,Math.min(p*.96,p*s.fill*tone((a+b)/2,y)*(1+gl*.45))),up=s.lift*(t1+t2)/2*.98;put(x,a+(s.rnd?t1/2:0),y-t1/2,t1,0);put(a,b,y-t2/2-up,t2,gl);x=b-(s.rnd?t1/2:0)}
    put(x,hi,y-t1/2,t1,0)}
},
disc(s,out){ // a disc cut in two by the S: one side solid, the other ruled
  const Rr=s.frame/2,fl=s.flip?-1:1,dR=(x,y)=>Math.hypot(x-500,y-500)-Rr;
  const G=new Float32Array(GN*GN);for(let j=0,q=0;j<GN;j++)for(let i=0;i<GN;i++,q++){const x=i*GS,y=j*GS;let d=F.sd[q];if(M<1)d=lerp(B.sd[q],d,M);G[q]=F.V[q]*fl>0?Math.max(dR(x,y),-d):Math.max(8,Math.abs(d))}
  let g=0;if(s.mo==='assemble')move(500,500,0,0);const P=pr;const loops=contour(G);if(loops.length&&P>.02)out.push({t:'p',loops:P<1?loops.map(l=>l.map(([x,y])=>[500+(x-500)*P,500+(y-500)*P])):loops,a:0});
  const n=Math.round(s.rows),p=2*Rr/n;
  for(let k=0;k<n;k++){const y=500-Rr+p*(k+.5);const fn=(x,y)=>{const d=dR(x,y);if(d>0)return d;const z=sdf(x,y);return vat(x,y)*fl<0?Math.max(d,-z):Math.max(8,Math.abs(z))};
    for(const[a,b]of runs(y,fn)){if(b-a<p*.25)continue;const mid=(a+b)/2;move(mid,y,k,0);if(pr<.02)continue;const h=Math.min(p*.94,p*s.fill*tone(mid,y)*(1+gl*.6)),w=(b-a)*pr;out.push(R(mid-w/2+(s.mo==='assemble'?dx:0),y-h/2,w,h,Math.min(h/2*s.rnd,w/2),gl))}}
}};
const BAY=(()=>{let m=[[0]];for(let k=0;k<3;k++){const n=m.length,o=[];for(let y=0;y<2*n;y++){o.push([]);for(let x=0;x<2*n;x++)o[y][x]=4*m[y%n][x%n]+[[0,2],[3,1]][y/n|0][x/n|0]}m=o}return m.map(r=>r.map(v=>(v+.5)/64))})();
const bayer=(i,j)=>BAY[((j%8)+8)%8][((i%8)+8)%8];
function contour(G){ // marching squares, joined into closed loops
  const nx=new Map(),ek=(q,v)=>q*2+v;const pt=new Map();
  const H=q=>{const k=ek(q,0);if(!pt.has(k)){const i=q%GN,j=q/GN|0,f=G[q]/(G[q]-G[q+1]);pt.set(k,[(i+f)*GS,j*GS])}return k},Vv=q=>{const k=ek(q,1);if(!pt.has(k)){const i=q%GN,j=q/GN|0,f=G[q]/(G[q]-G[q+GN]);pt.set(k,[i*GS,(j+f)*GS])}return k};
  for(let j=0;j<GN-1;j++)for(let i=0;i<GN-1;i++){const q=j*GN+i,c=(G[q]<0)|(G[q+1]<0)<<1|(G[q+GN+1]<0)<<2|(G[q+GN]<0)<<3;if(!c||c===15)continue;const t=()=>H(q),r=()=>Vv(q+1),b=()=>H(q+GN),l=()=>Vv(q),e=(a,z)=>nx.set(a(),z());
    ({1:()=>e(t,l),2:()=>e(r,t),3:()=>e(r,l),4:()=>e(b,r),5:()=>{e(t,l);e(b,r)},6:()=>e(b,t),7:()=>e(b,l),8:()=>e(l,b),9:()=>e(t,b),10:()=>{e(r,t);e(l,b)},11:()=>e(r,b),12:()=>e(l,r),13:()=>e(t,r),14:()=>e(l,t)})[c]()}
  const L=[];while(nx.size){let k=nx.keys().next().value;const o=[];while(nx.has(k)){o.push(pt.get(k));const z=nx.get(k);nx.delete(k);k=z}if(o.length>6)L.push(o)}return L}

// Draw settings s at phase t (null = the resting mark) and return its primitives.
function mark(s,t=null){
  S_=t===null?{...s,mo:'still'}:s;T=t||0;F=field(s);M=1;
  if(S_.mo==='morph'){B=boltF||(boltF=field(BOLTG));M=T<.12?0:T<.42?smooth((T-.12)/.3):T<.8?1:1-smooth((T-.8)/.2)}
  if(S_.mo==='still')S_={...S_,am:0};
  const an=s.sys==='strands'||s.sys==='disc'?0:(s.an||0)*Math.PI/180;ca=Math.cos(an);sa=Math.sin(an);F.pts.len0=F.pts.len||1600;
  const out=[];SYS[s.sys](S_,out);out.an=an;
  if(S_.mo==='morph'){const g=s.am*4*M*(1-M);for(const p of out)p.a=Math.max(p.a,g)}
  return out}

/* ---------- output ---------- */
const hex=c=>[1,3,5].map(i=>parseInt(c.slice(i,i+2),16));
const mix=(a,b,t)=>{a=hex(a);b=hex(b);return'#'+a.map((v,i)=>Math.round(lerp(v,b[i],t)).toString(16).padStart(2,'0')).join('')};
const STEPS=6,bucket=p=>Math.round(clamp(p.a*1.3)*STEPS);
function paint(ctx,size,prims,ink,accent,scale=1,base=null){
  const k=size/1000*scale;ctx.save();ctx.translate(size/2,size/2);ctx.scale(k,k);ctx.rotate(prims.an);ctx.translate(-500,-500);
  const G=[];for(const p of prims)(G[bucket(p)]||=[]).push(p);
  G.forEach((L,b)=>{ctx.fillStyle=ctx.strokeStyle=b===0&&base?base:mix(ink,accent,b/STEPS);ctx.beginPath();let any=false;
    for(const p of L){any=true;if(p.t==='r')ctx.roundRect(p.x,p.y,p.w,p.h,p.r);else if(p.t==='c'){ctx.moveTo(p.x+p.r,p.y);ctx.arc(p.x,p.y,p.r,0,TAU)}
      else if(p.t==='f'){const{x,y,r,sx,sy}=p;ctx.moveTo(x-sx*.3,y-sy*.3);ctx.lineTo(x+sx*r,y-sy*.3);ctx.lineTo(x+sx*r,y);ctx.quadraticCurveTo(x+sx*r*.12,y+sy*r*.12,x,y+sy*r);ctx.lineTo(x-sx*.3,y+sy*r);ctx.closePath()}
      else if(p.t==='p')for(const l of p.loops){l.forEach((q,i)=>i?ctx.lineTo(q[0],q[1]):ctx.moveTo(q[0],q[1]));ctx.closePath()}}
    if(any)ctx.fill();
    for(const p of L)if(p.t==='s'){ctx.lineWidth=p.w;ctx.lineCap=p.cap?'round':'butt';ctx.lineJoin='round';ctx.beginPath();p.pts.forEach((q,i)=>i?ctx.lineTo(q[0],q[1]):ctx.moveTo(q[0],q[1]));ctx.stroke()}});
  ctx.restore()}
const n1=v=>+v.toFixed(1);
function svg(prims,ink,accent,base=null){
  const G=[];for(const p of prims)(G[bucket(p)]||=[]).push(p);
  const el=p=>{if(p.t==='c')return`<circle cx="${n1(p.x)}" cy="${n1(p.y)}" r="${n1(p.r)}"/>`;
    if(p.t==='r'){if(!Array.isArray(p.r))return`<rect x="${n1(p.x)}" y="${n1(p.y)}" width="${n1(p.w)}" height="${n1(p.h)}"${p.r>.05?` rx="${n1(p.r)}"`:''}/>`;
      const[a,b,c,d]=p.r,x=p.x,y=p.y,X=x+p.w,Y=y+p.h,A=(r,ex,ey)=>r?`A${n1(r)} ${n1(r)} 0 0 1 ${n1(ex)} ${n1(ey)}`:'';return`<path d="M${n1(x+a)} ${n1(y)}H${n1(X-b)}${A(b,X,y+b)}V${n1(Y-c)}${A(c,X-c,Y)}H${n1(x+d)}${A(d,x,Y-d)}V${n1(y+a)}${A(a,x+a,y)}Z"/>`}
    if(p.t==='f'){const{x,y,r,sx,sy}=p;return`<path d="M${n1(x-sx*.3)} ${n1(y-sy*.3)}L${n1(x+sx*r)} ${n1(y-sy*.3)}V${n1(y)}Q${n1(x+sx*r*.12)} ${n1(y+sy*r*.12)} ${n1(x)} ${n1(y+sy*r)}H${n1(x-sx*.3)}Z"/>`}
    if(p.t==='p')return`<path d="${p.loops.map(l=>'M'+l.map(q=>n1(q[0])+' '+n1(q[1])).join('L')+'Z').join('')}"/>`;
    return`<path d="M${p.pts.map(q=>n1(q[0])+' '+n1(q[1])).join('L')}" fill="none" stroke="${mix(ink,accent,bucket(p)/STEPS)}" stroke-width="${n1(p.w)}" stroke-linejoin="round"${p.cap?' stroke-linecap="round"':''}/>`};
  const rot=prims.an?` transform="rotate(${n1(prims.an*180/Math.PI)} 500 500)"`:'';
  return`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000"${''}>\n<g${rot}>\n${G.map((L,b)=>`<g fill="${b===0&&base?base:mix(ink,accent,b/STEPS)}">\n${L.map(el).join('\n')}\n</g>`).filter(Boolean).join('\n')}\n</g>\n</svg>\n`}

/* ---------- glow (round 10's app icon) ---------- */
// Two blurred copies of whatever is drawn this frame, under the sharp squares, so the glow follows
// the animation. Blurs are 57.4 and 17.9 for B 600 tall and scale with B's height (d.h, frame units).
// far/near null: the glow takes the squares' own colours (white look). Gold has fixed glow colours,
// B's squares in the round 07 gradient, and pulses toward a pale gold, since yellow on yellow is lost.
const GLOWS={white:{far:null,near:null,af:.55,an:.7},
  gold:{ink:'#FFD700',grad:1,far:'#FFB000',near:'#FFD000',af:1,an:.8,pulse:'#FFF6D2'}};
const glowBox=d=>{const x=500-d.w/2,y=500-d.h/2;return[x,y,x+.769*d.w,y+1.154*d.h]};
let glowOff=null;
function paintGlow(ctx,size,prims,ink,accent,scale,look,d){const L=GLOWS[look];if(!L)return paint(ctx,size,prims,ink,accent,scale);
  ink=L.ink||ink;const pulse=L.pulse||accent,Q=4,q=Math.ceil(size/Q),k=size/1000*scale; // glow drawn at a quarter size: it is blurred anyway
  const o=glowOff||(glowOff=document.createElement('canvas'));if(o.width!==q)o.width=o.height=q;const g=o.getContext('2d');
  const layer=(col,sd,a)=>{g.clearRect(0,0,q,q);paint(g,q,prims,col,pulse,scale);ctx.save();ctx.globalAlpha=a;ctx.filter=`blur(${(sd*d.h/600*k).toFixed(2)}px)`;ctx.imageSmoothingQuality='high';ctx.drawImage(o,0,0,size,size);ctx.restore()};
  layer(L.far||ink,57.4,L.af);layer(L.near||ink,17.9,L.an);
  let base=null;if(L.grad){const[x0,y0,x1,y1]=glowBox(d);base=ctx.createLinearGradient(x0,y0,x1,y1);base.addColorStop(0,'#FFEF75');base.addColorStop(.5725,'#FFD700');base.addColorStop(1,'#FFC500')}
  paint(ctx,size,prims,ink,pulse,scale,base)}
function svgGlow(prims,ink,accent,look,d){const L=GLOWS[look];if(!L)return svg(prims,ink,accent);
  ink=L.ink||ink;const pulse=L.pulse||accent,inner=(c,base)=>svg(prims,c,pulse,base).split("\n").slice(1,-2).join('\n');
  const f=(id,sd)=>`<filter id="${id}" x="-100%" y="-60%" width="300%" height="220%" color-interpolation-filters="sRGB"><feGaussianBlur stdDeviation="${n1(sd*d.h/600)}"/></filter>`;
  const[x0,y0,x1,y1]=glowBox(d),grad=L.grad?`<linearGradient id="boltFill" x1="${n1(x0)}" y1="${n1(y0)}" x2="${n1(x1)}" y2="${n1(y1)}" gradientUnits="userSpaceOnUse"><stop stop-color="#FFEF75"/><stop offset="0.5725" stop-color="#FFD700"/><stop offset="1" stop-color="#FFC500"/></linearGradient>`:'';
  return`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000">\n<defs>${f('far',57.4)}${f('near',17.9)}${grad}</defs>\n<g filter="url(#far)" opacity="${L.af}">\n${inner(L.far||ink)}\n</g>\n<g filter="url(#near)" opacity="${L.an}">\n${inner(L.near||ink)}\n</g>\n${inner(ink,L.grad?'url(#boltFill)':null)}\n</svg>\n`}
