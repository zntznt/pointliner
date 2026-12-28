
// ── a roll inside math: {= 1d6 + 2} ────────────────────────────────────────────
// evalMath speaks only numbers, so a dice term is invisible to it. FREEZE the roll (engine-1 feeds
// engine-2): substitute each dice term with its rolled total, leaving props/vars/rollups symbolic so
// they stay LIVE. The frozen expression is stored on the math record, so a re-render never re-rolls
// (a math pill recomputes every paint) — only a click re-rolls, exactly like a dice pill. Owner
// decision: a math pill that contains a roll behaves like a dice pill (freeze + click to re-roll);
// {= sum(cost)} with no roll stays live. Deep pass, the two-engine seam.
// A dice term (1d6, d20, 2d6!, 4d6kh3), anchored so a variable named d6 or a word ...d6 is not eaten.
const MATH_DICE_RE = new RegExp('(?<![\\w.])' + DICE_TERM_SRC);   // #1831: parseDice's own term, so {= 3d6>4} counts successes as {3d6>4} does
function mathHasDice(expr) { return new RegExp(MATH_DICE_RE.source, 'i').test(String(expr == null ? '' : expr)); }
// One roll of a single dice term → its total, or null if it doesn't parse.
function rollDiceTerm(term) {
  const parsed = parseDice(term, collectVars());
  return parsed ? rollParsed(parsed).total : null;
}
// Substitute every dice term with its parenthesized rolled total; non-dice text (props, vars, sum(),
// operators) is untouched, so {= 1d6 + STR} freezes only the die and STR stays live. Pure-ish (rolls
// via the session RNG, seedable in tests).
function freezeDiceInExpr(expr) {
  return String(expr == null ? '' : expr).replace(new RegExp(MATH_DICE_RE.source, 'gi'), (m) => {
    const total = rollDiceTerm(m);
    return total === null ? m : '(' + total + ')';
  });
}
// Freeze the dice in `expr` and evaluate it: a number, or null when it does not compute.
function diceMathRoll(expr, vars) {
  const v = evalMath(expandAggExpr(freezeDiceInExpr(expr), null), vars);
  return v !== null && Number.isFinite(v) ? v : null;
}
// #1790: a {= …} nested in a template evaluates the way the top-level pill does: rollups against the
// host point, then (only when that fails) the dice frozen, in makeMathResult's order so simulate(N, 2d6, …)
// keeps its dice argument. Returns the pill's display text, or null when it does not compute.
function evalMathLikePill(expr, node, vars) {
  let v = evalMath(expandAggExpr(expr, node, vars), vars);
  if (v === null && mathHasDice(expr)) v = evalMath(expandAggExpr(freezeDiceInExpr(expr), node, vars), vars);
  return v === null ? null : formatMathDisplay(v, expr);
}
function makeMathResult(expr, scope = null) {
  // A dice-bearing math expr that evalMath cannot parse ({= 1d6+2}) is a GENERATIVE math pill: freeze
  // the roll, store the frozen expression, evaluate that. Built only when the NORMAL parse below fails
  // (so simulate(N, 2d6, …), whose dice is a resolved function argument, stays a normal pill). Promotes
  // iff the frozen form evaluates or carries a render-recomputable aggregate — lockstep with classify.
  const genPill = () => {
    if (!mathHasDice(expr)) return null;
    const rolled = freezeDiceInExpr(expr);
    const gv = evalMath(expandAggExpr(rolled, null), scope || collectVars());
    if (gv !== null) return { key: mathKey(), expr, gen: true, rolled, result: formatMathDisplay(gv, expr), fmt: undefined };
    if (/\b(?:sum|avg|count|min|max|words)\s*\(/i.test(expr)) return { key: mathKey(), expr, gen: true, rolled, result: '#ERR', fmt: undefined };
    return null;
  };
  // expandAggExpr keeps {= sum(prop)} valid at creation (no render node → empty
  // children → 0); renderMathPill recomputes against the real children on render.
  // `scope` is the variable map to VALIDATE against at creation. Default = doc vars, but the
  // promotion path passes the node's inherited scope (own + ancestor props, #460/#461) so a
  // {= STR + 2} pill on a point that only sees STR through a prop / an ancestor still promotes
  // instead of staying raw text — parity with how renderMathPill will evaluate it.
  const v = evalMath(expandAggExpr(expr, null), scope || collectVars());
  if (v === null) {
    const gen = genPill();
    if (gen) return gen;
    // #889: a deterministic conversion error (cross-dimension convert) still creates the pill so it
    // renders a loud #ERR on every path (renderMathPill recomputes and surfaces #ERR with its reason);
    // a plain parse failure (prose like {= not math}) returns null and stays literal. Lockstep with
    // classifyBraceBody's {= } arm via the shared mathPrepassErrs.
    if (mathPrepassErrs(expr)) return { key: mathKey(), expr, result: '#ERR', fmt: undefined };
    // #1319: a COMPOSED rollup ({= round(100*sum(a)/sum(b))}) evaluates to NaN → null HERE (no render node,
    // so its aggregates are empty → 0, and dividing by that 0 sum poisons the whole expression) yet computes
    // fine against the live node in renderMathPill. Create the pill so render recomputes it against the
    // real children (or surfaces a loud #ERR). Lockstep with classifyBraceBody's {= } arm.
    if (/\b(?:sum|avg|count|min|max|words)\s*\(/i.test(expr)) return { key: mathKey(), expr, result: '#ERR', fmt: undefined };
    return null;
  }
  return { key: mathKey(), expr, result: formatMathDisplay(v, expr), fmt: isMoonExpr(expr) ? 'moon' : isDateExpr(expr) ? 'date' : undefined };
}
