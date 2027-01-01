import React, { useEffect, useRef, useState } from 'react';
import { BarChart3, CalendarDays, List, MessageCircle } from 'lucide-react';
import { GuestIcon, InitialAvatar } from './IosIcons';

export type AppActivePage = 'calendar' | 'list' | 'statistics' | 'pet' | 'chat';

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
      <span className={phase === 'label' ? 'absolute top-full whitespace-nowrap text-[10px] leading-3 text-muted' : 'sr-only'}>
        同步中
      </span>
      <span aria-hidden="true" className="size-10 rounded-full border-2 border-accent/20 border-t-accent border-r-accent motion-safe:animate-spin" />
    </span>
  );
}

interface AccountProps {
  verifying: boolean;
  syncing: boolean;
  accountName?: string;
  avatarUrl?: string | null;
  onOpenSettings: () => void;
}

export function AccountButton({ verifying, syncing, accountName, avatarUrl, onOpenSettings }: AccountProps) {
  return (
    <div className="relative shrink-0">
      <button type="button" aria-label="账号与设置" disabled={verifying} onClick={onOpenSettings}
        className="grid size-11 place-items-center rounded-full active:scale-95 transition-transform">
        {avatarUrl ? (
          <img src={avatarUrl} alt="用户头像" className="size-8 rounded-full object-cover ring-2 ring-line shadow-xs" />
        ) : accountName ? <InitialAvatar name={accountName} /> : <GuestIcon />}
      </button>
      {syncing && <SyncIndicator />}
    </div>
  );
}

interface NavigationProps {
  activePage: AppActivePage;
  ledgerPending: boolean;
  paired: boolean;
  hasPetReward: boolean;
  unreadChatCount: number;
  onSelectPage: (page: AppActivePage) => void;
}

const ledgerTabs = [
  { page: 'calendar', label: '日历', icon: <CalendarDays size={23} /> },
  { page: 'list', label: '列表', icon: <List size={23} /> },
  { page: 'statistics', label: '统计', icon: <BarChart3 size={23} strokeWidth={2.6} /> },
] as const;
const pairedTabs = [
  ...ledgerTabs,
  { page: 'pet', label: '暹罗猫小窝', icon: <PawIcon className="size-[26px]" /> },
  { page: 'chat', label: '打开双人聊天', icon: <MessageCircle size={23} /> },
] as const;

export function AppNavigation({
  activePage, ledgerPending, paired, hasPetReward, unreadChatCount, onSelectPage,
}: NavigationProps) {
  const tabs = paired ? pairedTabs : ledgerTabs;
  const index = tabs.findIndex(tab => tab.page === activePage);
  const drag = useRef<{ id: number; x: number; left: number; step: number; moved: boolean } | null>(null);
  const disabled = (page: AppActivePage) => page === 'statistics' && ledgerPending;

  // Let taps use the native button click. Only capture a pointer after a horizontal
  // drag starts, and move just the lens until release, without rerendering the ledger.
  function move(event: React.PointerEvent<HTMLElement>) {
    const start = drag.current;
    if (!start || start.id !== event.pointerId) return;
    const nav = event.currentTarget;
    if (!start.moved) {
      if (Math.abs(event.clientX - start.x) < 6) return;
      start.moved = true;
      nav.setPointerCapture(start.id);
      nav.dataset.dragging = '';
    }
    const position = (event.clientX - start.left) / start.step - 0.5;
    nav.style.setProperty('--drag-position', String(Math.max(0, Math.min(tabs.length - 1, position))));
  }

  function finish(event: React.PointerEvent<HTMLElement>) {
    const start = drag.current;
    if (!start || start.id !== event.pointerId) return;
    drag.current = null;
    delete event.currentTarget.dataset.dragging;
    event.currentTarget.style.removeProperty('--drag-position');
    if (!start.moved || event.type !== 'pointerup') return;
    const position = Math.floor((event.clientX - start.left) / start.step);
    const tab = tabs[Math.max(0, Math.min(tabs.length - 1, position))];
    if (!disabled(tab.page)) onSelectPage(tab.page);
  }

  return (
    <div className="ledger-dock">
      <nav aria-label="主导航" style={{ '--tabs': tabs.length, '--selected': Math.max(0, index) } as React.CSSProperties}
        onPointerDown={event => {
          if (!event.isPrimary || event.button !== 0) return;
          const first = event.currentTarget.querySelector('button')!.getBoundingClientRect();
          drag.current = { id: event.pointerId, x: event.clientX, left: first.left, step: first.width, moved: false };
        }}
        onPointerMove={move}
        onPointerUp={finish}
        onPointerCancel={finish}
        onLostPointerCapture={event => { if (event.target === event.currentTarget) finish(event); }}
        onPointerLeave={event => { if (!drag.current?.moved) finish(event); }}>
        {tabs.map(({ page, label, icon }) => {
          const reward = page === 'pet' && hasPetReward;
          const unread = page === 'chat' && unreadChatCount > 0;
          return (
            <button key={page} type="button" title={label} aria-current={activePage === page ? 'page' : undefined}
              aria-label={reward ? label + '，有奖励可领取' : unread ? label + '，有 ' + unreadChatCount + ' 条未读消息' : label}
              disabled={disabled(page)} onClick={() => onSelectPage(page)}>
              {icon}
              {reward && <span aria-hidden="true" className="ledger-reward-dot" />}
              {unread && <span aria-hidden="true" className="ledger-unread">{unreadChatCount > 99 ? '99+' : unreadChatCount}</span>}
            </button>
          );
        })}
      </nav>
    </div>
  );
}
