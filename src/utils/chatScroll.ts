// Break native deceleration without replacing normal scrolling.
export function stopNativeMomentum(feed: HTMLElement): void {
  const top = feed.scrollTop;
  const overflow = feed.style.overflowY;
  feed.style.overflowY = 'hidden';
  void feed.offsetHeight;
  feed.style.overflowY = overflow;
  feed.scrollTop = top;
}

// Keep the intent to follow the conversation separate from what is already
// visible. During a native smooth scroll the two can differ for many frames.
type Motion = {
  kind: 'follow' | 'jump';
  target: number;
  measure: () => number;
  arrived?: () => void;
};

export function createChatScroll(feed: HTMLElement, readPosition: () => void) {
  const win = feed.ownerDocument.defaultView!;
  let following = true;
  let touching = false;
  let deferredLayout: 'pin' | 'follow' | undefined;
  let lastTop = feed.scrollTop;
  let motion: Motion | undefined;
  let quietTimer: number | undefined;
  let readFrame: number | undefined;
  let followFrame: number | undefined;
  const bottom = () => Math.max(0, feed.scrollHeight - feed.clientHeight);
  const clamp = (top: number) => Math.max(0, Math.min(bottom(), top));

  // ResizeObserver, keyboard frames and scroll often report the same change.
  const scheduleRead = () => {
    if (readFrame !== undefined) return;
    readFrame = win.requestAnimationFrame(() => {
      readFrame = undefined;
      readPosition();
    });
  };

  const place = (top: number) => {
    if (Math.abs(feed.scrollTop - top) > 0.5) feed.scrollTop = top;
    lastTop = feed.scrollTop;
    scheduleRead();
  };

  const cancel = () => {
    deferredLayout = undefined;
    if (followFrame !== undefined) win.cancelAnimationFrame(followFrame);
    followFrame = undefined;
    win.clearTimeout(quietTimer);
    if (motion) {
      motion = undefined;
      // Stop only a smooth scroll that we started. Leave native drags alone.
      feed.scrollTo({ top: feed.scrollTop, behavior: 'instant' });
      lastTop = feed.scrollTop;
    }
  };

  const finish = () => {
    const current = motion;
    if (!current) return;
    win.clearTimeout(quietTimer);
    motion = undefined;
    // A resize, keyboard transition or another batch may have moved the
    // destination. Combine all changes into one continuation.
    const target = clamp(current.measure());
    if (current.kind === 'follow' && Math.abs(target - current.target) > 1) {
      start({ ...current, target });
      return;
    }
    place(target);
    following = bottom() - target <= 4;
    current.arrived?.();
  };
  const onScrollEnd = () => {
    // An interrupted older animation can emit scrollend after a new one starts.
    if (motion && Math.abs(feed.scrollTop - clamp(motion.target)) <= 1) finish();
  };
  const waitForEnd = () => {
    win.clearTimeout(quietTimer);
    // Fallback for missing scrollend. Count inactivity, not animation duration.
    quietTimer = win.setTimeout(finish, 160);
  };
  function start(next: Motion) {
    motion = next;
    if (Math.abs(feed.scrollTop - next.target) <= 1) return finish();
    feed.scrollTo({ top: next.target, behavior: 'smooth' });
    waitForEnd();
  }
  feed.addEventListener('scrollend', onScrollEnd);

  const scrolled = () => {
    const top = feed.scrollTop;
    if (motion) {
      waitForEnd();
    } else if (top !== lastTop) {
      deferredLayout = undefined;
      // Let even a small upward drag detach, but forgive a short stop when
      // returning to the latest message.
      following = bottom() - top <= (top < lastTop ? 2 : 24);
    }
    lastTop = top;
    scheduleRead();
  };

  const follow = () => {
    if (motion || followFrame !== undefined || touching || !following) return;
    followFrame = win.requestAnimationFrame(() => {
      followFrame = undefined;
      if (following && !touching) start({ kind: 'follow', target: bottom(), measure: bottom });
    });
  };
  const userInput = (towardHistory = false) => {
    if (motion || followFrame !== undefined) {
      cancel();
      following = bottom() - feed.scrollTop <= 4;
      scheduleRead();
    }
    if (towardHistory && bottom() > 0) {
      following = false;
      deferredLayout = undefined;
    }
  };

  return {
    get following() { return following; },
    get busy() { return !!motion || followFrame !== undefined || touching; },
    get jumping() { return motion?.kind === 'jump'; },
    scheduleRead,
    scrolled,
    userInput,
    touch(active: boolean) {
      touching = active;
      if (active) return userInput();
      // Releasing a drag should not start a competing scroll during inertia.
      // Only catch up if content arrived under a stationary finger.
      if (deferredLayout && following && !motion && feed.scrollTop === lastTop) {
        if (deferredLayout === 'follow') follow();
        else place(bottom());
      }
      deferredLayout = undefined;
    },
    interrupt() {
      touching = false;
      cancel();
    },
    // Explicit actions such as sending a message opt back into following.
    followLatest(immediate: boolean) {
      if (!immediate && following && (motion || followFrame !== undefined)) return;
      cancel();
      following = true;
      if (immediate) place(bottom());
    },
    layout(animate = false) {
      if (following && !motion && followFrame === undefined) {
        if (touching) deferredLayout = animate ? 'follow' : deferredLayout ?? 'pin';
        else if (animate) follow();
        else place(bottom());
      }
      scheduleRead();
    },
    anchor(top: number, atBottom: boolean) {
      if (motion?.kind === 'jump') return;
      cancel();
      following = atBottom;
      place(top);
    },
    jump(measure: () => number, smooth: boolean, arrived?: () => void) {
      cancel();
      following = false;
      const target = clamp(measure());
      if (smooth) start({ kind: 'jump', target, measure, arrived });
      else {
        place(target);
        following = bottom() - target <= 4;
        arrived?.();
      }
    },
    dispose() {
      feed.removeEventListener('scrollend', onScrollEnd);
      cancel();
      if (readFrame !== undefined) win.cancelAnimationFrame(readFrame);
    },
  };
}
