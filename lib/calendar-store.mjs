// One immutable file per gesture. An interval's start and end must be
// reconciled as a unit. Never replay these files as task operations.
const OPS = 'calendar/ops', BACKUPS = 'calendar/backups';
const extras = ['schedule.json', 'status.json', 'delivery.json'];
const idOK = id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,200}$/.test(id);
const nameOK = name => typeof name === 'string' &&
  /^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.\d{3}Z_[a-f0-9-]{36}\.json$/.test(name);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const path = id => OPS + '/' + id + '.json';
const byOp = (a, b) => a.opId < b.opId ? -1 : a.opId > b.opId ? 1 : 0;
const checksums = new WeakMap();

function check(condition, message = 'Нарушена структура журнала календаря.') {
  if (!condition) throw new Error(message);
}
function parse(text) {
  try { return JSON.parse(text); }
  catch { throw new Error('Не удалось прочитать файл календаря.'); }
}
async function hash(text) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, '0')).join('');
}
function fileHash(op) {
  // Disk's file checksum includes the internal operation checksum as well.
  if (!checksums.has(op)) checksums.set(op, hash(JSON.stringify(op)));
  return checksums.get(op);
}
function instant(value) {
  const ms = typeof value === 'string' ? Date.parse(value) : NaN;
  check(Number.isFinite(ms) && /^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?Z$/.test(value)
    && !value.startsWith('0000-') && new Date(ms).toISOString().startsWith(value.slice(0, -1)),
    'Укажите корректные дату и время в UTC.');
  return new Date(ms).toISOString();
}
const links = ['taskId', 'projectId', 'activityId', 'sourceId'];
function normalize(input) {
  check(object(input) && idOK(input.id), 'Некорректный идентификатор календаря.');
  const { id, kind } = input;
  if (kind === 'read') {
    check(idOK(input.sourceId), 'Отсутствует ссылка на изменение расписания.');
    return { id, kind, sourceId: input.sourceId };
  }
  check(kind === 'plan' || kind === 'work', 'Некорректный тип записи календаря.');
  check(typeof input.title === 'string' && input.title.trim() && input.title.length <= 65536, 'Введите название.');
  const start = instant(input.start), end = kind === 'work' && input.end === '' ? '' : instant(input.end);
  check(!end || end > start, 'Окончание должно быть позже начала.');
  const value = { id, kind, title: input.title.trim(), start, end };
  for (const key of links) {
    const link = input[key] ?? '';
    check(link === '' || idOK(link), 'Неверная ссылка в календаре.');
    value[key] = link;
  }
  value.sourceType = input.sourceType ?? '';
  check(['', 'task', 'plan', 'lesson'].includes(value.sourceType) && !!value.sourceType === !!value.sourceId,
    'Проверьте источник записи календаря.');
  if (kind === 'work') {
    const lesson = value.sourceType === 'lesson' && id === 'lesson_' + value.sourceId;
    value.groupId = input.groupId ?? '';
    value.paused = input.paused ?? false;
    check(value.groupId === '' || idOK(value.groupId), 'Проверьте группу таймера.');
    check(typeof value.paused === 'boolean' && (!value.paused || end), 'У сохранённого интервала нет времени окончания.');
    value.method = input.method ?? (lesson ? 'confirmed' : !end || value.paused || value.groupId ? 'timer' : 'manual');
    check(['timer', 'manual', 'confirmed'].includes(value.method) && (value.method === 'confirmed') === lesson &&
      (value.method === 'timer' || end && !value.paused), 'Проверьте способ учёта времени.');
  }
  return value;
}

async function verify(op, id) {
  check(op?.v === 1 && idOK(id) && id === op.opId && op.at === instant(op.at)
    && Number.isSafeInteger(op.depth) && op.depth > 0 && Array.isArray(op.changes) && op.changes.length);
  const { sha256, ...body } = op;
  check(sha256 === await hash(JSON.stringify(body)), 'Нарушена целостность операции календаря.');
  const seen = new Set();
  for (const change of op.changes) {
    check(idOK(change?.id) && !seen.has(change.id) && Array.isArray(change.parents)
      && change.parents.every(idOK) && new Set(change.parents).size === change.parents.length);
    seen.add(change.id);
    check(change.value === null ? change.parents.length :
      change.value?.id === change.id && same(change.value, normalize(change.value)));
    check(change.done === undefined || (typeof change.done === 'boolean' && change.value?.kind === 'plan'));
  }
  return op;
}

