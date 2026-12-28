
// ── depth scope: the shared "how deep" vocabulary (UXP-159) ───────────────────
// One closed set of scope tokens, honored by every child-scoped rollup (property
// aggregation, progress cookies, words()). A token is EITHER a keyword — self /
// children / subtree — OR a positive integer depth (1 = direct children, 2 = plus
// grandchildren, …). resolveScopeDepth maps any token to a max-depth integer;
// collectScoped gathers the descendants within that depth. This generalizes the
// original words(subtree|self|children) keyword set: `children` === depth 1,
// `subtree` === unbounded depth, and a number picks an exact depth in between.
//   self → 0 (node only; no descendants) · children → 1 · subtree → Infinity · N → N
// An unrecognized token → null, so the caller leaves the expr literal and evalMath /
// the cookie renderer surfaces the error (P4: never a silent miscount). Pure.
function resolveScopeDepth(token) {
  const t = String(token == null ? '' : token).trim().toLowerCase();
  if (t === 'self') return 0;
  if (t === 'children') return 1;
  if (t === 'subtree') return Infinity;
  if (/^\d+$/.test(t)) { const n = parseInt(t, 10); return n >= 1 ? n : null; }  // 0 would mean self; write `self`
  return null;
}
// Gather descendants of `node` down to `depth` levels (depth 1 = direct children,
// Infinity = whole subtree). Never includes `node` itself — a rollup over prose/props
// is over DESCENDANTS; self-inclusion (the `self`/`subtree`-includes-self nuance) is
// each caller's business (words() adds own text explicitly). Pure; depth 0 → []. */
function collectScoped(node, depth) {
  const out = [];
  const walk = (n, d) => {
    if (d <= 0) return;
    for (const c of (n.children || [])) { out.push(c); walk(c, d - 1); }
  };
  walk(node, depth);
  return out;
}

// ── subtree aggregation: sum / avg / count over a child PROPERTY ──────────────
// A math pill may aggregate a named property over the point's DIRECT children —
// {= sum(cost)}, {= avg(score)}, {= count(cost)} — so computation finally sees the
// tree (the org column-view / spreadsheet-rollup gesture). The argument is a
// property KEY (a bare identifier), not a value, so it is substituted to a number
// BEFORE evalMath runs (the #+TBLFM: translation model — keeps evalMath number-only
// and needs no parser change). Only direct children whose property value is a PLAIN
// number count; a date / expression value is skipped, never silently mis-summed.
// Render-time + no sidecar: the {= …} recipe stays in node.text and recomputes live
// as children change (any edit → full render), exactly like the [/] progress cookie.
// Pure: explicit node. (min/max over children ARE supported — the single-arg overload
// is additive since evalMath's numeric min/max need ≥2 args; see aggregateChildren.)
// A property VALUE may be a self-contained arithmetic formula ("60 * 3.50"), which computes to a
// number so it TOTALS like any other property (#1317): a line you'd naturally write as
// {= qty * price} can instead be a property that both
// shows its result AND rolls up. Only a self-contained expression (an operator/paren, and no undeclared
// name) evaluates; a plain number, a date, or plain text is untouched. Returns the number or null.
// `vars` lets a formula read the row's OWN other properties (gal * ppg); see rowPropVars (#1656).
function propExprValue(raw, vars = {}) {
  const s = String(raw == null ? '' : raw).trim();
  const hasOperator = /[+*/^%()]/.test(s);
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return null;       // an ISO date is not arithmetic (its dashes are not minus)
  // A dash can also be part of a date, a unary sign or an exponent. Let the math parser
  // distinguish binary subtraction when there is no other operator or parenthesis.
  if (!hasOperator && (!/[-−]/.test(s) || parseDueDate(s) !== null)) return null;
  const v = evalMath(s, vars, { requireSubtraction: !hasOperator });
  return (v !== null && Number.isFinite(v)) ? v : null;
}
// #1699: the value a property SHOWS as computed: propExprValue, except under a reserved key whose
// value is a date, alias list or repeat phrase (`when: 10/12/2024` is a date, not 10 / 12 / 2024).
// One home for the exemption, so the chip and the CSV export cannot disagree. Pure.
function propFormulaValue(key, raw, vars = {}) {
  const k = String(key || '').trim().toLowerCase();
  if (DATE_KEYS.has(k) || k === 'when' || k === 'date' || k === ALIAS_KEY || k === REPEAT_KEY) return null;
  return propExprValue(raw, vars);
}
import { parseDuration, readNumber, formatDuration } from '../../core/numbers.mjs';
// #1666: the format a rollup pill SHOWS. A bare sum/avg/min/max over a column whose every value is
// written h:mm shows as h:mm, as a spreadsheet's SUM over time cells inherits their format; count is
// a tally, not a duration. A pill's own format always wins, including an explicit { time: false }
// (the box unticked). Pure; returns the fmt to display with.
function rollupFmt(node, expr, fmt) {
  if (fmt || !node) return fmt;
  const m = /^\s*(?:sum|avg|min|max)\s*\(\s*([A-Za-z_]\w*)\s*(?:,\s*(subtree|\d+))?\s*\)\s*$/i.exec(String(expr || ''));
  if (!m) return fmt;
  const k = m[1].toLowerCase(), depth = m[2] === 'subtree' ? Infinity : m[2] ? Number(m[2]) : 1;
  const vals = collectScoped(node, depth).map(c => (c.props || []).find(p => (p.key || '').trim().toLowerCase() === k))
    .filter(p => p && String(p.val ?? '').trim() !== '');
  return vals.length && vals.every(p => parseDuration(p.val) !== null) ? { time: true } : fmt;
}
// A non-formula property value as a number: readNumber's reading (#1733), else a date-shaped value
// as its epoch-day, so a date column aggregates (strict). Number first, so "5" stays 5. null otherwise.
function propScalar(raw0) {
  return readNumber(raw0) ?? parseDueDate(String(raw0 ?? '').trim());
}
// The row's own properties as formula variables (#1656), so `cost: gal * ppg`
// computes from the same row's gal and ppg. Plain values first, then formulas in passes, so a chain
// (total: cost + tip) resolves in any order and a cycle (a: b + 1, b: a + 1) stays unreadable. Pure.
function rowPropVars(node) {
  const vars = Object.create(null);
  let todo = [];
  for (const p of (node?.props || [])) {
    const k = (p.key || '').trim().toLowerCase();
    if (!/^[a-z_]\w*$/.test(k) || k in vars) continue;
    const raw0 = String(p.val ?? '').trim(), n = propScalar(raw0);
    if (n !== null) vars[k] = n; else todo.push([k, raw0]);
  }
  for (let grew = true; grew && todo.length;) {
    grew = false;
    todo = todo.filter(([k, raw0]) => {
      const v = propExprValue(raw0, vars);
      if (v === null) return true;
      vars[k] = v; grew = true; return false;
    });
  }
  return vars;
}
function childPropNumber(child, prop) {
  const p = (child?.props || []).find(x => (x.key || '').trim().toLowerCase() === String(prop).trim().toLowerCase());
  if (!p) return null;
  const raw0 = String(p.val).trim();
  const n = propScalar(raw0);
  if (n !== null || !raw0) return n;
  return propExprValue(raw0, rowPropVars(child));   // #1317/#1656: else a formula value ("60 * 3.50", "gal * ppg") computes
}
