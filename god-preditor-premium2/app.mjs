import {CONFIG} from './config.mjs';
import {normalizeRounds,TARGETS} from './engine.mjs';
import {SnapshotClient,normalizeSignal,channelLabel,probabilityText} from './canonical.mjs';
import {TIMED_INGEST_MS,TIMED_RESULT_MS} from './timed-engine.mjs';
import {mountScene} from './scene.mjs';
import {Last10Client,STATUS_LABELS,resultDots,observedDots,bigTenChips,last10Coef,last10Clock} from './last10.mjs';

const $=id=>document.getElementById(id), esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const PREF='god_complete_v3_preferences',client=new SnapshotClient(),last10Client=new Last10Client();
const state={rows:new Map(),ordered:[],report:null,mode:'last10',target:20,offset:0,lastPoll:0,lastLatency:0,error:'',cursor:null,snapshot:null,allLoaded:false,moreBusy:false,allBusy:false,stop:false,pollBusy:false,ingest:null,result:null,cooldown:0,lastPremiumRound:null,lastAnalysis:0,pulseUntil:0,storageError:false,historyShown:200,last10:null,last10Error:'',last10Poll:0,last10Busy:false};
function read(key,fallback){try{return JSON.parse(localStorage.getItem(key))??fallback}catch{return fallback}}
const journal=[],signalMap=new Map();
state.server=null;state.sourceFresh=false;state.journalComplete=false;state.journalBusy=false;
const prefs={spider:true,economy:false,vivid:true,brightness:100,...read(PREF,{})};
const now=()=>Date.now()+state.offset;
const formatTime=t=>t!=null&&Number.isFinite(Number(t))?new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Kyiv',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}).format(Number(t)):'—';
const formatDate=t=>new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Kyiv',day:'2-digit',month:'2-digit',year:'numeric'}).format(t);
const coef=x=>Number(x).toFixed(2).replace('.',',');
const color=x=>x>=10?'gold':x>=2?'purple':'blue';
const secs=t=>`${Math.max(0,Math.floor(t/60))}:${String(Math.max(0,Math.floor(t%60))).padStart(2,'0')}`;
const labels={hit:'ЗАШЛО',miss:'НЕ ЗАШЛО',unknown:'НЕТ ПОЛНЫХ ДАННЫХ',pending:'ОЖИДАНИЕ'};
const names={premium_live:'Premium · временное окно',basic:'Обычный анализ',big_cycle100:'Цикл 100×',big_hot_cluster:'Кластер крупных X'};
function download(name,data,type){const blob=new Blob([data],{type}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}
function applyPrefs(){document.body.classList.toggle('vivid',!!prefs.vivid);document.documentElement.style.setProperty('--brightness',String(prefs.brightness/100));$('spiderVisible').checked=prefs.spider;$('economyMode').checked=prefs.economy;$('vividMode').checked=prefs.vivid;$('pageBrightness').value=prefs.brightness;$('brightnessValue').textContent=prefs.brightness+'%';try{localStorage.setItem(PREF,JSON.stringify(prefs))}catch{}}
applyPrefs();const scene=mountScene($('vortex'),$('spider'),()=>prefs,()=>now()<state.pulseUntil?1:0);

async function fetchPage(cursor=null,limit=1000,latest=false){
 const started=performance.now(),query=new URLSearchParams({select:'id,coefficient,round_timestamp,completed,estimated,feed_order',completed:'eq.true',estimated:'eq.false',order:'feed_order.desc,id.desc',limit:String(limit)});
 if(cursor)query.set('or',`(feed_order.lt.${cursor.feed_order},and(feed_order.eq.${cursor.feed_order},id.lt.${cursor.id}))`);
 if(!latest&&state.snapshot!=null)query.set('feed_order',`lte.${state.snapshot}`);
 const response=await fetch(`${CONFIG.SUPABASE_URL}/rest/v1/${CONFIG.TABLE}?${query}`,{headers:{apikey:CONFIG.SUPABASE_KEY},signal:AbortSignal.timeout(25000),cache:'no-store'});
 if(!response.ok)throw new Error(`Supabase: HTTP ${response.status}`);
 const server=Date.parse(response.headers.get('date')??'');if(Number.isFinite(server))state.offset=server-Date.now();
 const raw=await response.json();if(!Array.isArray(raw))throw new Error('Источник вернул некорректную историю');
 return{raw,latency:performance.now()-started};
}
function mergeRows(raw){let changed=false;for(const r of normalizeRounds(raw,now())){if(!state.rows.has(r.id)){state.rows.set(r.id,r);changed=true}}
 if(changed)state.ordered=[...state.rows.values()].sort((a,b)=>b.timestamp-a.timestamp||b.id.localeCompare(a.id));return changed;
}
async function moreHistory(){
 if(state.moreBusy||state.allLoaded)return;state.moreBusy=true;updateHistoryControls();
 try{const {raw}=await fetchPage(state.cursor);if(raw.length){mergeRows(raw);state.snapshot??=raw[0].feed_order;const last=raw.at(-1);state.cursor={feed_order:last.feed_order,id:last.id}}if(raw.length<1000)state.allLoaded=true;state.error='';renderHistory();}
 catch(error){state.error=error.message;$('historyProgress').textContent=error.message;}
 finally{state.moreBusy=false;updateHistoryControls();renderData()}
}
function mergeSignals(signals){
 for(const signal of signals)signalMap.set(signal.id,signal);
 journal.splice(0,journal.length,...[...signalMap.values()].sort((a,b)=>b.issuedAt-a.issuedAt||b.id.localeCompare(a.id)));
}
function modelReport(snapshot){const d=snapshot.diagnostics??{};return d.report??d.models??d.modelReport??d;}
async function poll(){
 if(state.pollBusy)return;state.pollBusy=true;
 try {
  const snapshot=await client.get(),before=state.ordered[0]?.id;state.offset=snapshot.serverNow-Date.now();
  state.server=snapshot;state.sourceFresh=snapshot.sourceFresh;state.report=modelReport(snapshot);
  state.lastLatency=snapshot.latency;state.lastPoll=now();state.error='';mergeRows(snapshot.rounds);mergeSignals(snapshot.signals);
  if(!state.cursor&&state.ordered.length){const last=state.ordered.at(-1);state.snapshot=state.ordered[0].feed_order??null;if(last.feed_order!=null)state.cursor={feed_order:last.feed_order,id:last.id};}
  const newest=state.ordered[0]?.id;if(newest!==before){state.pulseUntil=now()+2500;renderRecent(newest)}
  renderSignal();renderStats();renderModelDetails();renderData();if($('historyDialog').open)renderHistory();
 } catch(error){state.error=error.name==='AbortError'?'Расчётный сервер не ответил вовремя':error.message;renderData();renderSignal();}
 finally{state.pollBusy=false;}
}
function active(channel){return journal.find(x=>x.channel===channel&&x.status==='pending');}
function premiumState(){return state.server?.state?.premium??state.server?.diagnostics?.state?.premium??state.server?.diagnostics?.premium??{};}
async function loadServerJournal(){
 if(state.journalBusy)return;state.journalBusy=true;let cursor=null;const loaded=[];
 $('statScope').textContent='Загрузка общего серверного журнала…';
 try {
  for(;;){
   const q=new URLSearchParams({select:'*',order:'issued_at.desc,id.desc',limit:'1000'});
   if(cursor)q.set('or',`(issued_at.lt.${cursor.issued_at},and(issued_at.eq.${cursor.issued_at},id.lt.${cursor.id}))`);
   const response=await fetch(`${CONFIG.SUPABASE_URL}/rest/v1/${CONFIG.SIGNAL_TABLE??'god_complete_v3_signals'}?${q}`,{headers:{apikey:CONFIG.SUPABASE_KEY},signal:AbortSignal.timeout(25000),cache:'no-store'});
   if(!response.ok)throw Error('Журнал: HTTP '+response.status);const rows=await response.json();if(!Array.isArray(rows))throw Error('Неверный формат журнала');
   for(const raw of rows){const signal=normalizeSignal(raw);if(signal)loaded.push(signal)}
   if(rows.length<1000)break;const last=rows.at(-1);if(!last?.issued_at||!last?.id)throw Error('Нет курсора журнала');
   if(cursor&&cursor.issued_at===last.issued_at&&cursor.id===last.id)throw Error('Журнал не продвигается');cursor=last;
  }
  mergeSignals(loaded);state.journalComplete=true;renderStats();
 } catch(error){$('statScope').textContent='Общий журнал: '+error.message+'. Показаны полученные с сервера сигналы.';}
 finally{state.journalBusy=false;}
}
function renderRecent(newest=null){$('recent').innerHTML=state.ordered.slice(0,5).map(r=>`<div class="premium-coef ${color(r.coefficient)} ${r.id===newest?'fresh':''}"><strong>${coef(r.coefficient)}×</strong><time datetime="${new Date(r.timestamp).toISOString()}">${formatTime(r.timestamp)}</time></div>`).join('')}
function picker(){return `<div class="target-picker">${TARGETS.map(t=>`<button data-target="${t}" class="${t===state.target?'selected':''}" aria-pressed="${t===state.target}">${t}×</button>`).join('')}</div>`}
function renderWindow(win,label){
 const before=now()<win.start,remaining=Math.max(0,Math.ceil((win.end-now())/1000)),duration=(win.end-win.start)/1000,prob=win.scoreKind==='heuristic'?`Балл правил <strong>${Number(win.confidence??0).toFixed(0)}/100</strong>`:`Вероятность в окне <strong>${probabilityText(win.confidence,0)}</strong>`;
 return `<div class="signal-content" data-signal-id="${esc(win.id)}">${state.mode==='large'?picker():''}<p class="eyebrow">${esc(label)}</p><p class="target">${coef(win.target)}<span>×+</span></p><p class="window-label">${before?'Начало окна · Киев':'Окно началось · Киев'}</p><p class="window">${formatTime(win.start)}<b>→</b>${formatTime(win.end)}</p><p class="countdown">${before?'Через '+secs(Math.ceil((win.start-now())/1000)):remaining>0?secs(remaining):'Проверка…'}</p><div class="time-track"><span style="width:${before?100:Math.min(100,remaining/duration*100)}%"></span></div><p class="probability">${prob}</p><p class="note">Хотя бы один раунд ≥ цели в этом окне. Это не гарантия следующего раунда.</p></div>`;
}
function setSignal(markup){
 const host=$('signal'),key=markup.replace(/(<p class="countdown">)[\s\S]*?(<\/p>)/g,'$1$2').replace(/style="width:[^"]*"/g,'style="width:timer"');
 const template=document.createElement('template');template.innerHTML=markup;
 if(host.dataset.renderKey===key){const countdown=host.querySelector('.countdown'),next=template.content.querySelector('.countdown');if(countdown&&next)countdown.textContent=next.textContent;const track=host.querySelector('.time-track span'),nextTrack=template.content.querySelector('.time-track span');if(track&&nextTrack)track.style.width=nextTrack.style.width;return;}
 host.dataset.renderKey=key;host.replaceChildren(template.content);
}
function renderSignal(){
 if(state.mode==='last10'){renderLast10Signal();return;}
 const p=premiumState(),t=now(),win=state.mode==='source_big'?journal.find(x=>x.channel.startsWith('big_')&&x.status==='pending'):active(state.mode==='premium'?'premium_live':state.mode==='basic'?'basic':`vip_${state.target}`);
 if(state.mode==='premium'){
  const ingestion=p.ingest,readyAt=Number(ingestion?.readyAt??win?.start),createdAt=Number(ingestion?.createdAt??win?.issuedAt);
  if(win&&t<readyAt&&readyAt-createdAt<=TIMED_INGEST_MS+1000){
   const values=ingestion?.coefs??state.ordered.slice(0,3).reverse().map(x=>x.coefficient);state.pulseUntil=Math.max(state.pulseUntil,readyAt);
   setSignal(`<div class="signal-content"><div class="ingestion">${values.map((x,i)=>`<span class="ingestion-coef ${color(x)}" style="--i:${i}">${coef(x)}×</span>`).join('')}</div><p class="eyebrow">Получены новые раунды</p><p class="analysis-label">Анализ истории</p><div class="analysis-track"><span></span></div></div>`);return;
  }
  const last=journal.find(x=>x.channel==='premium_live'&&x.status!=='pending'),cooldown=Number(p.cooldownUntil??((last?.checkedAt??0)+TIMED_RESULT_MS));
  if(!win&&last&&t<cooldown){setSignal(`<div class="signal-content ${last.status}" data-signal-id="${esc(last.id)}"><div class="result-seal">${last.status==='hit'?'✓':last.status==='miss'?'×':'?'}</div><p class="eyebrow">Цель ${coef(last.target)}×+</p><p class="result-title">${labels[last.status]}</p>${last.actual?`<p class="result-target">${coef(last.actual)}×</p>`:''}<p class="window">${formatTime(last.start)} — ${formatTime(last.end)}</p><p class="note">${last.status==='unknown'?'Полнота истории для окончательного результата не подтверждена.':'Следующий анализ готовится'}</p></div>`);return;}
 }
 if(win){setSignal(renderWindow(win,state.mode==='premium'?'Прогноз в реальном времени':state.mode==='basic'?'Обычный анализ':state.mode==='source_big'?'Большой сигнал · исходные правила':'Крупные коэффициенты')+(!state.sourceFresh||state.error?'<div class="stale-window">Источник обновляется. Новые действия по устаревшему снимку приостановлены.</div>':''));return;}
 let reason=state.error||'Загрузка общего серверного расчёта…';const report=state.report;
 if(!state.error&&state.server){reason=state.sourceFresh?(state.mode==='large'?report?.thresholds?.find(x=>x.target===state.target)?.reason??'Достаточное будущее окно этой цели пока не подтверждено':state.mode==='basic'?'Подготовка обычного анализа':'Подготовка нового окна'):'Новые завершённые раунды не поступают; расчёт приостановлен';}
 setSignal(`<div class="signal-content">${state.mode==='large'?picker():''}<div class="scan-reticle"></div><p class="eyebrow">${state.mode==='large'?'Цель '+state.target+'×':'GOD PREDITOR'}</p><p class="analysis-label">${state.mode==='large'?'Историческая оценка':'Анализ коэффициентов'}</p><p class="note">${esc(reason)}</p></div>`);
}
function renderData(){
 if(state.mode==='last10'){renderLast10Data();return;}
 const age=state.ordered.length?(now()-state.ordered[0].timestamp)/1000:null,connected=state.lastPoll&&now()-state.lastPoll<30000&&!state.error,fresh=state.sourceFresh;
 $('liveDot').className=connected&&fresh?'live':'stale';$('connection').textContent=connected?(fresh?'Supabase LIVE · время по Киеву':'Supabase · ожидание новых раундов'):state.error?'Переподключение к Supabase':'Подключение к Supabase…';
 $('dataAge').textContent=age==null?'—':`${Math.max(0,age).toFixed(0)} сек назад · ${formatTime(state.ordered[0].timestamp)}`;
 $('pollAge').textContent=state.lastPoll?`${Math.max(0,(now()-state.lastPoll)/1000).toFixed(0)} сек назад`:'—';$('responseTime').textContent=state.lastLatency?`${Math.round(state.lastLatency)} мс`:'—';$('sampleCount').textContent=state.ordered.length.toLocaleString('ru-RU');$('workingSample').textContent=`5 000 последних · Premium; ${(state.server?.analytics?.total??0).toLocaleString('ru-RU')} · вся история`;
 const analytics=state.server?.analytics,first=Date.parse(analytics?.first??''),last=Date.parse(analytics?.last??'');$('archiveCoverage').textContent=Number.isFinite(first)&&Number.isFinite(last)?`${formatDate(first)} → ${formatDate(last)}`:'—';$('dataError').textContent=state.error;
 $('streamState').innerHTML=`<i></i>${connected?(fresh?'Поток в реальном времени':'Новые раунды пока не поступают'):'Подключение к источнику'} · ${(state.server?.analytics?.total??state.ordered.length).toLocaleString('ru-RU')} раундов в истории`;
}
function renderHistory(){
 const minimum=Number($('historyTarget').value),rows=state.ordered.filter(r=>r.coefficient>=minimum),shown=rows.slice(0,state.historyShown);
 $('historyCount').textContent=`Загружено ${state.ordered.length.toLocaleString('ru-RU')} · по фильтру ${rows.length.toLocaleString('ru-RU')} · ${state.allLoaded?'вся доступная история':'есть более ранние данные'}`;
 $('historyRows').innerHTML=shown.map(r=>`<div class="history-row"><strong class="${color(r.coefficient)}">${coef(r.coefficient)}×</strong><time datetime="${new Date(r.timestamp).toISOString()}">${formatDate(r.timestamp)} · ${formatTime(r.timestamp)}</time></div>`).join('')+(rows.length>shown.length?'<button class="quiet" id="showMoreRows">Показать ещё 200 загруженных</button>':'');
 $('historyProgress').textContent=state.allBusy?`Загрузка всей истории: ${state.ordered.length.toLocaleString('ru-RU')} раундов. Можно остановить и продолжить позже.`:state.allLoaded?'Загружена вся история, доступная этому подключению.':'';
 updateHistoryControls();
}
function updateHistoryControls(){$('moreHistory').disabled=state.moreBusy||state.allBusy||state.allLoaded;$('allHistory').disabled=state.moreBusy||state.allBusy||state.allLoaded;$('stopHistory').hidden=!state.allBusy}
function renderStats(){
 if(state.mode==='last10'){renderLast10Stats();return;}
 const totals=state.server?.statistics,complete=totals?.scope==='all_server_created_signals';
 $('statScope').textContent=complete?'Счётчики по всем созданным серверным сигналам. Ниже — последние 100 записей; экспорт загружает весь журнал. Сайт и бот используют одинаковые ID и окна.':state.journalComplete?'Общий серверный журнал загружен полностью.':`Показаны ${journal.length} полученных серверных сигналов.`;
 const c={hit:0,miss:0,unknown:0,pending:0};if(complete){for(const k of Object.keys(c))c[k]=Number(totals[k]??0);}else for(const r of journal)if(r.status in c)c[r.status]++;
 $('statTiles').innerHTML=['hit','miss','unknown','pending'].map(k=>`<div><strong>${c[k]}</strong><span>${k==='hit'?'Зашло':k==='miss'?'Не зашло':k==='unknown'?'Нет полных данных':'Ожидают'}</span></div>`).join('');const verified=c.hit+c.miss;
 $('statRate').textContent=verified?`${c.hit} из ${verified} полностью проверенных окон (${(100*c.hit/verified).toFixed(1)}%). Окна разных целей и режимов пересекаются; это не независимые испытания и не точность следующего раунда.`:'Проверенных результатов пока нет. Статистика появится после закрытия созданных окон.';
 const targets=complete&&Array.isArray(totals.byTarget)?totals.byTarget.slice().sort((a,b)=>a.target-b.target):[...new Set(journal.map(x=>x.target))].sort((a,b)=>a-b).map(target=>{const records=journal.filter(r=>r.target===target);return {target,...Object.fromEntries(['hit','miss','unknown','pending'].map(k=>[k,records.filter(r=>r.status===k).length]))}});
 $('targetStats').innerHTML=targets.map(t=>`<tr><td>${coef(t.target)}×</td>${['hit','miss','unknown','pending'].map(k=>`<td>${Number(t[k]??0)}</td>`).join('')}</tr>`).join('');
 $('journalRows').innerHTML=journal.slice(0,100).map(r=>`<div class="journal-row ${r.status}"><div><strong>${coef(r.target)}×</strong> · ${esc(channelLabel(r.channel))}<small>${formatDate(r.start)} · ${formatTime(r.start)}–${formatTime(r.end)}</small>${r.actual?`<small>Максимум окна: ${coef(r.actual)}×</small>`:''}</div><span class="status">${labels[r.status]??esc(r.status)}</span></div>`).join('');
}
function ruPattern(value){if(!value)return'Обычный анализ';if(value.includes('Cycle'))return'Медианный цикл коэффициентов ≥10×';if(value.startsWith('Série'))return'Серия из 15 небольших коэффициентов';if(value.includes('cotes ≥20'))return'Кластер коэффициентов ≥20×';if(value.startsWith('Phase mixte'))return'Смешанная фаза · коэффициенты 5–9×';if(value.startsWith('Phase favorable'))return'Фаза коэффициентов 5–9×';if(value.includes('favorable'))return'Повышенная историческая частота в этот час';if(value.includes('faible'))return'Пониженная историческая частота в этот час';return'Анализ нескольких статистических признаков'}
function renderModelDetails(){
 if(state.mode==='last10'){$('modelSummary').innerHTML='<div class="model-card"><h3>Исходный обычный прогноз · 10 крупных X</h3><p>Сервер выбирает ровно 10 последних точных завершённых коэффициентов от 10× до 500× включительно. Далее применяются исходные правила обычного анализа: циклы крупных X, кластеры и EMA. Порог количества входных данных адаптирован к 10 значениям.</p><p>Расчёт возвращает цель, время входа и время окончания окна. Обычно вход через 90 секунд и окно 2,5 минуты; правило цикла может выбрать другие границы. Цель рассчитывается исходными правилами и может быть ниже 10×: диапазон 10–500× относится к входным коэффициентам.</p><p>Для проверки берутся все точные завершённые раунды внутри сохранённого окна, включая мелкие. Проверка работает и при закрытой странице. Балл правил /100 не является вероятностью выигрыша.</p><a class="quiet analysis-link" href="./proverka/">Все результаты и исходные X →</a></div>';$('thresholdCards').innerHTML='';$('ordinaryCard').innerHTML='<h3>Другие режимы</h3><p>Кнопки выше переключают исходные серверные модели V3. Их выборки и правила отличаются от режима «10 крупных X».</p>';return;}
 const r=state.report;if(!r)return;const rates=r.timedRates??r.rates;$('modelSummary').innerHTML=`<div class="model-card"><h3>Premium · временные окна</h3><p>${rates?`${Number(rates.sample??rates.sampleSize??0).toLocaleString('ru-RU')} раундов · ${Number(rates.perHour??0).toFixed(1)} раунда/час по медианному интервалу`:'Для расчёта необходимо не менее 500 точных раундов.'}</p><p>Перенесены правила текущего клиентского модуля: приоритет 100×/20× по нижней границе Уилсона, отдельные сценарии 5× и 10×, выбор цели по частоте. Проценты относятся ко всему окну, а не к следующему раунду.</p></div>`;
 $('modelSummary').insertAdjacentHTML('beforeend',`<a class="quiet analysis-link" href="./analyse-approfondie/">Глубокая аналитика · шесть живых окон и прогнозы по раундам ↗</a><p class="muted">Окна хранятся на сервере. Переключение режима не меняет их цель и время.</p>`);
 const legacy=r.legacyDiagnostics;if(legacy){const ai=legacy.ai_analyze,archive=Object.entries(legacy.three_archive_analysis??{}).filter(([,v])=>v);$('modelSummary').insertAdjacentHTML('beforeend',`<details><summary>Сохранённые модели из Python-файла · диагностика</summary><p class="muted">Локальный AI-анализ: ${ai?.ok?'активен · '+ai.n+' раундов':'недостаточно событий'}. Архивные сравнения: ${archive.map(([t])=>t+'×').join(', ')||'недостаточно событий'}. Эти коррелирующие эвристики сохранены для сопоставления с источником. Их старое принудительное смещение просроченной отметки в будущее не используется как подтверждённое время входа.</p><p class="muted">Приватная серверная AI-формула в клиентских файлах отсутствует. Непроверенные внешние ключи не вызываются браузером.</p></details>`)}
 $('thresholdCards').innerHTML=(r.thresholds??[]).map(t=>{const win=active(`vip_${t.target}`),interval=t.interval95?`${(t.interval95[0]*100).toFixed(1)}–${(t.interval95[1]*100).toFixed(1)}%`:'—';return`<article class="threshold-card"><h3>${t.target}×+</h3><div class="next-time">${win?`${formatTime(win.start)} → ${formatTime(win.end)}`:t.estimatedAt?formatTime(t.estimatedAt):'Будущая отметка не подтверждена'}</div><p>${t.events} исторических событий · медианный интервал ${t.medianGapMs?(t.medianGapMs/60000).toFixed(1)+' мин':'—'}</p><p>За 3 минуты: ${t.probability==null?'—':(t.probability*100).toFixed(1)+'%'} · диапазон 95%: ${interval}</p><p>${esc(t.reason)}</p><button data-focus-target="${t.target}" class="quiet">Показать на круге ↗</button></article>`}).join('');
 const b=r.basic;$('ordinaryCard').innerHTML=b?`<h3>Обычный анализ · ${coef(b.estimatedCoef)}×</h3><p>${ruPattern(b.pattern)}</p><p>Окно: ${formatTime(b.estimatedAt)} → ${formatTime(b.estimatedAt+b.windowMs)}</p><p>Балл правил: ${b.reliability}/100. Это эвристическая оценка, а не измеренная вероятность.</p><p>Базовый модуль и исходный TS-профиль сохранены отдельно в проекте.</p>`:'<h3>Обычный анализ</h3><p>Недостаточно свежих данных.</p>';
 const sourceBig=r.basic?.bigOpportunity;
 const liveBig=journal.filter(x=>x.channel.startsWith('big_')&&x.status==='pending');
 $('ordinaryCard').insertAdjacentHTML('beforeend',`<hr><h3>Большие сигналы из исходного модуля</h3>${liveBig.map(x=>`<p><b>${coef(x.target)}×</b> · ${esc(channelLabel(x.channel))}<br>ВХОД ${formatTime(x.start)} → ОКОНЧАНИЕ ${formatTime(x.end)} · зафиксировано в серверном журнале</p>`).join('')||'<p>Сейчас нет активного крупного сигнала.</p>'}${sourceBig?`<p>Исходный выбранный кандидат: <b>${coef(sourceBig.estimatedCoef)}×</b> · ${formatTime(sourceBig.expectedAt)} → ${formatTime(sourceBig.expectedAt+sourceBig.windowMs)}<br>Балл исходных правил ${Number(sourceBig.confidence)}/100. ${esc(sourceBig.reason)}</p><p>Это диагностика исходного выбора кандидата, включая прибавку при совпадении условий. Она не подменяет уже созданные серверные окна и не является измеренной точностью.</p>`:'<p>Условия исходного bigOpportunity сейчас не выполнены.</p>'}<a class="quiet analysis-link" href="./vip/">Все исходные VIP-режимы и игры →</a>`);

}

async function pollLast10(){
 if(state.last10Busy)return;state.last10Busy=true;
 try{
  const snapshot=await last10Client.snapshot(),before=state.ordered[0]?.id;
  state.last10=snapshot;state.last10Error='';state.last10Poll=snapshot.serverNow;state.offset=snapshot.serverNow-Date.now();
  mergeRows(snapshot.latestRounds);
  if(!state.cursor&&snapshot.latestRounds.length){state.snapshot=snapshot.latestRounds[0].feed_order;const last=snapshot.latestRounds.at(-1);state.cursor={feed_order:last.feed_order,id:last.id};}
  const newest=state.ordered[0]?.id;if(newest!==before)state.pulseUntil=now()+2500;
  if(state.mode==='last10')renderRecent(newest!==before?newest:null);
  $('last10NavDots').innerHTML=resultDots(snapshot.signals,8);$('last10MiniDots').innerHTML=resultDots(snapshot.signals,10);
  if(state.mode==='last10'){renderSignal();renderStats();renderModelDetails();renderData();}
  if($('historyDialog').open)renderHistory();
 }catch(error){state.last10Error=error.name==='AbortError'?'Supabase не ответил вовремя':error.message;if(state.mode==='last10'){renderSignal();renderData();}}
 finally{state.last10Busy=false;}
}
function renderLast10Signal(){
 const snapshot=state.last10,signal=snapshot?.signals[0],sample=signal?.inputs??snapshot?.bigRounds??[],t=now();
 $('last10Inputs').innerHTML=sample.length?bigTenChips(sample):'<p class="sample-empty">Ожидаем 10 крупных коэффициентов от 10× до 500×.</p>';
 $('last10SampleCount').textContent=sample.length+' / 10';
 $('last10SampleNote').textContent=signal?'Эти 10 крупных X использованы для расчёта. Цель, время входа и конец окна зафиксированы на сервере.':'Для прогноза нужны ровно 10 последних точных завершённых коэффициентов от 10× до 500×. Мелкие X сюда не входят.';
 const stale=state.last10Error||!snapshot?.sourceFresh||t-state.last10Poll>30000;
 const warning=stale&&snapshot?'<p class="stale-window">'+esc(state.last10Error||'Ожидание свежих раундов. Границы сохранённого окна не меняются.')+'</p>':'';
 if(!signal){const text=state.last10Error||(!snapshot?'Подключение к Supabase…':snapshot.bigRounds.length<10?`Собрано ${snapshot.bigRounds.length}/10 крупных X от 10× до 500×`:'Подготовка прогноза со временем входа и окончания');setSignal(`<div class="signal-content"><span class="last10-badge"><i></i>10 КРУПНЫХ X · 10–500×</span><div class="scan-reticle"></div><p class="last10-wait">${esc(text)}</p><p class="note">Исходные правила обычного анализа и временное окно.</p></div>`);return;}
 const before=t<signal.startAt,closed=t>signal.endAt,status=signal.status,remaining=Math.max(0,Math.ceil(((before?signal.startAt:signal.endAt)-t)/1000)),duration=(signal.endAt-signal.startAt)/1000;
 const countdown=before?'До входа '+secs(remaining):!closed?'До окончания '+secs(remaining):status==='pending'?'Проверка окна…':'Окно завершено';
 const note=status==='pending'?(before?'Вход в указанное время. Все раунды внутри окна участвуют в проверке.':closed?'Сервер проверяет раунды временного окна.':'Окно активно. Результат фиксируется после времени окончания.'):status==='unknown'?'Полнота окна пока не подтверждена. Это не проигрыш.':'Следующий прогноз готовится по исходным правилам.';
 setSignal(`<div class="signal-content" data-signal-id="${esc(signal.id)}"><span class="last10-badge"><i></i>ИСХОДНЫЙ АНАЛИЗ · 10 КРУПНЫХ X</span><p class="eyebrow">${closed?'Последний прогноз':'Прогноз с временным окном'}</p><p class="target">${last10Coef(signal.target)}<span>×+</span></p><div class="last10-window-times"><div><span>ВХОД · КИЕВ</span><strong>${last10Clock(signal.start_at)}</strong><small>${formatDate(signal.startAt)}</small></div><b>→</b><div><span>ОКОНЧАНИЕ · КИЕВ</span><strong>${last10Clock(signal.end_at)}</strong><small>${formatDate(signal.endAt)}</small></div></div><p class="countdown">${countdown}</p><div class="time-track"><span style="width:${before?100:closed?0:Math.min(100,remaining/duration*100)}%"></span></div><p class="last10-state ${status}">${status==='hit'?'✓ ':status==='miss'?'× ':''}${STATUS_LABELS[status]}</p><p class="probability">Балл исходных правил <strong>${signal.rule_score}/100</strong></p><p class="note">${esc(note)}</p></div>${warning}`);
}
function renderLast10Data(){
 const s=state.last10,latest=s?.latestRounds?.[0],at=Date.parse(latest?.round_timestamp??''),connected=!!s&&!state.last10Error&&now()-state.last10Poll<30000,fresh=connected&&s.sourceFresh;
 $('liveDot').className=fresh?'live':'stale';$('connection').textContent=connected?(fresh?'Supabase LIVE · 10 крупных X':'Supabase · ожидание раундов'):state.last10Error?'Переподключение к Supabase':'Подключение к Supabase…';
 $('dataAge').textContent=Number.isFinite(at)?`${Math.max(0,(now()-at)/1000).toFixed(0)} сек назад · ${formatTime(at)}`:'—';
 $('pollAge').textContent=state.last10Poll?`${Math.max(0,(now()-state.last10Poll)/1000).toFixed(0)} сек назад`:'—';
 $('responseTime').textContent=s?Math.round(s.latency)+' мс':'—';
 $('sampleCount').textContent=`${s?.bigRounds.length??0}/10 крупных X · ${state.ordered.length} раундов загружено`;
 $('workingSample').textContent='Ровно 10 последних коэффициентов от 10× до 500×';
 const oldest=s?.bigRounds.at(-1),newest=s?.bigRounds[0];
 $('archiveCoverage').textContent=oldest?`${formatDate(Date.parse(oldest.round_timestamp))} ${last10Clock(oldest.round_timestamp)} → ${last10Clock(newest.round_timestamp)}`:'—';
 $('dataError').textContent=state.last10Error;
 $('streamState').innerHTML='<i></i>'+esc(fresh?'LIVE · расчёт по 10 крупным X · 10–500×':connected?'Ожидание новых раундов':'Подключение к Supabase');
}
function renderLast10Stats(){
 const s=state.last10,rows=s?.signals??[],counts=s?.statistics??{hit:0,miss:0,pending:0,unknown:0},verified=Number(counts.hit)+Number(counts.miss);
 $('statScope').textContent='Отдельный серверный журнал режима «10 крупных X». Вход: 10 последних X от 10× до 500×. Проверка: все раунды внутри зафиксированного временного окна.';
 $('statTiles').innerHTML=['hit','miss','unknown','pending'].map(k=>`<div><strong>${Number(counts[k]??0)}</strong><span>${STATUS_LABELS[k]}</span></div>`).join('');
 $('statRate').textContent=verified?`${counts.hit} из ${verified} проверенных прогнозов (${(100*Number(counts.hit)/verified).toFixed(1)}%). Это результат журнала, а не вероятность следующего прогноза.`:'После появления новых раундов здесь будут фактические результаты.';
 const targets=[...new Set(rows.map(r=>r.target))].sort((a,b)=>a-b);
 $('targetStats').innerHTML=targets.map(target=>`<tr><td>${coef(target)}×</td>${['hit','miss','unknown','pending'].map(k=>`<td>${rows.filter(r=>r.target===target&&r.status===k).length}</td>`).join('')}</tr>`).join('');
 $('journalRows').innerHTML=rows.map(r=>`<div class="journal-row ${r.status}"><div><strong>${coef(r.target)}×</strong> · 10 крупных X<small>${formatDate(r.createdAt)} · ${last10Clock(r.start_at)} → ${last10Clock(r.end_at)} · ${r.observed_count} раундов окна</small><div class="round-progress">${observedDots(r)}</div></div><span class="status"><i class="result-dot ${r.status}" aria-hidden="true"></i> ${STATUS_LABELS[r.status]}</span></div>`).join('')+'<a class="quiet analysis-link" href="./proverka/">Полная страница проверки →</a>';
}

document.addEventListener('click',event=>{
 const close=event.target.closest('[data-close]');if(close)$(close.dataset.close).close();
 const mode=event.target.closest('[data-mode]');if(mode){state.mode=mode.dataset.mode;document.body.classList.toggle('last10-mode',state.mode==='last10');$('last10Sample').hidden=state.mode!=='last10';$('last10Mini').hidden=state.mode!=='last10';document.querySelectorAll('[data-mode]').forEach(b=>{const selected=b===mode;b.classList.toggle('selected',selected);b.setAttribute('aria-pressed',String(selected))});renderSignal();renderStats();renderModelDetails();renderData();scene.resize();if(state.mode!=='last10')poll();}
 const target=event.target.closest('[data-target]');if(target){state.target=Number(target.dataset.target);renderSignal()}
 const focus=event.target.closest('[data-focus-target]');if(focus){state.target=Number(focus.dataset.focusTarget);document.querySelector('[data-mode=large]').click();$('insightsDialog').close()}
 const tab=event.target.closest('[data-tab]');if(tab){document.querySelectorAll('[data-tab]').forEach(b=>b.classList.toggle('selected',b===tab));document.querySelectorAll('[data-panel]').forEach(p=>p.hidden=p.dataset.panel!==tab.dataset.tab)}
 if(event.target.id==='showMoreRows'){state.historyShown+=200;renderHistory()}
});
$('openHistory').onclick=()=>{renderHistory();$('historyDialog').showModal();if(!state.allLoaded&&state.ordered.length<1000)moreHistory();};$('openInsights').onclick=()=>{renderStats();renderModelDetails();renderData();$('insightsDialog').showModal()};
$('historyTarget').onchange=()=>{state.historyShown=200;renderHistory()};$('moreHistory').onclick=moreHistory;
$('allHistory').onclick=async()=>{state.allBusy=true;state.stop=false;updateHistoryControls();while(!state.stop&&!state.allLoaded){await moreHistory();if(state.error)break;await new Promise(resolve=>setTimeout(resolve,100))}state.allBusy=false;updateHistoryControls();renderHistory()};$('stopHistory').onclick=()=>{state.stop=true};
$('historyDialog').addEventListener('close',()=>{state.stop=true});
$('exportHistory').onclick=()=>{const rows=state.ordered.slice().reverse();download('GOD-PREDITOR-history.csv','id,coefficient,timestamp_utc\n'+rows.map(r=>`${JSON.stringify(r.id)},${r.coefficient},${new Date(r.timestamp).toISOString()}`).join('\n'),'text/csv;charset=utf-8')};
$('exportJournal').onclick=async()=>{if(state.mode==='last10'){download('GOD-PREDITOR-last10-journal.json',JSON.stringify({version:'last10-source-time-v2',scope:'latest_100_server_records',total:state.last10?.statistics?.total??0,signals:state.last10?.signals??[]},null,2),'application/json');return;}await loadServerJournal();download('GOD-PREDITOR-server-journal.json',JSON.stringify({version:CONFIG.VERSION,scope:'shared_server',complete:state.journalComplete,exportedAt:new Date(now()).toISOString(),signals:journal},null,2),'application/json')};
$('refreshData').onclick=()=>state.mode==='last10'?pollLast10():poll();
for(const[id,key]of[['spiderVisible','spider'],['economyMode','economy'],['vividMode','vivid']])$(id).onchange=()=>{prefs[key]=$(id).checked;applyPrefs();scene.resize()};
$('pageBrightness').oninput=()=>{prefs.brightness=Number($('pageBrightness').value);applyPrefs()};
for(const d of document.querySelectorAll('dialog'))d.addEventListener('click',e=>{if(e.target===d&&e.clientX<d.getBoundingClientRect().left)d.close()});
setInterval(()=>{$('clock').textContent=formatTime(now())+' КИЕВ';renderData();renderSignal()},1000);
setInterval(()=>{pollLast10();if(state.mode!=='last10')poll();},5000);document.addEventListener('visibilitychange',()=>{if(!document.hidden){pollLast10();if(state.mode!=='last10')poll();}});window.addEventListener('online',()=>{pollLast10();if(state.mode!=='last10')poll();});
renderStats();await pollLast10();
