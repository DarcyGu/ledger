import { useEffect } from 'react';

let activeLockCount = 0;
let savedScrollY = 0;
let savedGutter = '';

export function useBodyScrollLock(locked: boolean, preserveSticky = false): void {
  useEffect(() => {
    if (!locked) return;

    if (activeLockCount === 0) {
      savedScrollY = window.scrollY;
      const root = document.documentElement;
      savedGutter = root.style.scrollbarGutter;
      if (preserveSticky && window.innerWidth > root.clientWidth) {
        root.style.scrollbarGutter = 'stable';
      }
      root.style.overflow = 'hidden';
      // A hidden body becomes the scrolling ancestor of sticky list controls.
      document.body.style.overflow = preserveSticky ? 'clip' : 'hidden';
      document.body.style.overscrollBehavior = 'none';
    }
    activeLockCount += 1;

    return () => {
      activeLockCount = Math.max(0, activeLockCount - 1);
      if (activeLockCount === 0) {
        document.documentElement.style.overflow = '';
        document.documentElement.style.scrollbarGutter = savedGutter;
        document.body.style.overflow = '';
        document.body.style.overscrollBehavior = '';
        if (window.scrollY !== savedScrollY) {
          window.scrollTo(0, savedScrollY);
        }
      }
    };
  }, [locked, preserveSticky]);
}
