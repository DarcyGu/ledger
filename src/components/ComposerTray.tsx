import React, { useLayoutEffect, useRef } from 'react';
import { animate, AnimatePresence, motion, useIsPresent, useMotionValue, useReducedMotion, type MotionValue } from 'motion/react';

type Tray = 'plus' | 'stickers';

function TrayContent({ name, children }: { name: Tray; children: React.ReactNode }) {
  const present = useIsPresent();
  const reduced = useReducedMotion();
  return (
    <motion.div data-tray={name} inert={!present} className="absolute inset-x-0 top-0 pt-2"
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      transition={{ duration: reduced ? 0 : 0.16, ease: 'easeOut' }}>
      {children}
    </motion.div>
  );
}

export function ComposerTray({ panel, keyboardInset, inputRef, children }: {
  panel: Tray | null;
  keyboardInset: MotionValue<number>;
  inputRef: React.RefObject<HTMLTextAreaElement | null>;
  children: React.ReactNode;
}) {
  const slot = useRef<HTMLDivElement>(null);
  const size = useMotionValue(0);
  const reduced = useReducedMotion();
  const previous = useRef<Tray | null>(null);

  // The visual viewport already excludes the keyboard. Only reserve the
  // portion of the tray uncovered by it, on the very same viewport frame.
  useLayoutEffect(() => {
    const el = slot.current!;
    const fit = () => {
      const available = size.get() - keyboardInset.get();
      el.style.height = size.get() === 0 ? '0px'
        : `max(0px, calc(${available}px + var(--tray-pad, 0px)))`;
    };
    const offSize = size.on('change', fit);
    const offKeyboard = keyboardInset.on('change', fit);
    fit();
    return () => { offSize(); offKeyboard(); };
  }, [keyboardInset, size]);

  useLayoutEffect(() => {
    const from = previous.current;
    previous.current = panel;
    const resize = (target: number, duration: number) => {
      if (reduced || duration === 0) size.jump(target);
      else animate(size, target, { duration, ease: [0.22, 0.75, 0.25, 1] });
    };
    if (panel) {
      const body = slot.current!.querySelector<HTMLElement>(`[data-tray="${panel}"]`)!;
      let height = body.offsetHeight;
      resize(height, keyboardInset.get() > 0 ? 0 : from ? 0.18 : 0.25);
      if (typeof ResizeObserver === 'undefined') return () => size.stop();
      const observer = new ResizeObserver(() => {
        if (body.offsetHeight === height) return;
        height = body.offsetHeight;
        resize(height, 0.18);
      });
      observer.observe(body);
      return () => { observer.disconnect(); size.stop(); };
    }
    if (!size.get()) return;

    // Focus has to happen inside the original tap. Wait one frame to see
    // whether this dismissal is handing space back to the software keyboard.
    let fallback: number | undefined;
    let unsubscribe: (() => void) | undefined;
    const input = inputRef.current;
    const finish = () => {
      window.clearTimeout(fallback);
      unsubscribe?.();
      input?.removeEventListener('blur', finish);
      resize(0, slot.current?.offsetHeight ? 0.2 : 0);
    };
    const frame = requestAnimationFrame(() => {
      if (!input || document.activeElement !== input || !window.matchMedia('(pointer: coarse)').matches) {
        resize(0, 0.2);
        return;
      }
      // Hardware keyboards and cancelled focus can leave the viewport unchanged.
      fallback = window.setTimeout(finish, 450);
      input.addEventListener('blur', finish);
      unsubscribe = keyboardInset.on('change', inset => {
        if (inset === 0 || !slot.current?.offsetHeight) finish();
      });
      if (!slot.current?.offsetHeight) finish();
    });
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(fallback);
      input?.removeEventListener('blur', finish);
      unsubscribe?.();
      size.stop();
    };
  }, [panel, reduced, size, inputRef, keyboardInset]);

  return <div ref={slot} className="relative h-0 overflow-hidden" data-composer-tray>
    <AnimatePresence>
      {panel && <TrayContent key={panel} name={panel}>{children}</TrayContent>}
    </AnimatePresence>
  </div>;
}
