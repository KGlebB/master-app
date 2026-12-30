// Each immutable revision keeps the Markdown and its UTF-16 link ranges together.
const OPS = 'notes/ops', BACKUPS = 'notes/backups', OWNER = 'notes/owner.json';
const path = opId => OPS + '/' + opId + '.json';
const validId = id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,200}$/.test(id);
const validName = name => typeof name === 'string' &&
  /^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.\d{3}Z_[a-f0-9-]{36}\.json$/.test(name);
const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const checksums = new WeakMap();
class InvalidBackupMarker extends Error {}

function check(ok, message = 'Нарушена структура журнала заметок.') {
  if (!ok) throw new Error(message);
}
function parse(raw) {
  try { return JSON.parse(raw); }
  catch { throw new Error('Не удалось прочитать файл заметок.'); }
}
function validDate(value) {
  return typeof value === 'string' && Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString() === value;
}
async function hash(text) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
}
function fileHash(op) {
  if (!checksums.has(op)) checksums.set(op, hash(JSON.stringify(op)));
  return checksums.get(op);
}
async function optional(request, fallback) {
  try { return await request; }
  catch (error) { if (error.status === 404) return fallback; throw error; }
}
async function pool(items, fn) {
  let index = 0;
  async function run() {
    while (index < items.length) await fn(items[index++]);
  }
  await Promise.all(Array.from({ length: Math.min(4, items.length) }, run));
}

// Read the persisted bytes even when the upload response was lost. Two
// clients can race to create the owner or retry an identical operation.
async function writeOnce(disk, key, data) {
  let failure;
  try { await disk.write(key, data, { overwrite: false }); }
  catch (error) { failure = error; }
  try { return await disk.read(key); }
  catch (error) {
    throw Object.assign(new Error('Запись заметок не подтверждена. Повторите попытку.'),
      { status: failure?.status ?? error.status, retryable: true });
  }
}
async function put(disk, key, data) {
  check(await writeOnce(disk, key, data) === data, 'В папке заметок уже есть файл с другими данными.');
}
async function ownerFor(disk) {
  // The folder supplies the draft namespace after sign-in. Never infer it
  // from the last account on this browser or from a transient OAuth token.
  let text = await optional(disk.read(OWNER), null);
  if (text === null) {
    await disk.ensureDir('notes');
    text = await writeOnce(disk, OWNER, JSON.stringify({ v: 1, owner: crypto.randomUUID() }));
  }
  const data = parse(text);
  check(data?.v === 1 && typeof data.owner === 'string' &&
    /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(data.owner),
    'Не удалось определить владельца черновиков заметок.');
  return data.owner;
}
function normalize(input) {
  check(validId(input?.id), 'Некорректный идентификатор заметки.');
  const { id, title = '', text = '', links = [], archived = false } = input;
  check(typeof title === 'string' && typeof text === 'string' && typeof archived === 'boolean' &&
    Array.isArray(links), 'Некорректные поля заметки.');
  let end = 0;
  const ranges = links.map(link => {
    check(link && validId(link.id) && typeof link.title === 'string' && link.title.trim() &&
      !/\r|\n|\[\[|\]\]/.test(link.title) && Number.isSafeInteger(link.from) && Number.isSafeInteger(link.to) &&
      link.from >= end && link.to > link.from + 4 && link.to <= text.length,
      'Некорректная привязка ссылки в заметке.');
    const { from, to, title, id } = link;
    check(text.startsWith('[[', from) && text.startsWith(']]', to - 2) &&
      text.slice(from + 2, to - 2).trim() === title.trim(), 'Ссылка не совпадает с текстом заметки.');
    end = to;
    return { from, to, title, id };
  });
  return { id, title, text, links: ranges, archived };
}
function parentsOf(base) {
  check(Array.isArray(base) && base.every(validId) && new Set(base).size === base.length,
    'Неизвестна исходная версия заметки.');
  return [...base].sort();
}
async function verify(op, opId) {
  check(op?.v === 1 && validId(opId) && op.opId === opId && validDate(op.at) &&
    Number.isSafeInteger(op.depth) && op.depth > 0 && same(op.parents, parentsOf(op.parents)) &&
    same(op.value, normalize(op.value)));
  const { sha256, ...body } = op;
  check(sha256 === await hash(JSON.stringify(body)), 'Нарушена целостность записи заметки.');
  return op;
}
function depthOf(ops, id, parents) {
  let depth = 1;
  for (const parent of parents) {
    const op = ops.get(parent);
    check(op && op.value.id === id, 'Не найдена исходная версия заметки.');
    depth = Math.max(depth, op.depth + 1);
  }
  return depth;
}

