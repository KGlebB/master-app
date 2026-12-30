// Private app-folder data only. A signed transfer URL is itself a credential.
const API = 'https://cloud-api.yandex.net/v1/disk/resources';
const ID = 'https://login.yandex.ru/info?format=json';
const OAUTH = 'https://oauth.yandex.ru';
const PENDING = 'master-app.oauth.pkce.v1';
const transient = new Set([0, 408, 429, 500, 502, 503, 504]);
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

class DiskError extends Error {}
const failure = (status, message) => Object.assign(new DiskError(message), { status });

function pathOf(path, root = false) {
  if (path === '' && root) return 'app:/';
  if (typeof path !== 'string' || path.split('/').some(part =>
    !part || part === '.' || part === '..' || part !== part.trim() ||
    /[\\:*?"<>|\x00-\x1f\x7f]/u.test(part) || part.length > 255)) {
    throw failure(400, 'Недопустимый путь в папке приложения.');
  }
  return 'app:/' + path;
}

function resource(suffix, params) {
  return API + suffix + '?' + new URLSearchParams(params);
}

function transferURL(value) {
  let url;
  try { url = new URL(value); } catch { /* Never expose the signed address. */ }
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.port ||
      !/\.yandex\.(ru|net|com)$/i.test(url.hostname)) {
    throw failure(502, 'Яндекс Диск вернул недопустимый адрес передачи файла.');
  }
  return url.href;
}

const messages = {
  401: 'Проверьте вход в Яндекс ID.',
  403: 'Проверьте права приложения и доступное место на Диске.',
  404: 'Файл или папка не найдены.',
  409: 'Конфликт имени или отсутствует родительская папка.',
  413: 'Превышен допустимый размер файла.',
  423: 'Загрузка временно заблокирована. Проверьте лимиты Диска.',
  429: 'Слишком много запросов.',
  507: 'Недостаточно свободного места на Диске.',
};

// Do not propagate transport errors, server bodies, credentials or signed URLs.
async function request(send, url, options, label, timeoutMs = 20000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await send(url, {
      credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store',
      redirect: 'error', signal: controller.signal, ...options,
    });
    if (response.url && options.redirect === 'follow') transferURL(response.url);
    const text = await response.text();
    if (!response.ok) {
      const { status } = response;
      throw failure(status, label + ': HTTP ' + status + '. ' + (messages[status] || 'Запрос отклонён.'));
    }
    return { status: response.status, text };
  } catch (error) {
    if (error instanceof DiskError) throw error;
    throw failure(0, label + (controller.signal.aborted
      ? ': истекло время ожидания ответа.'
      : ': ответ недоступен. Проверьте сеть, перенаправления и разрешения CORS для адреса сайта.'));
  } finally {
    clearTimeout(timer);
  }
}

function parse(text, label) {
  try {
    const data = JSON.parse(text);
    if (data && typeof data === 'object' && !Array.isArray(data)) return data;
  } catch { /* API responses may contain private data. */ }
  throw failure(502, label + ': неверный формат ответа.');
}

export class YandexDisk {
  #auth;
  #fetch;
  #timeout;
  #retries;
  #delay;

  constructor(token, { fetch: send = globalThis.fetch, retries = 2, timeoutMs = 20000, retryDelayMs = 350 } = {}) {
    if (typeof token !== 'string' || !token || /\s/.test(token)) throw failure(401, 'Нужен токен Яндекс Диска.');
    if (!Number.isInteger(retries) || retries < 0 || !Number.isFinite(retryDelayMs) || retryDelayMs < 0 ||
        !Number.isFinite(timeoutMs) || timeoutMs <= 0) throw failure(400, 'Некорректные параметры ожидания ответа.');
    this.#auth = { Authorization: 'OAuth ' + token, Accept: 'application/json' };
    this.#fetch = send;
    this.#timeout = timeoutMs;
    this.#retries = retries;
    this.#delay = retryDelayMs;
  }

