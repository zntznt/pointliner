import assert from 'node:assert/strict';

export function registerTableParsingTests({ test, c, host }) {
  // ── tables (model ↔ markdown) ──────────────────────────────────────────────
  test('parseTable / serializeTable — alignment + round-trip', () => {
    const t = c.parseTable('| a | b |\n| --- | :-: |\n| 1 | 2 |');
    assert.deepEqual(host(t.aligns), [null, 'center']);
    assert.deepEqual(host(t.rows), [['a', 'b'], ['1', '2']]);
    // serialize normalizes the center marker to :---:
    assert.equal(c.serializeTable(t), '| a | b |\n| --- | :---: |\n| 1 | 2 |');
  });

  test('parseTable — a backslash that is not \\\\ or \\| is literal content (not eaten)', () => {
    // A Windows path / LaTeX snippet typed raw must survive; only \\ and \| are escapes.
    const t = c.parseTable('| path | x |\n| --- | --- |\n| C:\\new\\dir | 1 |');
    assert.deepEqual(host(t.rows[1]), ['C:\\new\\dir', '1']);
    // round-trip through serialize→parse is still exact (serialize escapes \ → \\)
    const round = c.parseTable(c.serializeTable(t));
    assert.deepEqual(host(round.rows[1]), ['C:\\new\\dir', '1']);
    // an escaped pipe inside a cell does not split the cell
    assert.deepEqual(host(c.parseTable('| a \\| b | c |\n|---|---|').rows[0]), ['a | b', 'c']);
  });
}
