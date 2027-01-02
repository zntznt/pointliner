import { test } from 'node:test';
import assert from 'node:assert/strict';
import { commandKey, popupKey } from '../../src/core/keyboard-precedence.mjs';
import { gridDelegates } from '../../src/core/size-grid-keys.mjs';

const states = Array.from({ length: 16 }, (_, mask) => ({
  asked: !!(mask & 1), keyboard: !!(mask & 2), inside: !!(mask & 4), pill: !!(mask & 8),
}));
const keys = ['Escape', 'Enter', ' ', 'a', 'Tab', 'ArrowDown', 'F6'];
const claims = [{ defaultPrevented: true }, { isComposing: true }, { keyCode: 229 }];

test('a command key is any key that is neither claimed nor part of a composition', () => {
  for (const key of keys) {
    for (let mask = 0; mask < 8; mask++) {
      const event = {
        key, defaultPrevented: !!(mask & 1), isComposing: !!(mask & 2), keyCode: mask & 4 ? 229 : 65,
      };
      assert.equal(commandKey(event), mask === 0, JSON.stringify(event));
    }
    assert.equal(commandKey({ key, ctrlKey: true }), true, key);
  }
});

test('composing and claimed keys clear only hover; modifiers leave popups alone', () => {
  for (const state of states) {
    for (const key of keys) {
      for (const claim of claims) {
        const hover = !state.asked && !state.keyboard && !state.inside;
        assert.equal(popupKey({ key, ...claim }, state), hover ? 'hover' : 'ignore', JSON.stringify({ key, claim, state }));
      }
    }
    for (const key of ['Control', 'Shift', 'Alt', 'AltGraph', 'Meta', 'CapsLock', 'NumLock', 'Fn']) {
      assert.equal(popupKey({ key }, state), 'ignore', JSON.stringify({ key, state }));
    }
  }
});

test('a popup the keyboard opened or holds focus keeps its own keys', () => {
  for (const state of states.filter(s => s.keyboard || s.inside)) {
    for (const key of keys) {
      const earlyEscape = state.asked && !state.inside && key === 'Escape';
      assert.equal(popupKey({ key }, state), earlyEscape ? 'dismiss' : 'pass', JSON.stringify({ key, state }));
    }
  }
});

test('a hover-only popup yields to any key', () => {
  for (const pill of [false, true]) {
    for (const key of keys) {
      assert.equal(popupKey({ key }, { asked: false, keyboard: false, inside: false, pill }), 'hover', key);
    }
  }
});

test('a requested popup is dismissed by Escape, and by Enter or Space only on a pill', () => {
  const requested = { asked: true, keyboard: false, inside: false };
  for (const [pill, dismissing] of [[false, ['Escape']], [true, ['Escape', 'Enter', ' ']]]) {
    for (const key of keys) {
      assert.equal(popupKey({ key }, { ...requested, pill }), dismissing.includes(key) ? 'dismiss' : 'lend', JSON.stringify({ key, pill }));
    }
  }
});

test('the size grid yields app commands but not typing or structural keys', () => {
  for (const mod of ['ctrlKey', 'metaKey']) {
    for (const key of ['s', 'o', 'k', '/', 'f']) assert.equal(gridDelegates({ key, [mod]: true }), true);
    for (const key of ['?', '.', ',', 'I', 'V', 'J', '}', '!', 'Z']) assert.equal(gridDelegates({ key, shiftKey: true, [mod]: true }), true);
    for (const key of ['Enter', 'Escape', 'ArrowDown', 'Tab', 'F6']) assert.equal(gridDelegates({ key, [mod]: true }), false);
  }
  assert.equal(gridDelegates({ key: 'F6' }), true);
  assert.equal(gridDelegates({ key: 's' }), false);
});

test('window capture and popup capture agree before and after a window claims the key', () => {
  for (const state of states) {
    for (const key of [...keys, 'd', 'Control']) {
      const before = popupKey({ key }, { ...state, windowOwns: true });
      const after = popupKey({ key, defaultPrevented: true }, state);
      assert.equal(before, after, JSON.stringify({ state, key }));
      assert.equal(before, key === 'Control' || state.asked || state.keyboard || state.inside ? 'ignore' : 'hover');
    }
  }
});
