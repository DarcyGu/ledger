import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { animate, motion, useMotionValue, useReducedMotion } from 'motion/react';
import { X } from 'lucide-react';
import { useBodyScrollLock } from '../hooks/useBodyScrollLock';

interface Props {
  title: string;
  closeLabel?: string;
  className?: string;
  preserveSticky?: boolean;
  onClose: () => void;
  children: ReactNode;
  overlays?: ReactNode;
  overlayOpen?: boolean;
}

export function SwipeableSheet({
  title, closeLabel = '关闭', className = '', preserveSticky = false,
  onClose, children, overlays, overlayOpen = false,
}: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const closing = useRef(false);
  const y = useMotionValue(0);
  const reduced = useReducedMotion();
  useBodyScrollLock(true, preserveSticky);

  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  const dismiss = () => {
    if (closing.current || overlayOpen) return;
    closing.current = true;
    if (reduced) return onClose();
    // A centered desktop sheet must also travel the gap below the dialog.
    const { top, height } = ref.current!.getBoundingClientRect();
    void animate(y, Math.max(height, window.innerHeight - top), {
      duration: 0.18, ease: 'easeIn', onComplete: onClose,
    });
  };

  return (
    <dialog ref={ref} aria-label={title}
      className={`fixed inset-x-0 top-auto bottom-0 m-0 mx-auto w-full max-w-[480px] max-h-none overflow-visible border-0 bg-transparent p-0 text-slate-900 outline-none backdrop:bg-black/45 ${className}`}
      onClick={e => { if (e.target === e.currentTarget) dismiss(); }}
      onCancel={e => { e.preventDefault(); dismiss(); }}>
      <motion.div style={{ y }} inert={overlayOpen}
        initial={reduced ? false : { y: 60, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }} transition={{ duration: 0.2, ease: 'easeOut' }}
        className="relative rounded-t-3xl bg-[#fbfbfa] shadow-2xl">
        <motion.div
          aria-hidden="true"
          className="absolute inset-x-0 top-0 z-10 h-14 cursor-grab touch-none select-none active:cursor-grabbing"
          onPan={(_, info) => { if (!closing.current) y.set(Math.max(0, info.offset.y)); }}
          onPanEnd={(_, info) => {
            if (info.offset.y > 60 || (info.offset.y > 10 && info.velocity.y > 450)) dismiss();
            else if (!closing.current) animate(y, 0, { duration: reduced ? 0 : 0.15 });
          }}>
          <div className="mx-auto mt-2.5 h-1 w-9 rounded-full bg-slate-300" />
        </motion.div>
        <button type="button" aria-label={closeLabel} onClick={dismiss}
          className="absolute right-2.5 top-4 z-20 grid size-11 place-items-center text-slate-500 active:opacity-65">
          <X size={20} />
        </button>
        {children}
      </motion.div>
      {/* Keep fixed editors outside the animated card's containing block. */}
      {overlays}
    </dialog>
  );
}