// The frontier contains all writes without a successor. A deletion is a
// version too. Equal competing writes retain both parents for later edits.
function project(ops) {
  const groups = new Map(), heads = new Map(), records = [], conflicts = [];
  for (const op of [...ops.values()].sort(byOp)) {
    for (const change of op.changes) {
      if (!groups.has(change.id)) groups.set(change.id, new Map());
      groups.get(change.id).set(op.opId, change);
    }
  }
  for (const id of [...groups.keys()].sort()) {
    const all = groups.get(id), current = new Map(all);
    const kinds = new Set();
    for (const [version, { value, parents }] of all) {
      if (value) kinds.add(value.kind);
      const op = ops.get(version);
      for (const parent of parents) {
        check(all.has(parent) && ops.get(parent).depth < op.depth, 'Журнал календаря неполон или повреждён.');
        current.delete(parent);
      }
    }
    check(kinds.size === 1 && current.size, 'Тип записи календаря изменён.');
    // A client predating completion can still edit the title or dates.
    // Its missing flag inherits an unambiguous mark. Only an explicit
    // false clears the mark on a linear history.
    const marked = new Set();
    if (kinds.has('plan')) {
      for (const [version, c] of [...all].sort(([a], [b]) => ops.get(a).depth - ops.get(b).depth)) {
        if (c.value && (c.done ?? (c.parents.length && c.parents.every(p => marked.has(p))))) marked.add(version);
      }
    }
    const versions = [...current.keys()];
    heads.set(id, versions);
    const values = [];
    for (const [version, change] of current) {
      const value = marked.has(version) ? { ...change.value, done: true } : change.value;
      if (!values.some(other => same(value, other))) values.push(value ? { ...value } : null);
    }
    if (values.length > 1) conflicts.push({ id, versions: [...versions], values });
    else if (values[0]) records.push({ ...values[0], _versions: [...versions] });
  }
  return { state: { records, conflicts }, heads };
}

async function pool(items, fn) {
  let index = 0;
  async function run() {
    while (index < items.length) await fn(items[index++]);
  }
  await Promise.all(Array.from({ length: Math.min(4, items.length) }, run));
}

async function put(disk, path, text) {
  let failure, stored;
  try { await disk.write(path, text, { overwrite: false }); }
  catch (error) { failure = error; }
  try { stored = await disk.read(path); }
  catch (error) {
    throw Object.assign(new Error('Запись календаря не подтверждена. Повторите попытку.'),
      { status: failure?.status ?? error.status, retryable: true });
  }
  if (stored !== text) throw Object.assign(new Error('По этому адресу уже есть другие данные.'), { status: 409 });
}

async function optional(request, fallback) {
  try { return await request; }
  catch (error) { if (error.status === 404) return fallback; throw error; }
}
function validateFiles(files) {
  check(object(files), 'Неизвестный состав копии календаря.');
  for (const [file, raw] of Object.entries(files)) {
    check(extras.includes(file) && typeof raw === 'string' && parse(raw)?.v === 1,
      'Неизвестная версия данных расписания.');
  }
}
async function scheduleFiles(disk) {
  const files = {};
  const entries = await disk.list('calendar');
  for (const file of extras) {
    const entry = entries.find(e => e.name === file);
    if (!entry) continue;
    const raw = await disk.read('calendar/' + file);
    if (entry.sha256) check(entry.sha256 === await hash(raw), 'Расписание изменилось. Повторите резервирование.');
    files[file] = raw;
  }
  validateFiles(files);
  return files;
}

