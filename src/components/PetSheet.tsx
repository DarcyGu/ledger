import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { ChevronLeft, X } from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock';

interface PetSheetProps {
  title: string;
  children: ReactNode;
  busy: boolean;
  onClose: () => void;
  onBack?: () => void;
}

export function PetSheet({ title, children, busy, onClose, onBack }: PetSheetProps) {
  const container = useRef<HTMLDivElement>(null);
  const reducedMotion = useReducedMotion();
  useBodyScrollLock(true);

  useLayoutEffect(() => {
    const el = container.current!;
    const viewport = window.visualViewport;
    // iOS can retain the last keyboard height without a subsequent resize.
    // Only forms need visualViewport. Other sheets use the fixed CSS inset.
    if (!viewport || !el.querySelector('input')) return;
    const fitKeyboard = () => {
      el.style.height = viewport.height + 'px';
      el.style.top = viewport.offsetTop + 'px';
    };
    fitKeyboard();
    viewport.addEventListener('resize', fitKeyboard);
    viewport.addEventListener('scroll', fitKeyboard);
    return () => {
      viewport.removeEventListener('resize', fitKeyboard);
      viewport.removeEventListener('scroll', fitKeyboard);
      // Back navigation reuses this overlay for the previous sheet.
      el.style.height = '';
      el.style.top = '';
    };
  }, [title]);

  useLayoutEffect(() => {
    const el = container.current!;
    const input = el.querySelector('input');
    (input ?? el.querySelector('h2'))?.focus({ preventScroll: true });
    input?.select();
  }, [title]);

  return (
    <div
      className="pet-overlay"
      ref={container}
      onClick={e => { if (!busy && e.target === e.currentTarget) onClose(); }}
      onKeyDown={e => {
        if (e.key === 'Escape') {
          e.preventDefault();
          if (!busy) onClose();
        }
        if (e.key !== 'Tab') return;
        const controls = e.currentTarget.querySelectorAll<HTMLElement>('button:enabled, input:enabled');
        const first = controls[0];
        const last = controls[controls.length - 1];
        if (e.shiftKey && (e.target === first || e.target instanceof HTMLHeadingElement)) {
          e.preventDefault();
          last?.focus();
        } else if (!e.shiftKey && e.target === last) {
          e.preventDefault();
          first?.focus();
        }
      }}
    >
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-busy={busy}
        aria-label={title}
        className="pet-sheet"
        initial={reducedMotion ? false : { y: 52, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ duration: 0.23, ease: 'easeOut' }}
      >
        <motion.div
          className="pet-sheet-heading"
          onPanEnd={(_, info) => {
            if (!busy && (info.offset.y > 60 || info.velocity.y > 450)) onClose();
          }}
        >
          {onBack && <button type="button" disabled={busy} onClick={onBack} aria-label="返回"><ChevronLeft /></button>}
          <h2 tabIndex={-1}>{title}</h2>
          {!onBack && <button type="button" disabled={busy} onClick={onClose} aria-label="关闭"><X size={20} /></button>}
        </motion.div>
        <div key={title} className="pet-sheet-body">{children}</div>
      </motion.div>
    </div>
  );
}
