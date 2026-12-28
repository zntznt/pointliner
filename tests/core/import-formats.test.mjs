import { test } from 'node:test';
import assert from 'node:assert/strict';
import { importSplitRows, importSplitRow, sniffDelimited } from '../../src/core/delimited.mjs';
import { sniffBibtex, parseBibtex, parseBibEntryBody } from '../../src/core/bibtex.mjs';

test('delimited imports keep quoted newlines, commas and escaped quotes inside cells', () => {
  const text = 'Name,Note\r\nA,"one, two\r\n""three"""\r\n\r\nB,5" pipe';
  assert.equal(sniffDelimited(text), ',');
  assert.deepEqual(importSplitRows(text, ','), [
    ['Name', 'Note'], ['A', 'one, two\n"three"'], ['B', '5" pipe'],
  ]);
  assert.deepEqual(importSplitRow('a\t\tb\t', '\t'), ['a', '', 'b', '']);
});

test('spreadsheet tabs win over embedded commas; ordinary sentences stay text', () => {
  assert.equal(sniffDelimited('Name\tPrice, USD\nDesk\t1,000'), '\t');
  assert.equal(sniffDelimited('Dear friend, how are you?\nAll good, thanks.'), null);
  assert.equal(sniffDelimited('a,b,c'), null);
});

test('BibTeX import keeps nested braces and reports skipped metadata once', () => {
  const text = '% exported\r\n@string{x="X"}\n@preamble{"prefix"}\n@comment{note}\n' +
    '@Book{ref, TITLE = {An {Inner, Title}}, year = 2026}';
  assert.equal(sniffBibtex(text), true);
  assert.equal(sniffBibtex('Email us at user@example.com'), false);
  assert.deepEqual(parseBibtex(text), {
    entries: [{ type: 'book', key: 'ref', fields: { title: 'An {Inner, Title}', year: '2026' } }],
    skipped: ['BibTeX macros', 'comment blocks'],
  });
});

test('BibTeX field concatenation stops at the next field, not an embedded comma', () => {
  assert.deepEqual(parseBibEntryBody('ref, title = "One, " # {Two}, year=2026'), {
    key: 'ref', fields: { title: 'One, Two', year: '2026' },
  });
});
