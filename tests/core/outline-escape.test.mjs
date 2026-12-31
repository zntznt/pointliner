import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { outlineEscape } from '../../src/core/outline-escape.mjs';

test('a target claim blocks both outline Escape actions, even after Search blurs', () => {
  for (const selected of [true, false]) {
    assert.equal(outlineEscape({ selected, prevented: true }), null);
    assert.equal(outlineEscape({ selected, targetId: 'search-box' }), null);
  }
});

test('clear a selection before considering stranded zoom', () => {
  assert.equal(outlineEscape({ selected: true }), 'clear');
  assert.equal(outlineEscape({ selected: false }), 'tryZoom');
});

test('outline Escape uses the original target after the window guard', () => {
  const src = readFileSync(new URL('../../src/legacy/chrome-boot-builder-autosave/shortcuts-and-print.js', import.meta.url), 'utf8');
  assert.ok(src.includes('targetId: e.target?.id'));
  assert.ok(src.includes('if (keyIsForWindow(e))'));
  assert.ok(src.indexOf('if (keyIsForWindow(e))') < src.indexOf('outlineEscape({'));
});

test('palette and cells precede point selection and zoom, but never a target claim', () => {
  for (const selected of [true, false]) {
    const layers = { palette: true, cells: true, selected };
    assert.equal(outlineEscape({ ...layers, prevented: true }), null);
    assert.equal(outlineEscape({ ...layers, targetId: 'search-box' }), null);
    assert.equal(outlineEscape(layers), 'closePalette');
    assert.equal(outlineEscape({ ...layers, palette: false }), 'clearCells');
  }
});
