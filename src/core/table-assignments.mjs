// ── column aggregate helpers (pure, testable) ─────────────────────────────
// Build (or patch) the TBLFM formula for one column's footer aggregate. fn ∈
// 'sum'|'avg'|'count'|'min'|'max'|'none'. Replaces any existing @>$col1= for
// that column; preserves all other parts; returns the full updated string.
// ── single-assignment TBLFM editing (UXP-3 Part B) ───────────────────────────
// Both operate on the canonical lhs string ('$3' column · '@2$3' field), exact
// match after trim — the forms parseTblfm accepts are already canonical (no
// spaces, no negatives in targets), so string equality is the identity.
function tblfmGetAssign(tblfm, lhs) {
  for (const part of (tblfm || '').split('::')) {
    const s = part.trim();
    const eq = s.indexOf('=');
    if (eq < 0) continue;
    if (s.slice(0, eq).trim() === lhs) return s.slice(eq + 1).trim();
  }
  return null;
}
// Set/replace the assignment for lhs; an empty expr removes it. Returns the new
// TBLFM string ('' when no assignments remain). Other assignments are preserved
// in order; a replaced lhs keeps formulas' relative position stable by being
// re-appended at the end (matching mtBuildAggFormula's remove-then-push shape).
function tblfmSetAssign(tblfm, lhs, expr) {
  const parts = (tblfm || '').split('::').map(s => s.trim()).filter(s => {
    if (!s) return false;
    const eq = s.indexOf('=');
    return eq < 0 || s.slice(0, eq).trim() !== lhs;
  });
  if ((expr || '').trim()) parts.push(lhs + '=' + expr.trim());
  return parts.join(' :: ');
}

function mtBuildAggFormula(tblfm, col1, fn) {
  const FN_MAP = { sum:'vsum', avg:'vmean', count:'vcount', min:'vmin', max:'vmax' };
  const parts = (tblfm || '').split('::').map(s => s.trim()).filter(s => {
    if (!s) return false;
    const m = s.match(/^@>\$(\d+)=/);
    return !(m && +m[1] === col1);
  });
  if (fn !== 'none' && FN_MAP[fn])
    parts.push('@>$' + col1 + '=' + FN_MAP[fn] + '(@2$' + col1 + '..@-1$' + col1 + ')');
  return parts.join(' :: ');
}
// True when the TBLFM contains at least one @>$N= footer-row formula.
function mtHasFooter(tblfm) {
  return (tblfm || '').split('::').some(s => /^@>\$[\d<>]+=/.test(s.trim()));
}
// Return the current aggregate kind ('sum'|'avg'|'count'|'min'|'max'|'none')
// for a 1-based column, or 'none' if no formula targets it.
function mtColAggKind(tblfm, col1) {
  const REV = { vsum:'sum', vmean:'avg', vcount:'count', vmin:'min', vmax:'max' };
  for (const part of (tblfm || '').split('::')) {
    const m = part.trim().match(new RegExp('^@>\\$' + col1 + '=(vsum|vmean|vcount|vmin|vmax)\\b'));
    if (m) return REV[m[1]] || 'none';
  }
  return 'none';
}
// Display label for an aggregate kind — what the Calculate footer shows beside the
// value instead of a generic Σ (vsum→"Sum", vmean→"Average", …). Pure; '' for none.
function aggKindLabel(kind) {
  return { sum:'Sum', avg:'Average', count:'Count', min:'Min', max:'Max' }[kind] || '';
}
export { tblfmGetAssign, tblfmSetAssign, mtBuildAggFormula, mtHasFooter, mtColAggKind, aggKindLabel };
