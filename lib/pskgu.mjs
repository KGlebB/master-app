import { decodePskgu, pageLimit, parsePskgu, pskguURL, PskguError } from './pskgu-parser.mjs';

const scheduleFile = 'calendar/schedule.json';
const statusFile = 'calendar/status.json';
// Pskov uses Moscow time (UTC+03). Calendar display settings and the OS
// time zone must not move the two daily checks.
const dayMs = 86_400_000;
const morning = (7 * 60 + 30 - 180) * 60_000;
const evening = (18 * 60 + 15 - 180) * 60_000;
export function nextPskguCheck(ms) {
  const day = Math.floor(ms / dayMs) * dayMs;
  if (ms < day + morning) return day + morning;
  if (ms < day + evening) return day + evening;
  return day + dayMs + morning;
}
export function lastPskguCheck(ms) {
  const day = Math.floor(ms / dayMs) * dayMs;
  if (ms >= day + evening) return day + evening;
  if (ms >= day + morning) return day + morning;
  return day - dayMs + evening;
}
export function pskguServerFresh(status, nowMs = Date.now()) {
  const scheduled = status?.history?.findLast?.(r => r?.mode === 'server' && r.scheduledAt);
  const checked = Date.parse(scheduled?.scheduledAt || (status?.commandId ? null : status?.checkedAt));
  return status?.mode === 'server' && checked <= nowMs &&
    checked >= lastPskguCheck(nowMs - 5 * 60_000);
}
const moscow = value => new Date(Date.parse(value) + 3 * 3600_000).toISOString().slice(0, 10);
const covers = (periods, day) => periods.some(p => p.from <= day && day <= p.to);
const cmp = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const sortLessons = (a, b) => cmp(a.start, b.start) || cmp(a.id, b.id);
const selected = lesson => ['sourceId','start','end','title','type','groups','room','cancelled']
  .map(key => lesson[key] || '');
const sameLesson = (a, b) => JSON.stringify(selected(a)) === JSON.stringify(selected(b));

async function digest(value) {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
    x => x.toString(16).padStart(2, '0')).join('');
}

async function read(disk, path) {
  try {
    const value = JSON.parse(await disk.read(path));
    if (value?.v !== 1) throw Error('Неизвестная версия данных расписания.');
    return value;
  } catch (error) {
    if (error.status === 404) return null;
    throw error;
  }
}

async function put(disk, path, value, guard) {
  const text = JSON.stringify(value);
  await guard();
  try {
    await disk.write(path, text, { overwrite: true });
  } catch (error) {
    // A lost acknowledgement must not create a second revision.
    if (await disk.read(path).catch(() => null) !== text) throw error;
  }
}

// A match based on subject or slot is advisory. Never carry an actual-time
// link to another lesson on the strength of that guess alone.
function plausible(a, b) {
  return !a.sourceId && !b.sourceId && (
    (a.start === b.start && a.end === b.end && (a.groups === b.groups || a.title === b.title)) ||
    (a.title === b.title && a.type === b.type && a.groups === b.groups)
  );
}

function diffLessons(previous, incoming, at) {
  const oldPeriods = previous?.periods || [];
  const { periods } = incoming;
  const old = new Map((previous?.lessons || []).map(l => [l.id, l]));
  const items = [];
  const lessons = [];
  const missing = new Map();
  const push = (kind, before, after) => {
    if (previous && (before?.start >= at || after?.start >= at)) items.push({ kind, before, after });
  };
  const fresh = [];
  for (const row of incoming.lessons) {
    const match = old.get(row.id);
    if (!match) { fresh.push(row); continue; }
    old.delete(row.id);
    lessons.push(row);
    if (sameLesson(match, row)) continue;
    const moved = row.start !== match.start || row.end !== match.end;
    push(row.cancelled ? 'Отменено' : moved ? 'Перенесено' : 'Изменено', match, row);
  }
  // Missing coverage is different from a missing row on a verified date.
  const removed = [];
  for (const row of old.values()) {
    const day = moscow(row.start);
    if (row.start < at) { lessons.push(row); continue; }
    if (covers(periods, day)) { removed.push(row); continue; }
    const interval = [...oldPeriods, ...(previous.unverified || [])].find(p => covers([p], day))
      || { from: day, to: day };
    if (!missing.has(interval.from)) {
      missing.set(interval.from, interval);
      if (!row.unverified) push('Период требует проверки', row, null);
    }
    lessons.push({ ...row, unverified: true });
  }
  const possible = new Set();
  const linked = new Set();
  for (const row of fresh) {
    lessons.push(row);
    const candidates = removed.filter(r => plausible(r, row));
    if (candidates.length === 1 && fresh.filter(n => plausible(candidates[0], n)).length === 1) {
      const before = candidates[0];
      linked.add(before);
      push(row.cancelled ? 'Отменено' : row.start !== before.start || row.end !== before.end
        ? 'Возможный перенос' : 'Изменено', before, row);
    } else if (candidates.length) {
      candidates.forEach(r => possible.add(r));
      push('Возможный перенос', null, row);
    } else {
      push(row.cancelled ? 'Отменено' : covers(oldPeriods, moscow(row.start))
        ? 'Добавлено' : 'Опубликовано', null, row);
    }
  }
  for (const row of removed) {
    if (!linked.has(row)) push(possible.has(row) ? 'Возможный перенос' : 'Исчезло из расписания', row, null);
  }
  return { lessons: lessons.sort(sortLessons), items, unverified: [...missing.values()] };
}

