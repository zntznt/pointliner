import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rangeKeyAction } from '../../src/core/range-keys.mjs';

test('only a live range without a local owner can claim an unhandled, non-IME command', () => {
  for (const event of [{ key: 'Delete' }, { key: 'Backspace' }, { key: 'c', ctrlKey: true }, { key: 'c', metaKey: true }]) {
    assert.equal(rangeKeyAction(event, false, false), null);
    assert.equal(rangeKeyAction(event, true, true), null);
    for (const guard of [{ defaultPrevented: true }, { isComposing: true }, { keyCode: 229 }]) {
      assert.equal(rangeKeyAction({ ...event, ...guard }, true, false), null);
    }
  }
});

test('a range clears only on plain deletion and copies only on Ctrl or Cmd+C', () => {
  for (let mask = 0; mask < 16; mask++) {
    const modifiers = { ctrlKey: !!(mask & 1), metaKey: !!(mask & 2), shiftKey: !!(mask & 4), altKey: !!(mask & 8) };
    for (const key of ['Delete', 'Backspace', 'c', 'C', 'x', 'z', 'Tab', 'Escape']) {
      const event = { key, ...modifiers };
      let expected = null;
      if (mask === 0 && ['Delete', 'Backspace'].includes(key)) expected = 'clear';
      if ([1, 2].includes(mask) && ['c', 'C'].includes(key)) expected = 'copy';
      assert.equal(rangeKeyAction(event, true, false), expected, JSON.stringify(event));
    }
  }
});
