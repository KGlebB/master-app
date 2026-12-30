import { clientId } from '../config.mjs';

const database = 'masterapp.remembered-session.v1';
const noticeJobs = 'noticeJobs';
const utf8 = new TextEncoder();
const validId = id => typeof id === 'string' && /^[0-9a-f-]{36}$/.test(id);
const validToken = token => typeof token === 'string' && /^[!-~]+$/.test(token);
const validOwner = owner => typeof owner === 'string' && !!owner && !/\s/.test(owner);
const active = expiresAt => Number.isSafeInteger(expiresAt) && expiresAt > Date.now();

// The key cannot be exported, but scripts on this origin can still use it.
// Authenticate the context, including the public metadata needed before decryption.
function algorithm({ id, owner, expiresAt, iv }, purpose) {
  const app = new URL('./', location.href).href;
  const context = [database, app, clientId, id, owner, expiresAt];
  if (purpose) context.push(purpose);
  const additionalData = utf8.encode(JSON.stringify(context));
  return { name: 'AES-GCM', iv, additionalData };
}

// Keep comparison and mutation in one transaction across all tabs. Web Crypto
// runs outside it because an idle IndexedDB transaction may auto-commit.
function transact(operation, readAccess = false, extraKey) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(database, 1);
    let tx, result, finished = false;
    const timer = setTimeout(fail, 4000);
    function fail(error) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      try { tx?.abort(); } catch { /* already finished */ }
      reject(error ?? new Error('Хранилище входа недоступно.'));
    }
    request.onblocked = request.onerror = () => fail();
    request.onupgradeneeded = () => {
      if (finished) return request.transaction.abort();
      request.result.createObjectStore('session');
    };
    request.onsuccess = () => {
      const db = request.result;
      try {
        if (finished) return;
        tx = db.transaction('session', 'readwrite');
        tx.onabort = () => fail();
        tx.oncomplete = () => {
          finished = true;
          clearTimeout(timer);
          resolve(result);
        };
        const store = tx.objectStore('session');
        const access = readAccess ? store.get('access') : null;
        const extra = extraKey ? store.get(extraKey) : null;
        const generation = store.get('generation');
        generation.onsuccess = () => {
          try { result = operation(store, generation.result, access?.result, extra?.result); }
          catch (error) { fail(error); }
        };
      } catch { fail(); }
      finally { db.close(); }
    };
  });
}

// A fresh generation survives logout even when there was no saved token.
// A callback started before logout cannot re-create a remembered session.
function invalidate(store) {
  const generation = crypto.randomUUID();
  store.delete('access');
  store.delete('home');
  store.delete(noticeJobs);
  store.put(generation, 'generation');
  return generation;
}

export async function sessionGeneration() {
  return transact((store, generation) => validId(generation) ? generation : invalidate(store));
}

export async function clearSession(id) {
  return transact((store, generation) => {
    // A login without persistence also cancels any concurrent, older login.
    if (id !== undefined && (!validId(id) || id !== generation)) return false;
    invalidate(store);
    return true;
  });
}

export async function saveSession({ token, owner, expiresAt }, expectedGeneration) {
  if (!validToken(token) || !validOwner(owner) || !active(expiresAt) || !validId(expectedGeneration)) {
    throw new Error('Некорректные данные для сохранения входа.');
  }
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const id = crypto.randomUUID();
  const record = { id, owner, expiresAt, key, iv: crypto.getRandomValues(new Uint8Array(12)) };
  record.ciphertext = await crypto.subtle.encrypt(algorithm(record), key, utf8.encode(token));
  return transact((store, generation) => {
    if (generation !== expectedGeneration) throw new DOMException('Сеанс изменился.', 'AbortError');
    if (!active(expiresAt)) throw new Error('Срок доступа истёк.');
    store.delete('home');
    store.delete(noticeJobs);
    store.put(record, 'access');
    store.put(id, 'generation');
    return id;
  });
}

