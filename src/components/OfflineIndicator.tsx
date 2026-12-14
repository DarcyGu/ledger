import React, { useEffect, useState } from 'react';
import { ToastSlot } from './BottomToast';

export const OfflineIndicator: React.FC = () => {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  if (isOnline) return null;

  return (
    <ToastSlot>
      <div
        role="status"
        className="order-first self-start px-3 py-1.5 rounded-xl bg-[#fbfbfa] border border-slate-200 text-slate-700 text-xs font-medium shadow-lg"
      >
        离线模式 · 数据保存在本地
      </div>
    </ToastSlot>
  );
};
