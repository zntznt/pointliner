
// This point's `check` assertion string (the reserved property's value), or null.
function checkExprOf(node) {
  const p = (node?.props || []).find(x => (x.key || '').trim().toLowerCase() === CHECK_KEY);
  const v = p ? String(p.val).trim() : '';
  return v || null;
}

// This point's `repeat` phrase (the reserved property's value), or null.
function repeatOf(node) {
  const p = (node?.props || []).find(x => (x.key || '').trim().toLowerCase() === REPEAT_KEY);
  const v = p ? String(p.val).trim() : '';
  return v || null;
}

// The point's OWN numeric properties as a { name: number } overlay, so a bare name
// in a check (`budget`, `hours`) resolves to THIS point's value. Parsed like
// childPropNumber (finite Number, else skipped); the reserved keys (check, alias,
// repeat, timestamps) never become variables. Null-proto (a prop named `constructor`
// is a real key). #1657: a date-shaped value (`due`, `start`, or a custom
// `delivered: 2026-11-20`) joins as its epoch-day number, so daysuntil(due) and
// due - today compute on every surface, not only in a query base column.
// `due`/`start` are dates only: `due: 5` is not a number here. Pure; no DOM.
function nodePropVars(node) {
  const out = Object.create(null);
  for (const p of (node?.props || [])) {
    const k = (p.key || '').trim().toLowerCase();
    if (!k || k === CHECK_KEY || k === ALIAS_KEY || k === REPEAT_KEY || TIMESTAMP_KEYS.has(k)) continue;
    // #1733: readNumber, so 1,000 and $5 compute as they total, and an h:mm value is hours (#1666:
    // drive: 11:15 fails drive <= 11); never on a date key, where only the date reading applies
    const v = (DATE_KEYS.has(k) ? null : readNumber(p.val)) ?? parseDueDate(String(p.val ?? '').trim());
    if (v !== null && Number.isFinite(v)) out[k] = v;
  }
  return out;
}

// The merged { name: number } variable scope visible AT a node — the ONE place the two
// node-scoped evaluators (a `{= }` math pill and a `check`) compute it, so they can't drift
// (#461). Precedence, low → high (later wins):
//   doc variables  ←  ancestor props (farthest → nearest)  ←  this node's own props.
// So own props win, then the NEAREST ancestor, out to the doc vars; evalMath's own constants
// (`today`) still win over all of these at eval time. `ancestors` is the chain nearest-first
// (parent, grandparent, …) — the order ancestorsOf() returns; passing [] gives own-node-only
// scope (#460), which the pure/test callers use. Pure; no DOM (the caller supplies ancestors).
// SCOPE BOUNDARY (v1): a query base's `= expr` cell and the `is:passing/failing` search filter
// stay own-node — their rows come from a SEARCH, not a subtree, so inheriting the matched
// point's OUTLINE ancestors would be a surprising mental model, not the character-sheet one.
function resolveNodeScope(node, ancestors, docVars = {}) {
  const out = Object.assign(Object.create(null), docVars);
  // apply ancestors farthest → nearest so a nearer ancestor overwrites a farther one
  for (let i = (ancestors?.length || 0) - 1; i >= 0; i--) Object.assign(out, nodePropVars(ancestors[i]));
  Object.assign(out, nodePropVars(node)); // own props win last
  // Carry the DISTRIBUTION lane across (#1353). #952 attaches it with `enumerable: false`
  // (attachVarDists), and Object.assign copies only enumerable own properties, so without this a
  // conditional could not resolve chanceover/percentile while a
  // check could: evalCheck expands BEFORE it narrows, the conditional (#1356) expands after. Losing
  const dists = varDistsOf(docVars);
  if (dists) attachVarDists(out, dists);
  return out;
}