export async function revisePskgu(previous, page, at, notify = false) {
  if (previous && (!Array.isArray(previous.lessons) || !Array.isArray(previous.changes) ||
      !Array.isArray(previous.periods) || !/^[a-f0-9]{64}$/.test(previous.revision))) {
    throw Error('Повреждена версия расписания.');
  }
  const { periods } = page;
  const incoming = await Promise.all(page.lessons.map(async row => ({
    ...row, id: 'pskgu-' + await digest(row.sourceId ? ['source', row.sourceId] : selected(row))
  })));
  const unique = new Map();
  for (const row of incoming) {
    if (unique.has(row.id) && !sameLesson(unique.get(row.id), row)) throw new PskguError('duplicate');
    unique.set(row.id, row);
  }
  const { lessons, items, unverified } = diffLessons(previous,
    { periods, lessons: [...unique.values()].sort(sortLessons) }, at);
  const fingerprint = await digest([periods, lessons.map(l => [...selected(l), !!l.unverified]), unverified]);
  if (fingerprint === previous?.fingerprint) return previous;
  const revision = await digest([previous?.revision || '', fingerprint]);
  const changes = previous?.changes?.slice() || [];
  if (items.length) changes.push({ id: revision, at, items, notify });
  return { v: 1, revision, fingerprint, periods, unverified, lessons, changes,
    changedAt: items.length ? at : previous?.changedAt || null, publishedAt: at };
}

async function browserPage(signal, fetchFn) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25_000);
  const cancel = () => controller.abort();
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    signal?.throwIfAborted();
    const res = await fetchFn(pskguURL, { signal: controller.signal, mode: 'cors', redirect: 'error',
      credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' });
    if (res.status !== 200 || res.redirected || !res.body || Number(res.headers.get('content-length')) > pageLimit) {
      throw new PskguError(res.redirected ? 'redirect' : res.status !== 200 ? 'denied' : 'incomplete');
    }
    const reader = res.body.getReader();
    let used = 0;
    const bytes = new Uint8Array(pageLimit);
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        if (used + value.byteLength > pageLimit) throw new PskguError('size');
        bytes.set(value, used);
        used += value.byteLength;
      }
    } finally { await reader.cancel().catch(() => {}); }
    return decodePskgu(bytes.subarray(0, used), res.headers.get('content-type'));
  } catch (e) {
    if (controller.signal.aborted) throw new PskguError('timeout');
    throw e;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }
}

// Server callers MUST supply the isolated loader. The browser path is explicit
// and never attempts a third-party relay or an opaque no-cors fetch.
export async function refreshPskgu(disk, { mode = 'browser', signal, load, fetch: fetchFn = globalThis.fetch,
  notify = false, now = new Date(), scheduledAt = null, commandId = null, manualCheck = null, guard = async () => {} } = {}) {
  if (!['browser','server'].includes(mode) || (mode === 'server' && !load)) throw Error('Нужен сборщик.');
  const checkedAt = now.toISOString();
  const ensure = async () => { signal?.throwIfAborted(); await guard(); };
  await ensure();
  await disk.ensureDir('calendar');
  const [previous, old] = await Promise.all([read(disk, scheduleFile), read(disk, statusFile)]);
  // A browser with an old opt-in must not add requests between server checks
  // or consume a change before the server can notify subscribed devices.
  if (mode === 'browser' && old?.mode === 'server') {
    return { schedule: previous, status: old };
  }
  let schedule = previous, error = '';
  let raw;
  try { raw = await (mode === 'server' ? load(signal) : browserPage(signal, fetchFn)); }
  catch (e) { error = e instanceof PskguError ? e.message : new PskguError('network').message; }
  if (!error) {
    try {
      schedule = await revisePskgu(previous, parsePskgu(raw), checkedAt, mode === 'server' && notify);
    } catch (e) { error = e instanceof PskguError ? e.message : 'Не удалось проверить версию расписания.'; }
  }
  if (mode === 'browser') {
    const current = await read(disk, scheduleFile);
    if (current?.revision !== previous?.revision) throw Error('Расписание обновлено на другом устройстве.');
  }
  if (schedule !== previous) await put(disk, scheduleFile, schedule, ensure);
  const periods = schedule?.periods || [];
  const history = (old?.history || []).filter(item => Date.parse(item.at) > now - 86400_000 && item.at <= checkedAt);
  history.push({ at: checkedAt, ok: !error, changed: schedule !== previous, mode,
    scheduledAt: mode === 'server' ? scheduledAt : null, ...(commandId ? {commandId} : {}) });
  const status = { v: 1, mode, checkedAt, ...(commandId ? {commandId} : {}), successAt: error ? old?.successAt || schedule?.publishedAt || null : checkedAt,
    ...(mode === 'server' && manualCheck === 1 ? { manualCheck } : {}),
    changedAt: schedule?.changedAt || null, from: periods[0]?.from || '', to: periods.at(-1)?.to || '',
    error, history: history.slice(-200), revision: schedule?.revision || null };
  await put(disk, statusFile, status, ensure);
  return { schedule, status };
}
