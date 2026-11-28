import {Last10Client,STATUS_LABELS,escapeHtml as esc,last10Coef as coef,last10Clock as clock,last10Date as date,resultDots,observedDots,bigTenChips} from '../last10.mjs';
const $=id=>document.getElementById(id),client=new Last10Client(),records=new Map();
let snapshot=null,offset=0,lastPoll=0,error='',busy=false,moreBusy=false,cursor=null,hasMore=false;
const ordered=()=>[...records.values()].sort((a,b)=>b.createdAt-a.createdAt||b.id.localeCompare(a.id));
function merge(rows){for(const s of rows)records.set(s.id,s);}
function render(){
 const stats=snapshot?.statistics??{hit:0,miss:0,pending:0,unknown:0},rows=ordered(),filter=$('checksFilter').value;
 $('checksTiles').innerHTML=['hit','miss','pending','unknown'].map(k=>`<div class="checks-tile ${k}"><strong>${Number(stats[k]??0)}</strong><span>${STATUS_LABELS[k]}</span></div>`).join('');
 const verified=Number(stats.hit??0)+Number(stats.miss??0);
 $('checksRate').textContent=verified?`${stats.hit} из ${verified} проверенных прогнозов · ${(Number(stats.hit)/verified*100).toFixed(1)}% попаданий. Счётчик по всему серверному журналу этого режима.`:'Проверенные результаты появятся после новых раундов. Старые коэффициенты не считаются результатами нового прогноза.';
 $('checksDots').innerHTML=resultDots(rows,40);
 const visible=rows.filter(s=>filter==='all'||s.status===filter);
 $('checksRows').innerHTML=visible.length?visible.map(s=>`<article class="check-row ${s.status}" data-signal-id="${esc(s.id)}"><div><h3>${coef(s.target)}×+</h3><p class="row-date">${date(s.created_at)} · ${clock(s.created_at)} КИЕВ<br>ВХОД ${date(s.start_at)} ${clock(s.start_at)} → ОКОНЧАНИЕ ${date(s.end_at)} ${clock(s.end_at)}<br>Проверено раундов окна: ${s.observed_count}${s.actual!=null?' · максимум '+coef(s.actual)+'×':''}</p><div class="round-progress" aria-label="Полученные раунды временного окна">${observedDots(s)}</div><p class="reason">${esc(s.reason)}</p></div><div class="row-state ${s.status}"><span class="result-dot ${s.status}" aria-hidden="true"></span>${STATUS_LABELS[s.status]}</div><details><summary>10 крупных X, по которым создан прогноз</summary><div class="big-ten-grid">${bigTenChips(s.inputs)}</div><p class="sample-note">От нового к старому · входные X от 10× до 500×. Исходное правило: ${esc(s.pattern)}. Балл ${s.rule_score}/100, не вероятность. Цель и границы окна зафиксированы до проверки.</p></details></article>`).join(''):'<p class="checks-empty">'+(rows.length?'В загруженных записях нет выбранных результатов.':'Новый прогноз появится, когда в базе будет 10 крупных коэффициентов от 10× до 500× и свежий поток.')+'</p>';
 $('checksCount').textContent=`Загружено ${rows.length} · показано ${visible.length} · всего на сервере ${Number(stats.total??0)}`;
 $('checksMore').hidden=!hasMore;$('checksMore').disabled=moreBusy;$('checksRefresh').disabled=busy;
 const stale=error||!snapshot?.sourceFresh||Date.now()+offset-lastPoll>30000;
 $('checksConnection').classList.toggle('stale',!!stale);
 $('checksConnection').textContent=error?'Связь прервана · показан последний снимок':snapshot?(snapshot.sourceFresh?'Supabase LIVE · обновление каждые 5 секунд':'Supabase подключён · ожидание свежих раундов'):'Подключение к Supabase…';
 $('checksError').hidden=!error;$('checksError').textContent=error;
}
async function poll(){if(busy)return;busy=true;try{
 snapshot=await client.snapshot();offset=snapshot.serverNow-Date.now();lastPoll=snapshot.serverNow;merge(snapshot.signals);error='';
 if(!cursor&&snapshot.signals.length){const last=snapshot.signals.at(-1);cursor={created_at:last.created_at,id:last.id};hasMore=snapshot.signals.length===100;}
}catch(e){error=e.name==='AbortError'?'Источник не ответил вовремя':e.message;}finally{busy=false;render();}}
$('checksFilter').onchange=render;$('checksRefresh').onclick=poll;
$('checksMore').onclick=async()=>{if(moreBusy)return;moreBusy=true;render();try{const page=await client.page(cursor);merge(page.signals);cursor=page.cursor??cursor;hasMore=page.hasMore;error='';}catch(e){error=e.message;}finally{moreBusy=false;render();}};
$('checksExport').onclick=()=>{const blob=new Blob([JSON.stringify({model:'last10-source-time-v2',scope:'loaded_server_records',total:snapshot?.statistics?.total??0,signals:ordered()},null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='GOD-PREDITOR-last10-checks.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
setInterval(poll,5000);document.addEventListener('visibilitychange',()=>{if(!document.hidden)poll();});window.addEventListener('online',poll);await poll();
