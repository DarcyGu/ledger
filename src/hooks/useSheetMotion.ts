import { useRef } from 'react';
import { animate, useIsPresent, useMotionValue, useReducedMotion, type PanInfo } from 'motion/react';

// Use inside AnimatePresence. Only the handle receives the pan handlers on scrollable sheets.
export function useSheetMotion(onClose: () => void, busy = false) {
  const panel = useRef<HTMLDivElement>(null);
  const drag = useRef({ start: 0, distance: 1 });
  const present = useIsPresent();
  const reduced = useReducedMotion();
  const y = useMotionValue(0);
  const shade = useMotionValue(1);
  const enter = { duration: 0.2, ease: 'easeOut' } as const;
  const exit = { duration: reduced ? 0 : 0.18, ease: 'easeIn' } as const;

  function exitDistance() {
    const el = panel.current;
    // offsetTop ignores the drag transform. Include any gap below centered desktop panels.
    return el?.offsetParent ? el.offsetParent.clientHeight - el.offsetTop : 0;
  }

  const pan = {
    onPanStart() {
      if (!present || busy) return;
      y.stop();
      shade.stop();
      drag.current = { start: y.get(), distance: Math.max(1, exitDistance()) };
    },
    onPan(_: PointerEvent, info: PanInfo) {
      if (!present || busy) return;
      const offset = Math.max(0, drag.current.start + info.offset.y);
      y.set(offset);
      shade.set(Math.max(0, 1 - offset / drag.current.distance));
    },
    onPanEnd(_: PointerEvent, info: PanInfo) {
      if (!present) return;
      if (!busy && (info.offset.y > 60 || (info.offset.y > 10 && info.velocity.y > 450))) {
        onClose();
        return;
      }
      const snap = { duration: reduced ? 0 : 0.15, ease: 'easeOut' } as const;
      animate(y, 0, snap);
      animate(shade, 1, snap);
    },
  };

  return {
    present,
    pan,
    backdropProps: {
      style: { opacity: shade },
      initial: reduced ? false as const : { opacity: 0 },
      animate: { opacity: 1 },
      transition: enter,
      exit: { opacity: 0, transition: exit },
    },
    panelProps: {
      ref: panel,
      inert: !present,
      style: { y },
      initial: reduced ? false as const : { y: 52, opacity: 0 },
      animate: { y: 0, opacity: 1 },
      transition: enter,
      variants: { closed: () => ({ y: Math.max(y.get(), exitDistance()), transition: exit }) },
      exit: 'closed',
    },
  };
}
