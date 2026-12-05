import { useEffect } from 'react';

let activeLockCount = 0;
let savedScrollY = 0;

export function useBodyScrollLock(locked: boolean): void {
  useEffect(() => {
    if (!locked) return;

    if (activeLockCount === 0) {
      savedScrollY = window.scrollY;
      document.documentElement.style.overflow = 'hidden';
      document.body.style.overflow = 'hidden';
      document.body.style.overscrollBehavior = 'none';
    }
    activeLockCount += 1;

    return () => {
      activeLockCount = Math.max(0, activeLockCount - 1);
      if (activeLockCount === 0) {
        document.documentElement.style.overflow = '';
        document.body.style.overflow = '';
        document.body.style.overscrollBehavior = '';
        if (window.scrollY !== savedScrollY) {
          window.scrollTo(0, savedScrollY);
        }
      }
    };
  }, [locked]);
}
