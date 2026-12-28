
// #1243 opposed rolls. Split "A vs B" into its two dice-expression sides at the top level. Exactly
// two non-empty sides, split on a whitespace-delimited `vs` (so "2d6+strvs" never splits and a lone
// "vs" inside a name is safe). Returns {left, right} strings, or null when it is not a contest.
function parseVersus(input) {
  const parts = String(input || '').split(/\s+vs\s+/i);
  if (parts.length !== 2) return null;
  const left = parts[0].trim(), right = parts[1].trim();
  if (!left || !right) return null;
  return { left, right };
}

// A parsed dice term list is a success POOL when any term counts successes, else a SUM.
function versusKind(terms) { return (terms || []).some(t => t.success) ? 'pool' : 'sum'; }

// Resolve ONE side of a contest to a total. A dice expression (with any +modifiers) ROLLS; a plain
// number or a variable/formula (a fixed target like a DC, or `str`, or `ac+2`) is evaluated once. `vars`
// resolves references. Returns { total, parts, kind, roll } or null when the side is neither.
function versusSide(expr, vars = {}) {
  const terms = parseDice(expr, vars);
  if (terms) { const r = rollParsed(terms); return { total: r.total, parts: r.parts, kind: versusKind(terms), roll: true }; }
  const val = evalMath(expr, vars);
  return (val !== null && Number.isFinite(val)) ? { total: val, parts: null, kind: 'fixed', roll: false } : null;
}
// The kind of one side WITHOUT rolling — 'roll' | 'fixed' | null — for classify/promote validity checks
// (which must stay pure: no dice consumed, no seed advanced).
function versusSideKind(expr, vars = {}) {
  if (parseDice(expr, vars)) return 'roll';
  const v = evalMath(expr, vars);
  return (v !== null && Number.isFinite(v)) ? 'fixed' : null;
}
// A contest is valid iff BOTH sides resolve to a number — a roll, a constant, or a variable/formula. So
// `2d6+str vs 15` (roll vs a DC), `ac vs 10`, and `str vs def` all compare; prose like `cats vs dogs`
// stays literal because neither side is a number.
function versusValid(left, right, vars = {}) {
  return !!versusSideKind(left, vars) && !!versusSideKind(right, vars);
}
// Roll one contest: resolve each side (a roll collapses to a pip sum or success count; a fixed side is
// a constant/variable), and read the MARGIN = left - right. Returns a record, or null if either side is
// not a number. `mismatch` flags a sum-vs-pool contest (meaningless margin) — only meaningful between
// two ROLLS, so a fixed target never mismatches. `leftFixed`/`rightFixed` mark the non-rolled sides.
function rollVersus(left, right, vars = {}) {
  const ls = versusSide(left, vars), rs = versusSide(right, vars);
  if (!ls || !rs) return null;
  return {
    left, right,
    leftTotal: ls.total, rightTotal: rs.total,
    leftParts: ls.parts, rightParts: rs.parts,
    // With exactly ONE side a fixed target, the margin is the ROLL's, not the left side's, so the
    // number handed to math agrees with the pill ("beat by 3" / "short by 6") (#1571). Two rolls, or
    // two fixed values, keep left - right, which is what "the left side wins by N" means.
    margin: (!ls.roll !== !rs.roll) && !ls.roll ? rs.total - ls.total : ls.total - rs.total,
    leftKind: ls.kind, rightKind: rs.kind,
    mismatch: ls.roll && rs.roll && ls.kind !== rs.kind,
    leftFixed: !ls.roll, rightFixed: !rs.roll,
  };
}

// G7: which side of a one-fixed contest is the READER's: the fixed side, when it is a bare name of
// theirs (not a math constant) and the roll names no variable at all, as in `{prog vs 2d10}`. A roll
// that carries the reader's own modifier (`2d6+str vs ac`) is theirs, so that reading stays the roll's.
// Pure, from the stored text alone. Returns 'left' | 'right' | null.
function versusPov(vs) {
  if (!vs || !!vs.leftFixed === !!vs.rightFixed) return null;
  const side = vs.leftFixed ? 'left' : 'right';
  const fixed = String(vs[side] || '').trim(), roll = String(vs[side === 'left' ? 'right' : 'left'] || '').trim();
  if (!VAR_NAME_RE.test(fixed) || MATH_CONST_NAMES.has(fixed.toLowerCase())) return null;
  return parseDice(roll, {}) ? side : null;
}

// #1243/#1571: the verdict a contest reads out, from its stored record alone. Pure -- no DOM, no
// globals -- so the pill's value cell, its tooltip, its accessible name AND its frozen/exported text
// all read ONE source (#1571).
//
// Everything here is derived from the TOTALS, never from the stored `margin`: a record written
// before #1571 carries a left - right margin even when one side is fixed, and the label still has to
// read correctly for it. Who won is read off the totals for the same reason -- on a left-fixed
// contest the margin and the winner disagree by design.
function versusVerdict(vs) {
  if (!vs) return null;
  const oneFixed = !!vs.leftFixed !== !!vs.rightFixed;
  const diff = vs.leftTotal - vs.rightTotal;                  // the two-sided reading
  const beat = oneFixed && vs.leftFixed ? -diff : diff;       // the ROLL's reading, when one side is static
  const leftWin = !vs.mismatch && diff > 0, rightWin = !vs.mismatch && diff < 0;
  if (vs.mismatch)
    return { who: 'mixed dice kinds, so the margin is unreliable', marginLabel: 'mixed', leftWin: false, rightWin: false };
  if (versusPov(vs))   // G7: the reader's own number is the fixed side, so read from their side
    return { who: beat === 0 ? 'you match the roll' : beat < 0 ? 'you beat the roll by ' + (-beat) : 'you fall short of the roll by ' + beat,
             marginLabel: beat === 0 ? 'you match it' : beat < 0 ? 'you beat it by ' + (-beat) : 'you fall short by ' + beat,
             leftWin, rightWin, pov: true };
  if (oneFixed)
    return { who: beat === 0 ? 'the roll meets the target' : beat > 0 ? 'the roll beats it by ' + beat : 'the roll is short by ' + (-beat),
             marginLabel: beat === 0 ? 'met it' : beat > 0 ? 'beat by ' + beat : 'short by ' + (-beat),
             leftWin, rightWin };
  if (diff === 0) return { who: 'a tie', marginLabel: 'tie', leftWin: false, rightWin: false };
  return { who: (diff > 0 ? 'the left side' : 'the right side') + ' wins by ' + Math.abs(diff),
           marginLabel: 'won by ' + Math.abs(diff), leftWin, rightWin };
}

// #1798: the one line a contest reads as in text, frozen or nested in a rule ("8 vs 7 · beat by 1"). Pure.
function versusText(vs) {
  const verdict = versusVerdict(vs);
  return `${vs.leftTotal} vs ${vs.rightTotal} · ${verdict ? verdict.marginLabel : ''}`.trim();
}
