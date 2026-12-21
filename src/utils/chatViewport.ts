// A restored iOS visual viewport can still describe the previous keyboard.
// Only an active composer or its short dismissal animation owns that inset.
export function resolveChatViewport({
  layoutHeight, visibleHeight, offsetTop, scale, focused, dismissing,
}: {
  layoutHeight: number; visibleHeight: number; offsetTop: number; scale: number;
  focused: boolean; dismissing: boolean;
}) {
  const zoomed = scale > 1.01;
  const gap = layoutHeight - visibleHeight;
  const trackingCollapse = !focused && dismissing && gap > 4;
  const keyboardOpen = (focused || trackingCollapse) && !zoomed && gap > 120;
  const constrained = zoomed || trackingCollapse || (focused && gap > 4);
  return {
    constrained, keyboardOpen, trackingCollapse,
    // Keyboard panning can start a frame earlier than the height change.
    top: focused || constrained ? Math.max(0, Math.round(offsetTop)) : 0,
    height: Math.round(constrained ? visibleHeight : layoutHeight),
  };
}

export type ChatViewport = ReturnType<typeof resolveChatViewport>;

interface ChatViewportCallbacks {
  onFocus(): void;
  onBlur(): void;
  onInterrupt(): void;
  onChange(next: ChatViewport, flagsChanged: boolean): void;
}

const KEYBOARD_ANIMATION_MS = 450;

