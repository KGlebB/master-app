export const pskguURL = 'https://rasp.pskgu.ru/preps/nikiforovgb.html';
export const pageLimit = 3 * 1024 * 1024;

const reasons = {
  range: 'Неверный или повторяющийся период расписания.',
  date: 'Дата занятия недействительна или выходит за границы периода.',
  time: 'Неверное время или пустой интервал занятия.',
  lesson: 'Неполные или недопустимые данные занятия.',
  duplicate: 'Идентификатор занятия встречается с разными данными.',
  encoding: 'Неподдерживаемая кодировка страницы ПсковГУ.',
  type: 'ПсковГУ не вернул страницу HTML.',
  size: 'Ответ ПсковГУ превышает допустимый размер.',
  incomplete: 'Страница расписания загружена не полностью.',
  teacher: 'Не удалось подтвердить преподавателя.',
  login: 'ПсковГУ требует входа.',
  structure: 'Неизвестная структура страницы преподавателя.',
  empty: 'На странице не найдено ни одного подтверждённого периода.',
  proxy: 'Локальный прокси расписания недоступен или отказал в соединении.',
  tls: 'Не удалось проверить защищённое соединение с ПсковГУ.',
  redirect: 'ПсковГУ перенаправил запрос на другой адрес.',
  denied: 'ПсковГУ отклонил запрос расписания.',
  timeout: 'Истекло время ожидания ответа ПсковГУ.',
  network: 'Нет доступа к расписанию ПсковГУ. Проверьте подключение.'
};

export class PskguError extends Error {
  constructor(code) {
    super(reasons[code] || reasons.structure);
    this.code = code;
  }
}
const requireData = (ok, code) => { if (!ok) throw new PskguError(code); };

