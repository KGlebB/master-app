// One immutable file per change. A field supersedes only the versions the
// editor actually observed. Clocks are used for presentation, never for merging.
import { relationIssues } from './relations.mjs';

// Never extend the v1 defaults: both the normalized request and the stored
// operation have independent hashes, and legacy receipts must stay valid.
const v1 = {
  task: { title: '', owner: 'me', status: 'todo', due: '', priority: 'normal',
    projectIds: [], url: '', notes: '', archived: false },
  project: { title: '', stage: '', notes: '', url: '', archived: false },
  event: { title: '', taskId: '', projectId: '', url: '', at: '', notes: '' },
  settings: { timeZone: '', theme: '' },
};
const defaults = {
  ...v1,
  task: { ...v1.task, placement: '', parentId: '', afterIds: [] },
  project: { ...v1.project, activityId: '' },
  activity: { title: '', notes: '', archived: false },
  milestone: { title: '', projectId: '', taskIds: [], due: '', achievedAt: '', archived: false, notes: '' },
  report: { title: '', taskId: '', at: '', progress: null, activeMinutes: null, estimated: false, eta: '' },
};
function versionFor(kind, patch) {
  if (kind === 'task' && (typeof patch.priority === 'number' || patch.due?.includes('T'))) return 3;
  return Object.hasOwn(v1, kind) && Object.keys(patch).every(field => Object.hasOwn(v1[kind], field)) ? 1 : 2;
}
const fields = {
  title: 'Название', owner: 'Исполнитель', status: 'Статус', due: 'Срок',
  priority: 'Приоритет', projectIds: 'Проекты', url: 'Ссылка', notes: 'Описание',
  archived: 'Архив', stage: 'Этап', timeZone: 'Часовой пояс', theme: 'Тема',
  placement: 'Привязка', parentId: 'Родительская задача', afterIds: 'Блокирующие задачи',
  projectId: 'Проект', activityId: 'Деятельность', taskIds: 'Задачи вехи', achievedAt: 'Достижение вехи',
};
const byKind = { task: 'tasks', project: 'projects', event: 'events',
  activity: 'activities', milestone: 'milestones', report: 'reports' };
const kinds = { task: 'Задача', project: 'Проект', settings: 'Настройки',
  activity: 'Деятельность', milestone: 'Веха', report: 'Отчёт' };
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const newest = (a, b) => compare(b.updatedAt, a.updatedAt) || compare(a.id, b.id);
const recordKey = (kind, id) => kind + '/' + id;
const opPath = id => 'ops/' + id + '.json';
const emptyState = () => ({ tasks: [], projects: [], activities: [], milestones: [], reports: [],
  events: [], settings: {}, conflicts: [], issues: [] });
const idPattern = /^[A-Za-z0-9_-]{1,128}$/;
const backupPattern = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}\.\d{3}Z_[a-f0-9-]{36}\.json$/;
const hashPattern = /^[a-f0-9]{64}$/;
const isObject = v => v && typeof v === 'object' && !Array.isArray(v);

