import { useEffect, useState, type CSSProperties } from 'react';

interface ViewportBounds {
  top: number;
  height: number;
}

/**
 * Tracks window.visualViewport while a modal or drawer is open so fixed-position
 * overlays stay strictly inside the visible screen area on mobile browsers
 * (especially iOS Safari when the virtual keyboard opens or toolbars resize).
 */
export function useVisualViewportStyle(isOpen: boolean): CSSProperties | undefined {
  const [bounds, setBounds] = useState<ViewportBounds | null>(null);

  useEffect(() => {
    if (!isOpen || typeof window === 'undefined') {
      return;
    }

    const vv = window.visualViewport;
    if (!vv) {
      return;
    }

    let rafId = 0;

    const update = () => {
      rafId = 0;
      const nextHeight = Math.round(vv.height);
      const nextTop = Math.max(0, Math.round(vv.offsetTop));
      setBounds((prev) => {
        if (prev && prev.top === nextTop && prev.height === nextHeight) {
          return prev;
        }
        return { top: nextTop, height: nextHeight };
      });
    };

    const scheduleUpdate = () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(update);
    };

    update();
    vv.addEventListener('resize', scheduleUpdate);
    vv.addEventListener('scroll', scheduleUpdate);
    window.addEventListener('resize', scheduleUpdate);

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      vv.removeEventListener('resize', scheduleUpdate);
      vv.removeEventListener('scroll', scheduleUpdate);
      window.removeEventListener('resize', scheduleUpdate);
    };
  }, [isOpen]);

  if (!bounds) return undefined;
  return {
    top: `${bounds.top}px`,
    height: `${bounds.height}px`,
  };
}
