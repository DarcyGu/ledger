import React, { useLayoutEffect, useRef } from 'react';
import { useMotionValue, type MotionValue } from 'motion/react';

type Tray = 'plus' | 'stickers';

export function ComposerTray({ panel, keyboardInset, inputRef, children }: {
  panel: Tray | null;
  keyboardInset: MotionValue<number>;
  inputRef: React.RefObject<HTMLTextAreaElement | null>;
  children: React.ReactNode;
}) {
  const slot = useRef<HTMLDivElement>(null);
  const size = useMotionValue(0);

  // The visual viewport already excludes the keyboard. Only reserve the
  // portion of the tray uncovered by it, on the very same viewport frame.
  useLayoutEffect(() => {
    const el = slot.current!;
    const fit = () => {
      if (size.get() === 0) {
        if (el.style.height !== '0px') el.style.height = '0px';
        return;
      }
      const available = size.get() - keyboardInset.get();
      el.style.height = `max(0px, calc(${available}px + var(--tray-pad, 0px)))`;
    };
    const offSize = size.on('change', fit);
    const offKeyboard = keyboardInset.on('change', fit);
    fit();
    return () => { offSize(); offKeyboard(); };
  }, [keyboardInset, size]);

  useLayoutEffect(() => {
    if (panel) {
      const body = slot.current!.querySelector<HTMLElement>(`[data-tray="${panel}"]`)!;
      let height = body.offsetHeight;
      size.jump(height);
      if (typeof ResizeObserver === 'undefined') return;
      const observer = new ResizeObserver(() => {
        if (body.offsetHeight === height) return;
        height = body.offsetHeight;
        size.jump(height);
      });
      observer.observe(body);
      return () => observer.disconnect();
    }
    if (!size.get()) return;

    const input = inputRef.current;
    // Close immediately on tap/swipe/send. Only hold space while handing off
    // directly to the software keyboard from the same user tap.
    if (!input || document.activeElement !== input || !window.matchMedia('(pointer: coarse)').matches) {
      size.jump(0);
      return;
    }

    let fallback: number | undefined;
    let unsubscribe: (() => void) | undefined;
    const finish = () => {
      window.clearTimeout(fallback);
      unsubscribe?.();
      input.removeEventListener('blur', finish);
      size.jump(0);
    };
    // Hardware keyboards and cancelled focus can leave the viewport unchanged.
    fallback = window.setTimeout(finish, 450);
    input.addEventListener('blur', finish);
    unsubscribe = keyboardInset.on('change', inset => {
      if (inset === 0 || !slot.current?.offsetHeight) finish();
    });
    if (!slot.current?.offsetHeight) finish();
    return () => {
      window.clearTimeout(fallback);
      input.removeEventListener('blur', finish);
      unsubscribe?.();
    };
  }, [panel, size, inputRef, keyboardInset]);

  return <div ref={slot} className="relative h-0 overflow-hidden" data-composer-tray>
    {panel && (
      <div data-tray={panel} className="absolute inset-x-0 top-0 pt-2">
        {children}
      </div>
    )}
  </div>;
}