function requireValue(value, msg = 'Повреждены данные журнала.') {
  if (!value) throw new Error(msg);
}
function validId(id) {
  return typeof id === 'string' && idPattern.test(id);
}
function parse(text) {
  try { return JSON.parse(text); }
  catch { throw new Error('Невозможно прочитать сохранённые данные. Проверьте формат файла.'); }
}
async function hash(text) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, '0')).join('');
}
function iso(date) {
  requireValue(typeof date === 'string' && Number.isFinite(Date.parse(date)), 'Некорректная дата.');
  return new Date(date).toISOString();
}
function instant(value) {
  requireValue(/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)$/.test(value)
    && iso(value.slice(0, 10)).slice(0, 10) === value.slice(0, 10), 'Нужны дата и время с часовым поясом.');
  return iso(value);
}
function validate(kind, field, value) {
  if (field === 'priority' && typeof value === 'number') {
    requireValue(Number.isInteger(value) && value >= 1 && value <= 10, 'Укажите целый приоритет от 1 до 10.');
    return value;
  }
  if (field === 'archived' || field === 'estimated') {
    requireValue(typeof value === 'boolean', field === 'archived' ? 'Неверный статус архива.' : 'Неверная отметка оценки.');
    return value;
  }
  if (field === 'progress' || field === 'activeMinutes') {
    requireValue(value === null || (Number.isFinite(value) && value >= 0 && (field !== 'progress' || value <= 100)),
      field === 'progress' ? 'Прогресс должен быть от 0 до 100.' : 'Укажите неотрицательное количество минут.');
    return value;
  }
  if (['projectIds', 'afterIds', 'taskIds'].includes(field)) {
    requireValue(Array.isArray(value) && value.every(validId), 'Неверные ссылки на записи.');
    return [...new Set(value)].sort();
  }
  requireValue(typeof value === 'string' && value.length <= 65536, 'Неверный формат поля.');
  if (field === 'placement') {
    requireValue(!value || (['p:', 'a:'].includes(value.slice(0, 2)) && validId(value.slice(2))),
      'Выберите один проект или деятельность.');
  }
  if (field === 'title') {
    value = value.trim();
    requireValue(value.length > 0, 'Введите название.');
  }
  if (field === 'due' && value) {
    const format = kind === 'task' ? /^\d{4}-\d\d-\d\d(?:T(?:[01]\d|2[0-3]):[0-5]\d)?$/ : /^\d{4}-\d\d-\d\d$/;
    const day = value.slice(0, 10);
    requireValue(format.test(value) && iso(day).slice(0, 10) === day, 'Неверный срок.');
  }
  if (kind === 'report' && field === 'at') return instant(value);
  if ((field === 'achievedAt' || field === 'eta') && value) return instant(value);
  if (field === 'at' && value) return iso(value);
  if (field === 'theme') requireValue(['', 'auto', 'system', 'light', 'dark'].includes(value), 'Неизвестная тема.');
  if (field === 'timeZone' && value) {
    try { new Intl.DateTimeFormat('ru', { timeZone: value }); }
    catch { throw new Error('Неизвестный часовой пояс.'); }
  }
  if (field === 'url' && value) {
    let u;
    try { u = new URL(value); } catch { /* Do not echo private addresses. */ }
    const keys = u ? [...u.searchParams.keys(), ...new URLSearchParams(u.hash.slice(1)).keys()] : [];
    requireValue(u && ['https:', 'http:'].includes(u.protocol) && !u.username && !u.password &&
      !keys.some(key => /^(?:access_token|refresh_token|token|api_key|client_secret)$/i.test(key)),
    'Нужна ссылка HTTP или HTTPS без учётных данных.');
  }
  if (field === 'owner') requireValue(['me', 'dot'].includes(value), 'Неизвестный исполнитель.');
  if (field === 'priority') requireValue(['low', 'normal', 'high'].includes(value), 'Неизвестный приоритет.');
  if (field === 'status') requireValue(['todo', 'doing', 'waiting', 'done', 'error'].includes(value), 'Неизвестный статус.');
  if (['taskId', 'projectId', 'parentId', 'activityId'].includes(field)) {
    requireValue(!value || validId(value), 'Неверная ссылка на запись.');
  }
  return value;
}

function normalize(kind, id, patch) {
  requireValue(Object.hasOwn(defaults, kind) && validId(id) && (kind !== 'settings' || id === 'main'),
    'Неверный тип или идентификатор записи.');
  requireValue(isObject(patch), 'Ожидается набор изменений.');
  const result = {};
  for (const field of Object.keys(patch).sort()) {
    if (['id', '_versions', 'createdAt', 'updatedAt'].includes(field)) continue;
    requireValue(Object.hasOwn(defaults[kind], field), 'Неизвестное или запрещённое поле.');
    result[field] = validate(kind, field, patch[field]);
  }
  return result;
}

