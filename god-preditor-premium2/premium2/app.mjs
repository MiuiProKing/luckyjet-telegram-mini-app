import {Premium2Client,premium2Identity} from '../premium2.mjs';
import {STATUS_LABELS,escapeHtml as esc,last10Coef as coef,last10Clock as clock,last10Date as date,resultDots,observedDots} from '../last10.mjs';
const $=id=>document.getElementById(id),client=new Premium2Client(),records=new Map();
let snapshot=null,offset=0,lastPoll=0,error='',busy=false;
const now=()=>Date.now()+offset;
const ordered=()=>[...records.values()].sort((a,b)=>b.createdAt-a.createdAt||b.id.localeCompare(a.id));
const percent=value=>Number(value).toLocaleString('ru-RU',{maximumFractionDigits:1})+'%';
const state=signal=>`<span class="premium2-state ${signal.status}"><i class="result-dot ${signal.status}" aria-hidden="true"></i>${STATUS_LABELS[signal.status]}</span>`;
function chips(rows){return rows.map((row,i)=>`<article class="premium2-chip ${row.coefficient>=2?'hit':'low'}"><div class="chip-top"><span>${i+1}</span><span>${row.coefficient>=2?'≥2×':'&lt;2×'}</span></div><strong>${coef(row.coefficient)}×</strong><time title="${date(row.round_timestamp)} · Киев">${clock(row.round_timestamp)}</time></article>`).join('');}
function countdown(signal){
 if(!signal)return 'Ожидание серверного прогноза';
 const at=now();
 if(signal.status!=='pending')return STATUS_LABELS[signal.status];
 if(at>=signal.endAt)return 'Окно закрыто · сервер проверяет раунды';
 const seconds=Math.max(0,Math.ceil(((at<signal.startAt?signal.startAt:signal.endAt)-at)/1000));
 return (at<signal.startAt?'До входа ':'До окончания ')+Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0');
}
function renderCurrent(){
 const signal=ordered()[0];
 $('premium2Signal').innerHTML=signal?`<div data-signal-id="${esc(signal.id)}"><div class="premium2-current-head"><p class="eyebrow">PREMIUM · 2×+ · ОКНО 40 СЕКУНД</p>${state(signal)}</div><div class="premium2-target">2,00×+</div><div class="premium2-times"><div class="premium2-time"><span>ВХОД · КИЕВ</span><time>${clock(signal.start_at)}</time><small>${date(signal.start_at)}</small></div><div class="premium2-time"><span>ОКОНЧАНИЕ · КИЕВ</span><time>${clock(signal.end_at)}</time><small>${date(signal.end_at)}</small></div></div><p class="premium2-countdown" id="premium2Countdown">${countdown(signal)}</p><p class="premium2-model">Модельная оценка окна: <strong>${percent(signal.window_chance)}</strong><br>Осторожная оценка: ${percent(signal.conservative_chance)} · в исходной выборке ≥2×: <strong>${signal.source_hit_count} из 20</strong></p><p class="premium2-note">Оценка по истории, не точность и не гарантия. Вход, окончание и исходные 20 раундов сохранены на сервере.</p><p class="premium2-note">${esc(signal.basis??'')}${signal.actual!=null?' · максимум окна '+coef(signal.actual)+'×':''}</p><div class="round-progress">${observedDots(signal)}</div><p class="premium2-note">${esc(signal.reason??'')}</p></div>`:`<p class="eyebrow">PREMIUM · 2×+ · ОКНО 40 СЕКУНД</p><div class="premium2-target">2,00×+</div><p class="premium2-empty">${esc(error||'Новый прогноз создаётся сервером при наличии 20 свежих точных завершённых раундов. Здесь появятся фиксированные время входа и окончание.')}</p>`;
 const inputs=signal?.inputs??snapshot?.latestRounds??[];
 $('premium2Inputs').innerHTML=chips(inputs);
 $('premium2SampleLabel').textContent=inputs.length?`${inputs.length} раундов · ≥2×: ${inputs.filter(row=>row.coefficient>=2).length}`:'Ожидание истории';
}
function renderStatus(){
 const stale=error||!snapshot?.sourceFresh||now()-lastPoll>20000;
 $('premium2Connection').classList.toggle('stale',!!stale);
 $('premium2Connection').textContent=error?'Связь прервана · сохранён последний серверный снимок':snapshot?(snapshot.sourceFresh?'Supabase LIVE · проверка каждые 5 секунд':'Supabase подключён · ожидание свежих раундов'):'Подключение к Supabase…';
 $('premium2Error').hidden=!error;$('premium2Error').textContent=error;
 const timer=$('premium2Countdown');if(timer)timer.textContent=countdown(ordered()[0]);
}
function renderHistory(){
 const stats=snapshot?.statistics??{},rows=ordered(),filter=$('premium2Filter').value;
 $('premium2Stats').innerHTML=['hit','miss','pending','unknown'].map(status=>`<div class="premium2-stat ${status}"><strong>${Number(stats[status]??0)}</strong><span>${STATUS_LABELS[status]}</span></div>`).join('');
 const hit=Number(stats.hit??0),verified=hit+Number(stats.miss??0);
 $('premium2Rate').textContent=verified?`${hit} из ${verified} проверенных окон · ${percent(hit/verified*100)} фактических попаданий. «Нет данных» не включается в эту долю.`:'Фактическая доля попаданий появится после проверки новых окон. Прошлые коэффициенты не считаются результатами нового прогноза.';
 $('premium2Dots').innerHTML=resultDots(rows,40);
 const visible=rows.filter(row=>filter==='all'||row.status===filter);
 $('premium2Rows').innerHTML=visible.length?visible.map(signal=>`<article class="premium2-row ${signal.status}" data-signal-id="${esc(signal.id)}"><div class="premium2-row-head"><h3>2,00×+ · 40 секунд</h3>${state(signal)}</div><p>${date(signal.start_at)} · ВХОД ${clock(signal.start_at)} → ОКОНЧАНИЕ ${clock(signal.end_at)} · КИЕВ<br>Раундов окна: ${signal.observed_count}${signal.actual!=null?' · максимум '+coef(signal.actual)+'×':''}</p><div class="round-progress">${observedDots(signal)}</div><p>${esc(signal.reason??'')}</p><details><summary>Сохранённые 20 раундов · ≥2×: ${signal.source_hit_count}/20</summary><p>Модельная оценка окна ${percent(signal.window_chance)} · осторожная ${percent(signal.conservative_chance)}. ${esc(signal.basis??'')}</p><div class="premium2-inputs">${chips(signal.inputs)}</div></details></article>`).join(''):'<p class="premium2-empty">'+(rows.length?'Нет выбранных результатов среди последних загруженных окон.':'Серверный журнал Premium 2× пока пуст.')+'</p>';
 $('premium2Count').textContent=`Загружено последних окон: ${rows.length} · показано: ${visible.length} · всего на сервере: ${Number(stats.total??0)}`;
 $('premium2Refresh').disabled=busy;
}
function render(){renderCurrent();renderHistory();renderStatus();}
async function poll(){
 if(busy)return;busy=true;
 try{
  const next=await client.snapshot();
  for(const signal of next.signals){const previous=records.get(signal.id);if(previous&&premium2Identity(previous)!==premium2Identity(signal))throw Error('Сервер изменил сохранённые условия окна; показан предыдущий снимок');}
  snapshot=next;offset=next.serverNow-Date.now();lastPoll=next.serverNow;
  for(const signal of next.signals)records.set(signal.id,signal);
  const keep=ordered().slice(0,100);records.clear();for(const signal of keep)records.set(signal.id,signal);
  error='';
 }catch(e){error=e.name==='AbortError'?'Supabase не ответил вовремя':e.message;}
 finally{busy=false;render();}
}
$('premium2Filter').addEventListener('change',renderHistory);$('premium2Refresh').addEventListener('click',poll);
setInterval(poll,5000);setInterval(renderStatus,1000);document.addEventListener('visibilitychange',()=>{if(!document.hidden)poll();});window.addEventListener('online',poll);window.addEventListener('pagehide',()=>client.stop());await poll();
