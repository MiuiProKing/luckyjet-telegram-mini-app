import {CONFIG} from '../config.mjs';
import {analyzeBasic,analyzeThreshold,normalizeRounds,validateWindow} from '../engine.mjs';
import {timedAnalyze,timedChoose,timedLargest,TIMED_DURATIONS} from '../timed-engine.mjs';
import {escapeHtml as esc,last10Clock as clock,last10Coef as coef,STATUS_LABELS} from '../last10.mjs';
export const VIP_GAMES={luckyjet:{label:'Lucky Jet V2',table:CONFIG.TABLE,time:'round_timestamp',order:'feed_order',exact:true},rocketqueen:{label:'Rocket Queen V2',table:'rocketqueen_rounds',time:'played_at'},'jetx-1win':{label:'JetX 1win V2',table:'jetx_1win_rounds',time:'played_at'},astronaut:{label:'Astronaut V2',table:'astronaut_rounds',time:'played_at'},jetx:{label:'JetX Betclic V2',table:'jetx_rounds',time:'played_at'}};
const $=id=>document.getElementById(id),KEY='god_original_zip_vip_v1',states={};let game='luckyjet',busy=false,rows=[],loadError='',offset=0,lastPoll=0;
try{Object.assign(states,JSON.parse(localStorage.getItem(KEY)||'{}'));}catch{}
const now=()=>Date.now()+offset;
const current=()=>states[game]??={};
function save(){try{localStorage.setItem(KEY,JSON.stringify(states));}catch{}}
function card(title,p,sub=''){
 if(!p)return `<article class="vip-card"><h3>${esc(title)}</h3><p>${esc(loadError||'Ожидание достаточной свежей истории')}</p>${sub}</article>`;
 return `<article class="vip-card"><h3>${esc(title)}</h3><div class="vip-target">${coef(p.target)}×+</div><span class="row-time">ВХОД ${clock(p.start)} → КОНЕЦ ${clock(p.end)}</span><p class="${p.status}">${STATUS_LABELS[p.status]??'ОЖИДАНИЕ'}${p.actual!=null?' · максимум '+coef(p.actual)+'×':''}</p><p>${p.score!=null?'Балл исходных правил: '+p.score+'/100':'Модельная оценка окна: '+Number(p.chance??0).toFixed(1)+'%'}</p><p>${esc(p.reason??'')}</p>${sub}</article>`;
}
function evaluate(p){if(!p||p.status==='hit'||p.status==='miss'||now()<=p.end)return p;return {...p,...validateWindow(rows,p.target,p.start,p.end,now())};}
function advance(){
 const s=current(),fresh=!!rows.length&&now()-rows[0].timestamp<=180000,rates=timedAnalyze(rows.slice(0,5000),now());
 s.done??=[];
 const archive=(p,channel)=>{if(p&&p.status!=='pending'&&!s.done.some(x=>x.channel===channel&&x.start===p.start)){s.done.unshift({...p,channel});s.done=s.done.slice(0,40);}};
 s.premium=evaluate(s.premium);s.basic=evaluate(s.basic);s.big=evaluate(s.big);
 archive(s.premium,'premium');archive(s.basic,'basic');archive(s.big,'big');
 s.durations??={};s.rounds??={};s.levels??={};
 for(const t of [10,20,40,50,100,200,500]){s.levels[t]=evaluate(s.levels[t]);archive(s.levels[t],'vip_'+t);}
 for(const m of TIMED_DURATIONS){s.durations[m]=evaluate(s.durations[m]);archive(s.durations[m],'duration_'+m);}
 if(!fresh)return {rates,fresh,basic:null};
 const basic=analyzeBasic(rows.slice(0,2000),s.basic?.status==='pending'?s.basic.source:null,now());
 if(basic&&(!s.basic||now()>s.basic.end+40000))s.basic={target:basic.estimatedCoef,start:basic.estimatedAt,end:basic.estimatedAt+basic.windowMs,score:basic.reliability,status:'pending',source:basic,reason:basic.basis};
 if(basic?.bigOpportunity&&(!s.big||now()>s.big.end+40000)){const b=basic.bigOpportunity;s.big={target:b.estimatedCoef,start:b.expectedAt,end:b.expectedAt+b.windowMs,score:b.confidence,status:'pending',reason:b.reason};}
 if(rates&&(!s.premium||now()>s.premium.end+40000)&&s.lastPremiumId!==rows[0].id){const p=timedChoose(rates,rows.slice(0,3),now()+3600,now());if(p){const start=Date.parse(new Date(p.startAt).toISOString());s.premium={target:p.level,start,end:start+p.minutes*60000,chance:p.chance,status:'pending',reason:p.reason};s.lastPremiumId=rows[0].id;}}
 if(rates)for(const m of TIMED_DURATIONS)if(!s.durations[m]||s.durations[m].status!=='pending'){const p=timedLargest(m,rates.pct,rates.perHour);if(p){const start=rows[0].timestamp;s.durations[m]={target:p.level,start,end:start+m*60000,chance:p.chance,status:'pending',reason:'Исходный timedLargest · порог69%'};}}
 if(rates)for(const target of [5,10,100]){
  let p=s.rounds[target];
  if(p?.status==='pending'){const after=rows.filter(r=>r.timestamp>p.start).reverse().slice(0,p.required);p.actual=after.length?Math.max(...after.map(r=>r.coefficient)):null;p.count=after.length;if(p.actual>=target)p.status='hit';else if(after.length>=p.required)p.status='miss';}
  if(!p||p.status!=='pending'){archive(p,'rounds_'+target);const pct=rates.pct[target];if(pct>0){const required=pct===100?1:Math.ceil(Math.log(.31)/Math.log(1-pct/100));p={target,required,start:now(),end:now()+required/rates.perHour*3600000,status:'pending',count:0};s.rounds[target]=p;}}
 }
 for(const t of [10,20,40,50,100,200,500])if(!s.levels[t]||now()>s.levels[t].end+40000){const p=analyzeThreshold(rows,t,now());if(p.estimatedAt)s.levels[t]={target:t,start:p.estimatedAt,end:p.estimatedAt+p.windowMs,status:'pending',chance:p.confidence,reason:p.reason};}
 return {rates,fresh,basic};
}
function render(){
 const s=current(),a=advance();
 $('vipGames').innerHTML=Object.entries(VIP_GAMES).map(([id,g])=>`<button class="quiet ${id===game?'selected':''}" data-game="${id}">${g.label}</button>`).join('');
 $('vipStatus').textContent=loadError||`${VIP_GAMES[game].label} · ${rows.length} раундов · ${a.fresh?'LIVE':'история устарела, новые прогнозы приостановлены'} · ${lastPoll?'проверено '+clock(lastPoll):''}`;
 $('vipHistory').innerHTML=rows.slice(0,20).map(r=>`<span>${coef(r.coefficient)}×</span>`).join('');
 $('vipMain').innerHTML=card('Premium · исходный Vortex',s.premium)+card('Обычный · исходный PredictionPanel',s.basic)+card('Большой сигнал · исходный выбор кандидата',s.big);
 $('vipDurations').innerHTML=TIMED_DURATIONS.map(m=>card(m+' минут',s.durations?.[m])).join('');
 $('vipRounds').innerHTML=[5,10,100].map(t=>{const p=s.rounds?.[t];return `<article class="vip-card"><h3>Цель ${t}×+</h3><div class="vip-target">${p?p.required+' раундов':'—'}</div><p>${p?'Проверено '+p.count+' · '+STATUS_LABELS[p.status]:'Нужны исходные частоты'}</p><p>${p?'Вход '+clock(p.start)+' · примерное окончание '+clock(p.end):'Время по скорости раундов — приблизительное'}</p></article>`;}).join('');
 $('vipLevels').innerHTML=[10,20,40,50,100,200,500].map(t=>card('V3 · '+t+'×',s.levels?.[t])).join('');
 $('vipResults').innerHTML=(s.done??[]).slice(0,12).map(p=>`<article class="vip-card"><h3>${esc(p.channel)} · ${coef(p.target)}×</h3><p class="${p.status}">${STATUS_LABELS[p.status]}</p><p>${clock(p.start)} → ${clock(p.end)}${p.actual!=null?' · '+coef(p.actual)+'×':''}</p></article>`).join('')||'<p class="muted">Результаты появятся после закрытия созданных окон этой игры.</p>';save();
}
async function poll(){if(busy)return;busy=true;const id=game,g={...VIP_GAMES[id],...(CONFIG.VIP_SOURCES?.[id]??{})};try{
 const all=[];let before=null;
 for(let page=0;page<5;page++){
  const q=new URLSearchParams({select:'id,coefficient,'+g.time+(g.exact?',feed_order,estimated,completed':''),order:(g.order??g.time)+'.desc,id.desc',limit:'1000'});
  if(g.exact){q.set('completed','eq.true');q.set('estimated','eq.false');}
  if(before)q.set('or',`(${g.order??g.time}.lt.${before.v},and(${g.order??g.time}.eq.${before.v},id.lt.${before.id}))`);
  const r=await fetch((g.url??CONFIG.SUPABASE_URL)+'/rest/v1/'+g.table+'?'+q,{headers:{apikey:g.key??CONFIG.SUPABASE_KEY},signal:AbortSignal.timeout(20000),cache:'no-store'});
  if(!r.ok)throw Error(r.status===404?g.label+': таблица истории не подключена. Нужен реальный источник этой игры.':g.label+': Supabase HTTP '+r.status);
  const d=Date.parse(r.headers.get('date')??'');if(Number.isFinite(d))offset=d-Date.now();const data=await r.json();if(!Array.isArray(data))throw Error('Неверная история игры');all.push(...data.map(x=>({...x,round_timestamp:x[g.time]})));if(data.length<1000)break;const last=data.at(-1);before={v:last[g.order??g.time],id:last.id};
 }
 if(game!==id)return;rows=normalizeRounds(all,now());loadError=rows.length?'':'История этой игры пуста. Без реальных раундов прогноз не создаётся.';lastPoll=now();
}catch(e){if(game===id){rows=[];loadError=e.message;}}finally{busy=false;if(game===id)render();}}
document.addEventListener('click',e=>{const b=e.target.closest('[data-game]');if(!b||!VIP_GAMES[b.dataset.game])return;game=b.dataset.game;rows=[];loadError='Подключение к истории '+VIP_GAMES[game].label+'…';render();poll();});
setInterval(poll,15000);setInterval(()=>{if(!busy)render();},1000);document.addEventListener('visibilitychange',()=>{if(!document.hidden)poll();});render();await poll();
