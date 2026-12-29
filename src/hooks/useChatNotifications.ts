import { useCallback, useEffect, useRef, useState } from 'react';
import { chatPushKeyApi, reportChatPresence, updateChatPushApi } from '../api/client';

const storageKey = 'daxi_chat_push_room';
const supported = () => typeof window !== 'undefined' && 'serviceWorker' in navigator &&
  'PushManager' in window && 'Notification' in window;

function storedRoom() {
  try { return localStorage.getItem(storageKey); } catch { return null; }
}

async function syncBadge(count: number, seen: number) {
  try {
    if (count) await navigator.setAppBadge?.(count);
    else await navigator.clearAppBadge?.();
    if (count === 0 && supported()) {
      const registration = await navigator.serviceWorker.getRegistration();
      const notices = await registration?.getNotifications({ tag: 'ledger-chat' });
      for (const n of notices ?? []) if (n.data?.at <= seen) n.close();
    }
  } catch { /* Badge and notification support vary by platform. */ }
}

async function forgetDevice() {
  try {
    localStorage.removeItem(storageKey);
    const registration = await navigator.serviceWorker?.getRegistration();
    const subscription = await registration?.pushManager.getSubscription();
    await subscription?.unsubscribe();
  } catch { /* A revoked session also prevents server-side delivery. */ }
  await syncBadge(0, Infinity);
}

interface ChatNotificationsOptions {
  // undefined while restoring, null after logout/unpair
  room: string | undefined | null;
  token: string | null;
  count: number | null;
  seen: number;
}

export function useChatNotifications({ room, token, count, seen }: ChatNotificationsOptions) {
  const [owner, setOwner] = useState(storedRoom);
  const [loginRevision, setLoginRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const enabled = !!room && owner === room;
  const available = supported() && import.meta.env.PROD;
  const tokenRef = useRef(token);
  const enabledRef = useRef(enabled);
  tokenRef.current = token;
  enabledRef.current = enabled;

  const acknowledge = useCallback(async () => {
    if (!enabledRef.current || !supported()) return;
    try {
      const registration = await navigator.serviceWorker.getRegistration();
      const sub = await registration?.pushManager.getSubscription();
      if (sub) await updateChatPushApi('ack', sub, tokenRef.current);
    } catch { /* A read receipt will also clear the notification latch. */ }
  }, []);

  useEffect(() => {
    if (room === undefined || !owner) return;
    if (owner !== room || !supported() || Notification.permission !== 'granted') {
      setOwner(null);
      void forgetDevice();
      return;
    }
    // Rebind a renewed login on this device without asking for permission again.
    let cancelled = false;
    void navigator.serviceWorker.ready.then(async registration => {
      const sub = await registration.pushManager.getSubscription();
      if (cancelled || storedRoom() !== room) return;
      if (sub) await updateChatPushApi('enable', sub, token);
      else {
        setOwner(null);
        await forgetDevice();
      }
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [room, token, loginRevision]);

  useEffect(() => {
    if (!enabled || !available) return;
    let timer: number | undefined;
    const report = (visible: boolean) => {
      window.clearTimeout(timer);
      void reportChatPresence(visible, token).catch(() => {});
      if (visible) timer = window.setTimeout(sync, 25000);
    };
    const sync = () => report(!document.hidden);
    const hide = () => report(false);
    sync();
    document.addEventListener('visibilitychange', sync);
    window.addEventListener('pageshow', sync);
    window.addEventListener('online', sync);
    window.addEventListener('pagehide', hide);
    return () => {
      document.removeEventListener('visibilitychange', sync);
      window.removeEventListener('pageshow', sync);
      window.removeEventListener('online', sync);
      window.removeEventListener('pagehide', hide);
      hide();
    };
  }, [enabled, available, token, loginRevision]);

  useEffect(() => {
    if (!enabled || count === null) return;
    // A pinned chat acknowledges a bubble during layout. Let that render settle
    // before touching the system icon to avoid a one-frame unread flash.
    const timer = window.setTimeout(() => void syncBadge(count, seen), count ? 70 : 0);
    const reconcile = (event: MessageEvent) => {
      if (event.data?.type === 'chat-push' && event.data.at <= seen) void syncBadge(count, seen);
    };
    navigator.serviceWorker?.addEventListener('message', reconcile);
    return () => {
      window.clearTimeout(timer);
      navigator.serviceWorker?.removeEventListener('message', reconcile);
    };
  }, [count, enabled, seen]);

  const toggle = async () => {
    if (!room || busy || !available) return;
    setBusy(true);
    try {
      if (enabled) {
        const registration = await navigator.serviceWorker.getRegistration();
        const sub = await registration?.pushManager.getSubscription();
        if (sub) await updateChatPushApi('disable', sub, token);
        await forgetDevice();
        setOwner(null);
        return;
      }
      // iOS requires a direct user gesture. Do not fetch or wait before asking.
      if (await Notification.requestPermission() !== 'granted') {
        throw new Error('请在系统设置里允许通知和标记');
      }
      const [registration, { publicKey }] = await Promise.all([
        navigator.serviceWorker.getRegistration(), chatPushKeyApi(token),
      ]);
      if (!registration?.active) throw new Error('应用正在更新，请稍后重试');
      const bytes = atob(publicKey.replace(/-/g, '+').replace(/_/g, '/') + '=');
      const key = Uint8Array.from(bytes, ch => ch.charCodeAt(0));
      const sub = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
      try {
        await updateChatPushApi('enable', sub, token);
        localStorage.setItem(storageKey, room);
        setOwner(room);
      } catch (err) {
        await sub.unsubscribe().catch(() => {});
        throw err;
      }
    } finally {
      setBusy(false);
    }
  };

  return { enabled, available, busy, toggle, acknowledge, rebind: () => setLoginRevision(n => n + 1) };
}
