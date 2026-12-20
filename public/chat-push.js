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
        tag, data, icon: '/pwa-192x192.png',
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
      const ack = (async () => {
        if (typeof fetch !== 'function' || !self.registration.pushManager) return;
        const sub = await self.registration.pushManager.getSubscription();
        if (!sub) return;
        await fetch('/api/chat/push', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json', 'x-requested-with': 'fetch' },
          body: JSON.stringify({ action: 'ack', subscription: sub.toJSON() }),
        });
      })().catch(() => {});
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const client = windows.find(w => new URL(w.url).origin === self.location.origin);
      if (client) {
        let focusFailed = false;
        try {
          await client.focus();
        } catch {
          focusFailed = true;
        }
        if (focusFailed && typeof self.clients.openWindow === 'function') {
          await self.clients.openWindow('/').catch(() => {});
        }
      } else {
        await self.clients.openWindow('/');
      }
      await ack;
    })());
  });
})();
