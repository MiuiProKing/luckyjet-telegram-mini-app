// Decorative fire only. No network, forecasts or game data.
export function mountFire(canvas,cards){
 const ctx=canvas.getContext('2d',{alpha:true});
 if(!ctx)return {stop(){},resize(){}};
 const motion=matchMedia('(prefers-reduced-motion: reduce)');
 let w=0,h=0,dpr=1,boxes=[],geometry=null,running=true,frame=0,last=0,started=performance.now();
 const sprites=[0,1,2].map(variant=>{
  const c=document.createElement('canvas');c.width=48;c.height=96;const g=c.getContext('2d');
  const glow=g.createRadialGradient(24,81,1,24,72,30);glow.addColorStop(0,'#ff9c19cc');glow.addColorStop(1,'#ff3d0000');g.fillStyle=glow;g.fillRect(0,35,48,61);
  const fire=g.createLinearGradient(0,96,0,0);fire.addColorStop(0,'#fff8bb');fire.addColorStop(.18,'#ffd457');fire.addColorStop(.48,'#ff981f');fire.addColorStop(.76,'#ff4005b0');fire.addColorStop(1,'#ef180000');g.fillStyle=fire;
  const lean=(variant-1)*8;g.beginPath();g.moveTo(24,96);g.bezierCurveTo(-1,94,9,70,16,55);g.bezierCurveTo(24,34,11+lean,27,25+lean,0);g.bezierCurveTo(22+lean,32,43,42,33,64);g.bezierCurveTo(47,81,41,96,24,96);g.fill();
  const core=g.createLinearGradient(0,96,0,45);core.addColorStop(0,'#ffffe9');core.addColorStop(.45,'#ffe77dc9');core.addColorStop(1,'#ffdf4100');g.fillStyle=core;g.beginPath();g.moveTo(16,96);g.quadraticCurveTo(14,80,26,53);g.quadraticCurveTo(36,83,32,96);g.fill();return c;
 });
 function measure(){
  const r=canvas.getBoundingClientRect();w=r.width;h=r.height;dpr=Math.min(devicePixelRatio||1,1.5);
  if(canvas.width!==Math.round(w*dpr)||canvas.height!==Math.round(h*dpr)){canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);ctx.setTransform(dpr,0,0,dpr,0,0);}
  boxes=[...cards.querySelectorAll('.premium-coef')].map(el=>{const b=el.getBoundingClientRect();return {x:b.left-r.left,y:b.top-r.top,w:b.width,h:b.height};});
  const radius=Math.min(w*.34,240),webgl=document.getElementById('vortex')?.dataset.sceneEngine==='original-webgl';
  geometry={cx:w/2,cy:h*(webgl?.38:w<=640?.48:.46),rx:radius*(webgl?1.47:1.5),ry:radius*(webgl?.93178:1)};
 }
 const resizeObserver=new ResizeObserver(measure);resizeObserver.observe(canvas);resizeObserver.observe(cards);
 const changes=new MutationObserver(()=>{measure();if(motion.matches)paint(0);});changes.observe(cards,{childList:true});
 function tongue(x,y,dx,dy,length,width,seed,t,opacity=.8){
  const sway=Math.sin(t*7.7+seed*1.31)*.17+Math.sin(t*13.1+seed)*.08;
  const flicker=.76+Math.sin(t*10.2+seed*2.13)*.13+Math.sin(t*19.6+seed*.77)*.1;
  ctx.save();ctx.translate(x,y);ctx.rotate(Math.atan2(dx,-dy)+sway);ctx.globalAlpha=opacity;ctx.drawImage(sprites[seed%3],-width/2,-length*flicker,width,length*flicker+2);ctx.restore();
 }
 function ring(t){
  const {cx,cy,rx,ry}=geometry;
  ctx.save();ctx.shadowColor='#ff4d08';ctx.shadowBlur=17;ctx.strokeStyle='#ff731b99';ctx.lineWidth=2.4;ctx.beginPath();ctx.ellipse(cx,cy,rx,ry,0,0,Math.PI*2);ctx.stroke();ctx.shadowBlur=5;ctx.strokeStyle='#ffd575aa';ctx.lineWidth=.8;ctx.stroke();ctx.restore();
  const count=w<420?68:92;
  for(let i=0;i<count;i++){
   const a=i/count*Math.PI*2+t*.055,dx=Math.cos(a),dy=Math.sin(a),ripple=Math.sin(t*4+i*1.7)*1.6;
   tongue(cx+dx*(rx+ripple),cy+dy*(ry+ripple),dx,dy-.22,(w<420?17:23)+9*(.5+.5*Math.sin(i*8.7)),7+(i%4)*1.2,i,t,.64);
   if(i%6===0){const life=(t*.32+i*.173)%1,drift=life*38;ctx.globalAlpha=(1-life)*.7;ctx.fillStyle=i%2?'#ffc35b':'#ff6f17';ctx.beginPath();ctx.arc(cx+dx*(rx+drift)+Math.sin(i+t)*3,cy+dy*(ry+drift)-life*18,life<.8?1:.6,0,Math.PI*2);ctx.fill();ctx.globalAlpha=1;}
  }
 }
 function card(b,index,t){
  ctx.save();ctx.shadowColor='#ff5106';ctx.shadowBlur=11;ctx.strokeStyle='#ff7728c0';ctx.lineWidth=1.5;ctx.beginPath();ctx.roundRect(b.x-1,b.y-1,b.w+2,b.h+2,10);ctx.stroke();ctx.restore();
  const count=Math.max(6,Math.floor(b.w/9));
  for(let j=0;j<=count;j++){const seed=index*37+j;const x=b.x+j/count*b.w;tongue(x,b.y-1,Math.sin(seed)*.2,-1,10+(j%3)*4,6+(j%2)*2,seed,t,.9);if(j%2===0)tongue(x,b.y+b.h+1,Math.sin(seed),.65,6+(j%3),5,seed+9,t,.55);}
  for(let side=0;side<2;side++)for(let j=0;j<4;j++)tongue(b.x+(side?b.w+1:-1),b.y+(j+.5)/4*b.h,side?1:-1,-.35,7+j%2*4,5,index*37+j+side*8,t,.7);
 }
 function paint(t){
  if(!w||!h)return;ctx.clearRect(0,0,w,h);ctx.globalCompositeOperation='lighter';ring(t);for(let i=0;i<boxes.length;i++)card(boxes[i],i,t);
  // Keep card interiors clear even if a flame curls inward.
  ctx.globalCompositeOperation='destination-out';ctx.globalAlpha=1;for(const b of boxes){ctx.beginPath();ctx.roundRect(b.x+1,b.y+1,b.w-2,b.h-2,8);ctx.fill();}ctx.globalCompositeOperation='source-over';
 }
 function draw(stamp){if(!running)return;frame=requestAnimationFrame(draw);if(document.hidden||stamp-last<1000/30)return;last=stamp;paint((stamp-started)/1000);}
 function changeMotion(){cancelAnimationFrame(frame);measure();if(motion.matches)paint(0);else{last=0;frame=requestAnimationFrame(draw);}}
 motion.addEventListener('change',changeMotion);measure();changeMotion();
 return {resize(){measure();if(motion.matches)paint(0);},stop(){if(!running)return;running=false;cancelAnimationFrame(frame);resizeObserver.disconnect();changes.disconnect();motion.removeEventListener('change',changeMotion);}};
}
