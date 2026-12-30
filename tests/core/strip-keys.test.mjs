import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stripChordPasses } from '../../src/core/strip-keys.mjs';

// The strip adapter folds Ctrl and Meta into ctrl before calling the policy.
test('native undo and redo take precedence until the strip rebuilds its textarea', () => {
  for (const key of ['z', 'Z', 'y', 'Y']) {
    for (const shift of [false, true]) {
      assert.equal(stripChordPasses({ key, ctrl: true, shift, typed: true }), false);
      assert.equal(stripChordPasses({ key, ctrl: true, shift, typed: false }), true);
    }
  }
});

test('Inbox and Journal toggles require Shift even in an edited strip', () => {
  for (const key of ['i', 'I', 'j', 'J']) {
    for (const typed of [false, true]) {
      assert.equal(stripChordPasses({ key, ctrl: true, shift: true, typed }), true);
      assert.equal(stripChordPasses({ key, ctrl: true, shift: false, typed }), false);
    }
  }
});

test('paste, copy and cut stay in the textarea even before the first edit', () => {
  for (const key of ['v', 'V', 'c', 'C', 'x', 'X']) {
    for (const typed of [false, true]) {
      for (const shift of [false, true])
        assert.equal(stripChordPasses({ key, ctrl: true, shift, typed }), false, key);
    }
  }
});

test('plain keys, Shift alone, Alt-modified shortcuts and unrelated chords stay local', () => {
  for (const key of ['z', 'y', 'i', 'j']) {
    for (const shift of [false, true]) {
      assert.equal(stripChordPasses({ key, ctrl: false, shift, typed: false }), false);
      assert.equal(stripChordPasses({ key, ctrl: true, alt: true, shift, typed: false }), false);
    }
  }
  assert.equal(stripChordPasses({ key: 'f', ctrl: true, shift: true }), false);
});

test('Tab and Shift+Tab reach the focus trap during editing', () => {
  for (const shift of [false, true])
    assert.equal(stripChordPasses({ key: 'Tab', shift, typed: true }), true);
});
