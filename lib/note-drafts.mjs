// Each stored operation belongs to one Disk folder and has its own key, even
// when two tabs are editing the same note. Never use a title as its identity.
const localFailure = 'Браузер не сохранил черновик. Не закрывайте вкладку до синхронизации.';
const ownerFailure = 'Сначала подтвердите исходный аккаунт заметок.';
const validId = id => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,200}$/.test(id);
const copyNote = ({ id, title = '', text = '', archived = false, links = [] }) =>
  ({ id, title, text, archived, links: links.map(({ from, to, title, id }) => ({ from, to, title, id })) });

function decode(raw, key) {
  const entry = JSON.parse(raw);
  const { note, opId, updatedAt, base } = entry;
  if (!validId(opId) || opId !== key || !Array.isArray(base) || !base.every(validId)
    || !validId(note.id) || typeof note.title !== 'string' || typeof note.text !== 'string'
    || typeof note.archived !== 'boolean' || !Array.isArray(note.links)
    || !note.links.every(link => validId(link.id) && typeof link.title === 'string'
      && Number.isSafeInteger(link.from) && Number.isSafeInteger(link.to)
      && link.from >= 0 && link.to > link.from && link.to <= note.text.length)
    || new Date(updatedAt).toISOString() !== updatedAt) throw Error('Неверный формат черновика.');
  return { note: copyNote(note), opId, updatedAt, base };
}

function overlay(saved, edits) {
  // Waiting writes and confirmed heads form one graph. A remote edit which the
  // user never saw must survive both the optimistic view and the actual save.
  const parents = new Set(edits.flatMap(entry => entry.base));
  const local = edits.filter(entry => !parents.has(entry.opId))
    .map(({ note, updatedAt, opId }) => ({ ...note, updatedAt, opId }));
  const remote = (saved?.variants.length ? saved.variants :
    (saved?.heads || []).map(opId => ({ ...copyNote(saved), updatedAt: saved.updatedAt, opId })))
    .filter(v => !parents.has(v.opId) && !local.some(item => item.opId === v.opId));
  const all = [...remote, ...local];
  const current = all.findLast(item => !item.archived) || all.at(-1);
  if (!current) return saved;
  return { ...copyNote(current), updatedAt: current.updatedAt, heads: all.map(item => item.opId),
    variants: all.length > 1 ? all : [] };
}

export class NoteDrafts {
  #store;
  #storage;
  #owner;
  #prefix;
  #demo;
  #delay;
  #onChange;
  #pending = new Map();
  #editable = new Set();
  #unwritten = new Map();
  #errors = new Map();
  #storageError = '';
  #refreshError = '';
  #timers = new Map();
  #queue = Promise.resolve();
  #saving = new Set();
  #disposed = false;
  #online = () => this.flush().catch(() => {});

