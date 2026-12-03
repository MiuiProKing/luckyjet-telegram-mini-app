const PROJECT_URL = 'https://kzjrybvihuilqvxjqbxj.supabase.co';
const PUBLISHABLE_KEY = 'sb_publishable_OaE6dhnoxwO0_Pv8sg_h-w_aun_qdoa';
const TABLE = 'rocket_queen_rounds';
const TOPIC = 'realtime:rocket-queen-rounds';
const SELECT = 'id,source_seq,coefficient,round_timestamp,completed,estimated,origin';
export const HISTORY_LIMIT = 2000;

function toRound(row) {
  if (typeof row?.id !== 'string' || !row.id || row.completed !== true ||
      row.estimated !== false || row.origin !== 'live') return null;
  const timestamp = Date.parse(row.round_timestamp);
  const coefficient = Number(row.coefficient);
  const sequence = Number(row.source_seq);
  if (!Number.isFinite(timestamp) || timestamp <= 0 || !Number.isFinite(coefficient) ||
      coefficient < 1 || !Number.isSafeInteger(sequence) || sequence <= 0) return null;
  return { id: row.id, coefficient, timestamp, sequence };
}

async function fetchPage(limit, cursor) {
  const url = new URL('/rest/v1/' + TABLE, PROJECT_URL);
  url.search = new URLSearchParams({
    select: SELECT,
    completed: 'is.true',
    estimated: 'is.false',
    origin: 'eq.live',
    order: 'round_timestamp.desc,source_seq.desc',
    limit: String(limit),
  });
  if (cursor) {
    const time = new Date(cursor.timestamp).toISOString();
    url.searchParams.set('or', '(round_timestamp.lt.' + time +
      ',and(round_timestamp.eq.' + time + ',source_seq.lt.' + cursor.sequence + '))');
  }

  const response = await fetch(url, {
    headers: { apikey: PUBLISHABLE_KEY, accept: 'application/json' },
    cache: 'no-store',
    credentials: 'omit',
    signal: AbortSignal.timeout(7500),
  });
  if (!response.ok) throw new Error('HTTP ' + response.status);
  const rows = await response.json();
  if (!Array.isArray(rows)) throw new Error('некорректный ответ');
  return { rows: rows.map(toRound).filter(Boolean), length: rows.length };
}

export function createRocketQueenFeed(onUpdate) {
  let rounds = [];
  let lastSync = 0;
  let error = '';
  let realtime = false;
  let historyLoaded = false;
  let pending;
  let running = false;
  let socket;
  let heartbeat;
  let reconnectTimer;
  let joinTimer;
  let pollTimer;
  let nextRetry = 1000;
  let subscriptionId;
  let nextRef = 0;
  let lastSocketMessage = 0;

  function notify() {
    onUpdate({ rounds, lastSync, error, realtime });
  }

  function accept(incoming) {
    if (incoming.length) {
      const unique = new Map(rounds.map(round => [round.id, round]));
      let changed = false;
      for (const round of incoming) {
        const previous = unique.get(round.id);
        if (!previous || previous.timestamp !== round.timestamp ||
            previous.coefficient !== round.coefficient || previous.sequence !== round.sequence) {
          unique.set(round.id, round);
          changed = true;
        }
      }
      if (changed) {
        rounds = [...unique.values()].sort((a, b) =>
          b.timestamp - a.timestamp || b.sequence - a.sequence).slice(0, HISTORY_LIMIT);
      }
    }
    lastSync = Date.now();
    error = '';
    notify();
  }

  function refresh() {
    if (!running || pending) return pending;
    pending = (async () => {
      try {
        if (!historyLoaded) {
          const first = await fetchPage(1000);
          if (!running) return;
          accept(first.rows);
          const cursor = first.rows.at(-1);
          if (first.length === 1000 && cursor) {
            const second = await fetchPage(HISTORY_LIMIT - 1000, cursor);
            if (!running) return;
            accept(second.rows);
          }
          historyLoaded = true;
        } else {
          const page = await fetchPage(100);
          if (running) accept(page.rows);
        }
      } catch (cause) {
        if (running) {
          error = /^HTTP \d+$/.test(cause.message) ? cause.message : 'нет связи';
          notify();
        }
      } finally {
        pending = undefined;
      }
    })();
    return pending;
  }

  function connect() {
    if (!running) return;
    const url = new URL('/realtime/v1/websocket', PROJECT_URL);
    url.protocol = 'wss:';
    url.search = new URLSearchParams({ apikey: PUBLISHABLE_KEY, vsn: '1.0.0' });
    const current = new WebSocket(url);
    socket = current;
    subscriptionId = undefined;
    const joinRef = String(++nextRef);
    let joined = false;
    joinTimer = setTimeout(() => current.close(), 15000);
    current.addEventListener('open', () => {
      lastSocketMessage = Date.now();
      current.send(JSON.stringify({
        topic: TOPIC, event: 'phx_join', ref: joinRef, join_ref: joinRef,
        payload: { config: { postgres_changes: [{ event: 'INSERT', schema: 'public', table: TABLE }], private: false } },
      }));
      heartbeat = setInterval(() => {
        if (Date.now() - lastSocketMessage > 45000) current.close();
        else if (current.readyState === WebSocket.OPEN) {
          current.send(JSON.stringify({
            topic: 'phoenix', event: 'heartbeat', payload: {}, ref: String(++nextRef),
          }));
        }
      }, 20000);
    });
    current.addEventListener('message', ({ data }) => {
      if (current !== socket) return;
      lastSocketMessage = Date.now();
      let frame;
      try { frame = JSON.parse(data); } catch { return; }
      if (frame?.topic !== TOPIC) return;
      const { event, ref, payload } = frame;
      if (event === 'phx_error' || event === 'phx_close') {
        current.close();
        return;
      }
      if (event === 'phx_reply' && ref === joinRef) {
        if (payload?.status !== 'ok') {
          current.close();
          return;
        }
        subscriptionId = payload.response?.postgres_changes?.find(change =>
          change.schema === 'public' && change.table === TABLE && change.event === 'INSERT')?.id;
        joined = true;
      }
      if (event === 'system' && payload?.extension === 'postgres_changes' && payload.status === 'ok') {
        clearTimeout(joinTimer);
        realtime = true;
        nextRetry = 1000;
        notify();
        refresh();
      }
      const change = payload?.data;
      if (event !== 'postgres_changes' || !joined || change?.schema !== 'public' ||
          change.table !== TABLE || change.type !== 'INSERT' ||
          (subscriptionId != null && !payload.ids?.includes(subscriptionId))) return;
      const round = toRound(change.record);
      if (round) accept([round]);
    });
    current.addEventListener('error', () => current.close());
    current.addEventListener('close', () => {
      if (current !== socket) return;
      clearTimeout(joinTimer);
      clearInterval(heartbeat);
      socket = undefined;
      realtime = false;
      notify();
      if (!running) return;
      refresh();
      reconnectTimer = setTimeout(connect, nextRetry);
      nextRetry = Math.min(nextRetry * 2, 30000);
    });
  }

  function start() {
    if (running) return;
    running = true;
    refresh();
    connect();
    pollTimer = setInterval(() => {
      if (!realtime || Date.now() - lastSync >= 15000) refresh();
    }, 5000);
  }

  function stop() {
    running = false;
    clearInterval(pollTimer);
    clearInterval(heartbeat);
    clearTimeout(joinTimer);
    clearTimeout(reconnectTimer);
    const current = socket;
    socket = undefined;
    realtime = false;
    if (current && current.readyState < WebSocket.CLOSING) current.close();
  }

  return { start, refresh, stop };
}
