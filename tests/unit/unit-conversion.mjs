import assert from 'node:assert/strict';

export function registerUnitConversionTests({ test, c, host, nonEmpty }) {
  // ── #875 units: a declarable convert() table ─────────────────────────────────
  test('units — parse decls, convert, normalize, and the substitution (SR-6)', () => {
    // built-in ratio conversions (factors exact); unitTable(null) hands back the built-in table
    const B = host(c.unitTable(null));
    assert.equal(Math.round(c.convertUnits(10, 'km', 'mi', B) * 100) / 100, 6.21);
    assert.equal(c.convertUnits(1, 'kg', 'g', B), 1000);
    assert.equal(c.convertUnits(2, 'day', 'hr', B), 48);
    assert.equal(c.convertUnits(1, 'km', 'kg', B), null, 'dimension mismatch → null');
    assert.equal(c.convertUnits(1, 'km', 'furlong', B), null, 'unknown unit → null');
    assert.equal(c.convertUnits('x', 'km', 'mi', B), null, 'non-number → null');
    // declared units: a bare base, a chain, and extending a built-in dimension
    const { value: t, warnings } = c.parseUnitDecls('cp\nsp = 10 cp\ngp = 10 sp\nleague = 3 mi\nbad = five sp\nglorp = 2 nope');
    assert.equal(t.cp.ratio, 1); assert.equal(t.cp.dim, 'cp');
    assert.equal(t.sp.ratio, 10); assert.equal(t.gp.ratio, 100);
    assert.equal(t.gp.dim, 'cp', 'the chain shares the base dimension');
    assert.equal(t.league.dim, 'length', 'a declared unit extends a built-in dimension');
    assert.equal(Math.round(t.league.ratio), 4828);
    assert.ok(warnings.some(w => /bad/.test(w)) && warnings.some(w => /nope/.test(w)), 'malformed lines warn, not throw');
    // convert across a declared chain
    const merged = { ...B, ...t };
    assert.equal(c.convertUnits(1, 'gp', 'cp', merged), 100);
    assert.equal(c.convertUnits(100, 'cp', 'gp', merged), 1);
    // normalize drops garbage; keeps valid
    assert.equal(c.normalizeUnits({ gp: { dim: 'coin', ratio: 100 }, bad: { dim: 'x', ratio: -1 }, junk: 5 }).gp.ratio, 100);
    assert.ok(!('bad' in c.normalizeUnits({ gp: { dim: 'coin', ratio: 100 }, bad: { dim: 'x', ratio: -1 } })));
    assert.equal(c.normalizeUnits({ bad: { ratio: 0 } }), null, 'all-garbage → null');
    // splitArgsTopLevel keeps nested commas
    assert.deepEqual(host(c.splitArgsTopLevel('max(a,b), km, mi')), ['max(a,b)', ' km', ' mi']);
    // replaceConvert substitutes to a number; the value arg is evaluated; nesting composes; bad → #ERR
    const ev = s => ({ '10': 10, '2*5': 10, '(1000)': 1000 }[s.trim()] ?? Number(s));
    assert.equal(c.replaceConvert('convert(10, km, mi)', ev, B).startsWith('('), true);
    assert.equal(c.replaceConvert('convert(convert(1, km, m), m, cm)', ev, B), '(100000)');
    assert.match(c.replaceConvert('convert(10, km, kg)', ev, B), /#ERR/);
    assert.match(c.replaceConvert('convert(2*5, m, cm)', v => eval(v), B), /\(1000\)/, 'value arg evaluated: 10 m = 1000 cm');
    // end-to-end through expandAggExpr + evalMath (built-ins, no root needed)
    assert.equal(c.evalMath(c.expandAggExpr('convert(1000, m, km) + 5', null), {}), 6);
    // unitsToText reconstructs editable declarations (round-trip for the dialog): a new base is a
    // bare line; a derived unit reads "name = ratio base"; a built-in-dimension extension names m/etc.
    const { value: rt } = c.parseUnitDecls('cp\nsp = 10 cp\nleague = 3 mi');
    const txt = c.unitsToText(host(rt));
    assert.match(txt, /^cp$/m, 'a new base is a bare line');
    assert.match(txt, /^sp = 10 cp$/m, 'a derived unit names its base');
    assert.match(txt, /^league = 4828\.032 m$/m, 'a built-in-dimension extension names the built-in base');
    assert.equal(c.unitsToText(null), '', 'no units → empty text');
  });

  // The Custom units dialog opens on unitsToText(root.units) and saves by re-parsing that text, so
  // every line unitsToText writes must parse again. A ratio below 1e-6 or from 1e21 up prints in
  // e-notation (String(1e-9) is "1e-9"): micrograms ("mcg = 0.001 mg") came back as "mcg = 1e-9 kg",
  // the dialog warned about a line it wrote itself, and Save dropped the unit, so every convert()
  // pill that used it turned into an unknown-unit error.
  test('units — a ratio that prints in e-notation survives the Custom units dialog round-trip', () => {
    const decls = 'mcg = 0.001 mg\nnm = 0.000001 mm\nzm = 1000000000000000000000 km\ncp\nmite = 0.0000001 cp';
    const { value: t, warnings } = c.parseUnitDecls(decls);
    assert.deepEqual(host(warnings), [], 'the typed declarations all parse');
    const txt = c.unitsToText(host(t));
    assert.match(txt, /^mcg = \d(?:\.\d+)?e-\d+ kg$/m, 'the case under test: unitsToText writes the tiny ratio in e-notation');
    assert.match(txt, /^zm = \d(?:\.\d+)?e\+\d+ m$/m, 'and the huge one too');
    const back = c.parseUnitDecls(txt);
    assert.deepEqual(host(back.warnings), [], 'reopening the dialog shows no warning for its own text');
    assert.deepEqual(Object.keys(back.value).sort(), Object.keys(t).sort(), 'saving again keeps every unit');
    for (const k of nonEmpty(Object.keys(t), 'the declared units')) {
      assert.equal(back.value[k].dim, t[k].dim, k + ' keeps its dimension');
      assert.equal(back.value[k].ratio, t[k].ratio, k + ' keeps its exact ratio');
    }
    // the same notation typed by hand reads as the number it is
    assert.equal(c.parseUnitDecls('ug = 1e-9 kg').value.ug.ratio, 1e-9);
    assert.equal(c.parseUnitDecls('ug = 1E-3 mg').value.ug.ratio, 1e-3 * 1e-6);
    assert.equal(c.parseUnitDecls('big = 2.5e3 m').value.big.ratio, 2500);
    // and a malformed exponent still warns instead of guessing
    for (const bad of nonEmpty(['x = 1e kg', 'x = 1e-  kg', 'x = e5 kg'], 'malformed exponents'))
      assert.equal(c.parseUnitDecls(bad).warnings.length, 1, bad + ' warns');
  });

  // #1932: an exponent lets the multiple, or a chain of them, leave the finite range.
  test('units — a multiple or chained ratio that overflows or underflows is refused with a warning', () => {
    for (const decls of nonEmpty(['x = 1e999 kg', 'a = 1e200 kg\nx = 1e200 a', 'a = 1e-200 kg\nx = 1e-200 a'], 'out-of-range declarations')) {
      const { value, warnings } = c.parseUnitDecls(decls);
      assert.equal(value.x, undefined, decls + ' stores no unit x');
      assert.deepEqual(host(warnings), ['"' + decls.split('\n').pop() + '": the multiple is too large or too small to convert with'], decls + ' warns');
    }
    assert.equal(c.parseUnitDecls('a = 1e200 kg\nx = 1e100 a').value.x.ratio, 1e300, 'a large ratio that still fits is kept');
  });

  // ── #1500: convert() has four failure modes and reported the fourth for all of them ──────────
  // `convert(10, blorp, kg)` and `convert(12, m2, ft2)` both read "a conversion between two different
  // kinds of units (like a length and a mass)", and there was no area dimension, so m2/ft2 (m3/ft3 here, since #1656 added area)
  // fails by the identical unknown-unit path as blorp. convertUnits collapses the causes into one
  // null and replaceConvert substitutes a bare sentinel, so by the time the message is chosen the
  // call is gone. The marker now says which, on BOTH surfaces that read it (the pill and the edit
  // dialog the user opens to repair it).
  test('#1500 convertFailKind says WHICH failure, and stays silent when the units are fine', () => {
    const T = host(c.unitTable(null));   // the built-in table, the way the #875 test gets it
    assert.deepEqual(host(c.convertFailKind('blorp', 'kg', T)), { why: 'unit', unit: 'blorp' });
    assert.deepEqual(host(c.convertFailKind('km', 'blorp', T)), { why: 'unit', unit: 'blorp' });
    assert.deepEqual(host(c.convertFailKind('nope', 'alsonope', T)), { why: 'unit', unit: 'nope' },
      'the FIRST unknown one is the one to name');
    assert.deepEqual(host(c.convertFailKind('m3', 'ft3', T)), { why: 'unit', unit: 'm3' },
      'cubic names are not built in (volume is l/gal), so m3 is an unknown unit, not the mismatch it used to report');
    assert.deepEqual(host(c.convertFailKind('km', 'kg', T)), { why: 'dim' }, 'the real mismatch keeps its name');
    assert.equal(c.convertFailKind('km', 'm', T), null, 'units fine → not this function\'s failure');
    assert.equal(c.convertFailKind(' KM ', 'M', T), null, 'case and whitespace are normalised, like convertUnits');
  });

  test('#1500 the marker carries the unit name, fenced to what a unit may be called', () => {
    assert.equal(c.convertUnitErrToken('blorp'), '#ERR_UNIT_blorp');
    assert.equal(c.convertUnitErrToken('m2'), '#ERR_UNIT_m2');
    // nothing a user typed can ride into a label: an unfenced name degrades to the bare marker
    assert.equal(c.convertUnitErrToken('a b'), '#ERR_UNIT');
    assert.equal(c.convertUnitErrToken('"><img>'), '#ERR_UNIT');
    assert.equal(c.convertUnitErrToken('9lives'), '#ERR_UNIT', 'a unit name starts with a letter (parseUnitDecls\'s rule)');
    assert.equal(c.convertUnitErrToken(''), '#ERR_UNIT');
  });

  test('#1500 replaceConvert leaves a DIFFERENT marker for each of the four failures', () => {
    const B = host(c.unitTable(null));
    const ev = s => { const n = Number(String(s).trim()); return Number.isFinite(n) ? n : null; };
    const marks = {
      ok:       c.replaceConvert('convert(10, km, m)', ev, B),
      unknown:  c.replaceConvert('convert(10, blorp, kg)', ev, B),
      area:     c.replaceConvert('convert(12, m3, ft3)', ev, B),
      mismatch: c.replaceConvert('convert(10, km, kg)', ev, B),
      amount:   c.replaceConvert('convert(budgt, km, m)', ev, B),
      parts:    c.replaceConvert('convert(10, km)', ev, B),
    };
    assert.equal(marks.ok, '(10000)', 'a good conversion still substitutes its number');
    assert.equal(marks.unknown, '#ERR_UNIT_blorp');
    assert.equal(marks.area, '#ERR_UNIT_m3');
    assert.equal(marks.mismatch, '#ERR', 'the true mismatch keeps the original marker, so its wording is untouched');
    assert.equal(marks.amount, '#ERR_CONVAMT');
    assert.equal(marks.parts, '#ERR_CONVARGS');
    // every marker must still read as the engine's error sentinel, or {= convert(…)} stops promoting
    // to a loud pill and silently becomes prose (#889).
    for (const [k, v] of Object.entries(marks)) {
      if (k === 'ok') continue;
      assert.ok(String(v).includes('#ERR'), `${k} must keep the #ERR prefix mathPrepassErrs looks for`);
      assert.equal(c.mathPrepassErrs(({ unknown: 'convert(10, blorp, kg)', area: 'convert(12, m3, ft3)',
        mismatch: 'convert(10, km, kg)', amount: 'convert(budgt, km, m)', parts: 'convert(10, km)' })[k]), true,
        `${k} must still promote to a loud #ERR pill`);
    }
  });

  test('#1500 each marker reaches its own reason and its own sentence', () => {
    const R = e => c.mathErrorReason(c.expandAggExpr(e, null), {});
    assert.equal(R('convert(10, blorp, kg)'), 'unknown unit');
    assert.equal(R('convert(12, m3, ft3)'), 'unknown unit');
    assert.equal(R('convert(10, km, kg)'), 'convert', 'the true mismatch is unchanged');
    assert.equal(R('convert(budgt, km, m)'), 'convert amount');
    assert.equal(R('convert(10, km)'), 'convert parts');
    assert.equal(c.mathErrorReason('#ERR', {}), 'convert', 'a bare sentinel still means the mismatch');

    // the four sentences are distinct, and only the mismatch one talks about two kinds of units
    const say = e => c.mathReasonPhrase(R(e), c.expandAggExpr(e, null));
    const four = nonEmpty([say('convert(10, blorp, kg)'), say('convert(10, km, kg)'),
                           say('convert(budgt, km, m)'), say('convert(10, km)')], 'convert phrases');
    assert.equal(new Set(four).size, 4, 'four failures, four sentences');
    assert.equal(four.filter(p => /different kinds of units/.test(p)).length, 1,
      'exactly one of them claims a dimension mismatch, and it is the one that has one');
    // the unknown-unit sentence names the unit and the door that was driven end to end before being cited
    assert.match(say('convert(10, blorp, kg)'), /"blorp"/, 'it names the unit it did not know');
    assert.match(say('convert(12, m3, ft3)'), /"m3"/);
    assert.match(say('convert(10, blorp, kg)'), /\/units/, 'and the remedy the app actually ships');
    // no marker may reach a reader
    for (const p of four) assert.doesNotMatch(p, /#ERR/, `an internal marker reached the sentence: ${JSON.stringify(p)}`);
  });

  test('#889 — a deterministically-erroring {= …} (cross-dimension convert) becomes a loud #ERR pill', () => {
    // mathPrepassErrs: the pre-pass INTRODUCED a #ERR (cross-dim convert), so it is a real
    // calculation that errors, not prose. Same-dim convert does NOT (it resolves to a number).
    assert.equal(c.mathPrepassErrs('convert(10, km, kg)'), true, 'cross-dimension → deterministic #ERR');
    assert.equal(c.mathPrepassErrs('convert(10, km, mi)'), false, 'same-dimension resolves, no #ERR');
    assert.equal(c.mathPrepassErrs('not math'), false, 'prose with no convert → not our #ERR');
    assert.equal(c.mathPrepassErrs('2 + I love #ERR'), false, 'a literally-typed #ERR is not the pre-pass sentinel');
    // classifyBraceBody: the cross-dim convert now classifies 'artifact' (was 'invalid' → raw braces on load)
    assert.equal(c.classifyBraceBody('= convert(10, km, kg)', {}, {}), 'artifact');
    assert.equal(c.classifyBraceBody('= convert(10, km, mi)', {}, {}), 'artifact');   // same-dim still promotes
    assert.equal(c.classifyBraceBody('= not math', {}, {}), 'invalid');               // prose escape hatch intact
    // makeMathResult creates the record so a pill exists to render #ERR
    const roll = c.makeMathResult('convert(10, km, kg)', {});
    assert.ok(roll && roll.key, 'a record is created for the deterministic error');
    assert.equal(roll.result, '#ERR');
    assert.equal(c.makeMathResult('not math', {}), null, 'genuine prose still returns null (stays literal)');
    // the rendered reason names the real cause, not a missing variable (km/kg would read as bad refs)
    assert.equal(c.mathErrorReason('#ERR', {}), 'convert');
    assert.match(c.mathReasonPhrase('convert'), /different kinds of units/);
  });
}
