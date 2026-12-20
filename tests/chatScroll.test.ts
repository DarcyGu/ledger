import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { createChatScroll, stopNativeMomentum } from '../src/utils/chatScroll.ts';

function setup(t: TestContext) {
  const { timers } = t.mock;
  timers.enable({ apis: ['setTimeout'] });
  const win = {
    setTimeout, clearTimeout,
    requestAnimationFrame: (fn: () => void) => setTimeout(fn, 16),
    cancelAnimationFrame: clearTimeout,
  };
  const targets: number[] = [];
  const reads: number[] = [];
  const feed = Object.assign(new EventTarget(), {
    ownerDocument: { defaultView: win },
    clientHeight: 600, scrollHeight: 1600, scrollTop: 1000,
    scrollTo({ top, behavior }: ScrollToOptions) {
      if (behavior === 'smooth') targets.push(top!);
      else feed.scrollTop = top!;
    },
  });
  const scroll = createChatScroll(feed as unknown as HTMLElement, () => reads.push(feed.scrollTop));
  t.after(() => scroll.dispose());
  const move = (top: number) => {
    feed.scrollTop = top;
    scroll.scrolled();
  };
  const end = () => feed.dispatchEvent(new Event('scrollend'));
  return { scroll, feed, targets, reads, move, end, tick: (ms = 16) => timers.tick(ms) };
}

test('burst arrivals share a frame and update the destination without restarting a live scroll', t => {
  const { scroll, feed, targets, reads, tick, move, end } = setup(t);
  for (let i = 0; i < 3; i++) {
    feed.scrollHeight += 50;
    scroll.layout(true);
    scroll.layout(); // ResizeObserver in the same frame
  }
  tick();
  assert.deepEqual(targets, [1150]);
  assert.deepEqual(reads, [1000]);
  for (let i = 1; i <= 6; i++) {
    move(1000 + i * 20);
    feed.scrollHeight += 10;
    scroll.layout(true);
    tick(100);
  }
  assert.deepEqual(targets, [1150]); // motion can last longer than 550ms
  move(1150);
  end();
  assert.deepEqual(targets, [1150, 1210]);
  move(1210);
  end();
  assert.ok(scroll.following);
  assert.ok(!scroll.busy);
});

test('an upward gesture interrupts native following; a release cannot override inertia', t => {
  const { scroll, feed, targets, tick, move, end } = setup(t);
  feed.scrollHeight += 80;
  scroll.layout(true);
  tick();
  move(1040);
  scroll.touch(true);
  scroll.userInput(true);
  move(900);
  feed.scrollHeight += 60;
  scroll.layout(true);
  scroll.touch(false);
  end();
  tick(400);
  assert.equal(feed.scrollTop, 900);
  assert.deepEqual(targets, [1080]);
  assert.ok(!scroll.following);
  move(1122);
  assert.ok(scroll.following);
  move(1118);
  assert.ok(!scroll.following);
});

test('a stationary touch postpones following until release, unlike dragging history', t => {
  const { scroll, feed, targets, tick } = setup(t);
  scroll.touch(true);
  feed.scrollHeight += 64;
  scroll.layout(true);
  scroll.layout();
  tick(400);
  assert.deepEqual(targets, []);
  scroll.touch(false);
  tick();
  assert.deepEqual(targets, [1064]);
});

test('keyboard collapse retains the anchor through the shortcut row layout', t => {
  const { scroll, feed } = setup(t);
  scroll.touch(true);
  feed.clientHeight = 959;
  scroll.anchor(641, true);
  feed.clientHeight -= 58;
  scroll.anchor(699, true);
  scroll.touch(false);
  assert.equal(feed.scrollHeight - feed.scrollTop - feed.clientHeight, 0);
  scroll.anchor(520, false);
  feed.clientHeight -= 12;
  scroll.layout();
  assert.equal(feed.scrollTop, 520);
});

test('jump wins over layout, readjusts to the row and highlights only on arrival', t => {
  const { scroll, feed, targets, move, tick, end } = setup(t);
  const highlighted: number[] = [];
  let target = 120;
  scroll.jump(() => target, true, () => highlighted.push(feed.scrollTop));
  move(700);
  scroll.layout(true);
  scroll.anchor(1000, true);
  end(); // old scrollend
  assert.deepEqual(highlighted, []);
  assert.deepEqual(targets, [120]);
  target = 98;
  move(120);
  end();
  tick(300);
  assert.deepEqual(highlighted, [98]);
  assert.ok(!scroll.following);
});

test('cancelled jumps never highlight; missing scrollend and reduced motion both settle', t => {
  const { scroll, feed, tick, targets, move, end } = setup(t);
  const highlighted: number[] = [];
  const highlight = () => highlighted.push(feed.scrollTop);
  scroll.jump(() => 120, true, highlight);
  move(620);
  scroll.userInput();
  end();
  tick(500);
  assert.equal(feed.scrollTop, 620);
  assert.deepEqual(highlighted, []);
  scroll.jump(() => 250, true, highlight);
  move(250);
  tick(200);
  scroll.jump(() => 420, false, highlight);
  assert.deepEqual(targets, [120, 250]);
  assert.deepEqual(highlighted, [250, 420]);
});

test('unmount cancels queued reads, native completion callbacks and fallback timers', t => {
  const { scroll, reads, move, tick, end } = setup(t);
  scroll.jump(() => 0, true, () => assert.fail('highlight after disposal'));
  move(800);
  scroll.dispose();
  end();
  tick(350);
  assert.deepEqual(reads, []);
});


test('explicit native momentum stop restores overflow and position', () => {
  const events: string[] = [];
  let overflow = 'auto';
  const feed: HTMLElement = {
    scrollTop: 42,
    style: {
      get overflowY() { return overflow; },
      set overflowY(value: string) { events.push(value); overflow = value; },
    },
    get offsetHeight() { events.push('layout'); feed.scrollTop = 0; return 600; },
  } as unknown as HTMLElement;
  stopNativeMomentum(feed);
  assert.deepEqual(events, ['hidden', 'layout', 'auto']);
  assert.equal(feed.scrollTop, 42);
});