export async function readSession() {
  const record = await transact((store, generation, row) => {
    if (row === undefined) return null;
    if (!validId(generation) || row?.id !== generation || !validOwner(row.owner) ||
        !active(row.expiresAt) || !(row.key instanceof CryptoKey) || row.key.extractable ||
        row.key.algorithm.name !== 'AES-GCM' || row.key.algorithm.length !== 256 ||
        !(row.iv instanceof Uint8Array) || row.iv.length !== 12 || !(row.ciphertext instanceof ArrayBuffer)) {
      invalidate(store);
      return null;
    }
    return row;
  }, true);
  if (!record) return null;
  const { id, owner, expiresAt, key, ciphertext } = record;
  let token;
  try {
    const bytes = await crypto.subtle.decrypt(algorithm(record), key, ciphertext);
    token = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch { /* authentication failed, discard only this version */ }
  if (!validToken(token) || !active(expiresAt)) {
    await clearSession(id);
    return null;
  }
  if (await sessionGeneration() !== id) return null;
  return { token, owner, expiresAt, id };
}

// The caller confirms the online account before requesting a preview. Check
// the session generation again after each asynchronous cryptographic step.
const current = (id, generation, row) =>
  validId(id) && id === generation && row?.id === id && active(row.expiresAt);
const purpose = 'home-v1';

export async function saveHome(id, data) {
  const row = await transact((_, generation, row) => current(id, generation, row) ? row : null, true);
  if (!row) return false;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const bytes = utf8.encode(JSON.stringify(data));
  const ciphertext = await crypto.subtle.encrypt(algorithm({ ...row, iv }, purpose), row.key, bytes);
  return transact((store, generation, access, previous) => {
    if (!current(id, generation, access) || access.owner !== row.owner ||
        previous?.savedAt > data.savedAt) return false;
    store.put({ iv, ciphertext, savedAt: data.savedAt }, 'home');
    return true;
  }, true, 'home');
}

export async function readHome(id) {
  const result = await transact((_, generation, row, home) =>
    current(id, generation, row) && home ? { row, home } : null, true, 'home');
  if (!result) return null;
  const { row, home } = result;
  try {
    const bytes = await crypto.subtle.decrypt(algorithm({ ...row, iv: home.iv }, purpose), row.key, home.ciphertext);
    const data = JSON.parse(new TextDecoder().decode(bytes));
    if (data.savedAt !== home.savedAt) return null;
    return await transact((_, generation, access) =>
      current(id, generation, access) && access.owner === row.owner ? data : null, true);
  } catch { return null; }
}

// Each job has its own authenticated envelope. Only its random UUID is needed
// to merge concurrent appends and acknowledgements inside one transaction.
const jobAlgorithm = (access, { token, iv }) =>
  algorithm({ ...access, iv }, 'notice-job-v1/' + token);

export async function saveNoticeJobs(id, rows) {
  const access = await transact((_, generation, row) => current(id, generation, row) ? row : null, true);
  if (!access) return false;
  const additions = await Promise.all(rows.map(async row => {
    if (!validId(row.token)) throw new Error('Некорректный идентификатор отметки.');
    const job = { token: row.token, iv: crypto.getRandomValues(new Uint8Array(12)) };
    job.ciphertext = await crypto.subtle.encrypt(jobAlgorithm(access, job), access.key, utf8.encode(JSON.stringify(row)));
    return job;
  }));
  return transact((store, generation, row, jobs = []) => {
    if (!current(id, generation, row) || row.owner !== access.owner) return false;
    const merged = new Map(jobs.map(job => [job.token, job]));
    for (const job of additions) merged.set(job.token, job);
    store.put([...merged.values()], noticeJobs);
    return true;
  }, true, noticeJobs);
}

export async function readNoticeJobs(id) {
  const result = await transact((_, generation, access, jobs) =>
    current(id, generation, access) && Array.isArray(jobs) && jobs.length ? { access, jobs } : null,
  true, noticeJobs);
  if (!result) return [];
  const { access, jobs } = result;
  const rows = await Promise.all(jobs.map(async job => {
    if (!validId(job?.token)) return null;
    try {
      const data = await crypto.subtle.decrypt(jobAlgorithm(access, job), access.key, job.ciphertext);
      const row = JSON.parse(new TextDecoder().decode(data));
      return row?.token === job.token ? row : null;
    } catch { return null; }
  }));
  return transact((_, generation, row, pending = []) => {
    if (!current(id, generation, row) || row.owner !== access.owner) return [];
    const remaining = new Set(pending.map(job => job?.token));
    return rows.filter(item => item && remaining.has(item.token));
  }, true, noticeJobs);
}

export async function removeNoticeJobs(id, tokens) {
  const done = new Set(tokens);
  return transact((store, generation, access, jobs = []) => {
    if (!current(id, generation, access)) return false;
    const remaining = jobs.filter(job => !done.has(job.token));
    if (remaining.length) store.put(remaining, noticeJobs);
    else store.delete(noticeJobs);
    return true;
  }, true, noticeJobs);
}
