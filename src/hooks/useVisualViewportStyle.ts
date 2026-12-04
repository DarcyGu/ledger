import { useCallback, useEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';

interface ViewportBounds {
  top: number;
  height: number;
}

function isEditableInput(el: Element | null): el is HTMLElement {
  if (!el || !(el instanceof HTMLElement)) return false;
  const tag = el.tagName;
  if (tag === 'TEXTAREA' || el.isContentEditable) return true;
  if (tag === 'INPUT') {
    const type = (el as HTMLInputElement).type;
    return !['button', 'submit', 'reset', 'checkbox', 'radio', 'file', 'range', 'color'].includes(
      type,
    );
  }
  return false;
}

function getScrollableAncestors(el: HTMLElement, root: HTMLElement): HTMLElement[] {
  const result: HTMLElement[] = [];
  let cur: HTMLElement | null = el.parentElement;
  while (cur) {
    const style = window.getComputedStyle(cur);
    const overflowY = style.overflowY;
    if (
      (overflowY === 'auto' || overflowY === 'scroll') &&
      cur.scrollHeight > cur.clientHeight + 1
    ) {
      result.push(cur);
    }
    if (cur === root) break;
    cur = cur.parentElement;
  }
  return result;
}

function ensureInputInVisibleViewport(root: HTMLElement): void {
  const active = document.activeElement;
  if (!isEditableInput(active) || !root.contains(active)) return;

  const vv = window.visualViewport;
  const vvTop = vv ? vv.offsetTop : 0;
  const vvHeight = vv ? vv.height : window.innerHeight;
  const scrollAncestors = getScrollableAncestors(active, root);

  for (const scrollParent of scrollAncestors) {
    const elRect = active.getBoundingClientRect();
    const parentRect = scrollParent.getBoundingClientRect();

    const safeTop = Math.max(parentRect.top, vvTop) + 12;
    const rawSafeBottom = Math.min(parentRect.bottom, vvTop + vvHeight) - 18;
    const safeBottom = Math.max(safeTop + 44, rawSafeBottom);

    if (elRect.bottom > safeBottom) {
      scrollParent.scrollTop += Math.ceil(elRect.bottom - safeBottom);
    } else if (elRect.top < safeTop) {
      scrollParent.scrollTop -= Math.ceil(safeTop - elRect.top);
    }
  }
}

/**
 * Tracks visualViewport while a modal or drawer is open:
 * - When the keyboard is closed, modals stay strictly clamped inside the visible viewport.
 * - When the virtual keyboard opens, modals keep their full height (allowed to exceed the
 *   above-keyboard area) inside a scrollable viewport layer, and any focused input is
 *   automatically scrolled into view above the keyboard without manual scrolling.
 */
export function useModalViewport(isOpen: boolean): {
  containerRef: RefObject<HTMLDivElement | null>;
  viewportStyle: CSSProperties | undefined;
  isKeyboardOpen: boolean;
} {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [bounds, setBounds] = useState<ViewportBounds | null>(null);
  const [isInputFocused, setIsInputFocused] = useState(false);

  const baselineHeightRef = useRef(0);
  const lastWidthRef = useRef(0);

  const scheduleInputVisibilityCheck = useCallback(() => {
    const root = containerRef.current;
    if (!root) return [];

    const timers: number[] = [];
    const run = () => {
      if (containerRef.current) {
        ensureInputInVisibleViewport(containerRef.current);
      }
    };

    const rafId = window.requestAnimationFrame(run);
    timers.push(window.setTimeout(run, 90));
    timers.push(window.setTimeout(run, 240));
    timers.push(window.setTimeout(run, 400));

    return [
      () => window.cancelAnimationFrame(rafId),
      ...timers.map((id) => () => window.clearTimeout(id)),
    ];
  }, []);

  useEffect(() => {
    if (!isOpen || typeof window === 'undefined') {
      setIsInputFocused(false);
      return;
    }

    const vv = window.visualViewport;
    const initialWidth = Math.round(vv ? vv.width : window.innerWidth);
    const initialHeight = Math.round(vv ? vv.height : window.innerHeight);
    lastWidthRef.current = initialWidth;
    baselineHeightRef.current = Math.max(window.innerHeight, initialHeight);

    let rafId = 0;

    const update = () => {
      rafId = 0;
      const curWidth = Math.round(vv ? vv.width : window.innerWidth);
      const curHeight = Math.round(vv ? vv.height : window.innerHeight);
      const curTop = Math.max(0, Math.round(vv ? vv.offsetTop : 0));

      if (Math.abs(curWidth - lastWidthRef.current) > 40) {
        lastWidthRef.current = curWidth;
        baselineHeightRef.current = Math.max(window.innerHeight, curHeight);
      } else if (curHeight > baselineHeightRef.current) {
        baselineHeightRef.current = curHeight;
      }

      setBounds((prev) => {
        if (prev && prev.top === curTop && prev.height === curHeight) {
          return prev;
        }
        return { top: curTop, height: curHeight };
      });
    };

    const scheduleUpdate = () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(update);
    };

    update();
    vv?.addEventListener('resize', scheduleUpdate);
    vv?.addEventListener('scroll', scheduleUpdate);
    window.addEventListener('resize', scheduleUpdate);

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      vv?.removeEventListener('resize', scheduleUpdate);
      vv?.removeEventListener('scroll', scheduleUpdate);
      window.removeEventListener('resize', scheduleUpdate);
    };
  }, [isOpen]);

  useEffect(() => {
    const root = containerRef.current;
    if (!isOpen || !root) return;

    let cleanups: Array<() => void> = [];
    let blurTimer = 0;

    const handleFocusIn = (e: FocusEvent) => {
      if (!isEditableInput(e.target as Element | null)) return;
      if (blurTimer) {
        window.clearTimeout(blurTimer);
        blurTimer = 0;
      }
      setIsInputFocused(true);
      cleanups.forEach((fn) => fn());
      cleanups = scheduleInputVisibilityCheck();
    };

    const handleFocusOut = () => {
      if (blurTimer) window.clearTimeout(blurTimer);
      blurTimer = window.setTimeout(() => {
        const active = document.activeElement;
        if (!isEditableInput(active) || !root.contains(active)) {
          setIsInputFocused(false);
        }
      }, 120);
    };

    root.addEventListener('focusin', handleFocusIn);
    root.addEventListener('focusout', handleFocusOut);

    return () => {
      if (blurTimer) window.clearTimeout(blurTimer);
      cleanups.forEach((fn) => fn());
      root.removeEventListener('focusin', handleFocusIn);
      root.removeEventListener('focusout', handleFocusOut);
    };
  }, [isOpen, scheduleInputVisibilityCheck]);

  const isKeyboardOpen = Boolean(
    bounds &&
      baselineHeightRef.current > 0 &&
      bounds.height < baselineHeightRef.current - 130 &&
      (isInputFocused || bounds.height < window.innerHeight - 120),
  );

  useEffect(() => {
    if (!isOpen) return;
    if (!isKeyboardOpen) {
      if (containerRef.current) {
        containerRef.current.scrollTop = 0;
      }
      return;
    }
    const cleanups = scheduleInputVisibilityCheck();
    return () => {
      cleanups.forEach((fn) => fn());
    };
  }, [isOpen, isKeyboardOpen, bounds?.height, bounds?.top, scheduleInputVisibilityCheck]);

  const viewportStyle: CSSProperties | undefined = bounds
    ? {
        top: `${bounds.top}px`,
        height: `${bounds.height}px`,
      }
    : undefined;

  return { containerRef, viewportStyle, isKeyboardOpen };
}
