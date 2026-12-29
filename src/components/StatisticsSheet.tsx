import type { ReactNode } from 'react';
import { SwipeableSheet } from './SwipeableSheet';

export function StatisticsSheet({ title, children, onClose }: {
  title: string;
  children: ReactNode;
  onClose: () => void;
}) {
  return (
    <SwipeableSheet title={title} className="stats-sheet" onClose={onClose}>
      <div className="stats-sheet-inner">
        <header>
          <h2 className="truncate">{title}</h2>
        </header>
        <div className="stats-sheet-body">{children}</div>
      </div>
    </SwipeableSheet>
  );
}
