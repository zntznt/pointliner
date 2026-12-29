import { test } from 'node:test';
import assert from 'node:assert/strict';
import { displayName, toFileName } from '../../src/core/file-names.mjs';
import { relTimeShort, saveStatusLabel } from '../../src/core/save-status.mjs';

test('file labels hide the storage extension without changing the name used for saving', () => {
  assert.equal(displayName('unsaved'), 'Untitled');
  assert.equal(displayName('Notes.OPML'), 'Notes');
  assert.equal(toFileName('  '), 'outline.opml');
  assert.equal(toFileName('a/b:notes.OPML'), 'a-b-notes.opml');
  assert.equal(displayName(toFileName('a'.repeat(121))), 'a'.repeat(120));
});

test('save status never reassures while a higher priority warning applies', () => {
  const state = { hidden: true, noStore: true, unsavedToDisk: true, pending: true, folder: true };
  for (const [key, kind, text] of [
    ['hidden', 'hidden', ''],
    ['noStore', 'memory', 'Not saved to a file'],
    ['unsavedToDisk', 'unsaved', 'Unsaved changes'],
    ['pending', 'saving', 'Saving…'],
    ['folder', 'saved', 'Saved to folder'],
  ]) {
    assert.deepEqual(saveStatusLabel(state), { kind, text });
    state[key] = false;
  }
  assert.deepEqual(saveStatusLabel(state), { kind: 'saved', text: 'Saved' });
});

test('relative time uses only the supplied clock, including skew and rounding boundaries', () => {
  const savedAt = 1000;
  for (const [seconds, expected] of [
    [-60, 'just now'], [44, 'just now'], [45, '1 min ago'], [3570, '1 hr ago'],
    [86400, 'a day ago'], [172800, '2 days ago'],
  ]) {
    const now = savedAt + seconds * 1000;
    assert.equal(relTimeShort(savedAt, now), expected);
    assert.equal(saveStatusLabel({ savedAt, now }).text, 'Saved ' + expected);
  }
});
