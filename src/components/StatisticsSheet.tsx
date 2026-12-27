import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock';

export function StatisticsSheet({ title, children, onClose }: {
  title: string;
  children: ReactNode;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useBodyScrollLock(true);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  return (
    <dialog ref={ref} className="stats-sheet" aria-label={title} onCancel={onClose}
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="stats-sheet-inner">
        <header>
          <h2 className="truncate">{title}</h2>
          <button type="button" aria-label="关闭" onClick={onClose}><X size={19} /></button>
        </header>
        <div className="stats-sheet-body">{children}</div>
      </div>
    </dialog>
  );
}
