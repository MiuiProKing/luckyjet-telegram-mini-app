import chromium from "@sparticuz/chromium";
import puppeteer from "puppeteer-core";
const GAME="https://one-vv1907.com/ru/casino/play/v_1wingames:luckyjet";
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let active=false;
const num=s=>{if(!/^\s*[xX×]?\s*\d+(?:[.,]\d+)?\s*[xX×]?\s*$/.test(s||""))return null;let v=Number(s.replace(/[xX×\s]/g,"").replace(",","."));return Number.isFinite(v)&&v>=1?v:null;};
export async function GET(request){
 if(active)return Response.json({error:"Занят другим тестом. Повторите позже."},{status:429});
 active=true;const enc=new TextEncoder();let browser=null,aborted=false,step='chromium';
 const stop=()=>{aborted=true; browser?.close().catch(()=>{});};request.signal.addEventListener("abort",stop,{once:true});
 const stream=new ReadableStream({start(controller){
 const send=o=>{if(!aborted)try{controller.enqueue(enc.encode("data: "+JSON.stringify(o)+"\n\n"));}catch{aborted=true;}};
 (async()=>{
 try{
 send({status:"CONNECTING"});
 browser=await puppeteer.launch({args:chromium.args,executablePath:await chromium.executablePath(),headless:"shell",defaultViewport:{width:1365,height:900}});
 if(aborted)return;
 step='new-page';const page=await browser.newPage();
 step='navigation';await page.goto(GAME,{waitUntil:"domcontentloaded",timeout:15000});
 step='demo';const limit=Date.now()+18000;let frame=null,clicked=false;
 while(!aborted&&Date.now()<limit){
 frame=page.frames().find(f=>{try{let u=new URL(f.url());return u.hostname==="1play.gamedev-tech.cc"&&u.pathname.startsWith("/lucky2/vgs/");}catch{return false;}});
 if(frame&&clicked)break;
 if(!clicked){
  try{
   clicked=await page.evaluate(()=>{const buttons=[...document.querySelectorAll("button")];const b=buttons.find(e=>(e.innerText||e.textContent||"").trim()==="Демо-режим"&&e.getBoundingClientRect().width>0);if(b){b.click();return true;}const sw=document.querySelector('input[type="checkbox"]:checked');return Boolean(sw&&document.body.innerText.includes("Демо-режим"));});
  }catch(err){if(page.isClosed())throw err;/* document can navigate during the demo launch; retry only the visible control */ }
 }
 await sleep(350);
 }
 if(!frame){send({status:"ERROR",message:"Публичное демо не открылось на сервере. Нет данных."});return;}
 if(!clicked){send({status:"ERROR",message:"Демо-режим не подтверждён."});return;}
 step='observe';const deadline=Date.now()+(String(request.url).includes('test=1')?25000:120000);const history=new Map();
 while(!aborted&&Date.now()<deadline){
 const raw=await frame.evaluate(()=>{const stage=document.querySelector("[data-stage]");return {stage:stage?.getAttribute("data-stage"),x:stage?.querySelector("[data-length]")?.textContent?.trim(),chips:[...document.querySelectorAll("[data-history-chip]")].map(e=>({id:e.getAttribute("data-round-id"),x:e.textContent.trim()}))};});
 const phase=({betting:"WAIT",flying:"FLIGHT",ending:"CRASH"})[raw.stage];
 const now=new Date().toISOString();const id=raw.chips.find(c=>c.x==="?")?.id||null;
 for(const c of [...raw.chips].reverse()){const x=num(c.x);if(x!==null&&/^[\w-]{1,100}$/.test(c.id||"")&&!history.has(c.id))history.set(c.id,{id:c.id,x,observed_at:now});}
 if(phase)send({status:phase,x:num(raw.x),round_id:id,observed_at:now,history:[...history.values()].reverse().slice(0,100),source:"1win DEMO"});
 else send({status:"WAIT_SOURCE",message:"Ожидаем данные интерфейса"});
 await sleep(400);
 }
 }catch(e){console.error("Live test failed",step,e?.name||"Error");send({status:"ERROR",message:"Нет данных: "+step+" ("+(e?.name||"Error")+")"});}
 finally{try{await browser?.close()}catch{} active=false;send({status:"DONE"});try{controller.close()}catch{}}
 })();
 },cancel(){stop();}});
 return new Response(stream,{headers:{"Content-Type":"text/event-stream; charset=utf-8","Cache-Control":"no-store","X-Accel-Buffering":"no"}});
}