export function observeChatViewport(
  section: HTMLElement,
  input: HTMLTextAreaElement,
  callbacks: ChatViewportCallbacks,
) {
  const doc = input.ownerDocument;
  const win = doc.defaultView!;
  const vv = win.visualViewport;
  let layoutWidth = win.innerWidth;
  let layoutHeight = Math.max(win.innerHeight, vv?.height ?? 0);
  let previous: ChatViewport | undefined;
  let focused = doc.activeElement === input;
  let awaitingInteraction = doc.hidden;
  let collapseTimer: number | undefined;
  let frame: number | undefined;
  let sampleUntil = 0;

  const endCollapse = () => {
    win.clearTimeout(collapseTimer);
    collapseTimer = undefined;
  };
  const cancelFrame = () => {
    if (frame !== undefined) win.cancelAnimationFrame(frame);
    frame = undefined;
    sampleUntil = 0;
  };

  const apply = (next: ChatViewport) => {
    const { constrained, keyboardOpen, trackingCollapse, top, height } = next;
    const flagsChanged = keyboardOpen !== (previous?.keyboardOpen ?? false) ||
      trackingCollapse !== (previous?.trackingCollapse ?? false);
    if (!flagsChanged && height === previous?.height && constrained === previous.constrained && top === previous.top) return;
    previous = next;

    // Use the independent translate property so edge swipe-back can keep owning transform.
    const nextTranslate = top ? `0px ${top}px 0px` : '';
    const nextFlex = constrained ? 'none' : '';
    const nextHeight = constrained ? `${height}px` : '';
    const nextMaxHeight = constrained ? `${height}px` : '';
    if (section.style.translate !== nextTranslate) section.style.translate = nextTranslate;
    if (section.style.flex !== nextFlex) section.style.flex = nextFlex;
    if (section.style.height !== nextHeight) section.style.height = nextHeight;
    if (section.style.maxHeight !== nextMaxHeight) section.style.maxHeight = nextMaxHeight;
    callbacks.onChange(next, flagsChanged);
  };

  const measure = () => {
    if (doc.hidden || !vv || vv.height <= 0) return;
    // Rotation changes the layout width. Pinch zoom changes only vv.width.
    if (Math.abs(win.innerWidth - layoutWidth) > 40) {
      layoutWidth = win.innerWidth;
      layoutHeight = win.innerHeight;
    }
    layoutHeight = Math.max(layoutHeight, win.innerHeight, vv.height);
    const next = resolveChatViewport({
      layoutHeight, visibleHeight: vv.height, offsetTop: vv.offsetTop,
      scale: vv.scale, focused, dismissing: collapseTimer !== undefined,
    });
    if (!next.trackingCollapse && collapseTimer !== undefined) endCollapse();
    apply(next);
  };

  // Sample across animation frames to catch omitted iOS intermediate events.
  const scheduleFrame = () => {
    if (frame !== undefined || doc.hidden) return;
    frame = win.requestAnimationFrame(() => {
      frame = undefined;
      measure();
      if (win.performance.now() < sampleUntil) scheduleFrame();
    });
  };
  const trackKeyboard = () => {
    sampleUntil = win.performance.now() + KEYBOARD_ANIMATION_MS;
    scheduleFrame();
  };
  const onViewportEvent = () => {
    measure();
    if (focused || collapseTimer !== undefined) scheduleFrame();
  };

  // A switcher snapshot can freeze timers before visibilitychange. Disarm blur
  // *before* calling it, then release the inset without reading a stale/zero vv.
  const interrupt = () => {
    awaitingInteraction = true;
    focused = false;
    cancelFrame();
    endCollapse();
    callbacks.onInterrupt();
    if (doc.activeElement === input) input.blur();
    if (win.scrollY !== 0) win.scrollTo(0, 0);
    apply({
      constrained: false, keyboardOpen: false, trackingCollapse: false,
      height: Math.round(layoutHeight), top: 0,
    });
  };

  const resume = () => {
    if (doc.hidden) return;
    interrupt();
    layoutHeight = Math.max(layoutHeight, section.parentElement?.clientHeight ?? 0);
    trackKeyboard();
  };
  const allowFocus = () => {
    if (!doc.hidden) awaitingInteraction = false;
  };
  const onFocus = () => {
    // WebKit may restore the textarea before OR after pageshow/window focus.
    // Only a fresh gesture (including a shortcut or Tab) can start typing again.
    if (awaitingInteraction || doc.hidden) {
      input.blur();
      return;
    }
    endCollapse();
    focused = true;
    callbacks.onFocus();
    trackKeyboard();
  };
  const onBlur = () => {
    if (!focused) return;
    if (doc.hidden) return interrupt();
    focused = false;
    callbacks.onBlur();
    if (previous?.keyboardOpen || (vv && layoutHeight - vv.height > 4)) {
      endCollapse();
      collapseTimer = win.setTimeout(() => {
        collapseTimer = undefined;
        measure();
      }, KEYBOARD_ANIMATION_MS);
    }
    trackKeyboard();
  };

  const listeners = new AbortController();
  const { signal } = listeners;
  input.addEventListener('focus', onFocus, { signal });
  input.addEventListener('blur', onBlur, { signal });
  doc.addEventListener('pointerdown', allowFocus, { signal, capture: true });
  doc.addEventListener('click', allowFocus, { signal, capture: true });
  doc.addEventListener('keydown', allowFocus, { signal, capture: true });
  win.addEventListener('blur', interrupt, { signal });
  win.addEventListener('pagehide', interrupt, { signal });
  win.addEventListener('pageshow', event => { if (event.persisted) resume(); }, { signal });
  win.addEventListener('focus', () => { if (awaitingInteraction) resume(); }, { signal });
  doc.addEventListener('visibilitychange', () => doc.hidden ? interrupt() : resume(), { signal });
  vv?.addEventListener('resize', onViewportEvent, { signal });
  vv?.addEventListener('scroll', onViewportEvent, { signal });
  win.addEventListener('resize', onViewportEvent, { signal });
  win.addEventListener('orientationchange', onViewportEvent, { signal });

  if (doc.hidden) interrupt();
  else measure();
  return () => {
    listeners.abort();
    cancelFrame();
    endCollapse();
    section.style.translate = '';
    section.style.flex = '';
    section.style.height = '';
    section.style.maxHeight = '';
  };
}
