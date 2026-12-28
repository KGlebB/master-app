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
      revision ? 'Обновилось расписание ПсковГУ.' + count + ' Откройте календарь для просмотра.' : 'Есть событие, требующее внимания.',
    tag: 'master-app-' + (id || taskId || 'notice'),
    data: revision ? { revision } : { taskId },
    lang: 'ru',
    renotify: false,
  }));
});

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
    return self.clients.openWindow(target.href);
  })());
});