async function checkOperation(op, id) {
  requireValue(isObject(op) && [1, 2, 3].includes(op.v) && validId(op.opId) && op.opId === id &&
    validId(op.author) && op.at === iso(op.at) && hashPattern.test(op.request));
  const { sha256, ...body } = op;
  requireValue(sha256 === await hash(JSON.stringify(body)), 'Нарушена целостность записи журнала.');
  const cleaned = normalize(op.kind, op.id, op.patch);
  requireValue(op.v >= versionFor(op.kind, cleaned), 'Поля записи не соответствуют версии журнала.');
  requireValue(same(cleaned, op.patch) && isObject(op.parents) && Object.keys(cleaned).length &&
    same(Object.keys(cleaned), Object.keys(op.parents)));
  for (const ids of Object.values(op.parents)) requireValue(Array.isArray(ids) && ids.every(validId));
  return op;
}

function logEntry(op, record) {
  const common = { opId: op.opId, kind: op.kind, author: op.author, recordId: op.id, recordedAt: op.at };
  if (op.kind === 'event') return { ...record, ...common, at: record.at || op.at };
  if (op.kind === 'report') return { ...record, ...common, id: 'op:' + op.opId };
  const created = Object.hasOwn(op.patch, 'title') && op.parents.title.length === 0;
  return {
    ...common, id: 'op:' + op.opId, at: op.at, taskId: op.kind === 'task' ? op.id : '',
    projectId: op.kind === 'project' ? op.id : op.kind === 'milestone' ? record.projectId : '', url: op.patch.url || '',
    title: kinds[op.kind] + (record.title ? ' · ' + (op.patch.title || record.title) : ''),
    notes: created ? 'Создание' : Object.keys(op.patch).map(field => fields[field]).join(', '),
    changes: structuredClone(op.patch),
  };
}

// The frontier of each field contains every edit not acknowledged by another
// edit of that field. Equal concurrent edits share a value but keep both IDs.
function project(operations, previous, change) {
  const state = emptyState();
  const groups = new Map();
  const ops = [...operations.values()].sort((a, b) => compare(a.opId, b.opId));
  for (const op of ops) {
    const key = recordKey(op.kind, op.id);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(op);
  }
  for (const group of groups.values()) {
    const { kind, id } = group[0];
    const record = { id, _versions: {}, createdAt: group[0].at, updatedAt: group[0].at };
    const writers = new Map();
    for (const op of group) {
      if (op.at < record.createdAt) record.createdAt = op.at;
      if (op.at > record.updatedAt) record.updatedAt = op.at;
      for (const field of Object.keys(op.patch)) {
        if (!writers.has(field)) writers.set(field, new Set());
        writers.get(field).add(op.opId);
      }
    }
    for (const op of group) {
      for (const [field, ids] of Object.entries(op.parents)) {
        for (const parent of ids) {
          const prev = operations.get(parent);
          requireValue(prev && prev.id === id && prev.kind === kind && parent !== op.opId &&
            Object.hasOwn(prev.patch, field), 'Журнал неполон. Повторите синхронизацию.');
          writers.get(field).delete(parent);
        }
      }
    }
    for (const [field, frontier] of writers) {
      const versions = [...frontier];
      requireValue(versions.length > 0);
      record._versions[field] = versions;
      const values = [];
      for (const version of versions) {
        const value = operations.get(version).patch[field];
        if (!values.some(existing => same(existing, value))) values.push(structuredClone(value));
      }
      record[field] = structuredClone(values[0]);
      if (values.length > 1) state.conflicts.push({
        id: [kind, id, field, ...versions].join(':'), kind, recordId: id, field, values, versions,
      });
    }
    if (kind !== 'settings') requireValue(record.title, 'Отсутствует исходная запись карточки.');
    // Read defaults only. A missing placement still has legacy semantics.
    if (kind === 'task') {
      record.parentId ??= '';
      record.afterIds ??= [];
      record.projectIds ??= [];
    }
    if (kind === 'project') record.activityId ??= '';
    if (kind === 'report') requireValue(record.at, 'Некорректный отчёт агента.');
    if (kind === 'settings') state.settings = record;
    else if (kind !== 'event') state[byKind[kind]].push(record);
    if (kind === 'event' || kind === 'report') state.events.push(logEntry(group[0], record));
    else for (const op of group) state.events.push(logEntry(op, record));
  }
  state.events.sort((a, b) => compare(b.at, a.at) || compare(a.id, b.id));
  state.tasks.sort(newest);
  state.projects.sort(newest);
  state.activities.sort(newest);
  state.milestones.sort(newest);
  state.reports.sort((a, b) => compare(b.at, a.at) || compare(b.createdAt, a.createdAt) || compare(b.id, a.id));
  state.conflicts.sort((a, b) => compare(a.id, b.id));
  state.issues = relationIssues(state, previous, change);
  // An older form can create a competing version which loses the deterministic
  // display tie-break. Check the proposed links even when the view hides them.
  if (change && ['task', 'project', 'milestone'].includes(change.kind)
      && state.conflicts.some(c => c.versions.includes(change.opId))) {
    const key = byKind[change.kind];
    const proposed = state[key].map(item => item.id === change.id ? { ...item, ...change.patch } : item);
    relationIssues({ ...state, [key]: proposed }, previous, change);
  }
  return state;
}

