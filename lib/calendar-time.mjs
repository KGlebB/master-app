// Wall-clock dates belong to the service zone. Instants and elapsed time use UTC.
const DAY = 86_400_000;
const clocks = new Map();
function clock(zone) {
  if (!clocks.has(zone)) {
    try {
      clocks.set(zone, new Intl.DateTimeFormat('en-GB', {
        timeZone: zone || undefined, calendar: 'gregory', hourCycle: 'h23',
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit',
      }));
    } catch { throw new Error('Неизвестный часовой пояс.'); }
  }
  return clocks.get(zone);
}

function parts(ms, zone) {
  if (!Number.isFinite(ms)) throw new Error('Неверные дата и время.');
  const result = {};
  for (const { type, value } of clock(zone).formatToParts(ms)) result[type] = value;
  return result;
}

export function zoned(iso, zone = '') {
  const ms = typeof iso === 'string' ? Date.parse(iso) : Number(iso);
  const { year, month, day, hour, minute } = parts(ms, zone);
  return year.padStart(4, '0') + '-' + month + '-' + day + 'T' + hour + ':' + minute;
}

function civil(text) {
  const ms = Date.parse(text + 'Z');
  if (!/^\d{4}-\d\d-\d\dT[0-2]\d:[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?$/.test(text) ||
      text.startsWith('0000-') || !Number.isFinite(ms) || !new Date(ms).toISOString().startsWith(text)) {
    throw new Error('Укажите корректные дату и время.');
  }
  return ms;
}

// Encode the displayed date as a number to measure this instant's actual UTC
// offset. Date.UTC would reinterpret years 1 to 99 as 1901 to 1999.
function wall(ms, zone) {
  const p = parts(ms, zone);
  const d = new Date(ms);
  d.setUTCFullYear(+p.year, p.month - 1, +p.day);
  d.setUTCHours(+p.hour, +p.minute, +p.second);
  return d.getTime();
}

function locate(target, zone, boundary = false) {
  // Both sides of a clock change can map to the same wall time. Choose the
  // first occurrence consistently. Validate candidates against the zone.
  const offsets = new Set([target - DAY, target, target + DAY].map(t => wall(t, zone) - t));
  const times = [...offsets].map(offset => target - offset).sort((a, b) => a - b);
  for (const time of times) if (wall(time, zone) === target) return time;
  if (!boundary) throw new Error('В этом часовом поясе выбранное время пропущено при переводе часов.');

  // A gap can cover midnight, or even the entire date. The day starts at
  // the first existing instant on or after its requested local boundary.
  let low = times[0], high = times.at(-1);
  while (high - low > 1) {
    const mid = low + Math.floor((high - low) / 2);
    if (wall(mid, zone) < target) low = mid;
    else high = mid;
  }
  return high;
}

export function utc(local, zone = '') {
  return new Date(locate(civil(local), zone)).toISOString();
}

// Older calendars kept a plan alongside the timer segments started from it.
// Match the full history before filtering by date: the work can be on another day.
export function calendarIntervals(records) {
  const tracked = new Set();
  for (const r of records) {
    if (r.kind === 'work' && r.sourceType === 'plan' && r.sourceId) tracked.add(r.sourceId);
  }
  return records.filter(r => r.kind === 'work' || (r.kind === 'plan' && r.end && !tracked.has(r.id)));
}

// Input intervals are sorted once. Extend a group's union only by its
// uncovered suffix, including when old timer segments overlap after edits.
function extend(group, start, end) {
  group.ms += Math.max(0, end - Math.max(start, group.end));
  group.end = Math.max(group.end, end);
}

export function calendarStats(records, fromDay, throughDay, zone = '', nowMs = Date.now()) {
  const first = civil(fromDay + 'T00:00'), last = civil(throughDay + 'T00:00');
  if (last < first || !Number.isFinite(nowMs)) throw new Error('Неверный период статистики.');
  const from = locate(first, zone, true), until = locate(last + DAY, zone, true);
  const spans = [];
  for (const record of calendarIntervals(records)) {
    const start = Math.max(from, Date.parse(record.start));
    const end = Math.min(until, record.end === '' ? nowMs : Date.parse(record.end));
    if (start < end) spans.push({ record, start, end });
  }
  spans.sort((a, b) => a.start - b.start || a.end - b.end);
  const occupied = { ms: 0, end: from }, groups = new Map();
  for (const { record, start, end } of spans) {
    const key = record.kind === 'plan' ? 'plan:' + record.id :
      record.sourceType === 'lesson' && record.sourceId ? 'lesson:' + record.sourceId :
      'work:' + (record.groupId || record.id);
    if (!groups.has(key)) groups.set(key, { record, ms: 0, end: from });
    extend(groups.get(key), start, end);
    extend(occupied, start, end);
  }
  let total = 0;
  const items = [...groups.values()].map(({ record, ms }) => {
    total += ms;
    return { record, minutes: ms / 60_000 };
  });
  return { busy: occupied.ms / 60_000, total: total / 60_000, items };
}
