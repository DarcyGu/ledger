export type HistoryStatus = 'idle' | 'loading' | 'failed';
export type ApplyHistoryPage = () => void;

function nearHistoryStart(feed: Pick<HTMLElement, 'scrollTop' | 'clientHeight'>) {
  return feed.clientHeight > 0 && feed.scrollTop <= feed.clientHeight * 3;
}

export function shouldPrefetchHistory(
  feed: Pick<HTMLElement, 'scrollTop' | 'clientHeight' | 'scrollHeight'>,
  previousTop: number,
) {
  // A keyboard resize can also decrease scrollTop while pinned to the bottom.
  return feed.scrollTop < previousTop && nearHistoryStart(feed) &&
    feed.scrollHeight - feed.clientHeight - feed.scrollTop > 4;
}

// Hold at most one page. A completed request has no effect on the feed until
// both the finger and native inertia are gone, including a bounce at y = 0.
export function createHistoryBuffer(feed: HTMLElement, options: {
  busy: () => boolean;
  status: (status: HistoryStatus) => void;
  insert: (apply: ApplyHistoryPage) => void;
}) {
  const doc = feed.ownerDocument;
  const win = doc.defaultView!;
  const listeners = new AbortController();
  const { signal } = listeners;
  let touching = false;
  let paused = false;
  let loading = false;
  let page: ApplyHistoryPage | undefined;
  let timer: number | undefined;
  let frame: number | undefined;
  let quietUntil = 0;

  const cancelCheck = () => {
    win.clearTimeout(timer);
    if (frame !== undefined) win.cancelAnimationFrame(frame);
    timer = frame = undefined;
  };

  const check = () => {
    cancelCheck();
    if (!page || paused || touching || doc.hidden || !nearHistoryStart(feed)) return;
    const wait = quietUntil - Date.now();
    if (wait > 0) {
      timer = win.setTimeout(check, wait);
      return;
    }
    const top = feed.scrollTop;
    frame = win.requestAnimationFrame(() => {
      frame = undefined;
      if (!page || paused || touching || doc.hidden) return;
      if (top !== feed.scrollTop || top < 0 || options.busy()) {
        timer = win.setTimeout(check, 80);
        return;
      }
      const apply = page;
      page = undefined;
      options.insert(apply);
    });
  };

  // scrollend is the fast path. A quiet period also covers older WebKit,
  // touch releases without scrolling, and missed scrollend events.
  const moving = () => {
    quietUntil = Date.now() + 160;
    if (page) check();
  };
  const resume = () => {
    paused = false;
    moving();
  };
  const release = (event: TouchEvent) => {
    touching = event.touches.length > 0;
    moving();
  };
  const passive = { signal, passive: true };
  feed.addEventListener('touchstart', () => {
    paused = false;
    touching = true;
    cancelCheck();
  }, passive);
  feed.addEventListener('touchend', release, passive);
  feed.addEventListener('touchcancel', release, passive);
  feed.addEventListener('pointerdown', resume, passive);
  feed.addEventListener('keydown', resume, passive);
  feed.addEventListener('wheel', resume, passive);
  feed.addEventListener('scroll', moving, passive);
  feed.addEventListener('scrollend', () => {
    quietUntil = 0;
    check();
  }, passive);
  doc.addEventListener('visibilitychange', () => {
    if (doc.hidden) touching = false;
    moving();
  }, { signal });

  return {
    // Programmatic jumps should neither request a page nor interrupt a jump
    // with a previously fetched page. Resume on the next user gesture.
    pause() {
      paused = true;
      cancelCheck();
    },
    async prefetch(load: () => Promise<ApplyHistoryPage | undefined>) {
      if (loading || page || paused || signal.aborted) return;
      loading = true;
      options.status('loading');
      try {
        const apply = await load();
        if (signal.aborted) return;
        page = apply;
        if (!page) options.status('idle');
        check();
      } catch {
        if (!signal.aborted) options.status('failed');
      } finally {
        loading = false;
      }
    },
    dispose() {
      listeners.abort();
      cancelCheck();
      page = undefined;
    },
  };
}
