// Notifications only. No fetch interception, response cache or OAuth credentials.
self.addEventListener('push', event => {
  let payload;
  try { payload = event.data?.json(); } catch { /* Invalid payloads get a generic alert. */ }
  const id = typeof payload?.id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(payload.id) ? payload.id : '';
  const taskId = typeof payload?.taskId === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(payload.taskId)
    ? payload.taskId : '';
  event.waitUntil(self.registration.showNotification('Мастер-апп', {
    body: 'Есть событие, требующее внимания.',
    tag: 'master-app-' + (id || taskId || 'notice'),
    data: { taskId },
    lang: 'ru',
    renotify: false,
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const id = event.notification.data?.taskId;
  const task = typeof id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(id);
  const target = new URL(task ? './#task/' + id : './#home', self.registration.scope);
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const current = windows.find(client => client.url === target.href);
    if (current) return current.focus();
    return self.clients.openWindow(target.href);
  })());
});
