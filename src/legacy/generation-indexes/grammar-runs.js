
// Resolve one {...} body. Content-sniffed: a conditional `cond: a|b` (a comparison
// before a top-level `:`) → THEN/ELSE branch; top-level `|` → alternation; leading
// `=` → expression; dice pattern → roll; a bare identifier → a named rule (grammar
// rule or named roll table) if one exists, otherwise a document variable's value,
// otherwise an undefined-name marker.
function resolveBrace(body, ctx) {
  body = body.trim();
  if (body === '') return '';
  const hit = braceClaim('resolve', body, ctx);
  return hit ? hit.answer : body;   // prose nested in a rule reads as its own text
}

// Expand a named rule, guarding against cycles (↻) and runaway depth (…). A rule
// value is either a weighted-alternation array (grammar rule / named table) or a
// typed descriptor — currently {kind:'markov', …}, which runs a stateful walk
// and joins the path. Each visited state is itself expanded so a chain can emit
// composable text.
function expandRule(name, ctx) {
  const rule = ctx.rules[name];
  if (!rule) return `{${name}?}`;
  if (ctx.stack.includes(name)) return '↻';
  if (ctx.depth > 200) return '…';
  ctx.stack.push(name); ctx.depth++;
  let out;
  if (Array.isArray(rule)) {
    out = expandTemplate(pickWeightedAlt(rule, ctx.vars).template, ctx);
  } else if (rule.kind === 'markov') {
    out = walkMarkov(rule.parsed, rule.start, rule.steps).map(s => expandTemplate(s, ctx)).join(' → ');
  } else {
    out = '';
  }
  ctx.stack.pop(); ctx.depth--;
  return out;
}

// ─── input-dependency snapshot (#827 item 5) ─────────────────────────────────
// A grammar pill freezes its expansion by design (a document must not rewrite
// itself), but a frozen conditional ({r == 20: crit | miss}) reads variables —
// and when a referenced variable is later re-rolled, the pill keeps showing a
// branch its inputs no longer support. The fix is DISPLAY-LAYER only: record, at
// roll time, WHICH variables the taken expansion path actually consulted and the
// value each had, then compare that snapshot against the live map at render and
// whisper "Inputs changed" when they differ. Freeze semantics, click behavior,
// and export output are untouched.
//
// recordVarReads wraps the resolved vars map handed to an expansion in a Proxy
// that notes every consulted name into `deps` — {name: value} for a hit,
// {name: null} for a miss (a `{name?}` marker still DEPENDS on the name being
// undefined; declaring it later is an input change — deliberate). Every read
// site funnels through the map object itself — resolveBrace's hasOwnProperty +
// [name], evalMath's `name in vars` + vars[name], strCondVerdict, parseDice
// variable modifiers, pickWeightedAlt's {= expr} weights, resolveDottedVar — so
// the traps see the true dependency set with zero per-site instrumentation, and
// only the TAKEN path records (dice/randomness in the output never enter deps:
// the snapshot is about input VALUES, not whether a re-roll would differ).
// Resolved-map values are finite numbers or strings (resolveVarDefs), so `deps`
// is JSON-safe and rides the _grammar OPML attribute with the rest of the
// record. Rule names never reach the vars map (rules are checked first), so
// rule edits are deliberately out of scope for v1. Pure; Node-testable.
function recordVarReads(vars, deps) {
  const note = k => {
    if (typeof k !== 'string') return false;
    // #952: the distribution lane is not a variable read. Its key can never be a variable name
    // (VAR_NAME_RE has no '#'), and recording it would both pollute the dep set and make
    // depsChanged compare a record object on every re-roll check.
    if (k === VAR_DISTS_KEY) return Object.prototype.hasOwnProperty.call(vars, k);
    const has = Object.prototype.hasOwnProperty.call(vars, k);
    deps[k] = has ? vars[k] : null;
    return has;
  };
  return new Proxy(vars, {
    get: (t, k) => { note(k); return t[k]; },
    has: (t, k) => typeof k === 'string' ? note(k) : k in t,
    getOwnPropertyDescriptor: (t, k) => { note(k); return Object.getOwnPropertyDescriptor(t, k); },
  });
}

// Has any recorded input changed since the freeze? `deps` is the roll-time
// snapshot ({name: value|null}); `vars` is the live resolved map the NEXT
// re-roll would use (rerollGrammar → runGrammar → collectVars()), so the
// comparison target and the re-roll input are the same map by construction.
// A null snapshot entry means "was undefined at roll time" and changes by the
// name becoming defined. Values compare strictly — a number/string type flip is
// a real change (resolveVarDefs types follow the value). Records with no deps
// (pre-feature docs, purely random pills) never whisper. Pure; never throws on
// malformed deps (hostile OPML degrades to a harmless whisper, cleared by the
// next click).
function depsChanged(deps, vars) {
  if (!deps || typeof deps !== 'object' || !vars) return false;
  for (const name of Object.keys(deps)) {
    const then = deps[name];
    const has = Object.prototype.hasOwnProperty.call(vars, name);
    if (then === null) { if (has) return true; continue; }
    if (!has || vars[name] !== then) return true;
  }
  return false;
}