  constructor(store, { storage, onChange = () => {}, delay = 1200, demo = false } = {}) {
    if (!validId(store.owner)) throw Error(ownerFailure);
    this.#store = store;
    this.#owner = store.owner;
    this.#demo = demo;
    this.#prefix = 'masterapp.notes.v1/' + (demo ? 'demo/' : 'disk/') + this.#owner + '/';
    this.#delay = delay;
    this.#onChange = onChange;
    try {
      this.#storage = storage === undefined ? (demo ? globalThis.sessionStorage : globalThis.localStorage) : storage;
      this.#restore();
    } catch {
      this.#storageError = 'Локальные черновики недоступны. Проверьте настройки браузера.';
    }
    for (const id of this.#ids()) this.#schedule(id, 0);
    globalThis.addEventListener?.('online', this.#online);
  }

  #restore() {
    const s = this.#storage;
    const keys = typeof s.key === 'function' ? Array.from({ length: s.length }, (_, i) => s.key(i)) : Object.keys(s);
    for (const key of keys) {
      if (!key?.startsWith(this.#prefix)) continue;
      try {
        const raw = s.getItem(key);
        if (raw == null) continue;
        const entry = decode(raw, key.slice(this.#prefix.length));
        if (this.#matches(entry)) this.#remove(entry.opId);
        else {
          this.#pending.set(entry.opId, entry);
          // The original tab may still be typing. It must keep this revision
          // as a parent now that another tab can deliver the same operation.
          s.setItem(key, JSON.stringify({ claimed: true, ...entry }));
        }
      } catch {
        this.#storageError = 'Один из локальных черновиков не удалось прочитать. Он оставлен в браузере.';
      }
    }
  }
  #ids() { return new Set(Array.from(this.#pending.values(), entry => entry.note.id)); }
  #matches({ opId, note, base }) { return this.#store.hasOperation(opId, note, base); }
  #guard() {
    if (this.#disposed || this.#store.owner !== this.#owner) throw Error(ownerFailure);
  }
  #remove(opId) {
    if (!opId) return;
    try { this.#storage.removeItem(this.#prefix + opId); }
    catch { this.#storageError = 'Не удалось очистить копию черновика в браузере.'; }
  }
  #canReplace(opId) {
    if (!this.#editable.has(opId)) return false;
    if (this.#unwritten.has(opId)) return true;
    try {
      const raw = this.#storage.getItem(this.#prefix + opId);
      return raw !== null && !JSON.parse(raw).claimed;
    } catch { return false; }
  }
  #persist(entry, fallback) {
    // An offline successor cannot be recovered without its original parents.
    // If quota has become available again, first make any missing parent durable.
    const { opId, base } = entry;
    try {
      for (const id of base) {
        if (this.#unwritten.has(id)) this.#persist(this.#pending.get(id), this.#unwritten.get(id));
        if (this.#unwritten.has(id)) throw Error(localFailure);
      }
      this.#storage.setItem(this.#prefix + opId, JSON.stringify({ claimed: false, ...entry }));
      this.#remove(fallback);
      this.#unwritten.delete(opId);
    } catch {
      // Preserve the last durable text until this revision is durable.
      this.#unwritten.set(opId, fallback);
    }
  }
  #notify() {
    if (!this.#disposed) this.#onChange();
  }

  get notes() {
    if (this.#disposed || this.#owner !== this.#store.owner) return [];
    if (!this.#pending.size) return this.#store.notes;
    const byId = new Map(this.#store.notes.map(note => [note.id, note]));
    const edits = new Map();
    for (const entry of this.#pending.values()) {
      const id = entry.note.id;
      if (!edits.has(id)) edits.set(id, []);
      edits.get(id).push(entry);
    }
    for (const [id, entries] of edits) byId.set(id, overlay(byId.get(id), entries));
    return [...byId.values()].filter(Boolean);
  }

  status(id) {
    const ids = this.#ids();
    const count = id ? Number(ids.has(id)) : ids.size;
    const pending = count > 0;
    const saving = id ? this.#saving.has(id) : this.#saving.size > 0;
    const localError = [...this.#unwritten.keys()].some(op => !id || this.#pending.get(op)?.note.id === id)
      ? localFailure : this.#storageError;
    const error = this.#store.owner !== this.#owner ? ownerFailure :
      (id ? this.#errors.get(id) : this.#errors.values().next().value) || this.#refreshError;
    const conflict = this.notes.some(note => (!id || id === note.id) && note.variants.length > 1);
    const state = localError || error ? 'error' : conflict ? 'conflict' :
      saving ? 'saving' : pending ? 'pending' : 'saved';
    const message = localError || error || (conflict ? 'Выберите версию заметки' :
      saving ? 'Сохранение…' : pending ? 'Черновик на устройстве' :
        this.#demo ? 'Сохранено в демоверсии' : 'Сохранено на Диске');
    return { state, message, localError, error, pending, saving, count };
  }

  // The caller passes the returned heads on the next keystroke. Only an
  // unsent draft in this tab can be folded into its successor. Once a request
  // starts, keep both its immutable receipt and the newest follow-up edit.
  update(note, base = note.heads ?? []) {
    this.#guard();
    const previous = base.length === 1 && this.#canReplace(base[0]) && this.#pending.get(base[0]);
    const replace = previous && previous.note.id === note.id ? previous.opId : null;
    const opId = crypto.randomUUID();
    const entry = { note: copyNote(note), opId, base: replace ? previous.base : [...base],
      updatedAt: new Date().toISOString() };
    const oldKey = this.#unwritten.has(replace) ? this.#unwritten.get(replace) : replace;
    this.#persist(entry, oldKey);
    if (replace) {
      this.#pending.delete(replace);
      this.#editable.delete(replace);
      this.#unwritten.delete(replace);
    }
    this.#pending.set(opId, entry);
    this.#editable.add(opId);
    this.#schedule(note.id, this.#delay);
    this.#notify();
    return [opId];
  }

  #schedule(id, delay) {
    if (this.#disposed) return;
    clearTimeout(this.#timers.get(id));
    const timer = setTimeout(() => {
      this.#timers.delete(id);
      this.flush(id).catch(() => {});
    }, delay);
    timer.unref?.();
    this.#timers.set(id, timer);
  }
  #run(fn) {
    const result = this.#queue.then(() => {
      this.#guard();
      return fn();
    });
    this.#queue = result.catch(() => {});
    return result;
  }
  #confirmed(entry) {
    const { opId, note } = entry;
    if (this.#unwritten.has(opId)) this.#remove(this.#unwritten.get(opId));
    else this.#remove(opId);
    this.#unwritten.delete(opId);
    this.#editable.delete(opId);
    this.#pending.delete(opId);
    this.#errors.delete(note.id);
  }
  async #send(id, failures) {
    // A back edge (A → B → A) cannot wait on its own upload. The outer call
    // will finish the cycle. Do not retry a failed dependency in this flush.
    if (this.#saving.has(id)) return;
    if (failures.has(id)) throw failures.get(id);
    clearTimeout(this.#timers.get(id));
    this.#timers.delete(id);
    const batch = [...this.#pending.values()].filter(item => item.note.id === id);
    if (!batch.length) return;
    this.#saving.add(id);
    this.#notify();
    try {
      // localStorage key order is unspecified; send parents first. Bound the
      // batch to this snapshot so continuous typing cannot starve other notes.
      while (batch.length) {
        const index = batch.findIndex(item => item.base.every(parent => !this.#pending.has(parent)));
        if (index < 0) throw Error('Не удалось определить порядок правок заметки.');
        const [entry] = batch.splice(index, 1);
        if (!this.#pending.has(entry.opId)) continue;
        this.#guard();
        this.#editable.delete(entry.opId);
        if (this.#unwritten.has(entry.opId)) this.#persist(entry, this.#unwritten.get(entry.opId));
        if (!this.#matches(entry)) {
          // Following a new link closes its source before the target's debounce
          // timer fires. Publish the target first, including after a restart.
          const targets = new Set(entry.note.links.map(link => link.id));
          if (targets.size) {
            const pending = this.#ids();
            for (const target of targets) {
              if (!pending.has(target) || this.#store.notes.some(n => n.id === target)) continue;
              await this.#send(target, failures);
              this.#guard();
            }
          }
          await this.#store.save(entry.note, { opId: entry.opId, base: entry.base });
          this.#guard();
          this.#refreshError = '';
        }
        this.#confirmed(entry);
      }
    } catch (error) {
      failures.set(id, error);
      this.#errors.set(id, error.message || 'Не удалось подтвердить сохранение заметки.');
      this.#schedule(id, 30000);
      throw error;
    } finally {
      this.#saving.delete(id);
      this.#notify();
    }
  }

  flush(id) {
    return this.#run(async () => {
      const failures = new Map();
      let failure;
      for (const key of id ? [id] : this.#ids()) {
        try { await this.#send(key, failures); }
        catch (error) { failure ??= error; }
      }
      if (failure) throw failure;
    });
  }
  refresh() {
    return this.#run(async () => {
      try {
        await this.#store.refresh();
        this.#guard();
        for (const entry of this.#pending.values()) {
          if (this.#matches(entry)) this.#confirmed(entry);
        }
        this.#refreshError = '';
        return this.notes;
      } catch (error) {
        this.#refreshError = error.message || 'Не удалось обновить заметки.';
        throw error;
      } finally { this.#notify(); }
    });
  }
  dispose() {
    this.#disposed = true;
    for (const timer of this.#timers.values()) clearTimeout(timer);
    this.#timers.clear();
    globalThis.removeEventListener?.('online', this.#online);
  }
}