function project(ops) {
  const heads = new Set(ops.keys()), groups = new Map();
  for (const op of ops.values()) {
    // Strictly increasing depth also excludes cycles in imported data.
    check(op.depth === depthOf(ops, op.value.id, op.parents));
    for (const parent of op.parents) heads.delete(parent);
  }
  for (const key of [...heads].sort()) {
    const op = ops.get(key), id = op.value.id;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(op);
  }
  const notes = [];
  for (const versions of groups.values()) {
    // Keep an unresolved archive/edit conflict visible in the active list.
    const shown = versions.find(op => !op.value.archived) ?? versions[0];
    const conflict = versions.some(op => op !== shown && !same(op.value, shown.value));
    notes.push({
      ...structuredClone(shown.value),
      updatedAt: versions.reduce((at, op) => op.at > at ? op.at : at, shown.at),
      heads: versions.map(op => op.opId),
      variants: conflict ? versions.map(op =>
        ({ ...structuredClone(op.value), updatedAt: op.at, opId: op.opId })) : [],
    });
  }
  return notes.sort((a, b) => compare(b.updatedAt, a.updatedAt) || compare(a.id, b.id));
}

export class NoteStore {
  #disk;
  #ops = new Map();
  #loaded = false;
  #queue = Promise.resolve();
  #owner = '';
  #notes = [];
  backupWarnings = [];
  constructor(adapter) { this.#disk = adapter; }
  get owner() { return this.#owner; }
  get notes() { return this.#notes; }
  hasOperation(opId, note, base) {
    const op = this.#ops.get(opId);
    if (!op) return false;
    try {
      return (note === undefined || same(op.value, normalize(note))) &&
        (base === undefined || same(op.parents, parentsOf(base)));
    } catch { return false; }
  }
  #run(action) {
    const result = this.#queue.then(action);
    this.#queue = result.catch(() => {});
    return result;
  }
  init({ onEmpty } = {}) { return this.#run(() => this.#sync(onEmpty)); }
  refresh() { return this.#run(() => this.#sync()); }
  #apply(ops) {
    const notes = project(ops);
    this.#ops = ops;
    this.#notes = notes;
    this.#loaded = true;
    return notes;
  }
  async #coldStart() {
    try {
      const [latest] = await this.listBackups(1);
      if (latest) return (await this.#snapshot(latest.name, latest)).ops;
    } catch { /* A bad snapshot must not block an intact journal. */ }
    return new Map();
  }
  async #sync(onEmpty) {
    // Only restore drafts with a verified namespace. Folder setup and reading
    // the journal are independent. Always list operations after the backup.
    const load = async () => {
      const known = this.#loaded ? this.#ops : await this.#coldStart();
      let entries = await optional(this.#disk.list(OPS), null);
      if (entries === null) {
        await this.#disk.ensureDir(OPS);
        entries = await this.#disk.list(OPS);
      }
      if (!entries.length && !known.size) onEmpty?.();
      return { known, entries };
    };
    const [owner, { known, entries }] = await Promise.all([this.#owner || ownerFor(this.#disk), load()]);
    this.#owner = owner;
    const seen = new Set(), ops = new Map();
    await pool(entries, async entry => {
      const id = entry.name.slice(0, -5);
      check(entry.type === 'file' && entry.name.endsWith('.json') && validId(id) && !seen.has(id),
        'Неизвестный или повторяющийся файл в журнале заметок.');
      seen.add(id);
      const prior = known.get(id);
      if (prior && entry.sha256 && entry.sha256 === await fileHash(prior)) {
        ops.set(id, prior);
        return;
      }
      const raw = await this.#disk.read(path(id));
      if (entry.sha256) check(await hash(raw) === entry.sha256, 'Журнал заметок изменился при чтении.');
      const op = await verify(parse(raw), id);
      check(!prior || op.sha256 === prior.sha256, 'Сохранённая версия заметки была изменена.');
      ops.set(id, op);
    });
    for (const id of known.keys()) check(ops.has(id), 'Сохранённая версия заметки пропала с Диска.');
    return this.#apply(ops);
  }

  async save(note, { opId = crypto.randomUUID(), base = [] } = {}) {
    // Capture before queueing. A refresh must never replace the editor's
    // observed parents with a newer revision from another device.
    check(validId(opId), 'Некорректный идентификатор записи заметки.');
    const value = normalize(note), parents = parentsOf(base);
    const ensureMatch = op => {
      if (!same(op.value, value) || !same(op.parents, parents)) {
        throw Object.assign(new Error('Номер операции занят другой правкой заметки.'), { status: 409, opId });
      }
    };
    return this.#run(async () => {
      try { await this.#sync(); }
      catch (error) { throw Object.assign(error, { opId, retryable: true }); }
      const prior = this.#ops.get(opId);
      if (prior) ensureMatch(prior);
      else {
        const depth = depthOf(this.#ops, value.id, parents);
        const body = { v: 1, opId, at: new Date().toISOString(), depth, parents, value };
        const op = { ...body, sha256: await hash(JSON.stringify(body)) };
        const data = JSON.stringify(op);
        let stored;
        try { stored = await writeOnce(this.#disk, path(opId), data); }
        catch (error) { throw Object.assign(error, { opId }); }
        // A racing retry can have exactly the same intent and a different time.
        const confirmed = stored === data ? op : await verify(parse(stored), opId);
        ensureMatch(confirmed);
        this.#apply(new Map(this.#ops).set(opId, confirmed));
      }
      return this.#notes.find(item => item.id === value.id);
    });
  }

  backup() {
    return this.#run(async () => {
      await this.#sync();
      const createdAt = new Date().toISOString();
      const name = createdAt.replaceAll(':', '-') + '_' + crypto.randomUUID() + '.json';
      const ops = [...this.#ops.values()].sort((a, b) => compare(a.opId, b.opId));
      const data = JSON.stringify({ v: 1, createdAt, ops });
      const meta = { name, createdAt, count: ops.length, sha256: await hash(data) };
      await this.#disk.ensureDir(BACKUPS);
      await put(this.#disk, BACKUPS + '/' + name, data);
      await put(this.#disk, BACKUPS + '/' + name + '.ok', JSON.stringify(meta));
      return meta;
    });
  }
  async #meta(name) {
    check(validName(name), 'Недопустимое имя копии заметок.');
    // A malformed marker must not block older copies. Network errors still
    // reach the caller; they don't establish anything about archive quality.
    const raw = await this.#disk.read(BACKUPS + '/' + name + '.ok');
    try {
      const meta = parse(raw);
      check(meta?.name === name && validDate(meta.createdAt) &&
        name.startsWith(meta.createdAt.replaceAll(':', '-') + '_') &&
        Number.isSafeInteger(meta.count) && meta.count >= 0 &&
        typeof meta.sha256 === 'string' && /^[a-f0-9]{64}$/.test(meta.sha256));
      return meta;
    } catch {
      throw new InvalidBackupMarker('Повреждено описание копии заметок.');
    }
  }
  async listBackups(limit = Infinity) {
    limit = Math.trunc(limit);
    const names = new Set((await optional(this.#disk.list(BACKUPS), []))
      .filter(entry => entry.type === 'file').map(entry => entry.name));
    const candidates = [...names].filter(name => validName(name) && names.has(name + '.ok')).sort().reverse();
    const result = [], warnings = [];
    for (let i = 0; i < candidates.length && result.length < limit;) {
      const batch = candidates.slice(i, i + Math.min(4, limit - result.length));
      const entries = await Promise.all(batch.map(async name => {
        try { return await this.#meta(name); }
        catch (error) {
          if (error instanceof InvalidBackupMarker) return null;
          throw error;
        }
      }));
      entries.forEach((meta, index) => meta ? result.push(meta) : warnings.push(batch[index]));
      i += batch.length;
    }
    this.backupWarnings = warnings;
    return result;
  }
  async #snapshot(name, meta) {
    meta ??= await this.#meta(name);
    const data = await this.#disk.read(BACKUPS + '/' + name);
    check(await hash(data) === meta.sha256, 'Контрольная сумма копии заметок не совпадает.');
    const snapshot = parse(data);
    check(snapshot?.v === 1 && snapshot.createdAt === meta.createdAt && Array.isArray(snapshot.ops) &&
      snapshot.ops.length === meta.count, 'Неверный состав копии заметок.');
    const ops = new Map();
    await pool(snapshot.ops, async op => {
      await verify(op, op?.opId);
      check(!ops.has(op.opId), 'Повтор операции в копии заметок.');
      ops.set(op.opId, op);
    });
    return { ops, notes: project(ops) };
  }
  async verifyBackup(name) {
    return (await this.#snapshot(name)).notes;
  }
  async restore(name, target) {
    check(target && target !== this.#disk, 'Для восстановления нужна отдельная пустая папка.');
    const { ops, notes } = await this.#snapshot(name);
    for (const dir of ['', 'notes', OPS, BACKUPS, 'ops', 'calendar/ops']) {
      check(!(await optional(target.list(dir), [])).length, 'Папка восстановления уже содержит данные.');
    }
    // A restored copy owns a separate namespace; never inherit local drafts.
    const copy = new NoteStore(target);
    await copy.init();
    for (const [id, op] of ops) await put(target, path(id), JSON.stringify(op));
    const restored = await copy.refresh();
    check(same(restored, notes), 'Проверка восстановленных заметок не пройдена.');
    return restored;
  }
}

// The worker must not provision folders or write empty snapshots on unused accounts.
export async function backupNotes(disk) {
  if (!(await optional(disk.list(OPS), [])).length) return null;
  return new NoteStore(disk).backup();
}
