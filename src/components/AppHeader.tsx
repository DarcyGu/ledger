import React, { useEffect, useState } from 'react';
import { BarChart3, CalendarDays, List } from 'lucide-react';
import { GuestIcon, InitialAvatar } from './IosIcons';

export type AppActivePage = 'calendar' | 'list' | 'statistics' | 'pet' | 'chat';

interface AppHeaderProps {
  activePage: AppActivePage;
  ledgerPending: boolean;
  verifying: boolean;
  syncing: boolean;
  accountName?: string;
  showPetEntry: boolean;
  hasPetReward: boolean;
  avatarUrl?: string | null;
  onSelectPage: (page: AppActivePage) => void;
  onOpenSettings: () => void;
}

const PawIcon: React.FC<{ className?: string }> = ({ className = 'w-[19px] h-[19px]' }) => (
  <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
    <circle cx="5.1" cy="9.6" r="2.15" />
    <circle cx="9.3" cy="5.8" r="2.2" />
    <circle cx="14.7" cy="5.8" r="2.2" />
    <circle cx="18.9" cy="9.6" r="2.15" />
    <path d="M12 10.4 C14.3 10.4, 16.0 12.9, 17.6 15.5 C18.8 17.5, 17.7 19.9, 15.3 19.9 C13.7 19.9, 13.0 19.3, 12 19.3 C11.0 19.3, 10.3 19.9, 8.7 19.9 C6.3 19.9, 5.2 17.5, 6.4 15.5 C8.0 12.9, 9.7 10.4, 12 10.4 Z" />
  </svg>
);

// Only mounted during a sync. Short requests never flash a progress indicator.
function SyncIndicator() {
  const [phase, setPhase] = useState<'hidden' | 'ring' | 'label'>('hidden');
  useEffect(() => {
    const ring = window.setTimeout(() => setPhase('ring'), 800);
    const label = window.setTimeout(() => setPhase('label'), 5000);
    return () => {
      window.clearTimeout(ring);
      window.clearTimeout(label);
    };
  }, []);
  if (phase === 'hidden') return null;
  return (
    <span role="status" className="pointer-events-none absolute inset-0 flex items-center justify-center">
      <span className={phase === 'label' ? 'absolute right-full whitespace-nowrap text-[11px] text-slate-400' : 'sr-only'}>
        同步中
      </span>
      <span aria-hidden="true" className="size-10 rounded-full border-2 border-emerald-400/20 border-t-emerald-400 border-r-emerald-400 motion-safe:animate-spin" />
    </span>
  );
}

export const AppHeader: React.FC<AppHeaderProps> = ({
  activePage,
  ledgerPending,
  verifying,
  syncing,
  accountName,
  showPetEntry,
  hasPetReward,
  avatarUrl,
  onSelectPage,
  onOpenSettings,
}) => {
  return (
    <>
      <header className="fixed top-0 inset-x-0 z-40 bg-[#1a1a22] pt-[env(safe-area-inset-top)]">
        <div className="max-w-5xl mx-auto flex items-center justify-between gap-2 px-3.5 sm:px-6 h-12 sm:h-13">
          <nav aria-label="主导航" className="flex items-center gap-1 min-w-0">
            <button
              type="button"
              aria-current={activePage === 'calendar' ? 'page' : undefined}
              aria-label="日历"
              title="日历"
              onClick={() => onSelectPage('calendar')}
              className={`min-h-[40px] min-w-[40px] flex items-center justify-center transition-colors active:opacity-70 shrink-0 ${
                activePage === 'calendar' ? 'text-emerald-400' : 'text-slate-400'
              }`}
            >
              <CalendarDays className="w-[19px] h-[19px]" />
            </button>
            <button
              type="button"
              aria-current={activePage === 'list' ? 'page' : undefined}
              aria-label="列表"
              title="列表"
              onClick={() => onSelectPage('list')}
              className={`min-h-[40px] min-w-[40px] flex items-center justify-center transition-colors active:opacity-70 shrink-0 ${
                activePage === 'list' ? 'text-emerald-400' : 'text-slate-400'
              }`}
            >
              <List className="w-[19px] h-[19px]" />
            </button>
            <button
              type="button"
              disabled={ledgerPending}
              aria-current={activePage === 'statistics' ? 'page' : undefined}
              onClick={() => onSelectPage('statistics')}
              aria-label="统计"
              title="统计"
              className={`min-h-[40px] min-w-[40px] flex items-center justify-center transition-colors active:opacity-70 shrink-0 ${
                activePage === 'statistics' ? 'text-emerald-400' : 'text-slate-400'
              }`}
            >
              <BarChart3 className="w-[19px] h-[19px]" />
            </button>
            {showPetEntry && (
              <button
                type="button"
                aria-current={activePage === 'pet' ? 'page' : undefined}
                aria-label={hasPetReward ? '暹罗猫小窝，有奖励可领取' : '暹罗猫小窝'}
                title="暹罗猫小窝"
                onClick={() => onSelectPage('pet')}
                className={`min-h-[40px] min-w-[40px] flex items-center justify-center transition-colors active:opacity-70 shrink-0 ${
                  activePage === 'pet' ? 'text-emerald-400' : 'text-slate-400'
                }`}
              >
                <span className="relative">
                  <PawIcon className="size-5" />
                  {hasPetReward && (
                    <span aria-hidden="true" className="pointer-events-none absolute -right-0.5 -top-0.5 size-[7px] rounded-full bg-[#ff453a] ring-2 ring-[#1a1a22]" />
                  )}
                </span>
              </button>
            )}
          </nav>

          <div className="relative shrink-0">
            <button
              type="button"
              disabled={verifying}
              onClick={onOpenSettings}
              aria-label="账号与设置"
              className="relative min-h-[42px] min-w-[42px] flex items-center justify-center rounded-full active:scale-95 transition-transform shrink-0"
            >
              {avatarUrl ? (
                <img
                  src={avatarUrl}
                  alt="用户头像"
                  className="w-8 h-8 rounded-full object-cover ring-2 ring-[#fbfbfa] shadow-xs"
                />
              ) : accountName ? <InitialAvatar name={accountName} /> : <GuestIcon />}
            </button>
            {syncing && <SyncIndicator />}
          </div>
        </div>
      </header>
      <div aria-hidden="true" className="pt-[env(safe-area-inset-top)] shrink-0">
        <div className="h-12 sm:h-13" />
      </div>
    </>
  );
};
