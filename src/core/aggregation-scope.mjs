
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
export { resolveScopeDepth, collectScoped };
