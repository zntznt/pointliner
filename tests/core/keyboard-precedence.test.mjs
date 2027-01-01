import { test } from 'node:test';
import assert from 'node:assert/strict';
import { commandKey, popupKey } from '../../src/core/keyboard-precedence.mjs';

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

test('a popup ignores claimed, composing and modifier-only keys in every state', () => {
  for (const state of states) {
    for (const key of keys) {
      for (const claim of claims) {
        assert.equal(popupKey({ key, ...claim }, state), 'ignore', JSON.stringify({ key, claim, state }));
      }
    }
    for (const key of ['Control', 'Shift', 'Alt', 'AltGraph', 'Meta', 'CapsLock', 'NumLock', 'Fn']) {
      assert.equal(popupKey({ key }, state), 'ignore', JSON.stringify({ key, state }));
    }
  }
});

test('a popup the keyboard opened or holds focus keeps its own keys', () => {
  for (const state of states.filter(s => s.keyboard || s.inside)) {
    for (const key of keys) assert.equal(popupKey({ key }, state), 'pass', JSON.stringify({ key, state }));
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
      assert.equal(popupKey({ key }, { ...requested, pill }), dismissing.includes(key) ? 'dismiss' : 'after', JSON.stringify({ key, pill }));
    }
  }
});
