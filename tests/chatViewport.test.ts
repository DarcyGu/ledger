import assert from 'node:assert/strict';
import test from 'node:test';
import { observeChatViewport, type ChatViewport } from '../src/utils/chatViewport.ts';

function chatWindow() {
  const vv = Object.assign(new EventTarget(), { height: 493, offsetTop: 41, scale: 1 });
  const frames = new Map<number, () => void>();
  const timers = new Map<number, () => void>();
  let id = 0;
  const win = Object.assign(new EventTarget(), {
    visualViewport: vv, innerWidth: 393, innerHeight: 852, scrollY: 0, performance,
    requestAnimationFrame(fn: () => void) { frames.set(++id, fn); return id; },
    cancelAnimationFrame(key: number) { frames.delete(key); },
    setTimeout(fn: () => void) { timers.set(++id, fn); return id; },
    clearTimeout(key: number) { timers.delete(key); },
  });
  const doc = Object.assign(new EventTarget(), {
    defaultView: win, hidden: false, activeElement: null as EventTarget | null,
  });
  const input = Object.assign(new EventTarget(), {
    ownerDocument: doc,
    focus() {
      doc.activeElement = input;
      input.dispatchEvent(new Event('focus'));
    },
    blur() {
      doc.activeElement = null;
      input.dispatchEvent(new Event('blur'));
    },
  });
  const style = { top: '', maxHeight: '' };
  let viewport: ChatViewport;
  let inset = 0;
  const stop = observeChatViewport({ style } as HTMLElement, input as unknown as HTMLTextAreaElement, {
    onFocus() {}, onBlur() {}, onInterrupt() {},
    onChange(next, _flagsChanged, keyboardInset) {
      viewport = next;
      inset = keyboardInset;
    },
  });
  function frame() {
    const batch = [...frames.values()];
    frames.clear();
    batch.forEach(fn => fn());
  }
  function visibility(hidden: boolean) {
    doc.hidden = hidden;
    doc.dispatchEvent(new Event('visibilitychange'));
  }
  function assertClosed() {
    assert.equal(doc.activeElement, null);
    assert.equal(viewport.keyboardOpen, false);
    assert.equal(viewport.trackingCollapse, false);
    assert.equal(inset, 0);
    assert.deepEqual(style, { top: '', maxHeight: '' });
  }
  input.focus();
  frame();
  assert.deepEqual(style, { top: '41px', maxHeight: '493px' });
  return { input, doc, win, vv, timers, frames, frame, visibility, style, assertClosed, stop, get inset() { return inset; } };
}

test('tray follows the full keyboard inset through dismissal, ignoring viewport panning and pinch zoom', () => {
  const chat = chatWindow();
  assert.equal(chat.inset, 359);
  chat.input.blur();
  chat.vv.height = 752;
  chat.frame();
  assert.equal(chat.inset, 100);
  chat.vv.height = 852;
  chat.frame();
  chat.assertClosed();
  chat.vv.scale = 2;
  chat.vv.height = 426;
  chat.vv.dispatchEvent(new Event('resize'));
  chat.frame();
  assert.equal(chat.style.maxHeight, '426px');
  assert.equal(chat.inset, 0);
  chat.stop();
});

test('window blur releases the inset synchronously, before iOS freezes timers and frames', () => {
  const chat = chatWindow();
  chat.win.dispatchEvent(new Event('blur'));
  chat.assertClosed();
  assert.equal(chat.timers.size, 0);
  assert.equal(chat.frames.size, 0);
  chat.stop();
});

test('backgrounding interrupts a normal collapse even with zero viewport height and no final resize', () => {
  const chat = chatWindow();
  chat.input.blur();
  chat.vv.height = 650;
  chat.frame();
  assert.equal(chat.style.maxHeight, '650px');
  assert.equal(chat.timers.size, 1);
  chat.vv.height = 0;
  chat.visibility(true);
  chat.assertClosed();
  assert.equal(chat.timers.size, 0);
  chat.visibility(false);
  chat.frame();
  chat.assertClosed();
  chat.stop();
});

test('automatic refocus cannot bring back a stale inset before or after resume, but a new tap can', () => {
  const chat = chatWindow();
  chat.visibility(true);
  chat.input.focus();
  chat.assertClosed();
  chat.visibility(false);
  chat.win.dispatchEvent(new Event('focus'));
  chat.input.focus();
  chat.vv.dispatchEvent(new Event('resize'));
  chat.frame();
  chat.assertClosed();
  chat.doc.dispatchEvent(new Event('pointerdown'));
  chat.input.focus();
  chat.frame();
  assert.equal(chat.style.maxHeight, '493px');
  chat.stop();
  assert.equal(chat.frames.size, 0);
  chat.win.dispatchEvent(new Event('pagehide'));
  assert.equal(chat.doc.activeElement, chat.input);
});