  async #retry(operation) {
    for (let n = 0; ; n++) {
      try { return await operation(); }
      catch (error) {
        if (!transient.has(error.status) || n >= this.#retries) throw error;
        await pause(this.#delay * 2 ** n);
      }
    }
  }

  async #json(url, label) {
    const result = await request(this.#fetch, url, { headers: this.#auth }, label, this.#timeout);
    return parse(result.text, label);
  }

  async getInfo() {
    const info = await this.#retry(() => this.#json(ID, 'Проверка Яндекс ID'));
    if (!info.id) throw failure(502, 'Яндекс ID не вернул идентификатор владельца.');
    return info;
  }

  async ensureDir(path) {
    pathOf(path, true);
    if (!path) return;
    let prefix = 'app:/';
    for (const part of path.split('/')) {
      prefix += part;
      const url = resource('', { path: prefix });
      await this.#retry(async () => {
        try {
          await request(this.#fetch, url, { method: 'PUT', headers: this.#auth }, 'Создание папки', this.#timeout);
        } catch (error) {
          if (error.status !== 409) throw error;
          const entry = await this.#json(url + '&fields=type', 'Проверка папки');
          if (entry.type !== 'dir') throw failure(409, 'Имя папки уже занято файлом.');
        }
      });
      prefix += '/';
    }
  }

  async #download(remote) {
    const link = await this.#json(resource('/download', { path: remote }), 'Получение ссылки на скачивание');
    const result = await request(this.#fetch, transferURL(link.href), { redirect: 'follow' }, 'Скачивание файла', this.#timeout);
    if (result.status !== 200) throw failure(502, 'Получен неполный файл.');
    return result.text;
  }

  async read(path) {
    const remote = pathOf(path);
    return this.#retry(() => this.#download(remote));
  }

