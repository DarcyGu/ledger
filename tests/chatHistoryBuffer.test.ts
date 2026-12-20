import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import {
  createHistoryBuffer, shouldPrefetchHistory, type HistoryStatus,
} from '../src/utils/chatHistoryBuffer.ts';

function setup(t: TestContext) {
  const { timers } = t.mock;
  timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
  const win = {
    setTimeout, clearTimeout,
    requestAnimationFrame: (fn: () => void) => setTimeout(fn, 16),
    cancelAnimationFrame: clearTimeout,
  };
  const doc = Object.assign(new EventTarget(), { defaultView: win, hidden: false });
  const feed = Object.assign(new EventTarget(), { ownerDocument: doc, clientHeight: 600, scrollTop: 0 });
  const state = { busy: false, requests: 0, inserts: 0, status: 'idle' as HistoryStatus };
  const buffer = createHistoryBuffer(feed as unknown as HTMLElement, {
    busy: () => state.busy,
    status: status => { state.status = status; },
    insert: apply => { apply(); state.status = 'idle'; },
  });
  t.after(() => buffer.dispose());
  const event = (name: string, touches = 0) =>
    feed.dispatchEvent(Object.assign(new Event(name), { touches: { length: touches } }));
  const prefetch = () => buffer.prefetch(async () => {
    state.requests++;
    return () => { state.inserts++; };
  });
  return { buffer, state, feed, doc, event, prefetch, tick: (ms: number) => timers.tick(ms) };
}

test('only prefetch while moving towards history within three feed heights', () => {
  const feed = { clientHeight: 600, scrollHeight: 5000, scrollTop: 1800 };
  assert.equal(shouldPrefetchHistory(feed, 1850), true);
  assert.equal(shouldPrefetchHistory({ ...feed, scrollTop: 1801 }, 1850), false);
  assert.equal(shouldPrefetchHistory(feed, 1750), false);
  assert.equal(shouldPrefetchHistory(feed, 1800), false);
  assert.equal(shouldPrefetchHistory({ ...feed, scrollHeight: 2400 }, 2100), false);
});

test('a page stays buffered through a long hold, multiple fingers and inertial scroll', async t => {
  const { state, event, prefetch, tick } = setup(t);
  event('touchstart', 2);
  await Promise.all([prefetch(), prefetch()]);
  event('scrollend');
  event('touchend', 1);
  tick(2000);
  await prefetch();
  assert.equal(state.requests, 1);
  assert.equal(state.inserts, 0);
  event('touchend');
  for (let i = 0; i < 5; i++) {
    tick(100);
    event('scroll');
  }
  assert.equal(state.inserts, 0);
  event('scrollend');
  tick(16);
  assert.equal(state.inserts, 1);
  event('scrollend');
  tick(200);
  assert.equal(state.inserts, 1);
});

test('quiet fallback waits for bounce and keyboard momentum, then survives a second touch', async t => {
  const { state, feed, event, prefetch, tick } = setup(t);
  event('touchstart', 1);
  await prefetch();
  feed.scrollTop = -18;
  event('touchcancel');
  tick(160);
  tick(16);
  assert.equal(state.inserts, 0);
  feed.scrollTop = 0;
  state.busy = true;
  event('scroll');
  tick(160);
  tick(16);
  assert.equal(state.inserts, 0);
  state.busy = false;
  tick(80);
  event('touchstart', 1);
  tick(400);
  assert.equal(state.inserts, 0);
  event('touchend');
  tick(160);
  tick(16);
  assert.equal(state.inserts, 1);
});

test('jumping, moving away and hiding chat postpone insertion without another fetch', async t => {
  const { buffer, state, feed, doc, event, prefetch, tick } = setup(t);
  await prefetch();
  buffer.pause();
  event('scrollend');
  tick(500);
  assert.equal(state.inserts, 0);
  feed.scrollTop = 3000;
  event('wheel');
  event('scrollend');
  tick(500);
  assert.equal(state.inserts, 0);
  feed.scrollTop = 600;
  event('scrollend');
  doc.hidden = true;
  doc.dispatchEvent(new Event('visibilitychange'));
  tick(200);
  assert.equal(state.inserts, 0);
  doc.hidden = false;
  doc.dispatchEvent(new Event('visibilitychange'));
  tick(160);
  tick(16);
  assert.equal(state.inserts, 1);
  assert.equal(state.requests, 1);
});

test('failed pages can retry and an unmounted chat never publishes a late response', async t => {
  const { buffer, state, prefetch, tick } = setup(t);
  await buffer.prefetch(async () => { throw new Error('offline'); });
  assert.equal(state.status, 'failed');
  await prefetch();
  tick(16);
  assert.equal(state.inserts, 1);
  const pending = prefetch();
  buffer.dispose();
  await pending;
  tick(1000);
  assert.equal(state.inserts, 1);
});