export function decodePskgu(bytes, type) {
  requireData(bytes.byteLength <= pageLimit, 'size');
  requireData(/^text\/html(?:;|$)/i.test(type || ''), 'type');
  const label = type.match(/charset\s*=\s*["']?([a-z0-9_-]+)/i)?.[1]?.toLowerCase() || 'utf-8';
  requireData(['utf-8','utf8','windows-1251','cp1251'].includes(label), 'encoding');
  try { return new TextDecoder(label, { fatal: true }).decode(bytes); }
  catch { throw new PskguError('encoding'); }
}

function dateOf(text) {
  const day = text.replace(/^(\d\d)\.(\d\d)\.(20\d\d)$/, '$3-$2-$1');
  requireData(/^20[2-9]\d-\d\d-\d\d$/.test(day) && Number.isFinite(Date.parse(day)) &&
    new Date(day).toISOString().slice(0, 10) === day, 'date');
  return day;
}

// The source uses Pskov civil time. Accepted years start in 2020 (UTC+03).
function instant(day, time) {
  requireData(/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time), 'time');
  return new Date(day + 'T' + time + ':00+03:00').toISOString();
}

function clean(value) {
  requireData(typeof value === 'string' && value.length <= 2048 && !/[<>\u0000-\u0008\u000b-\u001f\ufffd]/.test(value), 'lesson');
  return value.replace(/&nbsp;|&#160;/gi, ' ').replace(/&quot;/gi, '"').replace(/&amp;/gi, '&')
    .replace(/\s+/gu, ' ').trim().normalize('NFC');
}

// The published teacher table can put "(п/г 2)" at the end of the subject.
// Keep the source strings untouched for revision matching and old lesson IDs.
export function lessonDetails({ title, groups = '' }) {
  const raw = { title, groups, subgroup: '' };
  const suffix = /^(.+?)\s+\((?:п\/г|подгруппа)\s*№?\s*([1-9]\d?)\)$/iu;
  const subject = title.match(suffix), group = groups.match(suffix);
  if (Boolean(subject) === Boolean(group) || /[,;]/u.test(groups)) return raw;
  const name = subject?.[1] ?? title, audience = group?.[1] ?? groups;
  if (/(?:п\/г|подгрупп)/iu.test(name + ' ' + audience)) return raw;
  return { title: name, groups: audience, subgroup: (subject || group)[2] };
}

function lesson(period, row) {
  const day = dateOf(row.date);
  requireData(day >= period.from && day <= period.to, 'date');
  const start = instant(day, row.start), end = instant(day, row.end);
  requireData(end > start, 'time');
  const title = clean(row.title);
  const sourceId = row.sourceId || '';
  requireData(title && (!sourceId || /^[a-zA-Z0-9._-]{1,100}$/.test(sourceId)), 'lesson');
  const groups = [...new Set(clean(row.groups).split(/[,;]\s*/).map(g => g.trim()).filter(Boolean))].sort().join(', ');
  return { sourceId, start, end, title, type: clean(row.type), room: clean(row.room),
    groups, cancelled: row.cancelled === true };
}

function validatePeriods(blocks) {
  requireData(blocks.length > 0, 'empty');
  const lessons = [], periods = [];
  for (const { from, to, rows } of blocks) {
    const period = { from: dateOf(from), to: dateOf(to) };
    requireData(period.from <= period.to, 'range');
    periods.push(period);
    for (const row of rows) lessons.push(lesson(period, row));
  }
  periods.sort((a,b) => a.from.localeCompare(b.from));
  requireData(periods.every((p, i) => !i || p.from > periods[i - 1].to), 'range');
  return { periods, lessons };
}

// The canonical teacher page is a shell. Its complete weekly tables are
// embedded as inert application/x-pskgu-week-html payloads. No DOM, scripts,
// references or instructions from that document are executed or followed.
export const pskguTeacher = 'Никифоров Г.Б.';
const teacherName = value => value.replace(/\s+/gu, '');
const named = value => teacherName(value || '') === teacherName(pskguTeacher);

function attributes(text) {
  const values = Object.create(null);
  const token = /\s+([a-zA-Z][\w:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'))?/y;
  let pos = 0;
  const raw = text.trimEnd().replace(/\/$/, '').trimEnd();
  while (pos < raw.length) {
    token.lastIndex = pos;
    const hit = token.exec(raw);
    requireData(hit && !(hit[1] in values), 'structure');
    values[hit[1]] = hit[2] ?? hit[3] ?? '';
    pos = token.lastIndex;
  }
  return values;
}

// Bounded LZSS stream: non-zero bytes are literals, 00 00 escapes a zero,
// 00 01 introduces a 16-bit backward distance and an 8-bit copy length.
function unpack(data, size) {
  let input;
  try { input = atob(data.replace(/\s/g, '')); }
  catch { throw new PskguError('incomplete'); }
  const output = new Uint8Array(size);
  let cursor = 0;
  for (let i = 0; i < input.length;) {
    requireData(cursor < size, 'incomplete');
    const byte = input.charCodeAt(i++);
    if (byte) { output[cursor++] = byte; continue; }
    const code = input.charCodeAt(i++);
    if (code === 0) { output[cursor++] = 0; continue; }
    requireData(code === 1 && i + 3 <= input.length, 'incomplete');
    const distance = input.charCodeAt(i++) * 256 + input.charCodeAt(i++);
    const count = input.charCodeAt(i++);
    requireData(distance > 0 && distance <= cursor && count > 0 && cursor + count <= size, 'incomplete');
    const start = cursor - distance;
    for (let j = 0; j < count; j++) output[cursor++] = output[start + j];
  }
  requireData(cursor === size, 'incomplete');
  return decodePskgu(output, 'text/html; charset=utf-8');
}

// Read only the small, balanced HTML vocabulary used in a week. Reject
// truncated or ambiguous trees instead of silently repairing a broken row.
function tree(html) {
  const root = { children: [] }, stack = [root];
  const token = /<\/?([a-zA-Z0-9]+)([^<>]{0,4096})>|[^<>]+/y;
  let pos = 0;
  while (pos < html.length) {
    token.lastIndex = pos;
    const part = token.exec(html), parent = stack.at(-1);
    requireData(part && stack.length <= 32, 'structure');
    pos = token.lastIndex;
    if (!part[1]) { parent.children.push(part[0]); continue; }
    const tag = part[1].toLowerCase();
    requireData(/^(div|h[1-6]|br|table|thead|tbody|tr|td|th|b|strong|span|small|a|time|s|del|em)$/.test(tag), 'structure');
    if (part[0].startsWith('</')) {
      requireData(parent.tag === tag && !part[2].trim(), 'incomplete');
      stack.pop();
    } else {
      const node = { tag, attrs: attributes(part[2]), children: [] };
      parent.children.push(node);
      if (tag !== 'br') stack.push(node);
    }
  }
  requireData(stack.length === 1, 'incomplete');
  return root;
}

function find(node, name) {
  const found = [];
  function visit(n) {
    if (typeof n === 'string') return;
    if (n.attrs?.class?.split(/\s+/).includes(name)) found.push(n);
    n.children.forEach(visit);
  }
  visit(node);
  return found;
}

function label(node) {
  return typeof node === 'string' ? node : node.tag === 'br' ? ' ' : node.children.map(label).join(' ');
}

function extractCell(cell, day) {
  const rows = [];
  for (const child of cell.children) {
    if (typeof child === 'string' && !child.trim()) continue;
    requireData(child.tag === 'div' && /^lesscount\d+\b/.test(child.attrs.class || ''), 'lesson');
    const subjects = find(child, 'lessonsubject');
    requireData(subjects.length === 1, 'lesson');
    const values = classes => classes.flatMap(name => find(child, name)).map(n => clean(label(n))).join(', ');
    const groups = [...find(child,'lessonprep'), ...find(child,'lessongroups')].flatMap(group => {
      const names = group.children.filter(n => n.tag === 'h6');
      const links = names.flatMap(n => n.children.filter(c => c.tag === 'a'));
      return (links.length ? links : [group]).map(n => clean(label(n)));
    });
    const cancelled = child.attrs['data-cancelled'];
    requireData(cancelled === undefined || cancelled === 'true' || cancelled === 'false', 'lesson');
    rows.push({ date: day, start: cell.attrs['data-start'], end: cell.attrs['data-end'],
      title: label(subjects[0]), type: values(['lessontype']), room: values(['lessonaud']),
      groups: groups.join(', '), sourceId: child.attrs['data-lesson-id'],
      cancelled: cancelled === 'true' || child.attrs.class.split(/\s+/).includes('cancelled') });
  }
  return rows;
}

function readWeek(attrs, html) {
  const doc = tree(html);
  const from = dateOf(attrs['data-week-start-iso'] || ''), to = dateOf(attrs['data-week-end-iso'] || '');
  const tables = find(doc, 'schedule-table');
  requireData(tables.length === 1 && named(attrs['data-schedule-entity']), 'teacher');
  const heads = find(doc, 'weekhead');
  requireData(heads.length === 1 && heads[0].children.some(n => n.tag === 'h3' && named(label(n))), 'teacher');
  const headers = find(tables[0], 'schedule-time-row');
  requireData(headers.length === 1, 'structure');
  const times = headers[0].children.filter(c => c.attrs?.['data-pair-index']);
  requireData(times.length > 0 && times.length <= 24, 'time');
  const daily = (attrs['data-calendar-days'] || '').split(',');
  const days = find(tables[0], 'schedule-day-row');
  requireData(days.length === daily.length && days.length >= 1 && days.length <= 7, 'incomplete');
  const rows = [];
  let activeDays = 0, slots = 0;
  days.forEach((day, i) => {
    const date = dateOf(day.attrs['data-schedule-date-iso'] || '');
    requireData(Date.parse(date) === Date.parse(from) + i * 86400_000 &&
      (i !== days.length - 1 || date === to), 'date');
    const cells = find(day, 'lesson');
    requireData(cells.length === times.length, 'incomplete');
    let count = 0, mask = 0;
    cells.forEach((cell, j) => {
      const a = cell.attrs;
      requireData(a['data-schedule-date-iso'] === date, 'date');
      requireData(a['data-pair-index'] === String(j + 1) && ['data-pair-index','data-start','data-end']
        .every(k => a[k] === times[j].attrs[k]), 'time');
      const group = extractCell(cell, date);
      if (group.length) { count++; mask += 2 ** j; rows.push(...group); }
    });
    if (count) activeDays++;
    slots += count;
    requireData(daily[i] === [date, count, mask].join(':'), 'incomplete');
  });
  requireData(String(activeDays) === attrs['data-list-days'] && String(slots) === attrs['data-list-slots']
    && find(doc,'lessonsubject').length === rows.length, 'incomplete');
  return { from, to, rows };
}

export function parsePskgu(input) {
  requireData(typeof input === 'string' && input.length <= pageLimit, 'size');
  requireData(!/<input\b[^>]*type\s*=\s*["']?password\b|<form\b[^>]*\b(?:login|auth)\b/i.test(input), 'login');
  requireData(/<\/body>\s*<\/html>\s*$/i.test(input), 'incomplete');
  const title = input.match(/<title>([^<>]{1,256})<\/title>/i)?.[1];
  const canonical = input.match(/<link\b([^<>]{0,1024}\brel=["']canonical["'][^<>]{0,1024})>/i);
  requireData(title && canonical && named(title.split('—')[0]) && attributes(canonical[1]).href === pskguURL, 'teacher');
  const shells = [...input.matchAll(/<div\b([^<>]{0,4096}\bdata-schedule-week=["']\d+["'][^<>]{0,4096})>/gi)];
  requireData(shells.length > 0, 'structure');
  requireData(shells.length <= 240 && shells.length === (input.match(/application\/x-pskgu-week-html/g) || []).length
    && shells.length === (input.match(/\bdata-schedule-week\s*=/g) || []).length, 'incomplete');
  let total = 0;
  const blocks = shells.map((shell, i) => {
    const attrs = attributes(shell[1]);
    const block = input.slice(shell.index + shell[0].length, shells[i+1]?.index);
    const payload = block.match(/<script\b([^<>]{1,2048})>([\s\S]*?)<\/script>\s*<\/div>/i);
    requireData(payload, 'incomplete');
    const meta = attributes(payload[1]);
    requireData(meta.type === 'application/x-pskgu-week-html' && meta.class === 'schedule-week-payload', 'structure');
    const size = Number(meta['data-uncompressed-bytes']);
    total += size;
    requireData(Number.isInteger(size) && size > 0 && size <= 512 * 1024 && total <= 12 * 1024 * 1024, 'size');
    requireData(meta['data-payload-encoding'] === 'lzss-b64', 'encoding');
    return readWeek(attrs, unpack(payload[2], size));
  });
  return validatePeriods(blocks);
}