function lookup(state, kind, id) {
  if (kind === 'settings') return state.settings.id ? state.settings : null;
  return state[byKind[kind]].find(item => item.id === id);
}

// Bound parallel downloads. The adapter handles transport retries and 202.
async function pool(items, fn, width = 4) {
  let next = 0;
  const results = [];
  async function runner() {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(width, items.length) }, runner));
  return results;
}

const writeAdvice = {
  401: 'Войдите в Яндекс ID снова.',
  403: 'Проверьте права приложения на папку и свободное место на Диске.',
  413: 'Проверьте ограничения Диска на размер файла.',
  423: 'Файл временно заблокирован. Повторите попытку позже.',
  429: 'Превышен лимит запросов к Диску. Повторите попытку позже.',
  507: 'Недостаточно свободного места на Диске. Проверьте доступный объём.',
};
class InvalidBackupMarker extends Error {}

async function put(adapter, path, text) {
  let failure;
  try { await adapter.write(path, text, { overwrite: false }); }
  catch (error) { failure = error; }
  let actual;
  try { actual = await adapter.read(path); }
  catch (error) {
    // Keep useful status codes, never expose signed URLs or response bodies.
    const status = failure?.status ?? error.status;
    const advice = writeAdvice[status] || writeAdvice[error.status] || 'Проверьте подключение и повторите попытку.';
    throw Object.assign(new Error('Запись не подтверждена. ' + advice), { status, retryable: true });
  }
  if (actual !== text) {
    throw Object.assign(new Error('По этому адресу уже хранятся другие данные.'), { status: 409, retryable: false });
  }
}

function metadata(snapshot, name, sha256) {
  const dataAt = snapshot.ops.reduce((at, op) => !at || op.at > at ? op.at : at, null);
  return { name, createdAt: snapshot.createdAt, dataAt, count: snapshot.ops.length, sha256 };
}

// Disk's checksum covers all uploaded bytes, including the operation's own
// checksum. Size and modification time alone cannot authenticate a cold cache.
async function matchesFile(entry, text) {
  return typeof entry.sha256 === 'string' && hashPattern.test(entry.sha256) &&
    new TextEncoder().encode(text).length === entry.size && await hash(text) === entry.sha256;
}