// Points whose check is being evaluated right now. A check that queries checks (count("is:failing",
// document), here("is:passing")) reaches its own host again; without this it would recurse to a RangeError.
// A check being evaluated answers null to that query, as a point with no check does: it is neither
// passing nor failing yet, so it never counts itself. Answering 'error' would count it as failing, and
// `count("is:failing", document) == 0` could never pass.
const _evalCheckActive = new Set();
// Per-pass verdict memo: a chain of N checks each counting the failing checks below it would re-evaluate the
// checks under it at every level, 2^N evaluations. Lives for ONE outermost evalCheck call (cleared when
// the stack empties), so no edit can ever read a stale verdict. Keyed on node + vars + ancestors, since
// callers pass different scopes. A verdict is stored only when nothing in its evaluation hit the guard
// for a point OTHER than the one asking (a cycle between two checks): that answer depends on which
// checks happen to be active, so it is recomputed. A point reaching itself is always
// active when it asks, so that null is the same in every context and does not block the memo.
const _evalCheckStack = [], _evalCheckMemo = new Map();
let _evalCheckCycles = 0;

// Evaluate a point's `check` constraint → 'pass' | 'fail' | 'error' | null.
//   null  → the point has no check.
//   pass  → the assertion evaluated to a truthy number (1).
//   fail  → it evaluated to 0.
//   error → malformed / unresolvable (evalMath null — a missing/non-numeric ref).
// Scope = { ...vars (doc variables), ...own numeric props } — own props win over
// doc vars; evalMath's own constants (`today`) still win over both. Child aggregation
// (sum/avg/count(prop)) is substituted first via expandAggExpr (B1). Pure; no DOM —
// reuses the exact math + aggregation machinery as a math pill.
function evalCheck(node, vars = {}, ancestors = []) {
  const raw = checkExprOf(node);
  if (!raw) return null;
  if (_evalCheckActive.has(node)) {                 // re-entered: its verdict depends on itself
    if (_evalCheckStack[_evalCheckStack.length - 1] !== node) _evalCheckCycles++;   // another check's cycle
    return null;                                    // not counted: neither passing nor failing yet
  }
  const hit = _evalCheckMemo.get(node);
  if (hit && hit.vars === vars && hit.ancestors.length === ancestors.length && hit.ancestors.every((a, i) => a === ancestors[i])) return hit.v;
  _evalCheckActive.add(node); _evalCheckStack.push(node);
  const cycles = _evalCheckCycles;
  let v;
  try { return (v = evalCheckOnce(node, raw, vars, ancestors)); }
  finally {
    _evalCheckActive.delete(node); _evalCheckStack.pop();
    if (!_evalCheckStack.length) { _evalCheckMemo.clear(); _evalCheckCycles = 0; }
    else if (v !== undefined && _evalCheckCycles === cycles) _evalCheckMemo.set(node, { vars, ancestors, v });
  }
}
function evalCheckOnce(node, raw, vars, ancestors) {
  // A check is a TRUE/FALSE assertion, so it MUST contain a comparison. A bare
  // numeric expression (5+5, sqrt(16), a lone property name) is not a test —
  // reporting 'pass' just because the number is truthy is a silent wrong-success
  // (P4). Require one of > >= < <= == != ; otherwise it's an authoring error.
  if (!/(?:[<>]=?|[=!]=)/.test(raw)) return 'error';
  if (aggHasSkippedValues(node, raw)) return 'error'; // #809: a skipped non-numeric child value must never yield a silent pass
  // #887: a sum/avg rollup that matched ZERO qualifying values must not vacuously pass. `sum(cost) <= budget`
  // with the cost line items nested one level too deep sums to 0, and `0 <= budget` reads as a confident green
  // ✓ on a blown budget (a guardrail that passes because it found nothing to check). Reuse the same
  // firstEmptyRollup guard the math pill uses, deliberately WITHOUT { extrema: true }: min/max keep their
  // vacuously-true ±∞ empty case here (#1171 widened only the display cue, not check semantics), count
  // keeps 0 as its honest answer, and query reducers stay silent (SR-8).
  if (firstEmptyRollup(raw, node)) return 'error';
  const expanded = expandAggExpr(raw, node, vars);   // vars: base.col column totals work in checks too
  // #461: own props → nearest ancestor → … → doc vars (resolveNodeScope). Callers that
  // pass no `ancestors` keep the own-node-only behavior (#460) unchanged.
  const scope = resolveNodeScope(node, ancestors, vars);
  const res = evalMath(expanded, scope);
  if (res === null) return 'error';
  return res ? 'pass' : 'fail';
}
