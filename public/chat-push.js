// Imported by the Workbox service worker, including when no window is open.
(() => {
  const tag = 'ledger-chat';
  self.addEventListener('push', event => {
    event.waitUntil((async () => {
      const { count, at } = event.data.json();
      if (!Number.isSafeInteger(count) || count < 1 || !Number.isSafeInteger(at)) return;
      const existing = await self.registration.getNotifications({ tag }).catch(() => []);
      const newer = existing.find(n => n.data?.at > at);
      const data = newer?.data || { count, at };
      await self.registration.showNotification('你有新消息', {
        body: data.count + ' 条未读', tag, data, icon: '/pwa-192x192.png',
      });
      await self.navigator.setAppBadge?.(data.count).catch(() => {});
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of windows) client.postMessage({ type: 'chat-push', at: data.at });
    })());
  });

  self.addEventListener('notificationclick', event => {
    if (event.notification.tag !== tag) return;
    event.notification.close();
    event.waitUntil((async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const client = windows.find(w => new URL(w.url).origin === self.location.origin);
      if (client) {
        await client.focus();
        client.postMessage({ type: 'open-chat' });
      } else {
        await self.clients.openWindow('/#chat');
      }
    })());
  });
})();
