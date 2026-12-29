import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { animate, motion, useMotionValue, useReducedMotion } from 'motion/react';
import { X } from 'lucide-react';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock';
import { ModalToastStack } from './BottomToast';

interface Props {
  title: string;
  highlightId?: string;
  onClose: () => void;
  children: ReactNode;
  overlays: ReactNode;
  overlayOpen: boolean;
}

export function DayDetailSheet({ title, highlightId, onClose, children, overlays, overlayOpen }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const closing = useRef(false);
  const y = useMotionValue(0);
  const reduced = useReducedMotion();
  useBodyScrollLock(true, true);

  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  useLayoutEffect(() => {
    if (!highlightId) return;
    const viewport = ref.current?.querySelector<HTMLElement>('[data-day-scroll]');
    const row = viewport?.querySelector<HTMLElement>('[data-day-highlight]');
    if (!viewport || !row) return;
    // Scroll only the sheet, leaving the search results or statistics list in place.
    viewport.scrollTop = row.offsetTop - (viewport.clientHeight - row.offsetHeight) / 2;
  }, [highlightId]);

  const dismiss = () => {
    if (closing.current || overlayOpen) return;
    closing.current = true;
    if (reduced) return onClose();
    const height = ref.current!.getBoundingClientRect().height;
    void animate(y, height, { duration: 0.18, ease: 'easeIn', onComplete: onClose });
  };

  return (
    <dialog ref={ref} aria-label={title}
      className="fixed inset-x-0 top-auto bottom-0 m-0 mx-auto w-full max-w-[480px] max-h-none overflow-visible border-0 bg-transparent p-0 text-slate-900 outline-none backdrop:bg-black/45"
      onClick={e => { if (e.target === e.currentTarget) dismiss(); }}
      onCancel={e => { e.preventDefault(); dismiss(); }}>
      <motion.div style={{ y }} inert={overlayOpen}
        initial={reduced ? false : { y: 60, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }} transition={{ duration: 0.2, ease: 'easeOut' }}
        className="relative rounded-t-3xl bg-[#fbfbfa] shadow-2xl">
        <motion.div
          className="absolute inset-x-0 top-0 z-10 h-10 cursor-grab touch-none select-none active:cursor-grabbing"
          onPan={(_, info) => { if (!closing.current) y.set(Math.max(0, info.offset.y)); }}
          onPanEnd={(_, info) => {
            if (info.offset.y > 60 || (info.offset.y > 10 && info.velocity.y > 450)) dismiss();
            else if (!closing.current) animate(y, 0, { duration: reduced ? 0 : 0.15 });
          }}>
          <div className="mx-auto mt-2.5 h-1 w-9 rounded-full bg-slate-300" />
        </motion.div>
        <button type="button" aria-label="关闭账单详情" onClick={dismiss}
          className="absolute right-2.5 top-4 z-20 grid size-11 place-items-center rounded-full text-slate-500 active:bg-slate-100">
          <X size={20} />
        </button>
        {children}
      </motion.div>
      {/* Keep fixed editors outside the animated card's containing block. */}
      {overlays}
      <ModalToastStack />
    </dialog>
  );
}
