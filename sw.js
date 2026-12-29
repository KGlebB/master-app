// Notifications only. No fetch interception, response cache or OAuth credentials.
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('push', event => {
  let payload;
  try { payload = event.data?.json(); } catch { /* Invalid payloads get a generic alert. */ }
  const id = typeof payload?.id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(payload.id) ? payload.id : '';
  const taskId = typeof payload?.taskId === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(payload.taskId)
    ? payload.taskId : '';
  const probe = payload?.kind === 'pskgu-test' && /^probe-\d{13}-[a-f0-9]{12}$/.test(payload.revision);
  const revision = (probe || payload?.kind === 'pskgu') && typeof payload.revision === 'string' &&
    /^[a-zA-Z0-9_-]{1,128}$/.test(payload.revision) ? payload.revision : '';
  const count = Number.isSafeInteger(payload?.count) && payload.count > 0 ? ' Изменений — ' + payload.count + '.' : '';
  event.waitUntil(self.registration.showNotification('Мастер-апп', {
    body: probe ? 'Проверка уведомлений календаря. Откройте тестовую сводку. Расписание сохранено без изменений.' :
      revision ? 'Обновилось расписание ПсковГУ.' + count + ' Откройте календарь для просмотра.' :
      taskId && payload.kind === 'dot-waiting' ? 'dot ждёт вашего ответа.' :
      taskId && payload.kind === 'dot-done' ? 'dot выполнил поручение.' : 'Есть событие, требующее внимания.',
    tag: 'master-app-' + (id || taskId || 'notice'),
    data: revision ? { revision } : { taskId },
    lang: 'ru',
    renotify: false,
  }));
});

// The signed-in page removes routing hashes. Ask it to handle the click
// in place, without navigating away from its in-memory Disk session.
function routeInPage(client, hash) {
  if (!client.postMessage || typeof MessageChannel === 'undefined') return false;
  const channel = new MessageChannel();
  return new Promise(resolve => {
    const finish = accepted => {
      clearTimeout(timer);
      channel.port1.close();
      resolve(accepted);
    };
    const timer = setTimeout(() => finish(false), 800);
    channel.port1.onmessage = event => finish(event.data === true);
    try {
      client.postMessage({ type: 'masterapp-open', hash, until: Date.now() + 750 }, [channel.port2]);
    } catch { finish(false); }
  });
}

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const id = event.notification.data?.taskId;
  const task = typeof id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(id);
  const revision = event.notification.data?.revision;
  const calendar = typeof revision === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(revision);
  const target = new URL(calendar ? './#calendar/changes/' + revision : task ? './#task/' + id : './#home', self.registration.scope);
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const current = windows.find(client => client.url === target.href);
    if (current) return current.focus();
    for (const client of windows) {
      if (client.url.split(/[?#]/)[0] !== self.registration.scope) continue;
      if (await routeInPage(client, target.hash)) return client.focus();
    }
    return self.clients.openWindow(target.href);
  })());
});
