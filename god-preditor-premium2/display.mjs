import {CONFIG} from './connection.mjs';
export const LABELS={pending:'ОЖИДАНИЕ',hit:'ЗАШЛО',miss:'НЕ ЗАШЛО',unknown:'НЕТ ДАННЫХ'};
export const escapeHtml=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const stamp=value=>typeof value==='number'?value:Date.parse(value??'');
export const coefficient=value=>Number(value).toLocaleString('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2});
export const clock=value=>Number.isFinite(stamp(value))?new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Kyiv',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).format(stamp(value)):'—';
export const date=value=>Number.isFinite(stamp(value))?new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Kyiv',day:'2-digit',month:'2-digit',year:'numeric'}).format(stamp(value)):'—';
export const color=value=>Number(value)<2?'blue':Number(value)<10?'purple':'gold';
const finite=value=>typeof value!=='boolean'&&value!=null&&Number.isFinite(Number(value));
export function normalizeSignal(raw){
 if(!raw||typeof raw!=='object'||!(/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i).test(String(raw.id??''))||!Object.hasOwn(LABELS,raw.status)||!finite(raw.target)||Number(raw.target)!==2)return null;
 const issued=stamp(raw.created_at),start=stamp(raw.start_at),end=stamp(raw.end_at);
 if(!Number.isFinite(issued)||!Number.isFinite(start)||!Number.isFinite(end)||start<=issued||![40000,60000].includes(end-start))return null;
 return {id:String(raw.id),target:2,createdAt:issued,startAt:start,endAt:end,status:raw.status,actual:finite(raw.actual)?Number(raw.actual):null,observedCount:Number.isInteger(Number(raw.observed_count))?Number(raw.observed_count):0};
}
export const identity=signal=>JSON.stringify([signal.id,signal.target,signal.createdAt,signal.startAt,signal.endAt]);
export function normalizeRounds(rows,asOf=Date.now()){
 const seen=new Set();return (Array.isArray(rows)?rows:[]).filter(r=>{if(!r?.id||seen.has(String(r.id))||!finite(r.coefficient)||Number(r.coefficient)<1||r.completed===false||r.estimated===true||!Number.isFinite(stamp(r.round_timestamp))||stamp(r.round_timestamp)>asOf)return false;seen.add(String(r.id));return true;}).map(r=>({id:String(r.id),coefficient:Number(r.coefficient),round_timestamp:r.round_timestamp,feed_order:Number(r.feed_order??0)})).sort((a,b)=>b.feed_order-a.feed_order||stamp(b.round_timestamp)-stamp(a.round_timestamp));
}
export class DisplayClient{
 constructor(fetchImpl=(...args)=>fetch(...args)){this.fetch=fetchImpl;this.controller=null;}
 async snapshot(){
  this.stop();const controller=this.controller=new AbortController(),timer=setTimeout(()=>controller.abort(),15000);
  try{const r=await this.fetch(CONFIG.SUPABASE_URL+'/rest/v1/rpc/'+CONFIG.DISPLAY_RPC,{method:'POST',headers:{apikey:CONFIG.SUPABASE_KEY,'Content-Type':'application/json'},body:'{}',signal:controller.signal,cache:'no-store'});if(!r.ok)throw Error('Источник временно недоступен');const raw=await r.json();if(raw?.version!=='premium2-display-v1'||!finite(raw.serverNow)||!Array.isArray(raw.signals)||!Array.isArray(raw.latestRounds))throw Error('Неверный ответ источника');const signals=raw.signals.map(normalizeSignal);if(signals.some(x=>!x))throw Error('Некорректное окно');return {serverNow:Number(raw.serverNow),sourceFresh:raw.sourceFresh===true,signals,latestRounds:normalizeRounds(raw.latestRounds,Number(raw.serverNow)).slice(0,5)};}finally{clearTimeout(timer);}
 }
 async history(){const q=new URLSearchParams({select:'id,feed_order,coefficient,round_timestamp',completed:'eq.true',estimated:'eq.false',order:'feed_order.desc,id.desc',limit:'100'});const r=await this.fetch(CONFIG.SUPABASE_URL+'/rest/v1/'+CONFIG.TABLE+'?'+q,{headers:{apikey:CONFIG.SUPABASE_KEY},signal:AbortSignal.timeout(15000),cache:'no-store'});if(!r.ok)throw Error('История временно недоступна');return normalizeRounds(await r.json());}
 stop(){this.controller?.abort();}
}
