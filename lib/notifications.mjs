// The endpoint and subscription keys stay in the browser's push service and
// the owner's private Disk. No service credentials are sent to the SW.
const script = new URL('../sw.js', import.meta.url);
const scope = new URL('./', script).href;
const subscriptionPath = id => 'subscriptions/' + id + '.json';

function unsupported() {
  if (!globalThis.isSecureContext) return 'Уведомления требуют HTTPS или localhost.';
  if (!globalThis.navigator?.serviceWorker || !globalThis.PushManager ||
      !globalThis.Notification?.requestPermission) {
    return 'Web Push недоступен в этом браузере. На iPhone и iPad откройте сайт с экрана «Домой».';
  }
}

async function register() {
  const sw = navigator.serviceWorker;
  const registration = await sw.register(script.href, { scope, updateViaCache: 'none' });
  if (registration.active?.state !== 'activated') {
    let timer;
    try {
      await Promise.race([sw.ready, new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Обработчик уведомлений ещё не запущен.')), 10000);
      })]);
    } finally { clearTimeout(timer); }
  }
  if (!registration.pushManager || registration.active?.scriptURL !== script.href) {
    throw new Error('Не удалось запустить обработчик уведомлений сайта.');
  }
  return registration.pushManager;
}

async function workerKey(adapter) {
  let json;
  try { json = await adapter.read('service/worker.json'); }
  catch (error) {
    if (error.status !== 404) throw error;
    throw new Error('Для уведомлений подключите фоновый исполнитель.');
  }
  try {
    const { vapidPublicKey: key } = JSON.parse(json);
    if (typeof key === 'string' && /^[\w-]{87}=?$/.test(key)) {
      const raw = atob(key.replaceAll('-', '+').replaceAll('_', '/'));
      if (raw.length === 65 && raw.charCodeAt(0) === 4) {
        return { key, bytes: Uint8Array.from(raw, ch => ch.charCodeAt(0)) };
      }
    }
  } catch { /* Hide raw service record on parse errors. */ }
  throw new Error('Проверьте открытый ключ уведомлений в настройках исполнителя.');
}

// A stable UUIDv8 derived from the private push endpoint lets us find this
// device's record without a directory scan or any secrets in localStorage.
async function subscriptionId(subscription) {
  const data = new TextEncoder().encode(subscription.endpoint);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data)).slice(0, 16);
  digest[6] = (digest[6] & 15) | 128;
  digest[8] = (digest[8] & 63) | 128;
  const id = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
  return [id.slice(0, 8), id.slice(8, 12), id.slice(12, 16), id.slice(16, 20), id.slice(20)].join('-');
}

async function savedSubscription(adapter, subscription) {
  const id = await subscriptionId(subscription);
  let record;
  try { record = JSON.parse(await adapter.read(subscriptionPath(id))); }
  catch (error) {
    if (error.status === 404) return null;
    if (error instanceof SyntaxError) throw new Error('Не удалось прочитать подписку устройства.');
    throw error;
  }
  if (record?.id !== id || (record.active && record.subscription?.endpoint !== subscription.endpoint)) {
    throw new Error('Запись подписки устройства не прошла проверку.');
  }
  return record;
}

function matches(subscription, record, key, bytes) {
  const registered = subscription.options?.applicationServerKey;
  if (registered) {
    const current = new Uint8Array(registered);
    if (current.length !== bytes.length || !bytes.every((v, i) => current[i] === v)) return false;
  }
  const keys = subscription.toJSON().keys;
  return record?.active === true && record.workerKey === key && !!keys?.auth && !!keys.p256dh &&
    record.subscription?.keys?.auth === keys.auth && record.subscription?.keys?.p256dh === keys.p256dh;
}

export async function pushStatus(adapter, timeoutMs = 10000) {
  const reason = unsupported();
  if (reason) return { supported: false, enabled: false, reason };
  try {
    const manager = await browserAnswer(register(), timeoutMs);
    if (Notification.permission === 'denied') {
      return { supported: false, enabled: false, reason: 'Разрешите уведомления в настройках сайта.' };
    }
    const { key, bytes } = await workerKey(adapter);
    const sub = await browserAnswer(manager.getSubscription(), timeoutMs);
    if (!sub) return { supported: true, enabled: false };
    const record = await savedSubscription(adapter, sub);
    if (Notification.permission === 'granted' && matches(sub, record, key, bytes)) {
      return { supported: true, enabled: true };
    }
    return { supported: true, enabled: false, reason: 'Включите уведомления заново для этого устройства.' };
  } catch (error) {
    return { supported: false, enabled: false, reason: error.message || 'Не удалось проверить уведомления.' };
  }
}

async function retire(adapter, subscription, timeoutMs) {
  const id = await subscriptionId(subscription);
  try {
    await adapter.ensureDir('subscriptions');
    await adapter.write(subscriptionPath(id), JSON.stringify({
      id, active: false, subscription: null, disabledAt: new Date().toISOString(),
    }), { overwrite: true });
  } finally {
    // Disable delivery locally even when the external store is unavailable.
    await browserAnswer(subscription.unsubscribe(), timeoutMs);
  }
}

async function browserAnswer(result, ms) {
  let timer;
  try {
    return await Promise.race([result, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('Браузер не подтвердил подписку. Откройте сайт в обычном браузере и разрешите уведомления для этого сайта.')), ms);
    })]);
  } finally { clearTimeout(timer); }
}

let latestAttempt = 0;
export async function togglePush(adapter, enable, timeoutMs = 30000, signal) {
  const attempt = ++latestAttempt;
  signal?.throwIfAborted();
  const reason = unsupported();
  if (reason) throw new Error(reason);
  // Ask directly from the user's click, before any network round trip.
  if (enable && Notification.permission !== 'granted' &&
      await browserAnswer(Notification.requestPermission(), timeoutMs) !== 'granted') {
    throw new Error('Для уведомлений нужно разрешение в браузере.');
  }
  signal?.throwIfAborted();
  const manager = await browserAnswer(register(), timeoutMs);
  const previous = await browserAnswer(manager.getSubscription(), timeoutMs);
  signal?.throwIfAborted();
  if (!enable) {
    if (previous) await retire(adapter, previous, timeoutMs);
    return false;
  }
  const { key, bytes } = await workerKey(adapter);
  if (previous) {
    const record = await savedSubscription(adapter, previous);
    if (matches(previous, record, key, bytes)) return true;
    signal?.throwIfAborted();
    await retire(adapter, previous, timeoutMs);
  }
  signal?.throwIfAborted();
  await adapter.ensureDir('subscriptions');
  signal?.throwIfAborted();
  const pending = manager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes });
  let sub;
  try {
    sub = await browserAnswer(pending, timeoutMs);
  } catch (error) {
    // A late browser response cannot register on Disk. Only retire an unclaimed
    // endpoint if no newer operation in this tab has started using it.
    pending.then(async late => {
      if (attempt !== latestAttempt || signal?.aborted || (await savedSubscription(adapter, late))?.active) return;
      if (attempt === latestAttempt) await late.unsubscribe();
    }).catch(() => {});
    throw error;
  }
  try {
    const id = await subscriptionId(sub);
    signal?.throwIfAborted();
    const record = { id, subscription: sub.toJSON(), active: true,
      createdAt: new Date().toISOString(), workerKey: key };
    await adapter.write(subscriptionPath(id), JSON.stringify(record), { overwrite: true });
    return true;
  } catch (error) {
    await browserAnswer(sub.unsubscribe(), timeoutMs).catch(() => {});
    throw error;
  }
}