// Run a grammar definition, merged with document-wide rules. Local rules win.
// Returns the expanded string, or null if the definition is malformed / origin
// rule is missing. When `depsOut` (a plain object) is given, the vars map is
// wrapped in recordVarReads so the caller receives the expansion's input
// snapshot (#827 item 5) — omitted by previews, so recording
// costs nothing outside the freeze paths.
function runGrammar(def, origin, docRules = null, vars = null, depsOut = null) {
  const parsed = parseRules(def);
  if (!parsed) return null;
  const rules = Object.assign(Object.create(null), docRules || collectRules(), parsed.rules);  // null-proto merge: don't reintroduce Object.prototype keys
  const start = (origin && origin.toLowerCase()) || parsed.order[0];
  if (!rules[start]) return null;
  const baseVars = vars || collectVars();
  return expandRule(start, { rules, vars: depsOut ? recordVarReads(baseVars, depsOut) : baseVars, depth: 0, stack: [] });
}

// Expand a random-pick variable's source ONCE against the document namespace.
// The source is either a brace body — alternation (`dragon|wyrm 2|drake`), dice
// (`2d6`), or a bare rule/table/chain/variable name (`color`) — or a template
// with embedded braces (`{color} {beast}`). Runs only at declaration and on
// explicit re-roll; the result is frozen on the var record (see collectVars).
// Pure when rules+vars are passed; the no-arg form reads the live document.
// Returns the expanded string, or null for an empty source.
function rollPickSource(source, rules = collectRules(), vars = collectVars()) {
  source = (source || '').trim();
  if (!source) return null;
  // A glue-template VALUE arrives fully brace-wrapped ({hero := {{Ael|Bor}{ric|wyn}}}
  // stores `{{Ael|Bor}{ric|wyn}}`). expandTemplate would see the whole thing as ONE outer group and
  // hand resolveBrace a template-shaped body it can't expand, freezing the RAW grammar. Strip one
  // fully-enclosing wrapper when its inner is itself a template (contains `{…}`), so the inner glue
  // expands. A `{2d6}` / `{a|b}` / `{color}` inner has no brace and is left untouched.
  if (source[0] === '{' && matchBrace(source, 0) === source.length - 1) {
    const inner = source.slice(1, -1);
    if (inner.includes('{')) source = inner.trim();
  }
  const ctx = { rules, vars, depth: 0, stack: [] };
  // Top-level alternation and brace-free sources are brace *bodies* (resolveBrace
  // sniffs alternation / dice / bare names / a "quoted" literal); a brace-bearing
  // non-alternation is a template whose embedded {…} expand in place. A fully-quoted
  // source is a body too (the literal-string escape) even when it embeds {…} — so
  // resolveBrace's quote-strip handles `"say {hello}"` instead of leaving the quotes.
  const q = source[0], quoted = (q === '"' || q === "'") && source[source.length - 1] === q && source.length >= 2;
  // G1: dice inside arithmetic a dice pill cannot read ({c := (a+1d6)*2}) rolls through the
  // dice-in-math freeze path, so the var captures a number instead of its own formula text.
  if (!quoted && !source.includes('{') && mathHasDice(source) && !parseDice(source, vars)) {
    const v = diceMathRoll(source, vars);
    if (v !== null) return String(v);   // the raw total, like the dice arm of resolveBrace
  }
  const isBody = quoted || splitTopLevel(source, '|').length > 1 || !source.includes('{');
  return isBody ? resolveBrace(source, ctx) : expandTemplate(source, ctx);
}

// #1243: roll a pick var's source into its stored shape. A contest source ("A vs B") rolls both
// sides and freezes the MARGIN as `rolled` (so it feeds evalMath through the var channel like any
// captured die), plus a `versus` record for the two-sided display. Any other source rolls through
// rollPickSource unchanged. Returns { rolled, versus? } or null when the source cannot roll.
function rollPickRecord(source, rules = collectRules(), vars = collectVars()) {
  const vs = parseVersus(source);
  if (vs) {
    const r = rollVersus(vs.left, vs.right, vars);
    if (!r) return null;
    return { rolled: String(r.margin), versus: {
      left: r.left, right: r.right, leftTotal: r.leftTotal, rightTotal: r.rightTotal,
      margin: r.margin, leftKind: r.leftKind, rightKind: r.rightKind, mismatch: r.mismatch,
      leftFixed: r.leftFixed, rightFixed: r.rightFixed,   // #1243: which side is a fixed target (a DC / a variable), for the "beat by / short by" read
    } };
  }
  // G5: a plain dice source keeps its faces as well as its total, so face(c, n) can read one die.
  // The same roll rollPickSource's dice arm would make, so nothing else about the value changes.
  const src = String(source || '').trim();
  if (diceShaped(src)) {
    const terms = parseDice(src, vars);
    if (terms) { const r = rollParsed(terms); return { rolled: String(r.total), faces: diceFaces(r) }; }
  }
  const rolled = rollPickSource(source, rules, vars);
  return rolled === null ? null : { rolled: String(rolled) };
}