export class Store {
  backupWarnings = [];
  #operations = new Map();
  #stamps = new Map();
  #pending = new Map();
  #ready = false;
  #loaded = false;
  #queue = Promise.resolve();
  #adapter;
  #legacy;
  #trace;
  constructor(adapter, { legacy = false, trace = null } = {}) {
    this.#adapter = adapter;
    this.#legacy = legacy;
    this.#trace = typeof trace === 'function' ? trace : null;
    this.state = emptyState();
  }
  get journalVersion() {
    let version = 1;
    for (const op of this.#operations.values()) version = Math.max(version, op.v);
    return version;
  }
  get hasV2() { return this.journalVersion >= 2; }
  #run(action) {
    const next = this.#queue.then(action);
    this.#queue = next.catch(() => {});
    return next;
  }
  #emit(phase, details = {}) {
    // Diagnostic events contain phase/counts only, never paths or record data.
    try { this.#trace?.(phase, details); } catch { /* metrics must not affect sync */ }
  }
  init({ onPreview = null } = {}) {
    return this.#run(async () => {
      if (!this.#ready) {
        this.#emit('dirs:start');
        // The two top-level directories have no dependency on each other.
        await Promise.all([this.#adapter.ensureDir('ops'), this.#adapter.ensureDir('backups')]);
        this.#ready = true;
        this.#emit('dirs:end');
      }
      return this.#sync(onPreview);
    });
  }
  refresh() { return this.#run(() => this.#sync()); }
  async #coldStart() {
    try {
      const [meta] = await this.#validMetadata(1);
      if (meta) return await this.#snapshot(meta.name, meta);
    } catch {
      // An absent, unreadable or invalid backup must never block a full replay.
    }
    return null;
  }
  async #sync(onPreview = null) {
    // Read the snapshot before listing ops, so valid writes completed during
    // snapshot creation cannot look like missing files in an older listing.
    let snapshot = null;
    if (!this.#loaded) {
      this.#emit('backup:start');
      snapshot = await this.#coldStart();
      this.#emit('backup:end', { count: snapshot?.operations.size ?? 0 });
      // A verified backup is suitable for a clearly-labelled read-only preview.
      // It must never become the live journal, or allow writes before validation.
      if (snapshot && onPreview) {
        try { await onPreview(structuredClone(snapshot.state)); } catch { /* a failed UI preview never affects live validation */ }
      }
    }
    const known = this.#loaded ? this.#operations : snapshot?.operations ?? new Map();
    this.#emit('list:start');
    const entries = await this.#adapter.list('ops');
    this.#emit('list:end', { count: entries.length });
    const stamps = new Map();
    const operations = new Map();
    let misses = 0, checked = 0;
    this.#emit('files:start', { count: entries.length });
    await pool(entries, async entry => {
      const id = entry.name.slice(0, -5);
      requireValue(entry.type === 'file' && entry.name.endsWith('.json') && validId(id) &&
        !stamps.has(id), 'В папке журнала найден неизвестный или повторяющийся файл.');
      const stamp = JSON.stringify([entry.size, entry.modified, entry.revision, entry.sha256]);
      stamps.set(id, stamp);
      const prior = known.get(id);
      const unchanged = prior && (this.#loaded
        ? (entry.modified || entry.sha256 || entry.revision != null) && stamp === this.#stamps.get(id)
        : await matchesFile(entry, JSON.stringify(prior)));
      let logged = prior;
      if (!unchanged) {
        misses++;
        const text = await this.#adapter.read(opPath(id));
        if (entry.sha256) requireValue(await matchesFile(entry, text),
          'Содержимое операции не совпадает с данными Диска. Повторите синхронизацию.');
        logged = await checkOperation(parse(text), id);
      }
      requireValue(!prior || prior.sha256 === logged.sha256, 'Существующая операция была изменена.');
      operations.set(id, logged);
      checked++;
      if (checked % 25 === 0 || checked === entries.length)
        this.#emit('files:progress', { checked, count: entries.length });
      // Read-only requests can overlap, but keep a strict concurrency limit.
      // Disk's existing retry/backoff remains in force for errors and 429.
    }, 8);
    this.#emit('files:end', { count: entries.length, misses });
    for (const id of known.keys()) requireValue(operations.has(id),
      'Операция отсутствует на Диске. Проверьте синхронизацию или резервную копию.');
    this.#emit('projection:start');
    // Every known ID and checksum was validated above. If there are no new
    // IDs, the deterministic projection is already identical.
    const reuse = operations.size === known.size && (this.#loaded || !!snapshot);
    const next = reuse ? (this.#loaded ? this.state : snapshot.state) : project(operations);
    this.#emit('projection:end', { reused: reuse });
    this.#operations = operations;
    this.#stamps = stamps;
    this.#loaded = true;
    this.state = next;
    this.#emit('journal:ready', { count: operations.size });
    return next;
  }
  save(kind, id, patch, options = {}) {
    return this.#run(() => this.#save(kind, id, patch, options));
  }
  // Only a verified journal operation can acknowledge a file from an external client.
  async matchesReceipt(kind, id, patch, { opId, author }) {
    const receipt = this.#operations.get(opId);
    if (!receipt) return false;
    const changes = normalize(kind, id, patch);
    const request = await hash(JSON.stringify([kind, id, author, changes, null]));
    if (receipt.request !== request) throw new Error('Этот ключ уже использован для другого изменения.');
    return true;
  }
  async #save(kind, id, patch, options, conflictId = null) {
    const { author = 'me', opId = crypto.randomUUID() } = options;
    requireValue(validId(author) && validId(opId), 'Неверный идентификатор операции или автора.');
    const changes = normalize(kind, id, patch);
    const request = await hash(JSON.stringify([kind, id, author, changes, conflictId]));
    // Retain the editor's old base even when sync discovers a newer revision.
    // A retry first looks for a durable receipt, including on another device.
    const base = options.base ?? lookup(this.state, kind, id);
    try {
      await this.#sync();
    } catch (error) {
      // Nothing was sent. Leave the editor open with the same operation ID.
      throw Object.assign(error, { opId, retryable: true });
    }
    const prior = this.#operations.get(opId) || this.#pending.get(opId);
    requireValue(!this.#legacy || (!this.hasV2 && versionFor(kind, changes) === 1),
      'В этой версии доступен только просмотр. Обновите приложение для записи.');
    if (prior && prior.request !== request) {
      throw Object.assign(new Error('Номер этой операции уже занят другим изменением.'), { status: 409, opId });
    }
    const current = lookup(this.state, kind, id);
    if (this.#operations.has(opId)) {
      this.#pending.delete(opId);
      return current;
    }
    // Revalidate an external client's references against the fresh journal,
    // after duplicate detection and before publishing any new operation.
    if (options.validateCurrent) options.validateCurrent(this.state);
    if (conflictId) requireValue(this.state.conflicts.some(c => c.id === conflictId),
      'Конфликт уже изменён или разрешён. Обновите данные.');
    let op = prior;
    if (!op) {
      if (base) requireValue(base.id === id && base._versions, 'Исходная версия карточки неизвестна.');
      const at = new Date().toISOString();
      const schema = versionFor(kind, changes) === 1 ? v1 : defaults;
      const delta = !base && kind !== 'settings'
        ? normalize(kind, id, { ...schema[kind], ...changes }) : changes;
      const parents = {};
      for (const field of Object.keys(delta)) {
        if (base && !conflictId && same(delta[field], base[field])) {
          delete delta[field];
          continue;
        }
        const versions = base?._versions[field] ?? [];
        if (!conflictId && this.state.conflicts.some(c =>
          c.kind === kind && c.recordId === id && c.field === field)) {
          throw new Error('Сначала выберите значение спорного поля.');
        }
        parents[field] = [...versions];
      }
      if (!Object.keys(delta).length) return current;
      if ((kind === 'event' || kind === 'report') && current && !conflictId) {
        throw new Error('Событие с этим номером уже записано.');
      }
      const body = { v: versionFor(kind, delta), opId, kind, id, at, author, request, patch: delta, parents };
      op = { ...body, sha256: await hash(JSON.stringify(body)) };
    }
    const next = new Map(this.#operations).set(opId, op);
    const state = project(next, this.state, op); // Validate references before publishing anything.
    try { await put(this.#adapter, opPath(opId), JSON.stringify(op)); }
    catch (error) {
      if (error.status === 409 && !error.retryable) {
        // A racing retry can carry the same intent but a different timestamp.
        // Only an independently verified matching receipt is a success.
        await this.#sync();
        if (this.#operations.get(opId)?.request === request) {
          this.#pending.delete(opId);
          return lookup(this.state, kind, id);
        }
      }
      if (error.retryable) this.#pending.set(opId, op);
      error.opId = opId;
      throw error;
    }
    this.#pending.delete(opId);
    this.#operations = next;
    this.state = state;
    return lookup(state, kind, id);
  }
  resolve(conflictId, value) {
    return this.#run(async () => {
      const conflict = this.state.conflicts.find(c => c.id === conflictId);
      requireValue(conflict, 'Конфликт уже изменён или разрешён. Обновите данные.');
      return this.#save(conflict.kind, conflict.recordId, { [conflict.field]: value }, {}, conflictId);
    });
  }
  backup() {
    return this.#run(async () => {
      await this.#sync();
      const createdAt = new Date().toISOString();
      const name = createdAt.replaceAll(':', '-') + '_' + crypto.randomUUID() + '.json';
      const snapshot = { v: this.journalVersion, createdAt, ops: [...this.#operations.values()].sort((a, b) => compare(a.opId, b.opId)) };
      const data = JSON.stringify(snapshot);
      const meta = metadata(snapshot, name, await hash(data));
      await put(this.#adapter, 'backups/' + name, data);
      // The marker commits only a complete, independently read-back archive.
      await put(this.#adapter, 'backups/' + name + '.ok', JSON.stringify(meta));
      return meta;
    });
  }
  async #meta(name) {
    requireValue(typeof name === 'string' && backupPattern.test(name), 'Недопустимое имя копии.');
    // Only malformed bytes are skippable. A failed download must reach the caller.
    const text = await this.#adapter.read('backups/' + name + '.ok');
    try {
      const meta = parse(text);
      requireValue(meta?.name === name && iso(meta.createdAt) === meta.createdAt &&
        Number.isSafeInteger(meta.count) && meta.count >= 0 &&
        (meta.count === 0 ? meta.dataAt === null : iso(meta.dataAt) === meta.dataAt) &&
        typeof meta.sha256 === 'string' && hashPattern.test(meta.sha256));
      return meta;
    } catch {
      throw new InvalidBackupMarker('Повреждена отметка проверки копии.');
    }
  }
  async #backupNames() {
    const names = new Set((await this.#adapter.list('backups')).filter(e => e.type === 'file').map(e => e.name));
    return [...names].filter(name => backupPattern.test(name) && names.has(name + '.ok')).sort().reverse();
  }
  async #validMetadata(limit, warnings = []) {
    const names = await this.#backupNames();
    limit = Math.trunc(limit);
    const result = [];
    for (let i = 0; i < names.length && result.length < limit;) {
      const batch = names.slice(i, i + Math.min(4, limit - result.length));
      const entries = await pool(batch, async name => {
        try { return await this.#meta(name); }
        catch (error) {
          if (error instanceof InvalidBackupMarker) return null;
          throw error;
        }
      });
      entries.forEach((meta, index) => meta ? result.push(meta) : warnings.push(batch[index]));
      i += batch.length;
    }
    return result;
  }
  async backups(limit = Infinity) {
    const warnings = [];
    this.backupWarnings = warnings;
    return this.#validMetadata(limit, warnings);
  }
  async #snapshot(name, meta = null) {
    meta ??= await this.#meta(name);
    const text = await this.#adapter.read('backups/' + name);
    requireValue(await hash(text) === meta.sha256, 'Контрольная сумма копии не совпадает.');
    const snapshot = parse(text);
    requireValue([1, 2, 3].includes(snapshot?.v) && Array.isArray(snapshot.ops) &&
      same(metadata(snapshot, name, meta.sha256), meta), 'Состав копии не совпадает с описанием.');
    const operations = new Map();
    for (const op of snapshot.ops) {
      requireValue(op?.v <= snapshot.v, 'Версия записи новее формата копии.');
      requireValue(!operations.has(op?.opId), 'Найдены повторные записи в копии.');
      operations.set(op.opId, op);
    }
    await pool(snapshot.ops, op => checkOperation(op, op.opId));
    return { operations, state: project(operations) };
  }
  async verifyBackup(name) {
    return (await this.#snapshot(name)).state;
  }
  async restore(name, emptyAdapter) {
    requireValue(emptyAdapter && emptyAdapter !== this.#adapter, 'Для восстановления нужна отдельная пустая папка.');
    const { operations, state } = await this.#snapshot(name);
    requireValue((await emptyAdapter.list('')).length === 0, 'Папка восстановления уже содержит данные.');
    await emptyAdapter.ensureDir('ops');
    await emptyAdapter.ensureDir('backups');
    for (const [id, op] of operations) await put(emptyAdapter, opPath(id), JSON.stringify(op));
    const restored = await new Store(emptyAdapter).refresh();
    requireValue(same(restored, state), 'Проверка восстановленных данных не пройдена.');
    return restored;
  }
}
