import {CONFIG} from './config.mjs';
import {STATUS_LABELS,last10Time as stamp} from './last10.mjs';

export const PREMIUM2_VERSION='premium2-20x40-v1';
export const PREMIUM2_SAMPLE=20;
export const PREMIUM2_WINDOW_MS=40000;
const finite=value=>typeof value!=='boolean'&&value!=null&&Number.isFinite(Number(value));
const chance=value=>finite(value)&&Number(value)>=0&&Number(value)<=100;

export function selectPremium2Inputs(input,asOf=Date.now()){
 const seen=new Set();
 return (Array.isArray(input)?input:[]).filter(row=>{
  if(!row||!row.id||seen.has(String(row.id))||row.completed===false||row.estimated===true||!finite(row.coefficient)||Number(row.coefficient)<1)return false;
  const at=stamp(row.round_timestamp??row.timestamp);
  if(!Number.isFinite(at)||at>asOf)return false;
  seen.add(String(row.id));return true;
 }).map(row=>({...row,id:String(row.id),coefficient:Number(row.coefficient)}))
 .sort((a,b)=>Number(b.feed_order??0)-Number(a.feed_order??0)||stamp(b.round_timestamp??b.timestamp)-stamp(a.round_timestamp??a.timestamp)||b.id.localeCompare(a.id)).slice(0,PREMIUM2_SAMPLE);
}

export function normalizePremium2Signal(raw){
 if(!raw||typeof raw!=='object'||!(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i).test(String(raw.id??''))||raw.model_version!==PREMIUM2_VERSION||!Object.hasOwn(STATUS_LABELS,raw.status)||Number(raw.target)!==2)return null;
 const issued=stamp(raw.created_at),start=stamp(raw.start_at),end=stamp(raw.end_at);
 if(!Number.isFinite(issued)||!Number.isFinite(start)||!Number.isFinite(end)||start<=issued||end-start!==PREMIUM2_WINDOW_MS)return null;
 const inputs=selectPremium2Inputs(raw.inputs,issued),hits=inputs.filter(row=>row.coefficient>=2).length;
 if(!Array.isArray(raw.inputs)||raw.inputs.length!==PREMIUM2_SAMPLE||inputs.length!==PREMIUM2_SAMPLE||!finite(raw.source_hit_count)||Number(raw.source_hit_count)!==hits)return null;
 if(![raw.round_chance,raw.window_chance,raw.conservative_chance].every(chance)||Math.abs(Number(raw.round_chance)-hits/PREMIUM2_SAMPLE*100)>.001)return null;
 if(!finite(raw.median_round_ms)||Number(raw.median_round_ms)<=0||!finite(raw.projected_rounds)||!Number.isInteger(Number(raw.projected_rounds))||Number(raw.projected_rounds)<1||!finite(raw.observed_count)||!Number.isInteger(Number(raw.observed_count))||Number(raw.observed_count)<0)return null;
 const observed=(Array.isArray(raw.observed)?raw.observed:[]).filter(row=>{const at=stamp(row.round_timestamp);return Number.isFinite(at)&&at>=start&&at<=end&&finite(row.coefficient)&&Number(row.coefficient)>=1;});
 return {...raw,id:String(raw.id),target:2,createdAt:issued,startAt:start,endAt:end,inputs,observed,observed_count:Number(raw.observed_count),source_hit_count:hits,round_chance:Number(raw.round_chance),window_chance:Number(raw.window_chance),conservative_chance:Number(raw.conservative_chance),median_round_ms:Number(raw.median_round_ms),projected_rounds:Number(raw.projected_rounds),actual:finite(raw.actual)?Number(raw.actual):null};
}

export function premium2Identity(signal){
 return JSON.stringify([signal.id,signal.model_version,signal.created_at,signal.start_at,signal.end_at,signal.target,signal.inputs.map(row=>[row.id,row.coefficient,row.round_timestamp,row.feed_order]),signal.source_hit_count,signal.round_chance,signal.window_chance,signal.conservative_chance,signal.median_round_ms,signal.projected_rounds]);
}

export class Premium2Client{
 constructor(config=CONFIG,fetchImpl=(...args)=>fetch(...args)){this.config=config;this.fetch=fetchImpl;this.controller=null;}
 async snapshot(){
  this.stop();const controller=this.controller=new AbortController(),timer=setTimeout(()=>controller.abort(),20000);
  try{
   const r=await this.fetch(this.config.SUPABASE_URL+'/rest/v1/rpc/'+(this.config.PREMIUM2_RPC??'god_premium2_snapshot'),{method:'POST',headers:{apikey:this.config.SUPABASE_KEY,'Content-Type':'application/json',Accept:'application/json'},body:'{}',signal:controller.signal,cache:'no-store'});
   if(!r.ok)throw Error('Premium 2× · Supabase HTTP '+r.status);
   const raw=await r.json();
   if(raw?.version!==PREMIUM2_VERSION||!finite(raw.serverNow)||!Array.isArray(raw.latestRounds)||!Array.isArray(raw.signals))throw Error('Неверный формат серверного Premium 2×');
   const signals=raw.signals.map(normalizePremium2Signal);
   if(signals.some(row=>!row))throw Error('Получено некорректное окно Premium 2×');
   return {...raw,serverNow:Number(raw.serverNow),sourceFresh:raw.sourceFresh===true,latestRounds:selectPremium2Inputs(raw.latestRounds,Number(raw.serverNow)),signals};
  }finally{clearTimeout(timer);}
 }
 stop(){this.controller?.abort();}
}
