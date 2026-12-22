import React, { useCallback, useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import { ToastProvider } from './components/BottomToast';

if (import.meta.env.PROD) {
  const updateSW = registerSW({
    immediate: true,
    onNeedRefresh() {
      void updateSW(true);
    },
    onRegisteredSW(_swUrl, r) {
      if (!r) return;
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
          void r.update();
        }
      });
    },
  });
} else if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  void navigator.serviceWorker
    .getRegistrations()
    .then((regs) => Promise.all(regs.map((r) => r.unregister())))
    .catch(() => {});
}

function dismissAppSplash(): void {
  const splash = document.getElementById('app-splash');
  if (!splash || splash.dataset.dismissed === 'true') return;
  splash.dataset.dismissed = 'true';
  splash.classList.add('is-hiding');
  window.setTimeout(() => {
    splash.remove();
  }, 280);
}

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  componentDidCatch(): void {
    dismissAppSplash();
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#1a1a22] text-[#fbfbfa] flex items-center justify-center p-6">
          <div className="w-full max-w-xs rounded-3xl bg-[#24242f] border border-white/10 p-6 text-center space-y-4 shadow-2xl">
            <div className="text-base font-semibold">页面加载出现异常</div>
            <p className="text-xs text-slate-400 leading-relaxed">
              可能是离线缓存或版本更新引起的临时状态，刷新即可恢复。
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="w-full min-h-[44px] rounded-2xl bg-emerald-500 text-white text-sm font-semibold active:opacity-85"
            >
              重新加载
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

const BootstrapApp: React.FC = () => {
  const fallbackTimerRef = useRef<number | null>(null);

  const handleInitialReady = useCallback(() => {
    if (fallbackTimerRef.current !== null) {
      window.clearTimeout(fallbackTimerRef.current);
      fallbackTimerRef.current = null;
    }
    dismissAppSplash();
  }, []);

  useEffect(() => {
    fallbackTimerRef.current = window.setTimeout(() => {
      fallbackTimerRef.current = null;
      dismissAppSplash();
    }, 5000);
    return () => {
      if (fallbackTimerRef.current !== null) {
        window.clearTimeout(fallbackTimerRef.current);
        fallbackTimerRef.current = null;
      }
    };
  }, []);

  return (
    <AppErrorBoundary>
      <ToastProvider>
        <App onInitialReady={handleInitialReady} />
      </ToastProvider>
    </AppErrorBoundary>
  );
};

const AdminConsole = React.lazy(() =>
  import('./components/AdminConsole').then((m) => ({ default: m.AdminConsole })),
);

const isAdminRoute =
  typeof window !== 'undefined' &&
  /^\/admin(?:\/|$)/.test(window.location.pathname);

if (isAdminRoute) {
  dismissAppSplash();
  createRoot(document.getElementById('root')!).render(
    <AppErrorBoundary>
      <React.Suspense
        fallback={
          <div className="min-h-screen bg-[#14141b] text-[#fbfbfa] flex items-center justify-center text-sm text-slate-400">
            加载管理后台…
          </div>
        }
      >
        <AdminConsole />
      </React.Suspense>
    </AppErrorBoundary>,
  );
} else {
  createRoot(document.getElementById('root')!).render(<BootstrapApp />);
}
