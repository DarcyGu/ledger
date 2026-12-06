import React from 'react';
import { BarChart3, CalendarDays, List } from 'lucide-react';
import { IosUserIcon } from './IosIcons';

export type AppActivePage = 'calendar' | 'list' | 'pet';

interface AppHeaderProps {
  activePage: AppActivePage;
  showPetEntry: boolean;
  isSummaryOpen: boolean;
  avatarUrl?: string | null;
  onSelectPage: (page: AppActivePage) => void;
  onOpenMonthSummary: () => void;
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

export const AppHeader: React.FC<AppHeaderProps> = ({
  activePage,
  showPetEntry,
  isSummaryOpen,
  avatarUrl,
  onSelectPage,
  onOpenMonthSummary,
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
              onClick={onOpenMonthSummary}
              aria-label="月报"
              title="月报"
              className={`min-h-[40px] min-w-[40px] flex items-center justify-center transition-colors active:opacity-70 shrink-0 ${
                isSummaryOpen ? 'text-emerald-400' : 'text-slate-400'
              }`}
            >
              <BarChart3 className="w-[19px] h-[19px]" />
            </button>
            {showPetEntry && (
              <button
                type="button"
                aria-current={activePage === 'pet' ? 'page' : undefined}
                aria-label="暹罗猫小窝"
                title="暹罗猫小窝"
                onClick={() => onSelectPage('pet')}
                className={`min-h-[40px] min-w-[40px] flex items-center justify-center transition-colors active:opacity-70 shrink-0 ${
                  activePage === 'pet' ? 'text-emerald-400' : 'text-slate-400'
                }`}
              >
                <PawIcon className="w-[20px] h-[20px]" />
              </button>
            )}
          </nav>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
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
              ) : (
                <IosUserIcon className="w-8 h-8 text-slate-400" />
              )}
            </button>
          </div>
        </div>
      </header>
      <div aria-hidden="true" className="pt-[env(safe-area-inset-top)] shrink-0">
        <div className="h-12 sm:h-13" />
      </div>
    </>
  );
};
