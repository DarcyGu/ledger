import { type RefObject, useEffect, useRef } from 'react';

interface UseEdgeSwipeBackOptions {
  enabled: boolean;
  onBack: () => void;
  reducedMotion?: boolean;
  isClosingRef?: RefObject<boolean>;
  edgeWidth?: number;
  onSwipeStart?: () => void;
}

const DEFAULT_EDGE_WIDTH = 24;
const ACTIVATION_DISTANCE = 8;
const DIRECTION_RATIO = 1.35;
const COMMIT_RATIO = 0.4;
const FLICK_VELOCITY = 0.35; // px/ms
const FLICK_MIN_DISTANCE = 24;
const CANCEL_VELOCITY = -0.2; // px/ms
const EASE_OUT = 'cubic-bezier(0.22, 1, 0.36, 1)';

function clearSwipeStyles(el: HTMLElement): void {
  el.style.transform = '';
  el.style.transition = '';
  el.style.boxShadow = '';
  el.style.willChange = '';
}

/**
 * Pure in-app left-edge swipe-back gesture matching iOS UINavigationController
 * trigger zone, horizontal direction lock, velocity flick, and spring-back feel.
 */
export function useEdgeSwipeBack(
  ref: RefObject<HTMLElement | null>,
  {
    enabled,
    onBack,
    reducedMotion = false,
    isClosingRef,
    edgeWidth = DEFAULT_EDGE_WIDTH,
    onSwipeStart,
  }: UseEdgeSwipeBackOptions,
): void {
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;
  const reducedMotionRef = useRef(reducedMotion);
  reducedMotionRef.current = reducedMotion;
  const onSwipeStartRef = useRef(onSwipeStart);
  onSwipeStartRef.current = onSwipeStart;

  useEffect(() => {
    if (!enabled) return;
    const el = ref.current;
    if (!el) return;

    let edge: {
      startX: number;
      startY: number;
      lastX: number;
      lastTime: number;
      velocityX: number;
      active: boolean;
      width: number;
    } | null = null;
    let finishTimer: number | null = null;
    let animatingOut = false;
    let frozenScrollers: Array<{ el: HTMLElement; overflowY: string }> = [];

    const clearTimer = () => {
      if (finishTimer !== null) {
        window.clearTimeout(finishTimer);
        finishTimer = null;
      }
    };

    const unfreezeScroll = () => {
      for (const item of frozenScrollers) {
        item.el.style.overflowY = item.overflowY;
      }
      frozenScrollers = [];
    };

    const freezeScroll = (target: EventTarget | null) => {
      if (frozenScrollers.length > 0 || !(target instanceof Element)) return;
      let node: Element | null = target;
      while (node && node !== el) {
        if (node instanceof HTMLElement && node.scrollHeight > node.clientHeight + 1) {
          const overflowY = window.getComputedStyle(node).overflowY;
          if (overflowY === 'auto' || overflowY === 'scroll' || overflowY === 'overlay') {
            frozenScrollers.push({ el: node, overflowY: node.style.overflowY });
            node.style.overflowY = 'hidden';
            // Flush layout so WebKit terminates any in-flight native momentum immediately.
            void node.offsetHeight;
            node.scrollTop = node.scrollTop;
          }
        }
        node = node.parentElement;
      }
    };

    const onTouchStart = (e: TouchEvent) => {
      if (animatingOut || isClosingRef?.current || e.touches.length !== 1) {
        edge = null;
        return;
      }
      const target = e.target;
      if (
        target instanceof HTMLElement &&
        target.closest('textarea, input, select, [contenteditable="true"]')
      ) {
        edge = null;
        return;
      }
      const t = e.touches[0];
      if (t.clientX > edgeWidth) {
        edge = null;
        return;
      }
      clearTimer();
      edge = {
        startX: t.clientX,
        startY: t.clientY,
        lastX: t.clientX,
        lastTime: performance.now(),
        velocityX: 0,
        active: false,
        width: el.getBoundingClientRect().width || window.innerWidth || 390,
      };
    };

    const onTouchMove = (e: TouchEvent) => {
      if (!edge || e.touches.length !== 1) return;
      const t = e.touches[0];
      const dx = t.clientX - edge.startX;
      const dy = t.clientY - edge.startY;
      const now = performance.now();

      if (!edge.active) {
        const dist = Math.hypot(dx, dy);
        if (dist < ACTIVATION_DISTANCE) return;
        if (dx <= 0 || dx <= Math.abs(dy) * DIRECTION_RATIO) {
          edge = null;
          return;
        }
        edge.active = true;
        onSwipeStartRef.current?.();
        freezeScroll(e.target);
        const activeEl = document.activeElement;
        if (activeEl instanceof HTMLElement && el.contains(activeEl)) {
          activeEl.blur();
        }
        el.style.willChange = 'transform';
        el.style.transition = 'none';
        el.style.boxShadow = '-8px 0 28px rgba(0, 0, 0, 0.38)';
      }

      if (e.cancelable) e.preventDefault();
      e.stopPropagation();
      const clampedDx = Math.max(0, Math.min(edge.width, dx));
      const dt = Math.max(1, now - edge.lastTime);
      const instantVelocity = (t.clientX - edge.lastX) / dt;
      edge.velocityX = edge.velocityX * 0.35 + instantVelocity * 0.65;
      edge.lastX = t.clientX;
      edge.lastTime = now;

      el.style.transform = `translate3d(${clampedDx}px, 0, 0)`;
    };

    const onTouchEnd = (e: TouchEvent) => {
      const current = edge;
      edge = null;
      if (!current?.active) return;
      e.stopPropagation();

      const touch = e.changedTouches[0];
      const finalX = touch ? touch.clientX : current.lastX;
      const dx = Math.max(0, Math.min(current.width, finalX - current.startX));
      const vx = current.velocityX;
      const shouldCommit =
        vx > CANCEL_VELOCITY &&
        (dx > current.width * COMMIT_RATIO || (vx > FLICK_VELOCITY && dx > FLICK_MIN_DISTANCE));

      if (shouldCommit) {
        if (reducedMotionRef.current) {
          unfreezeScroll();
          clearSwipeStyles(el);
          if (isClosingRef) isClosingRef.current = true;
          onBackRef.current();
          return;
        }
        animatingOut = true;
        if (isClosingRef) isClosingRef.current = true;
        const remaining = Math.max(0, current.width - dx);
        const duration = Math.round(Math.max(160, Math.min(240, (remaining / Math.max(1, current.width)) * 260)));
        el.style.transition = `transform ${duration}ms ${EASE_OUT}`;
        el.style.transform = `translate3d(100%, 0, 0)`;
        finishTimer = window.setTimeout(() => {
          finishTimer = null;
          animatingOut = false;
          if (isClosingRef) isClosingRef.current = false;
          unfreezeScroll();
          clearSwipeStyles(el);
          onBackRef.current();
        }, duration);
        return;
      }

      if (reducedMotionRef.current) {
        clearSwipeStyles(el);
        finishTimer = window.setTimeout(() => {
          finishTimer = null;
          unfreezeScroll();
        }, 0);
        return;
      }
      el.style.transition = `transform 220ms ${EASE_OUT}`;
      el.style.transform = 'translate3d(0, 0, 0)';
      finishTimer = window.setTimeout(() => {
        finishTimer = null;
        unfreezeScroll();
        clearSwipeStyles(el);
      }, 240);
    };

    el.addEventListener('touchstart', onTouchStart, { passive: true, capture: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false, capture: true });
    el.addEventListener('touchend', onTouchEnd, { passive: true, capture: true });
    el.addEventListener('touchcancel', onTouchEnd, { passive: true, capture: true });
    return () => {
      clearTimer();
      unfreezeScroll();
      clearSwipeStyles(el);
      el.removeEventListener('touchstart', onTouchStart, { capture: true });
      el.removeEventListener('touchmove', onTouchMove, { capture: true });
      el.removeEventListener('touchend', onTouchEnd, { capture: true });
      el.removeEventListener('touchcancel', onTouchEnd, { capture: true });
    };
  }, [enabled, ref, isClosingRef, edgeWidth]);
}
