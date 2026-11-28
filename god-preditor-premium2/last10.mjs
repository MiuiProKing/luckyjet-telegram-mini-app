import {CONFIG} from './config.mjs';

export const LAST10_VERSION='last10-source-time-v2';
export const STATUS_LABELS={pending:'ОЖИДАНИЕ',hit:'ЗАШЛО',miss:'НЕ ЗАШЛО',unknown:'НЕТ ДАННЫХ'};
export const escapeHtml=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const last10Time=value=>typeof value==='number'?value:Date.parse(value??'');
export const last10Coef=value=>Number(value).toLocaleString('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2});
export const last10Clock=value=>Number.isFinite(last10Time(value))?new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Kyiv',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).format(last10Time(value)):'—';
export const last10Date=value=>Number.isFinite(last10Time(value))?new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Kyiv',day:'2-digit',month:'2-digit',year:'numeric'}).format(last10Time(value)):'—';

export function selectBigTen(input,asOf=Date.now()) {
 const seen=new Set();
 return (input??[]).filter(r=>{
  const x=Number(r.coefficient),t=last10Time(r.round_timestamp??r.timestamp);
  if(!r.id||seen.has(String(r.id))||r.completed===false||r.estimated===true||typeof r.coefficient==='boolean'||!Number.isFinite(x)||x<10||x>500||!Number.isFinite(t)||t>asOf)return false;
  seen.add(String(r.id));return true;
 }).sort((a,b)=>Number(b.feed_order??b.source_seq??0)-Number(a.feed_order??a.source_seq??0)||last10Time(b.round_timestamp??b.timestamp)-last10Time(a.round_timestamp??a.timestamp)).slice(0,10);
}
export function normalizeLast10Signal(raw) {
 if(!raw||typeof raw!=='object'||!raw.id||raw.model_version!==LAST10_VERSION||!Object.hasOwn(STATUS_LABELS,raw.status))return null;
 const issued=last10Time(raw.created_at),start=last10Time(raw.start_at),end=last10Time(raw.end_at),target=Number(raw.target),sample=selectBigTen(raw.inputs,issued);
 if(!Number.isFinite(issued)||!Number.isFinite(start)||!Number.isFinite(end)||start<=issued||end<=start||!Number.isFinite(target)||target<1||target>500||sample.length!==10||!Array.isArray(raw.inputs)||raw.inputs.length!==10)return null;
 const count=Number(raw.observed_count),score=Number(raw.rule_score);
 if(!Number.isInteger(count)||count<0||!Number.isFinite(score)||score<0||score>100)return null;
 const observed=(Array.isArray(raw.observed)?raw.observed:[]).filter(r=>{const t=last10Time(r.round_timestamp),x=Number(r.coefficient);return Number.isFinite(t)&&t>=start&&t<=end&&Number.isFinite(x)&&x>=1;});
 return {...raw,id:String(raw.id),target,createdAt:issued,startAt:start,endAt:end,rule_score:score,inputs:sample,observed_count:count,observed,actual:raw.actual==null?null:Number(raw.actual)};
}
export function resultDots(signals,limit=8) {
 const rows=signals.slice(0,limit).reverse();
 return rows.map(s=>`<span class="result-dot ${s.status}" role="img" aria-label="${STATUS_LABELS[s.status]} · ${last10Coef(s.target)}×" title="${STATUS_LABELS[s.status]} · ${last10Coef(s.target)}× · ${last10Clock(s.created_at)}"></span>`).join('');
}
export function observedDots(signal) {
 const shown=(signal.observed??[]).slice(0,12);
 if(!shown.length)return `<span class="round-dot ${signal.status==='pending'?'pending':'unknown'}"><i aria-hidden="true"></i><span>${signal.status==='pending'?'Проверка после конца окна':'Нет подтверждённых раундов окна'}</span></span>`;
 return shown.map((row,i)=>{const status=Number(row.coefficient)>=signal.target?'hit':'miss';return `<span class="round-dot ${status}" title="Раунд окна ${i+1}: ${last10Coef(row.coefficient)}×"><i aria-hidden="true"></i><span>${last10Coef(row.coefficient)}×</span></span>`;}).join('')+(signal.observed.length>shown.length?`<span class="round-extra">ещё ${signal.observed.length-shown.length}</span>`:'');
}
export function bigTenChips(rows) {
 return rows.map((r,i)=>`<div class="big-ten-chip"><span>${i+1}</span><strong>${last10Coef(r.coefficient)}×</strong><time title="${last10Date(r.round_timestamp)} · Киев">${last10Clock(r.round_timestamp)}</time></div>`).join('');
}

export class Last10Client {
 constructor(config=CONFIG,fetchImpl=(...args)=>fetch(...args)) {this.config=config;this.fetch=fetchImpl;this.controller=null;}
 async request(path,body=null,signal) {
  const response=await this.fetch(this.config.SUPABASE_URL+'/rest/v1/'+path,{
   method:body===null?'GET':'POST',headers:{apikey:this.config.SUPABASE_KEY,Accept:'application/json',...(body===null?{}:{'Content-Type':'application/json'})},
   ...(body===null?{}:{body:JSON.stringify(body)}),signal,cache:'no-store'
  });
  if(!response.ok)throw new Error(`Supabase: HTTP ${response.status}${response.status===404?' · модуль последних 10 ещё не настроен':''}`);
  return response.json();
 }
 async snapshot() {
  this.stop();this.controller=new AbortController();const controller=this.controller,start=performance.now();
  const timer=setTimeout(()=>controller.abort(),20000);
  try {
   const raw=await this.request('rpc/'+(this.config.LAST10_RPC??'god_last10_time_snapshot'),{},controller.signal);
   if(raw?.version!==LAST10_VERSION||!Number.isFinite(Number(raw.serverNow))||!Array.isArray(raw.signals)||!Array.isArray(raw.latestRounds)||!Array.isArray(raw.bigRounds))throw new Error('Неверный формат данных последних 10');
   return {...raw,serverNow:Number(raw.serverNow),bigRounds:selectBigTen(raw.bigRounds,Number(raw.serverNow)),signals:raw.signals.map(normalizeLast10Signal).filter(Boolean),latency:performance.now()-start};
  } finally {clearTimeout(timer);}
 }
 async page(cursor=null) {
  const q=new URLSearchParams({select:'*',model_version:'eq.'+LAST10_VERSION,order:'created_at.desc,id.desc',limit:'100'});
  if(cursor)q.set('or',`(created_at.lt.${cursor.created_at},and(created_at.eq.${cursor.created_at},id.lt.${cursor.id}))`);
  const rows=await this.request((this.config.LAST10_TABLE??'god_last10_time_signals')+'?'+q,null,AbortSignal.timeout(20000));
  if(!Array.isArray(rows))throw new Error('Неверный формат журнала проверки');
  return {signals:rows.map(normalizeLast10Signal).filter(Boolean),cursor:rows.length?{created_at:rows.at(-1).created_at,id:rows.at(-1).id}:null,hasMore:rows.length===100};
 }
 stop(){this.controller?.abort();}
}