  async write(path, text, { overwrite = false } = {}) {
    const remote = pathOf(path);
    if (typeof text !== 'string' || typeof overwrite !== 'boolean') throw failure(400, 'Некорректные параметры записи.');
    const url = resource('/upload', { path: remote, overwrite });
    const link = await this.#retry(() => this.#json(url, 'Получение ссылки на загрузку'));
    const target = transferURL(link.href);
    // A PUT may have succeeded even if its response never reached the browser.
    // Retry the read-back, never replay an upload over a concurrent edit.
    let pending;
    try {
      const result = await request(this.#fetch, target, { method: 'PUT', body: text }, 'Загрузка файла', this.#timeout);
      if (![201, 202].includes(result.status)) throw failure(502, 'Неожиданный ответ загрузчика.');
    } catch (error) {
      if (!transient.has(error.status)) throw error;
      pending = error;
    }
    for (let n = 0; n <= this.#retries; n++) {
      if (n) await pause(this.#delay * 2 ** (n - 1));
      try {
        if (await this.#download(remote) === text) return;
        pending = failure(409, 'Содержимое на Диске отличается от отправленного.');
      } catch (error) {
        if (error.status !== 404 && !transient.has(error.status)) throw error;
        if (error.status !== 404) pending = error;
      }
    }
    throw failure(pending?.status ?? 0, 'Запись не подтверждена. ' + (pending?.message ?? 'Файл ещё не доступен для чтения.'));
  }

  async list(path = '') {
    const remote = pathOf(path, true);
    const entries = [];
    const seen = new Set();
    const limit = 500;
    let total;
    for (;;) {
      const url = resource('', { path: remote, offset: entries.length, limit, sort: 'name' });
      const data = await this.#retry(() => this.#json(url, 'Чтение папки'));
      if (data.type !== 'dir') throw failure(409, 'Указанный путь не является папкой.');
      const page = data._embedded;
      if (!page && total == null) return entries;
      if (!Array.isArray(page?.items) || (page.offset != null && page.offset !== entries.length)) {
        throw failure(502, 'Некорректная страница списка Диска.');
      }
      if (Number.isInteger(page.total)) {
        if (total != null && page.total !== total) throw failure(409, 'Состав папки изменился. Обновите список.');
        total = page.total;
      }
      for (const { name, type, size, modified, sha256, revision } of page.items) {
        if (typeof name !== 'string' || !name || name.includes('/') || !['file', 'dir'].includes(type)) {
          throw failure(502, 'Неверная запись в списке Диска.');
        }
        if (seen.has(name)) throw failure(409, 'Состав папки изменился. Обновите список.');
        seen.add(name);
        const entry = { name, type, size: size ?? 0, modified: modified ?? null };
        if (typeof sha256 === 'string' && /^[a-f0-9]{64}$/i.test(sha256)) entry.sha256 = sha256.toLowerCase();
        if (Number.isSafeInteger(revision) || typeof revision === 'string') entry.revision = revision;
        entries.push(entry);
      }
      if (total != null && entries.length > total) throw failure(409, 'Состав папки изменился. Обновите список.');
      if (total != null ? entries.length === total : page.items.length < (page.limit || limit)) {
        return entries;
      }
      if (!page.items.length) throw failure(502, 'Список Диска получен не полностью.');
    }
  }
}

function base64url(bytes) {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

function callbackURL(redirectUri) {
  let url;
  try { url = new URL(redirectUri); } catch { /* checked below */ }
  if (!url || url.origin !== location.origin || url.username || url.password || url.search || url.hash ||
      (url.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) {
    throw failure(400, 'Адрес возврата должен быть на этом сайте без параметров и фрагмента.');
  }
  return url.href;
}

export async function beginLogin(clientId, redirectUri, intent) {
  if (typeof clientId !== 'string' || !clientId.trim()) throw failure(400, 'Не задан Client ID Яндекса.');
  const callback = callbackURL(redirectUri);
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const state = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  const params = new URLSearchParams({
    response_type: 'code', client_id: clientId, redirect_uri: callback,
    scope: 'cloud_api:disk.app_folder', state, code_challenge_method: 'S256',
    code_challenge: base64url(new Uint8Array(digest)),
  });
  // The device choice belongs only to this one-time login, never to the URL.
  sessionStorage.setItem(PENDING, JSON.stringify({ clientId, verifier, state, callback, time: Date.now(), intent }));
  location.assign(OAUTH + '/authorize?' + params);
}

export async function finishLogin(redirectUri, expectedClient) {
  return (await finishGrant(redirectUri, expectedClient)).token;
}

export async function finishGrant(redirectUri, expectedClient) {
  const current = new URL(location.href);
  const query = current.searchParams;
  // Remove the one-time code before the first asynchronous operation.
  history.replaceState(null, '', current.origin + current.pathname);
  const pending = sessionStorage.getItem(PENDING);
  sessionStorage.removeItem(PENDING);
  if (!pending) throw failure(400, 'Запрос входа отсутствует. Начните вход заново в этой вкладке.');
  const login = parse(pending, 'Проверка запроса входа');
  const callback = callbackURL(redirectUri);
  if (current.origin + current.pathname !== callback || login.callback !== callback ||
      !login.state || query.getAll('state').length !== 1 || query.get('state') !== login.state ||
      !login.verifier || !login.clientId || (expectedClient && login.clientId !== expectedClient) ||
      !Number.isFinite(login.time) || Date.now() - login.time > 600000) {
    throw failure(400, 'Запрос входа устарел или не прошёл проверку. Войдите заново.');
  }
  if (query.has('error')) throw failure(403, 'Яндекс не выдал разрешение на вход.');
  if (!query.get('code') || query.getAll('code').length !== 1) throw failure(400, 'Нет однозначного кода входа.');
  const body = new URLSearchParams({
    grant_type: 'authorization_code', code: query.get('code'),
    client_id: login.clientId, code_verifier: login.verifier,
  });
  const startedAt = Date.now();
  const result = await request(globalThis.fetch, OAUTH + '/token', { method: 'POST', body }, 'Обмен кода Яндекс ID');
  const {access_token:token, scope, expires_in:seconds} = parse(result.text, 'Яндекс ID');
  if (scope && scope !== 'cloud_api:disk.app_folder') throw failure(403, 'Проверьте права доступа MasterApp к папке на Диске.');
  if (typeof token !== 'string' || !token || /\s/.test(token)) throw failure(401, 'Яндекс ID не вернул токен.');
  const expiresAt = Number.isSafeInteger(seconds) && seconds > 0 ? startedAt + seconds * 1000 : 0;
  return { token, expiresAt: Number.isSafeInteger(expiresAt) ? expiresAt : 0, intent: login.intent };
}
