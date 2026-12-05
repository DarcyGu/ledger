import React, { useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-500 text-white text-xs font-semibold whitespace-nowrap shrink-0"
      >
        <Download className="w-3.5 h-3.5" />
        <span>安装到桌面</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 text-xs font-medium whitespace-nowrap shrink-0"
        >
          <Share className="w-3.5 h-3.5" />
          <span>添加到主屏幕</span>
        </button>

        {showIOSGuide && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/45 backdrop-blur-xs p-4 pt-[max(env(safe-area-inset-top),16px)] pb-[max(env(safe-area-inset-bottom),16px)]"
            role="dialog"
            aria-modal="true"
            aria-label="添加到主屏幕指南"
            onClick={(e) => {
              if (e.target === e.currentTarget) setShowIOSGuide(false);
            }}
          >
            <div className="w-full max-w-sm max-h-[min(88dvh,100%)] overflow-y-auto overscroll-contain rounded-2xl bg-[#fbfbfa] p-5 border border-slate-200 shadow-xl">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-base font-bold text-slate-900">
                  安装「达西记账」到主屏幕
                </h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  aria-label="关闭"
                  className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-slate-500"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <ol className="mt-3 space-y-2 text-sm text-slate-600">
                <li>1. 点击 Safari 浏览器底部的「分享」按钮。</li>
                <li>2. 向下滑动菜单，选择「添加到主屏幕」。</li>
                <li>3. 点击右上角「添加」，即可像独立 App 一样全屏打开。</li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-4 w-full min-h-[42px] rounded-xl bg-emerald-500 text-white text-sm font-semibold"
              >
                知道了
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};