export class CalendarStore {
  #disk;
  #ready = false;
  #loaded = false;
  #ops = new Map();
  #heads = new Map();
  #pending = new Map();
  #queue = Promise.resolve();
  #state = { records: [], conflicts: [] };
  constructor(adapter) { this.#disk = adapter; }
  get records() { return this.#state.records; }
  get conflicts() { return this.#state.conflicts; }
  #find(id) { return this.records.find(row => row.id === id); }
  #run(action) {
    const result = this.#queue.then(action);
    this.#queue = result.catch(() => {});
    return result;
  }
  init() { return this.refresh(); }
  refresh() { return this.#run(() => this.#sync()); }
  #apply(ops, { state, heads }) {
    this.#loaded = true;
    this.#ops = ops;
    this.#state = state;
    this.#heads = heads;
    return state;
  }
  async #coldStart() {
    // A complete backup anchors previously seen IDs and avoids re-downloading
    // every operation. An unusable archive cannot prevent a journal replay.
    try {
      const [meta] = await this.backups(1);
      if (meta) return (await this.#snapshot(meta.name, meta)).ops;
    } catch { /* The journal is authoritative. */ }
    return new Map();
  }
  async #sync() {
    if (!this.#ready) {
      await this.#disk.ensureDir(OPS);
      await this.#disk.ensureDir(BACKUPS);
      this.#ready = true;
    }
    const known = this.#loaded ? this.#ops : await this.#coldStart();
    const entries = await this.#disk.list(OPS), seen = new Set(), ops = new Map();
    await pool(entries, async entry => {
      const id = entry.name.slice(0, -5);
      check(entry.type === 'file' && entry.name.endsWith('.json') && idOK(id) && !seen.has(id),
        'Неизвестный или повторяющийся файл в журнале календаря.');
      seen.add(id);
      const prior = known.get(id);
      if (prior && entry.sha256 && entry.sha256 === await fileHash(prior)) {
        ops.set(id, prior);
        return;
      }
      const text = await this.#disk.read(path(id));
      if (entry.sha256) check(entry.sha256 === await hash(text), 'Содержимое календаря не совпадает со списком Диска.');
      const op = await verify(parse(text), id);
      check(!prior || prior.sha256 === op.sha256, 'Существующая операция календаря изменена.');
      ops.set(id, op);
    });
    for (const id of known.keys()) check(ops.has(id), 'Операция календаря отсутствует на Диске.');
    return this.#apply(ops, project(ops));
  }

  save(record, options = {}) {
    return this.#run(() => this.#save(record?.id, record, options));
  }
  remove(id, options = {}) {
    return this.#run(() => this.#save(id, null, options));
  }
  resolve(id, record, options = {}) {
    const versions = options.versions ?? this.conflicts.find(c => c.id === id)?.versions;
    return this.#run(() => this.#save(id, record, options, versions || []));
  }
  async setDone(plan, done, options = {}) {
    check(plan?.kind === 'plan' && plan._versions?.length && typeof done === 'boolean',
      'Выберите сохранённое дело.');
    return this.save({ ...plan, done }, { ...options, base: plan });
  }

  async #save(id, input, options, resolution = null) {
    const value = input === null ? null : normalize(input);
    check(idOK(id) && (!value || value.id === id), 'Некорректный идентификатор календаря.');
    const base = options.base !== undefined ? options.base :
      input?._versions ? input : value?.method === 'confirmed' ? null : this.#find(id);
    const createLesson = !resolution && !base && value?.method === 'confirmed';
    let opId = options.opId ?? crypto.randomUUID();
    check(idOK(opId), 'Неверный идентификатор операции календаря.');
    // Keep the v1 interval byte-compatible. Completion belongs to this
    // revision and is covered by its checksum, including in older backups.
    check(input?.done === undefined || (value?.kind === 'plan' && typeof input.done === 'boolean'));
    const done = value?.kind === 'plan' && (input.done ?? !!base?.done);
    const rows = [{ id, value, base, done }];
    const legacyPlanId = !value && base?.kind === 'work' && base.sourceType === 'plan' && base.sourceId;
    if (options.linkedPlan) {
      const plan = options.linkedPlan;
      check(legacyPlanId && plan.id === legacyPlanId && plan.kind === 'plan',
        'Нельзя удалить несвязанный план.');
      rows.push({ id: plan.id, value: null, base: plan });
    }
    for (const row of options.discard ?? []) {
      check(row.kind === 'work' && value?.method === 'confirmed' && row.sourceType === 'lesson' && row.sourceId === value.sourceId,
        'Можно заменить только время этого занятия.');
      rows.push({ id: row.id, value: null, base: row });
    }
    check(new Set(rows.map(r => r.id)).size === rows.length, 'Повторяющийся интервал в операции.');
    const signature = row => [row.id, row.value, !!row.done];
    const matches = op => same(op.changes.map(signature), rows.map(signature));
    try { await this.#sync(); }
    catch (error) { throw Object.assign(error, { opId, retryable: true }); }
    if (createLesson && !options.opId) {
      // Even devices with different timetable revisions claim one immutable
      // file. An intentional re-confirmation after deletion gets a new key.
      if (this.#find(id)) return this.#find(id);
      opId = 'confirm_' + await hash(JSON.stringify([id, this.#heads.get(id) || []]));
    }
    let op = this.#ops.get(opId) ?? this.#pending.get(opId);
    if (op && !matches(op)) throw Object.assign(new Error('Номер операции уже занят другим изменением.'), { status: 409, opId });
    if (this.#ops.has(opId)) {
      this.#pending.delete(opId);
      return this.#find(id);
    }
    const current = this.#find(id);
    if (legacyPlanId && !resolution && (current || options.linkedPlan)) {
      // Recheck the confirmed set after sync, including on a pending retry.
      const sibling = r => r?.kind === 'work' && r.id !== id &&
        r.sourceType === 'plan' && r.sourceId === legacyPlanId;
      const plan = this.#find(legacyPlanId);
      const last = plan?.kind === 'plan' && !this.records.some(sibling);
      check(current && !this.conflicts.some(c => c.id === legacyPlanId || c.values.some(sibling)) &&
        !!last === !!options.linkedPlan && same(current._versions, base._versions) &&
        (!last || same(plan._versions, options.linkedPlan._versions)) &&
        (!op || op.changes.every(c => same(c.parents, this.#heads.get(c.id)))),
        'Состав дела изменился. Обновите календарь и проверьте удаление.');
    }
    if (!op) {
      const conflict = this.conflicts.find(c => c.id === id);
      if (resolution) check(conflict && same(conflict.versions, resolution), 'Конфликт уже изменён или разрешён.');
      else check(!conflict, 'Сначала разрешите конфликт календаря.');
      if (createLesson && current) return current;
      if (!resolution && rows.length === 1 &&
          (!value && !current || current && done === !!current.done && same(value, normalize(current)))) return current;
      const changes = rows.map(row => {
        const heads = this.#heads.get(row.id) ?? [];
        if (row.base) check(row.base.id === row.id && Array.isArray(row.base._versions) && row.base._versions.length,
          'Неизвестна исходная версия записи календаря.');
        if (row.id !== id) check(same(row.base._versions, heads), 'Состояние дела изменилось. Обновите календарь.');
        const parents = row.id === id && resolution ? resolution : row.base?._versions ??
          (this.#find(row.id) ? [] : heads);
        const change = { id: row.id, parents: [...parents], value: row.value };
        if (row.value?.kind === 'plan') change.done = row.done;
        return change;
      });
      const depth = 1 + changes.flatMap(c => c.parents).reduce((max, p) => Math.max(max, this.#ops.get(p)?.depth ?? 0), 0);
      const body = { v: 1, opId, at: new Date().toISOString(), depth, changes };
      op = await verify({ ...body, sha256: await hash(JSON.stringify(body)) }, opId);
    }
    const ops = new Map(this.#ops).set(opId, op), next = project(ops);
    try { await put(this.#disk, path(opId), JSON.stringify(op)); }
    catch (error) {
      if (error.status === 409 && !error.retryable) {
        await this.#sync();
        if (this.#ops.has(opId) && (matches(this.#ops.get(opId)) ||
            createLesson && !options.opId && this.#find(id)?.method === 'confirmed')) {
          this.#pending.delete(opId);
          return this.#find(id);
        }
      }
      if (error.retryable) this.#pending.set(opId, op);
      throw Object.assign(error, { opId });
    }
    this.#pending.delete(opId);
    this.#apply(ops, next);
    return this.#find(id);
  }

  backup() {
    return this.#run(async () => {
      await this.#sync();
      const createdAt = new Date().toISOString();
      const name = createdAt.replaceAll(':', '-') + '_' + crypto.randomUUID() + '.json';
      const ops = [...this.#ops.values()].sort(byOp);
      const data = JSON.stringify({ v: 1, createdAt, ops, files: await scheduleFiles(this.#disk) });
      const meta = { name, createdAt, count: ops.length, sha256: await hash(data) };
      await put(this.#disk, BACKUPS + '/' + name, data);
      // A failed copy without a verified commit marker is never offered.
      await put(this.#disk, BACKUPS + '/' + name + '.ok', JSON.stringify(meta));
      return meta;
    });
  }
  async #meta(name) {
    check(nameOK(name), 'Недопустимое имя копии календаря.');
    const meta = parse(await this.#disk.read(BACKUPS + '/' + name + '.ok'));
    check(meta?.name === name && instant(meta.createdAt) === meta.createdAt &&
      name.startsWith(meta.createdAt.replaceAll(':', '-') + '_') && Number.isSafeInteger(meta.count)
      && meta.count >= 0 && /^[a-f0-9]{64}$/.test(meta.sha256), 'Повреждено описание резервной копии календаря.');
    return meta;
  }
  async backups(limit = Infinity) {
    const names = new Set((await optional(this.#disk.list(BACKUPS), []))
      .filter(item => item.type === 'file').map(item => item.name));
    const result = [];
    for (const name of [...names].sort().reverse()) {
      if (result.length >= limit) break;
      if (nameOK(name) && names.has(name + '.ok')) result.push(await this.#meta(name));
    }
    return result;
  }
  async #snapshot(name, meta) {
    meta ??= await this.#meta(name);
    const text = await this.#disk.read(BACKUPS + '/' + name);
    check(await hash(text) === meta.sha256, 'Контрольная сумма копии календаря не совпадает.');
    const snapshot = parse(text);
    check(snapshot?.v === 1 && snapshot.createdAt === meta.createdAt && Array.isArray(snapshot.ops)
      && snapshot.ops.length === meta.count, 'Неверный состав копии календаря.');
    validateFiles(snapshot.files);
    const ops = new Map();
    await pool(snapshot.ops, async op => {
      await verify(op, op?.opId);
      check(!ops.has(op.opId), 'Повтор операции в копии календаря.');
      ops.set(op.opId, op);
    });
    return { ops, files: snapshot.files, state: project(ops).state };
  }
  async verifyBackup(name) {
    return (await this.#snapshot(name)).state;
  }
  async restore(name, target) {
    check(target && target !== this.#disk, 'Для восстановления нужна отдельная пустая папка.');
    const { ops, files, state } = await this.#snapshot(name);
    // Directory-less adapters (e.g. Demo) list only immediate files.
    for (const dir of ['', 'calendar', OPS, BACKUPS, 'ops']) {
      check(!(await optional(target.list(dir), [])).length, 'Папка восстановления уже содержит данные.');
    }
    await target.ensureDir(OPS);
    await target.ensureDir(BACKUPS);
    // Publish the lock before any schedule or pending delivery is visible.
    await put(target, 'calendar/restored.json', JSON.stringify({ v: 1, notifications: false }));
    for (const [id, op] of ops) await put(target, path(id), JSON.stringify(op));
    for (const [file, text] of Object.entries(files)) await put(target, 'calendar/' + file, text);
    const restored = await new CalendarStore(target).init();
    check(same(restored, state) && same(await scheduleFiles(target), files),
      'Проверка восстановленного календаря не пройдена.');
    return restored;
  }
}

// The worker must not provision storage or create empty daily archives for
// accounts that have never used the calendar.
export async function backupCalendar(disk) {
  const entries = await optional(disk.list(OPS), []);
  if (!entries.length) {
    const files = await optional(disk.list('calendar'), []);
    if (!files.some(entry => extras.includes(entry.name))) return null;
  }
  return new CalendarStore(disk).backup();
}
