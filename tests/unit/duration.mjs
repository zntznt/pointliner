import assert from 'node:assert/strict';

export function registerDurationTests({ test, c, host, NC, nonEmpty, fnBody, between }) {
  // ── #1666: h:mm durations are numbers (decimal hours) and show back as h:mm ─────────────────────────
  // Panel #8: a stage manager's `{prop t: 1:15}` was "not a number" to every rollup, so sum(t) read
  // `0 2 not counted`, and a total could only be shown as 0.7500 hr. guidance/duration-proposal.md has
  // the standards: h:mm as every spreadsheet and hours-of-service log reads it, stored as hours.
  test('#1666 parseDuration reads h:mm and h:mm:ss as hours, and nothing else', () => {
    assert.equal(c.parseDuration('1:15'), 1.25, '1 h 15 min');
    assert.equal(c.parseDuration(' 8:45 '), 8.75, "a log's 8:45 is 8.75, trimmed");
    assert.equal(c.parseDuration('0:01:30'), 1.5 / 60, 'h:mm:ss');
    assert.equal(c.parseDuration('100:30'), 100.5, 'hours run past 24, as [h]:mm does');
    assert.equal(c.parseDuration('-1:30'), -1.5, 'a sign applies to the whole duration');
    for (const bad of ['1:75', '1:5', '1:15:7', ':15', '1:', '1.5', '15', '1:15 pm', '2026-11-20', '', null, 'a:bc'])
      assert.equal(c.parseDuration(bad), null, `${JSON.stringify(bad)} is not a duration`);
  });

  test('#1666 formatDuration balances to h:mm, adding :ss only when there are seconds', () => {
    assert.equal(c.formatDuration(1.25 + 50 / 60), '2:05', '1:15 + 0:50 is 2:05, never 2:04:59');
    assert.equal(c.formatDuration(0.75), '0:45', 'the panel 0.7500 hr');
    assert.equal(c.formatDuration(21.216667), '21:13', 'the panel curtain-down 21.216667');
    assert.equal(c.formatDuration(1.5 / 60), '0:01:30', 'seconds survive the round trip');
    assert.equal(c.formatDuration(-1.5), '-1:30');
    assert.equal(c.formatDuration(1e-9), '0:00', 'no negative zero, no float noise');
    assert.equal(c.formatDuration(125), '125:00', 'hours are not capped at 24');
    for (const t of ['1:15', '0:50', '11:15', '0:00:59', '99:59:59']) assert.equal(c.formatDuration(c.parseDuration(t)), t, `${t} round-trips`);
  });

  test('#1666 the repro: sum(t) over 1:15 and 0:50 totals 2.0833 hours and shows 2:05', () => {
    const row = (title, t) => { const n = c.mkNode(title); n.props = [{ key: 't', val: t }]; return n; };
    const run = c.mkNode('## Run'); run.children.push(row('S1', '1:15'), row('S2', '0:50'));
    assert.equal(c.childPropNumber(run.children[0], 't'), 1.25, 'the rollup reader reads the duration');
    const total = c.evalMath(c.expandAggExpr('sum(t)', run, {}), {});
    assert.ok(Math.abs(total - 125 / 60) < 1e-12, `sum is 125 minutes in hours, got ${total}`);
    assert.equal(c.aggHasSkippedValues(run, 'sum(t)'), false, 'nothing is "not counted" any more');
    assert.equal(c.formatMathDisplay(total, 'sum(t)', c.rollupFmt(run, 'sum(t)', null)), '2:05', 'and the total inherits h:mm');
    assert.equal(c.formatMathDisplay(total, 'sum(t)', c.rollupFmt(run, 'sum(t)', { decimals: 2 })), '2.08', "the pill's own format wins");
    assert.equal(c.formatMathDisplay(total, 'sum(t)', c.rollupFmt(run, 'sum(t)', { time: false })), '2.0833333', 'and so does an unticked box');
    // the inheritance is narrow: a tally, a mixed column and a compound formula keep the number display
    assert.equal(c.rollupFmt(run, 'count(t)', null), null, 'count is a tally, not a duration');
    assert.equal(c.rollupFmt(run, 'sum(t) * 40', null), null, 'a compound formula is not inferred');
    const mixed = c.mkNode('## Mixed'); mixed.children.push(row('A', '1:15'), row('B', '2'));
    assert.equal(c.rollupFmt(mixed, 'sum(t)', null), null, 'one plain number and the column is not all durations');
    assert.equal(c.childPropNumber(mixed.children[1], 't') + c.childPropNumber(mixed.children[0], 't'), 3.25, 'but 2 and 1:15 still add as hours');
    assert.equal(c.rollupFmt(c.mkNode('Empty'), 'sum(t)', null), null, 'an empty column inherits nothing');
    const deep = c.mkNode('## Show'); const act = row('Act 1', ''); act.props = []; act.children.push(row('S1', '0:40')); deep.children.push(act);
    assert.deepEqual(host(c.rollupFmt(deep, 'sum(t, subtree)', null)), { time: true }, 'the scope argument is read, as auditAgg reads it');
  });

  test('#1666 a duration is a number to a check, the + Total door and the tip', () => {
    const day = c.mkNode('Tue'); day.props = [{ key: 'drive', val: '11:15' }, { key: 'check', val: 'drive <= 11' }];
    assert.equal(c.nodePropVars(day).drive, 11.25, 'own-point scope reads hours');
    assert.equal(c.evalCheck(day, {}), 'fail', 'so the 11-hour rule fails on an 11:15 day');
    const due = c.mkNode('D'); due.props = [{ key: 'due', val: '1:15' }];
    assert.equal(c.nodePropVars(due).due, undefined, 'a date key is never read as a duration');
    assert.equal(c.inferPropType(['1:15', '0:50']), 'number', 'a duration column is a number column');
    assert.equal(c.inferPropType(['1:15', 'soon']), 'text');
  });

  test('#1666 the h:mm format rides the shared number-format record', () => {
    assert.deepEqual(host(c.parseNumFmt('', '', '', '', true)), { time: true }, 'the box on gives a lean record');
    assert.deepEqual(host(c.parseNumFmt('', '', '', '', 'true')), { time: true }, 'a checkbox seed string too');
    assert.equal(c.parseNumFmt('', '', '', '', false), null, 'the box off adds nothing');
    assert.equal(c.formatNumDisplay(2.5, { time: true, suffix: ' run' }), '2:30 run', 'affixes still apply');
    assert.equal(c.formatNumDisplay(2.5, { time: true, decimals: 2 }), '2:30', 'h:mm is a shape, so it wins over decimals');
    assert.equal(c.formatMathDisplay(0.75, 'convert(45, min, hr)', { time: true }), '0:45', 'the panel convert reads 0:45');
    assert.equal(c.estNumFmt(1.5, { time: true }), '1:30', 'the estimate family honours it too');
  });

  test('#1666 h:mm inside a formula stays text, says why, and never touches the ternary', () => {
    assert.equal(c.evalMath('1:15 + 0:50', {}), null, 'not a formula literal (P5)');
    assert.equal(c.evalMath('c ? 1 : 30', { c: 1 }), 1, 'a spaced ternary is unchanged');
    assert.equal(c.evalMath('c?1:30', { c: 0 }), 30, 'and so is a tight one, which is the same string to evalMath');
    assert.equal(c.mathErrorReason('1:15 + 0:50', {}), 'duration');
    assert.match(c.mathReasonPhrase('duration', '1:15 + 0:50'), /\{prop t: 1:15\}/, 'the remedy names the property door');
    assert.notEqual(c.mathErrorReason('x ? 1:30', {}), 'duration', 'a broken ternary is never blamed on a duration');
  });

  test('#1666 census: every property-number reader takes a duration, the write-back one does not', () => {
    // the read-only family: each converts a property VALUE to a number for display, totals or checks
    // #1733: through readNumber, which reads h:mm by construction (its own body calls parseDuration)
    assert.ok(fnBody(NC, 'readNumber').includes('parseDuration(s)'), 'the core reads h:mm');
    for (const [fn, needle] of [['propScalar', 'readNumber(raw0)'], ['nodePropVars', 'readNumber(p.val)'],
                                ['inferPropType', 'readNumber(x)'], ['nudgeSumKey', 'readNumber(p.val)']])
      assert.ok(fnBody(NC, fn).includes(needle), `${fn} reads h:mm`);
    // the stat adjuster WRITES the number back: #1789 reads it with the one reader and writes it back in its
    // own shape (formatStatLike), so a typed 2:15 becomes 3:15, never 3.25, and is never skipped for an ancestor
    assert.ok(fnBody(NC, 'resolveStatTarget').includes('readNumber(p.val)'), 'a stat property is what the reader reads');
    assert.ok(fnBody(NC, 'formatStatLike').includes('formatDuration(n)'), 'a duration stat writes back as h:mm');
    // every display of a rollup pill's value goes through rollupFmt, so no surface shows 2.0833333 beside a 2:05
    const sites = nonEmpty([...NC.matchAll(/formatMathDisplay\((?:fresh|a\.result|v), (?:m\.expr|src|term), ([^)]*\)?)\)/g)].map(m => m[1]), 'rollup display sites');
    assert.deepEqual(sites.filter(a => !/^(rollupFmt\(|shown$)/.test(a)), [], 'every pill/export/Explain/query display inherits h:mm');
    assert.ok(fnBody(NC, 'openPillAudit').includes('const shown = rollupFmt(node, term, compound ? undefined : m.fmt)'), 'Explain computes it once');
    // every dialog that writes the shared record passes the box
    const calls = nonEmpty([...NC.matchAll(/parseNumFmt\(([^()]*)\)/g)].map(m => m[1]).filter(a => /\.sigfigs/.test(a)), 'parseNumFmt calls');
    assert.deepEqual(calls.filter(a => !/\.time$/.test(a)), [], 'no dialog drops the h:mm box');
    assert.equal(calls.length, 6, 'three dialogs, a preview and a save each');
  });

  // #1706: the two property readers #1666 missed. The table view sorts property values through
  // mtSortOrder, and search key:>N compares them; both read 1:30 as 1 (parseFloat) or NaN (Number).
  test('#1706 table view sort reads h:mm property values as hours', () => {
    const order = rr => host(c.mtSortOrder(host(rr), 1, 'asc', null, host([]), rr.length - 1)).map(i => rr[i][1]);
    assert.deepEqual(order([['Point', 'dur'], ['A', '1:30'], ['B', '0:45'], ['C', '1:15'], ['D', '1:00']]),
      ['0:45', '1:00', '1:15', '1:30'], 'whole hours tied and kept document order');
    assert.deepEqual(order([['Point', 'dur'], ['A', '0:45'], ['B', '0:30'], ['C', '0:45'], ['D', '1:00']]),
      ['0:30', '0:45', '0:45', '1:00'], 'every value read as 0');
    assert.deepEqual(order([['Point', 'n'], ['A', '10'], ['B', '1,000'], ['C', '2']]), ['2', '10', '1,000'], 'plain numbers unchanged');
  });
  test('#1706 search key:>N compares an h:mm property value as hours', () => {
    const pt = val => { const n = c.mkNode('p'); n.props = [{ key: 'dur', val }]; return n; };
    const hits = (q, val) => c.termMatchesNode(c.parseSearchQuery(q)[0], pt(val), [], {});
    assert.equal(hits('dur:>1', '1:30'), true, '1:30 is past one hour');
    assert.equal(hits('dur:>1', '0:45'), false);
    assert.equal(hits('dur:<2', '1:15'), true);
    assert.equal(hits('dur:>=1.5', '1:30'), true, 'decimal hours on the query side');
    assert.equal(hits('quote:>300', '450') || hits('dur:>300', '450'), true, 'a plain number still compares');
    assert.equal(hits('dur:>1', 'soon'), false, 'a word never matches');
  });
  test('#1706 census: the sort key and the search compare read h:mm too', () => {
    assert.ok(fnBody(NC, 'mtSortOrder').includes('if (role === \'number\' || numericCol) return readNumber(v);'), 'inferred numeric sort');
    assert.ok(between(NC, "if (term.kind === 'propnum')", "if (term.kind === 'prop')").includes('readNumber(p.val)'), 'search propnum arm');
    // the ratchet (#1733): no function turns a property VALUE into a number with Number()/parseFloat
    // of its own; it asks readNumber, so the next reader cannot forget h:mm, 1,000 or $5. The
    // prop-number-reader-ratchet mutant proves this can fail.
    const sites = [...NC.matchAll(/\b(?:parseFloat|Number)\((?:String\()?\w+\.val\b/g)]
      .map(m => [...NC.slice(0, m.index).matchAll(/\nfunction (\w+)/g)].pop()[1]);
    assert.deepEqual([...new Set(sites)], [], 'every property-value number reader goes through readNumber');
  });
}
