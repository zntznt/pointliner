import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nativeFieldOwnsHistory } from '../../src/core/history-keys.mjs';

test('Search and ordinary textareas own history even before typing', () => {
  for (const tag of ['INPUT', 'TEXTAREA']) {
    for (const typed of [false, true]) {
      assert.equal(nativeFieldOwnsHistory({ tag, takesText: true, strip: false, typed }), true);
    }
  }
});

test('only a clean strip textarea delegates history back to the outline', () => {
  const strip = { tag: 'TEXTAREA', takesText: true, strip: true };
  assert.equal(nativeFieldOwnsHistory({ ...strip, typed: false }), false);
  assert.equal(nativeFieldOwnsHistory({ ...strip, typed: true }), true);
});

test('row cursor, non-text inputs, editable points and table cells use document history', () => {
  for (const tag of ['BODY', 'INPUT']) assert.equal(nativeFieldOwnsHistory({ tag, takesText: false }), false);
  for (const tag of ['DIV', 'TD']) assert.equal(nativeFieldOwnsHistory({ tag, takesText: true }), false);
});
