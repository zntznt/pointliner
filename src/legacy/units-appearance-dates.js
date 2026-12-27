

// ═════════════ DOMAIN: Units, lint, appearance, dates & journal ═════════════
// ── units: a declarable conversion table (SR-6 / #875) ────────────────────────
// The calendars/sequences substrate pattern applied to "what is a quantity": a built-in
// ratio table + the doc's own declared units, converted by one evalMath-family primitive
// `convert(x, from, to)`. Multiplicative units only — temperature stays on the affine
// c2f/f2c FNs (an OFFSET conversion a ratio table can't express). No unit-suffix literals
// (`3mi`): that is a new sigil, out by P5; the function form is the in-bounds generalization.
// Each entry: { dim, ratio } to that dimension's base (ratio 1). Names lowercased; the
// value stays a NUMBER end-to-end (convert composes with all math/rollups). Pure.
const BUILTIN_UNITS = {
  // length (base: meter) — factors exact
  m:{dim:'length',ratio:1}, meter:{dim:'length',ratio:1}, meters:{dim:'length',ratio:1},
  km:{dim:'length',ratio:1000}, cm:{dim:'length',ratio:0.01}, mm:{dim:'length',ratio:0.001},
  mi:{dim:'length',ratio:1609.344}, mile:{dim:'length',ratio:1609.344}, miles:{dim:'length',ratio:1609.344},
  yd:{dim:'length',ratio:0.9144}, yard:{dim:'length',ratio:0.9144}, yards:{dim:'length',ratio:0.9144},
  ft:{dim:'length',ratio:0.3048}, foot:{dim:'length',ratio:0.3048}, feet:{dim:'length',ratio:0.3048},
  in:{dim:'length',ratio:0.0254}, inch:{dim:'length',ratio:0.0254}, inches:{dim:'length',ratio:0.0254},
  // area (base: square meter), #1656: acreage, floor plans and plots are everyday quantities
  m2:{dim:'area',ratio:1}, sqm:{dim:'area',ratio:1}, km2:{dim:'area',ratio:1e6}, cm2:{dim:'area',ratio:1e-4},
  ha:{dim:'area',ratio:1e4}, hectare:{dim:'area',ratio:1e4}, hectares:{dim:'area',ratio:1e4},
  ft2:{dim:'area',ratio:0.09290304}, sqft:{dim:'area',ratio:0.09290304}, in2:{dim:'area',ratio:0.00064516},
  yd2:{dim:'area',ratio:0.83612736}, mi2:{dim:'area',ratio:2589988.110336},
  acre:{dim:'area',ratio:4046.8564224}, acres:{dim:'area',ratio:4046.8564224},
  // mass (base: kilogram)
  kg:{dim:'mass',ratio:1}, g:{dim:'mass',ratio:0.001}, mg:{dim:'mass',ratio:1e-6},
  lb:{dim:'mass',ratio:0.45359237}, lbs:{dim:'mass',ratio:0.45359237}, pound:{dim:'mass',ratio:0.45359237}, pounds:{dim:'mass',ratio:0.45359237},
  oz:{dim:'mass',ratio:0.028349523125}, stone:{dim:'mass',ratio:6.35029318},
  // volume (base: liter, US)
  l:{dim:'volume',ratio:1}, liter:{dim:'volume',ratio:1}, liters:{dim:'volume',ratio:1},
  ml:{dim:'volume',ratio:0.001}, gal:{dim:'volume',ratio:3.785411784}, gallon:{dim:'volume',ratio:3.785411784}, gallons:{dim:'volume',ratio:3.785411784},
  qt:{dim:'volume',ratio:0.946352946}, pt:{dim:'volume',ratio:0.473176473}, cup:{dim:'volume',ratio:0.2365882365}, cups:{dim:'volume',ratio:0.2365882365},
  // time (base: second) — only fixed-length units; month/year vary, so excluded
  s:{dim:'time',ratio:1}, sec:{dim:'time',ratio:1}, second:{dim:'time',ratio:1}, seconds:{dim:'time',ratio:1},
  min:{dim:'time',ratio:60}, minute:{dim:'time',ratio:60}, minutes:{dim:'time',ratio:60},
  hr:{dim:'time',ratio:3600}, hour:{dim:'time',ratio:3600}, hours:{dim:'time',ratio:3600},
  day:{dim:'time',ratio:86400}, days:{dim:'time',ratio:86400}, week:{dim:'time',ratio:604800}, weeks:{dim:'time',ratio:604800},
};
// Parse the units-declaration text into a resolved table (the dialog's core). Each non-empty
// line is one of:  "name" → a NEW base unit (ratio 1, its own new dimension named after it);
// "name = N ref" → 1 name = N of ref, so ratio = N·ratio[ref] and dim = dim[ref] (ref must
// already resolve — a built-in or an earlier line, so leagues extend built-in length, gp/sp/cp
// chain from a bare base). Case-insensitive; `#` comments and blanks skipped; a malformed line
// is skipped with a warning (P4), never a throw. Pure (builtins injected). Returns
// { value: {name:{dim,ratio}}, warnings:[…] }.
function parseUnitDecls(text, builtins = BUILTIN_UNITS) {
  const table = Object.create(null), warnings = [];
  const look = n => table[n] || builtins[n] || null;
  for (const raw of String(text || '').split('\n')) {
    const line = raw.trim();
    if (!line || line[0] === '#') continue;
    const m = line.match(/^([A-Za-z][\w]*)\s*(?:=\s*(.+))?$/);
    if (!m) { warnings.push('Skipped (not a unit line): ' + line); continue; }
    const name = m[1].toLowerCase();
    if (m[2] === undefined) { table[name] = { dim: name, ratio: 1 }; continue; }  // bare → new base
    const rhs = m[2].trim().match(/^(-?\d+(?:\.\d+)?(?:e[+-]?\d+)?)\s+([A-Za-z][\w]*)$/i);
    if (!rhs) { warnings.push('"' + line + '": use "name = number unit", like "gp = 10 sp"'); continue; }
    const n = parseFloat(rhs[1]), ref = look(rhs[2].toLowerCase());
    if (!(n > 0)) { warnings.push('"' + line + '": the multiple must be a positive number'); continue; }
    if (!ref) { warnings.push('"' + line + '": unknown unit "' + rhs[2] + '" (define it above, or use a built-in)'); continue; }
    const ratio = n * ref.ratio;
    if (!(Number.isFinite(ratio) && ratio > 0)) { warnings.push('"' + line + '": the multiple is too large or too small to convert with'); continue; }
    table[name] = { dim: ref.dim, ratio };
  }
  return { value: table, warnings };
}
// The doc's live table: built-ins + declared units (a doc name wins on a tie — the packVars
// precedent). normalizeUnits re-validates a loaded/tampered root.units so a hostile <_units>
// can never inject a NaN/negative ratio.
function unitTable(rootNode = (typeof root !== 'undefined' ? root : null)) {
  const u = rootNode && rootNode.units;
  return (u && typeof u === 'object') ? { ...BUILTIN_UNITS, ...u } : { ...BUILTIN_UNITS };
}
function normalizeUnits(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const out = {};
  for (const k of Object.keys(raw)) {
    const e = raw[k];
    if (e && typeof e === 'object' && typeof e.dim === 'string' && Number.isFinite(e.ratio) && e.ratio > 0)
      out[String(k).toLowerCase()] = { dim: e.dim, ratio: e.ratio };
  }
  return Object.keys(out).length ? out : null;
}
// The built-in base unit of each built-in dimension (the ratio-1 anchor), so unitsToText can
// name a reconstructed derived unit against the right base. Custom dimensions carry their own
// ratio-1 base in root.units.
const UNIT_DIM_BASE = { length: 'm', area: 'm2', mass: 'kg', volume: 'l', time: 's' };
// Reconstruct editable declaration text from a resolved table (the dialog's round-trip, the
// calendarToText precedent — canonical, not byte-identical: a chain gp=10 sp reads back as
// gp = 100 cp, mathematically identical). A ratio-1 unit in a NEW dimension is a bare base
// line; everything else is "name = ratio base". Insertion order (bases first) is preserved.
function unitsToText(units) {
  if (!units || typeof units !== 'object') return '';
  const customBase = {};
  for (const [name, e] of Object.entries(units)) if (e.ratio === 1 && !customBase[e.dim]) customBase[e.dim] = name;
  const lines = [];
  for (const [name, e] of Object.entries(units)) {
    const base = UNIT_DIM_BASE[e.dim] || customBase[e.dim];
    if (e.ratio === 1 && !UNIT_DIM_BASE[e.dim] && customBase[e.dim] === name) lines.push(name);   // a new base
    else if (base && base !== name) lines.push(name + ' = ' + e.ratio + ' ' + base);
    else lines.push(name);
  }
  return lines.join('\n');
}
// WHICH of convert()'s two failures happened (#1500). convertUnits collapses them into one null,
// and by the time the message is chosen the call itself is gone (replaceConvert has substituted a
// sentinel), so only this can tell an unknown unit (`convert(10, blorp, kg)`) from a dimension
// mismatch (a length and a mass). Returns null when the units are fine
// (the failure was the VALUE argument, which is not this function's business). Pure.
function convertFailKind(from, to, table) {
  const t = table || {};
  const fn = String(from ?? '').trim().toLowerCase(), tn = String(to ?? '').trim().toLowerCase();
  if (!t[fn]) return { why: 'unit', unit: fn };
  if (!t[tn]) return { why: 'unit', unit: tn };   // the FIRST unknown one is the one to name
  return t[fn].dim === t[tn].dim ? null : { why: 'dim' };
}
// #1500: the sentinel replaceConvert leaves for an unknown unit. It keeps the `#ERR` prefix, so
// every `includes('#ERR')` test in the engine still fires, and carries the offending name so the
// message can say it. The name is fenced to the shape parseUnitDecls accepts, so nothing else a
// user typed can ride into a label; an unfenced one degrades to the bare marker.
function convertUnitErrToken(unit) {
  const u = String(unit || '');
  return /^[A-Za-z][\w]*$/.test(u) ? '#ERR_UNIT_' + u : '#ERR_UNIT';
}
// Same-dimension multiplicative convert; null on unknown unit / dimension mismatch / non-number.
function convertUnits(value, from, to, table) {
  const a = table[String(from).trim().toLowerCase()], b = table[String(to).trim().toLowerCase()];
  if (!a || !b || a.dim !== b.dim || !Number.isFinite(value)) return null;
  return value * a.ratio / b.ratio;
}
// Split on TOP-LEVEL commas only (commas inside nested parens stay). Pure helper for convert().
function splitArgsTopLevel(s) {
  const parts = []; let depth = 0, cur = '';
  for (const ch of String(s)) {
    if (ch === '(') { depth++; cur += ch; }
    else if (ch === ')') { depth--; cur += ch; }
    else if (ch === ',' && depth === 0) { parts.push(cur); cur = ''; }
    else cur += ch;
  }
  parts.push(cur); return parts;
}
// Replace every convert(valueExpr, from, to) with its numeric result (innermost-first, so
// convert(convert(…),…) composes), evaluating the value arg via evalFn (injected → testable).
// A bad convert becomes #ERR so evalMath surfaces the failure (P4). Pure.
function replaceConvert(str, evalFn, table) {
  let s = String(str), guard = 0;
  while (guard++ < 64) {
    const start = s.search(/\bconvert\s*\(/i);
    if (start < 0) break;
    const open = s.indexOf('(', start);
    let depth = 0, close = -1;
    for (let i = open; i < s.length; i++) {
      if (s[i] === '(') depth++;
      else if (s[i] === ')') { if (--depth === 0) { close = i; break; } }
    }
    if (close < 0) break;   // unbalanced → leave the rest untouched
    const inner = s.slice(open + 1, close);
    if (/\bconvert\s*\(/i.test(inner)) {   // nested convert in the value arg → resolve it first
      s = s.slice(0, open + 1) + replaceConvert(inner, evalFn, table) + s.slice(close);
      continue;
    }
    // #1500: convert() fails in four ways and reported the fourth for all of them. The marker says
    // which, while the call is still in hand -- once it is substituted the information is gone, and
    // that is exactly why every failure used to borrow the dimension-mismatch sentence. Each marker
    // keeps the `#ERR` prefix, so every `includes('#ERR')` test in the engine still fires.
    const parts = splitArgsTopLevel(inner);
    let repl = '#ERR';                                   // the true cross-dimension mismatch
    if (parts.length !== 3) repl = '#ERR_CONVARGS';      // not three parts
    else {
      const v = evalFn(parts[0].trim());
      if (!(typeof v === 'number' && Number.isFinite(v))) repl = '#ERR_CONVAMT';   // the amount is not a number
      else {
        const r = convertUnits(v, parts[1], parts[2], table);
        if (r !== null) repl = '(' + r + ')';
        else {
          const k = convertFailKind(parts[1], parts[2], table);
          if (k && k.why === 'unit') repl = convertUnitErrToken(k.unit);
        }
      }
    }
    s = s.slice(0, start) + repl + s.slice(close + 1);
  }
  return s;
}

// #1195: extract the search query embedded in a check's count("q") or sum|avg|min|max("q", prop),
// so a FAILING check can reveal the points that query flags (a prose/structural check "points at
// words"). Mirrors the SAME two patterns expandAggExpr substitutes to a number (kept in sync by a
// source test), but NON-global so it reads only the first match without touching a shared lastIndex.
// Returns { query, scope:'subtree'|'document'|'folder', fn } for the earliest embedded query in source
// order, or null for a pure-numeric check (no quoted query arg). Pure / DOM-free (returns null on no
// match, never throws). An empty query ("") is returned as-is; the caller guards it (nothing to reveal).
function checkQuery(expr) {
  if (!expr) return null;
  const s = foldAggCase(expr);
  const cm = /\bcount\s*\(\s*"([^"]*)"\s*(?:,\s*(folder|document|doc)\s*)?\)/.exec(s);
  const rm = /\b(sum|avg|min|max)\s*\(\s*"([^"]*)"\s*,\s*[A-Za-z_]\w*\s*(?:,\s*(folder|document|doc)\s*)?\)/.exec(s);
  const normScope = w => w === 'folder' ? 'folder' : (w === 'document' || w === 'doc') ? 'document' : 'subtree';
  if (cm && (!rm || cm.index <= rm.index)) return { query: cm[1], scope: normScope(cm[2]), fn: 'count' };
  if (rm) return { query: rm[2], scope: normScope(rm[3]), fn: rm[1] };
  return null;
}

function expandAggExpr(expr, node, vars = null) {
  if (!expr) return expr;
  let e = foldAggCase(expr);
  // Lazy vars: only resolved when a dotted (variable-base column) prop is actually seen,
  // so the common bare-prop path pays nothing. Callers with a positional map pass it in.
  const varsMap = () => (vars ??= collectVars());
  // A dotted prop = a variable-base COLUMN total (base.col, NAMED bases only — an
  // unprefixed base's columns would be ambiguous with the child-prop rollups). Exactly 2
  // segments and no scope arg; anything else stays literal → visible #ERR.
  const dottedArm = (m, fn, prop, scope) => {
    const segs = prop.split('.');
    if (segs.length !== 2 || scope !== undefined) return m;
    const v = aggregateVarBaseColumn(fn, segs[0].toLowerCase(), segs[1].toLowerCase(), varsMap());
    return v === null ? m : '(' + v + ')';
  };
  // count("query") — the QUERY-count overload (F5-lite): a QUOTED argument counts the
  // points matching a search within the node's subtree, substituted to a number here so
  // evalMath never sees a string (the same translation model as every rollup below).
  // Disambiguation is the quote itself (a bare identifier stays the child-prop count),
  // mirroring the min/max numeric-vs-rollup split. With and()/or() this covers the cheap
  // 80% of the F5 "structural / existence checks" frontier: `count("-has:hp") == 0`
  // asserts every descendant carries hp; `count("is:todo") <= 5` caps a section's open
  // tasks. A node-less caller (dialog validation) counts an empty scope → 0, like the
  // rollups. v1 fence: the argument cannot contain a double quote (no "exact phrase").
  // 4c: an optional trailing `, folder` widens the count to the whole reading set (own doc
  // live, other docs as saved) via the gen-memoized queryReduceFolder. Only the word `folder`
  // matches; any other scope word leaves the call literal → visible #ERR (P4).
  // #914: a `, document` (or `, doc`) widener reaches the WHOLE current document (root), not just the
  // node's subtree — the explicit way a dashboard pill on a leaf searches the doc, without changing
  // the default subtree meaning of every existing reducer. `, folder` still widens to the notebook.
  if (/\bcount\s*\(\s*"/.test(e)) {
    e = e.replace(/\bcount\s*\(\s*"([^"]*)"\s*(?:,\s*(folder|document|doc)\s*)?\)/g,
      (_, q, sc) => '(' + (sc === 'folder' ? queryReduceFolder('count', q, null) : queryReduceMemo('count', q, null, sc ? root : node)) + ')');
  }
  // here("query") — is THIS point one the query would match? #1365. The app knows a great deal about
  // every point (its tags, its state, whether it is done, overdue, owned) and exposed all of it as
  // search predicates, through {query:}/{roll:}/count(), but only about OTHER points. This lets a
  // conditional ask about its own point: `{here("is:done"): ✓ | ☐}`.
  //
  // Shape follows count("query") exactly, and deliberately: the quoted argument is the SAME search
  // language (no second predicate vocabulary to invent or keep in sync), it substitutes to a literal
  // 1/0 here so evalMath's number-only contract is untouched, and being a plain 1/0 it composes with
  // and()/or()/not() — a predicate becomes a first-class proposition. count asks about the points
  // BELOW this one; here asks about this one. A node-less caller (a dialog preview) answers 0, the
  // same empty-scope answer the rollups give.
  //
  // Scope is the host point ALONE, never its subtree — the subtree is what count() is for. Tag
  // inheritance still applies through queryMatchesNode's own ancestor default, so a point inside a
  // #project section answers to #project the way search says it does.
  if (/\bhere\s*\(\s*"/.test(e)) {
    e = e.replace(/\bhere\s*\(\s*"([^"]*)"\s*\)/g, (_, q) => {
      if (!node) return '(0)';
      // No empty-query guard: queryMatchesNode already answers false for an empty term list, and a
      // mutation proved the guard dead. The contract that `here("")` is 0 rather than vacuously true
      // lives in the test instead, so a future change to the matcher fails loudly rather than being
      // absorbed by a line nobody could break.
      return '(' + (queryMatchesNode(parseSearchQuery(q), node, allSequences(root), varsMap(), collectLinks(root)) ? 1 : 0) + ')';
    });
  }
  // sum/avg/min/max("query", prop) — REDUCE a property over a live query set (SR-8 / #877), the
  // generalization of count("query"). The quoted 1st arg is the search, the 2nd a property key, so
  // {= sum("is:task", cost)} totals the cost of every point matching the query within the node's
  // subtree, {= avg("#risk", severity)} averages a tag's severity, {= max("due:overdue", cost)} the
  // priciest overdue item. Substituted to a number here like every rollup. The quoted 1st arg keeps
  // it distinct from the bare child-prop rollup below (which requires an identifier first arg), so
  // there is no ambiguity and no ordering dependency. A node-less caller (validation) reduces an
  // empty scope → the identity, silent like count("query"). v1 fence: the query cannot contain a
  // double quote (matches count("query")).
  // 4c: same optional `, folder` third arg as count("query") — {= sum("has:cost", cost, folder)}
  // reduces across the whole reading set. Any other third word → literal → #ERR.
  if (/\b(?:sum|avg|min|max)\s*\(\s*"/.test(e)) {
    e = e.replace(/\b(sum|avg|min|max)\s*\(\s*"([^"]*)"\s*,\s*([A-Za-z_]\w*)\s*(?:,\s*(folder|document|doc)\s*)?\)/g,
      (m, fn, q, prop, sc) => '(' + (sc === 'folder' ? queryReduceFolder(fn, q, prop) : queryReduceMemo(fn, q, prop, sc ? root : node)) + ')');
  }
  // sum/avg/count are NOT evalMath functions — the rollup is their only meaning — so the
  // 2nd arg can be a keyword scope OR a numeric depth: sum(cost) = direct children (default),
  // sum(cost, subtree) = whole subtree, sum(cost, 2) = two levels. An UNRECOGNIZED scope leaves
  // the call literal so evalMath surfaces #ERR (never a silent wrong depth).
  if (/\b(?:sum|avg|count)\s*\(/.test(e)) {
    e = e.replace(/\b(sum|avg|count)\s*\(\s*([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)\s*(?:,\s*(self|children|subtree|document|doc|\d+)\s*)?\)/g,
      (m, fn, prop, scope) => {
        if (prop.includes('.')) return dottedArm(m, fn, prop, scope);   // base.col column total
        // #1320: `document`/`doc` widens a bare rollup to the WHOLE document (root's subtree), the same
        // widener word the query rollups above already take (count("q", document), sum("q", cost, document)).
        // P1: one scope word, one meaning across both rollup families.
        const sc = scope && String(scope).toLowerCase();
        if (sc === 'document' || sc === 'doc') return '(' + aggregateChildren(root, fn, prop, Infinity) + ')';
        const depth = scope === undefined ? 1 : resolveScopeDepth(scope);
        if (depth === null) return m;   // bad scope → literal → #ERR downstream
        return '(' + aggregateChildren(node, fn, prop, depth) + ')';
      });
  }
  // min/max ALSO exist as evalMath's numeric variadic (min(a, b, …)). So the numeric-floor
  // idiom `max(hp, 10)` must NOT be captured as an aggregation (#448): only a KEYWORD scope
  // (self/children/subtree) marks a rollup here — a numeric 2nd arg stays a variadic arg and
  // falls through to evalMath. `max(cost)` (1 arg) and `max(cost, subtree)` still roll up;
  // `max(hp, 10)` / `min(x, 5)` compute the numeric max/min the user intends.
  if (/\b(?:min|max)\s*\(/.test(e)) {
    e = e.replace(/\b(min|max)\s*\(\s*([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)\s*(?:,\s*(self|children|subtree|document|doc)\s*)?\)/g,
      (m, fn, prop, scope) => {
        if (prop.includes('.')) return dottedArm(m, fn, prop, scope);   // base.col column extremal
        // #1320: `document`/`doc` widens to the whole document, same as the sum/avg/count arm above (P1).
        const sc = scope && String(scope).toLowerCase();
        if (sc === 'document' || sc === 'doc') return '(' + aggregateChildren(root, fn, prop, Infinity) + ')';
        const depth = scope === undefined ? 1 : resolveScopeDepth(scope);
        if (depth === null) return m;
        return '(' + aggregateChildren(node, fn, prop, depth) + ')';
      });
  }
  // words(scope) — a prose word count over a SCOPE of the render node, substituted to a
  // number before evalMath (the same translation model as the property rollups above).
  // The scope is an explicit closed-set keyword: subtree (self + all descendants), self,
  // or children (direct only, parallel to the prop rollups). Reading time falls out of
  // composition — {= words(subtree) / 200} — so there is no separate readtime function.
  // An unknown scope is left literal → evalMath surfaces #ERR (P4), never a silent miscount.
  if (/\bwords\s*\(/.test(e)) {
    // words() shares the depth vocabulary (UXP-159): words(subtree|self|children) plus words(2)
    // for an exact depth. A bad scope stays literal so evalMath surfaces #ERR (P4).
    // #827: per-point notes are excluded by default; `words(scope, notes)` opts them in. The
    // opt-in is an optional second closed-keyword argument, mirroring the sum(prop, scope)
    // two-arg form already in this family — no new delimiter (P5) — and it composes with every
    // scope, including numeric depths, where a parallel keyword set (subtree_notes, …) could not
    // spell words(2, notes). Any other second token fails the match → literal → #ERR (P4).
    e = e.replace(/\bwords\s*\(\s*(self|children|subtree|\d+)\s*(?:,\s*(notes)\s*)?\)/g,
      (_, scope, notes) => '(' + subtreeWords(node, scope, notes !== undefined) + ')');
  }
  // #1101: percentile(name, n) / chanceover(name, t) / chanceunder(name, t) — ask a DECLARED
  // distribution (#952) for a number. "What should I budget to be safe nine times in ten" is
  // percentile(cost, 90); "what are the odds this runs over 500" is chanceover(cost, 500).
  //
  // This does NOT move the distribution-in-math fence. Like every rollup above, the pre-pass
  // substitutes a SCALAR before evalMath parses anything — a percentile is a number, so it
  // composes ({= percentile(cost, 90) * 1.1}) for the same reason sum(prop) always has. A
  // distribution itself still cannot enter evalMath, and {= cost * 3} still fails.
  //
  // The draw comes from varDistDraw, which is seeded, so the answer is stable until the
  // declaration is re-sampled AND it is the same draw the pill shows — asking for the p90 of a
  // number you can see on screen must not silently sample a different one.
  //
  // The second argument may be a literal or a declared variable (chanceover(cost, budget) is the
  // natural question), but not yet an arbitrary expression. Anything unrecognised — a name that
  // is not a distribution, an unresolvable threshold — leaves the call LITERAL so evalMath
  // surfaces #ERR, never a confidently wrong number (P4).
  if (/\b(?:percentile|chanceover|chanceunder)\s*\(/.test(e)) {
    e = e.replace(/\b(percentile|chanceover|chanceunder)\s*\(\s*([A-Za-z_]\w*)\s*,\s*(-?\d+(?:\.\d+)?|[A-Za-z_]\w*)\s*\)/g,
      (m, fn, name, arg) => {
        const vars = varsMap();
        const rec = varDistRec(vars, name);
        if (!rec) return m;                                   // not a distribution → literal → #ERR
        const n = /^[A-Za-z_]/.test(arg) ? evalMath(arg, vars) : Number(arg);
        if (n === null || !Number.isFinite(n)) return m;      // unresolvable threshold → literal → #ERR
        const samples = varDistDraw(rec, EST_N, vars);
        if (!samples) return m;
        const v = fn === 'percentile' ? distQuantile(samples, n / 100)
                : fn === 'chanceover' ? distChanceOver(samples, n)
                :                       distChanceUnder(samples, n);
        return v === null ? m : '(' + v + ')';
      });
  }
  // G5: face(c, n) → die n (counted from 1) of the roll captured in `c` ({c := 2d10}). A scalar
  // substitution like percentile, read from the same lane, so a match is `face(c, 1) == face(c, 2)`.
  // n is a literal or a resolved expression. Not a captured roll, or no such die, leaves the call
  // literal so evalMath surfaces #ERR and mathErrorReason says which (P4).
  if (/\bface\s*\(/i.test(e)) {
    e = e.replace(/\bface\s*\(\s*([A-Za-z_]\w*)\s*,\s*([^,()]+?)\s*\)/gi, (m, name, arg) => {
      const vars = varsMap();
      const v = faceAt(varRollFaces(vars, name), /^\d+$/.test(arg.trim()) ? Number(arg) : evalMath(arg, vars));
      return v === null ? m : '(' + v + ')';
    });
  }
  // #1298: hypergeom(pop, successes, draws, atleast) → the PERCENTAGE odds of drawing at least
  // `atleast` successes WITHOUT replacement. A scalar substitution like percentile, so it composes
  // ({= round(hypergeom(60, 24, 10, 3))}% reads as a sentence). Each arg is a literal or a resolved
  // variable/expression; anything unresolvable leaves the call literal so evalMath surfaces #ERR (P4).
  if (/\bhypergeom\s*\(/.test(e)) {
    e = e.replace(/\bhypergeom\s*\(\s*([^,()]+?)\s*,\s*([^,()]+?)\s*,\s*([^,()]+?)\s*,\s*([^,()]+?)\s*\)/g,
      (m, a, b, c, d) => {
        const vars = varsMap();
        const nums = [a, b, c, d].map(x => /^-?\d+(?:\.\d+)?$/.test(x.trim()) ? Number(x) : evalMath(x, vars));
        if (nums.some(v => v === null || !Number.isFinite(v))) return m;   // unresolvable arg → #ERR
        const v = hypergeomAtLeast(nums[0], nums[1], nums[2], nums[3]);
        return v === null ? m : '(' + v + ')';
      });
  }
  // #1298: simulate(N, diceExpr, <op> threshold) → the PERCENTAGE of N rolls of diceExpr satisfying
  // the comparison. Reuses the generative engine (parseDice/rollParsed via sampleGenerator) the dice
  // pill and the distribution peek already roll with — engine-1 feeding engine-2 as a composable
  // number. Seeded from the call text so the answer is STABLE across renders and decorrelated per
  // call; the session RNG is saved and restored so nothing else is touched. Not a dice expression,
  // an unresolvable N/threshold, or N < 1 → literal → #ERR (P4).
  // ponytail: dice only (the peek covers deck/grammar sims); N capped at SIM_MAX, total dice rolled
  // capped at SIM_WORK_MAX (#ERR above it), and the result memoized in _simMemo per call + terms.
  if (/\bsimulate\s*\(/.test(e)) {
    e = e.replace(/\bsimulate\s*\(\s*([^,()]+?)\s*,\s*([^,()]+?)\s*,\s*(>=|<=|==|!=|>|<|=)\s*([^,()]+?)\s*\)/g,
      (m, nExpr, dice, op, thExpr) => {
        const vars = varsMap();
        const N  = /^\d+$/.test(nExpr.trim()) ? Number(nExpr) : evalMath(nExpr, vars);
        const th = /^-?\d+(?:\.\d+)?$/.test(thExpr.trim()) ? Number(thExpr) : evalMath(thExpr, vars);
        if (N === null || !Number.isFinite(N) || N < 1) return m;
        if (th === null || !Number.isFinite(th)) return m;
        const terms = parseDice(dice, vars);
        if (!terms) return m;                                             // not a dice expression → #ERR
        const trials = Math.min(SIM_MAX, Math.max(1, Math.round(N)));
        if (trials * simDiceCost(terms) > SIM_WORK_MAX) return m;         // too much work for one paint → #ERR
        const seedStr = dice + '|' + op + th + '|' + trials;
        // The result is a pure function of the seed text and the parsed terms (which carry any
        // variable's resolved value), so memoize it: a paint must not re-run the Monte Carlo.
        const key = seedStr + '|' + JSON.stringify(terms);
        let v = _simMemo.get(key);
        if (v === undefined) {
          const saved = _sessionRng;
          _sessionRng = rngFromSeed(hashSeedStr(seedStr));
          let outcomes;
          try { outcomes = sampleGenerator('dice', { expr: dice }, trials, { vars }); }
          finally { _sessionRng = saved; }
          v = simulateChance(outcomes, op, th);
          if (_simMemo.size >= 500) _simMemo.clear();   // bounded: a few hundred distinct calls
          _simMemo.set(key, v);
        }
        return v === null ? m : '(' + v + ')';
      });
  }
  // convert(valueExpr, from, to) — unit conversion over the doc's table (built-ins + declared
  // units), substituted to a number before evalMath (the rollup model, so units stay function-
  // shaped and evalMath stays number-only). The value arg is itself evaluated, so it composes
  // with variables and the rollups substituted above; from/to are bare unit names. #875.
  if (/\bconvert\s*\(/i.test(e)) {
    e = replaceConvert(e, v => evalMath(v, varsMap()), unitTable());
  }
  return e;
}

// #889: did the expandAggExpr pre-pass INTRODUCE a deterministic #ERR into an expression that
// did not already carry the sentinel? That happens when a cross-dimension convert() (a length
// to a mass) has no answer, so replaceConvert substitutes #ERR. This is the signal that a
// {= …} is a REAL calculation that errors — it should promote to a loud #ERR pill on every
// path (the doc-promised behavior), distinct from prose that merely is not math (stays literal).
// The `!raw.includes('#ERR')` guard keeps a body that literally typed the sentinel out of the pill
// path. Pure; classifyBraceBody + makeMathResult call it so classify and promote agree (lockstep).
function mathPrepassErrs(expr) {
  const raw = String(expr || '');
  if (!raw || raw.includes('#ERR')) return false;
  const pre = expandAggExpr(raw, null);
  return typeof pre === 'string' && pre.includes('#ERR');
}

// #557: the prop name of the FIRST rollup in `expr` whose scope matched ZERO values, or null. A
// sum/avg of nothing is 0, pixel-identical to a genuine computed 0, so a pill pointed at the wrong
// subtree (or a typo'd prop) shows a confident wrong number. count() stays excluded in both modes:
// 0 IS its honest answer.
//
// `opts.extrema` (#1171) additionally matches min/max, and exists because the two callers want
// different answers:
//   - DISPLAY (the math pill's cue) opts IN: ±∞ ("Top mark -∞") is visibly odd but tells the
//     reader nothing to DO, while the cue names both causes. Visible is not the
//     same as actionable.
//   - CHECKS keep the default (false), so min/max over an empty scope stay VACUOUSLY TRUE, which is
//     the standard convention and the recorded intent. Widening this for checks would silently turn
//     `max(score) <= 100` from a pass into an error state, which is a semantic change, not a cue.
// Pure; mirrors the parse in expandAggExpr so detection and computation agree on scope/depth.
function firstEmptyRollup(expr, node, opts = {}) {
  const fns = opts.extrema ? 'sum|avg|min|max' : 'sum|avg';
  expr = foldAggCase(expr);
  if (!expr || !new RegExp(`\\b(?:${fns})\\s*\\(`).test(expr)) return null;
  const re = new RegExp(`\\b(?:${fns})\\s*\\(\\s*([A-Za-z_]\\w*)\\s*(?:,\\s*(self|children|subtree|\\d+)\\s*)?\\)`, 'g');
  let m;
  while ((m = re.exec(String(expr)))) {
    const prop = m[1];
    const depth = m[2] === undefined ? 1 : resolveScopeDepth(m[2]);
    if (depth === null) continue;   // a bad scope is an #ERR concern, not an empty-match one
    // #1656: a column whose values are all PRESENT but unreadable is not empty; that is a partial
    // total ("N not counted"), and "No cost below this point" would be false.
    const any = collectScoped(node || {}, depth).some(c => (c.props || []).some(x =>
      (x.key || '').trim().toLowerCase() === prop.toLowerCase() && String(x.val ?? '').trim() !== ''));
    if (!any) return prop;
  }
  return null;
}

// min/max over a QUOTED SEARCH that matched nothing (#1449). expandAggExpr collapses such a reducer
// to the extremal identity (max → -Infinity, min → +Infinity) exactly as the BARE form does, but
// firstEmptyRollup's regex only matches a bare identifier, so this gives `max("due:overdue", cost)`
// the same "nothing matched" cue its sibling `max(cost)` gets instead of a divide-by-zero message:
// ±Infinity is the identity element here, not n/0.
//
// Keyed on the SIGN, which is what makes this safe: an empty max can only be -Infinity and an empty
// min only +Infinity, so a genuine n/0 of the opposite sign is not claimed. Returns the rolled-up
// property so the existing cue can name it, or null. Pure + Node-testable.
function emptyExtremalProp(expr, value) {
  if (value !== Infinity && value !== -Infinity) return null;
  const fn = value === -Infinity ? 'max' : 'min';
  const m = new RegExp('\\b' + fn + '\\s*\\(\\s*"[^"]*"\\s*,\\s*([A-Za-z_]\\w*)\\s*(?:,[^)]*)?\\)').exec(foldAggCase(expr));
  return m ? m[1] : null;
}

// The min/max DEPTH GAP, made actionable rather than closed. `sum(cost, 2)` reaches two levels down;
// `min(cost, 2)` cannot mean that, because `min(a, b)` is evalMath's numeric variadic and that
// spelling is already taken (#448). So min/max accept WORD scopes only, and someone who writes
// min(cost, 2) expecting a depth gets a bare #ERR with nothing to go on: the numeric reading failed
// because `cost` is a child PROPERTY, not a number in scope, and nothing said so.
//
// This detects exactly that state so the error can name the trap and the door. It fires only when
// the numeric reading ALREADY failed and the depth reading is the plausible one (something below
// really does carry the property), so a working `min(hp, 10)` never reaches it.
//
// DELIBERATELY NOT CLOSED by making the numeric argument mean depth when the identifier does not
// resolve. That rule is available and looks free -- it changes only expressions that are errors
// today -- but it makes the meaning depend on what happens to be declared: a working min(cost, 2)
// depth rollup would flip silently to the two-value min the day someone adds `{cost := 7}` to that
// point. A missing capability is better than a formula that changes answer behind you (P1).
// Returns the property name, or null. Pure.
function depthExtremalProp(expr, node, scope = null) {
  const m = /\b(?:min|max)\s*\(\s*([A-Za-z_]\w*)\s*,\s*(\d+)\s*\)/.exec(foldAggCase(expr));
  if (!m) return null;
  if (resolveScopeDepth(m[2]) === null) return null;     // 0 is not a depth; `self` spells that
  const prop = m[1];
  const v = scope ? scope[prop] : undefined;             // the numeric reading computes -> not this trap
  if (typeof v === 'number' && isFinite(v)) return null;
  // Look at the WHOLE subtree, not the depth that was typed: props sitting deeper than the number
  // asked for are the same mistake, and the tip points at `subtree` either way.
  return collectScoped(node || {}, Infinity).some(c => childPropNumber(c, prop) !== null) ? prop : null;
}

// #1200: an empty rollup ({= sum(fee)} that matched no `fee` property) has two distinguishable
// causes, and only one is a typo. "No child has a `fee` property" is a name/scope mistake. But if the
// children COMPUTE their values with pills (a `{= words * rate}` on each row) and simply never stored
// a `fee` PROPERTY, the cause is that a rollup reads stored properties, not pill results — a real
// dead-end after the engine just did the per-row work. Detect that second state so the cue can name
// it: EVERY scoped child computes a pill (math / declared var / estimate) AND none carries the
// rolled-up property. Every, not some (#1879): one computed Total among plain rows is not "the points
// below compute their values". Pure; same collectScoped scope as firstEmptyRollup so they agree.
function childrenComputePillsNotProp(node, prop, depth = 1) {
  const kids = collectScoped(node || {}, depth);
  if (!kids.length) return false;
  const computes = c => (c.math?.length) || (c.vars?.length) || (c.est?.length);
  if (!kids.every(computes) || !kids.every(c => childPropNumber(c, prop) === null)) return false;
  // #1709: the prop stored DEEPER means those pills are subtotals, and widening the scope is the fix
  return !collectScoped(node || {}, Infinity).some(c => childPropNumber(c, prop) !== null);
}

// #914: a QUOTED query reducer ({= count("q")} / {= sum("q", prop)}) that is subtree-scoped (no
// `, folder` / `, document` widener) on a point with NO descendants can only ever return the
// identity, because there is nothing below it to search — almost always a "dashboard" pill dropped
// on a leaf. That STRUCTURAL emptiness (zero candidate points in scope) is a different fact from
// "candidates exist, none matched" (a legitimate dynamic 0, which deliberately stays silent), so it
// earns a quiet P4 cue instead of a number that reads as broken. Pure (explicit node).
function queryReducerLeaf(expr, node) {
  if (!expr || !node) return false;
  const s = foldAggCase(expr);
  if (!/\b(?:count|sum|avg|min|max)\s*\(\s*"/.test(s)) return false;   // a quoted reducer is present…
  if (/,\s*(?:folder|document|doc)\s*\)/.test(s)) return false;         // …but not one already widened past the subtree
  return collectScoped(node, Infinity).length === 0;                    // …and the node has nothing below it
}

// #950: a words(subtree)/words(children) count on a childless HEADING can only ever count the
// heading's own words — almost always a writer who put the pill on a heading while the prose sits
// in a SIBLING (an outliner mental model a Scrivener refugee won't guess), so the small number reads
// as correct. words(self) is legitimately just this line, so it is excluded. Pure (explicit node).
// Gated to headings: on a childless PARAGRAPH, words(subtree) === words(self) and
// legitimately counts that point's own prose, so firing "nothing below" beside a real, non-zero
// count (e.g. `= 17 nothing below`) would contradict itself.
function wordsScopeLeaf(expr, node) {
  if (!expr || !node) return false;
  if (!/^h[1-6]$/.test(node.type || '')) return false;   // only a heading; prose points self-count
  if (!/\bwords\s*\(\s*(?:subtree|children)\b/i.test(String(expr))) return false;
  return (node.children || []).length === 0;
}

// Pure: an estimate-grade word count of prose — block + inline markdown, artifact tokens,
// links and footnote refs stripped so only readable words count (a link's label counts,
// its token/url does not). A "word" is a run of letters/digits (apostrophes/hyphens
// internal). Node-testable.
function countWords(text) {
  const s = String(text || '')
    .replace(/^[ \t]*(?:#{1,6}|>|\d+\.|[-*+])[ \t]+(?:\[[ xX]\][ \t]*)?/gm, ' ') // heading/quote/list/task markers
    .replace(/\[\[[^\]\n]*?\|([^\]\n]*)\]\]/g, ' $1 ')   // [[…|label]] / [[#id|label]] → keep the label
    .replace(/\[\[[^\]\n]*\]\]/g, ' ')                   // [[type:key]] artifact tokens / bare [[#id]] → drop
    .replace(/\[\^[^\]\n]+\]/g, ' ')                     // [^footnote] refs → drop
    .replace(/!?\[([^\]]*)\]\([^)\n]*\)/g, ' $1 ');      // [text](url) / ![alt](url) → text/alt (drops the url)
  const m = s.match(/[\p{L}\p{N}][\p{L}\p{N}'’\-]*/gu);
  return m ? m.length : 0;
}

// Pure: word count over a SCOPE of `node`. The scope is the shared depth vocabulary (UXP-159):
//   self     → node's own text only
//   children → direct children only, NOT self (the legacy count-the-parts keyword)
//   subtree  → node's own words PLUS every descendant's (self-inclusive)
//   N (a depth) → node's own words plus descendants down to N levels (self-inclusive)
// The keyword `children` keeps its historical NO-self meaning; a numeric depth is self-inclusive (a
// number reads as "me plus N levels down"), so words(children) and words(1) intentionally differ.
// Per-point notes are EXCLUDED by default (#827 owner decision: a note is annotation about the
// prose, not the prose a writing target measures); `withNotes` opts them back in, spelled
// `words(scope, notes)` at the expr layer. `scope` may be a keyword or a number. Node-testable.
function subtreeWords(node, scope, withNotes = false) {
  if (!node) return 0;
  const own = n => countWords(n.text) + (withNotes ? countWords(n.note) : 0);
  const t = String(scope == null ? '' : scope).trim().toLowerCase();
  if (t === 'self') return own(node);
  if (t === 'children') return (node.children || []).reduce((a, c) => a + own(c), 0);  // legacy: no self
  const depth = resolveScopeDepth(t);
  if (depth === null) return 0;                          // unknown → 0
  return collectScoped(node, depth).reduce((a, c) => a + own(c), own(node));  // subtree / N: self-inclusive
}

// ─── outline constraints / lint (F2) ─────────────────────────────────────────
// A point may carry a reserved `check` PROPERTY whose value is an evalMath boolean
// assertion spanning the point + its direct children — "these child costs sum to ≤
// budget", "these weights total 100%", "every child has a score". Zero new authoring
// syntax: `check` is a reserved property key (like `start`/`due`); the value reuses
// evalMath + the B1 child aggregation (sum/avg/count). The point shows a pass/fail/
// error chip and `is:failing` surfaces every violation doc-wide. Pure + Node-testable.
const CHECK_KEY = 'check';

// Reserved property holding a point's alternate names (comma-separated) so the
// link picker + unlinked-reference detection find it under more than its canonical
// title. Like `check`/dates: hidden from the generic Properties editor, merged
// back on save, round-trips through `_props`. Zero new sidecar/syntax. (aliasesOf
// / nodeNames live beside textForDisplay.)
const ALIAS_KEY = 'aliases';

// Reserved property holding a recurrence phrase for a dated to-do (#462). Same model as
// check/dates: hidden from the generic Properties editor, merged back on save, round-trips
// through `_props`, no new sidecar. Parsed by parseRepeat; on the task flipping to done its
// due/start roll forward by nextOccurrence and it re-opens. (rollForwardRepeat, below.)
const REPEAT_KEY = 'repeat';

// ─── per-name appearance config (#464) — pure display, keyed by name ────────────
// root.appearance = { tags: {tagname → colorName}, props: {propKey → iconName} }. Display only,
// no node.text change; round-trips as the <_appearance> head element like savedSearches. A tag
// gets an on-brand swatch color; a property key gets an FA icon from the bundled subset. Names
// are lowercased to match how tags/props are keyed. Stores the swatch/icon NAME (theme-portable).
// The tag palette mirrors the nine accent hues, in the accent picker's order.
const APPEARANCE_COLORS = ['blue', 'purple', 'green', 'teal', 'orange', 'red', 'pink', 'indigo', 'oxblood'];
// Retired swatch names map to the nearest accent hue on load, so existing tag colors survive the
// palette change (gray has no accent equivalent, so a gray tag drops to its default color).
const APPEARANCE_COLOR_ALIAS = { amber: 'orange', violet: 'purple' };
// Curated FA icon shortlist — ONLY glyphs already in the embedded subset (no CDN / no rebuild).
// More property icons. ONLY glyphs already in the embedded FA subset (verified against
// FA_GLYPHS below), so no CDN and no font rebuild; each is distinct enough to avoid a look-alike
// cluster (e.g. no second calendar/check glyph beside the ones already present). Keep this a flat
// string-only literal: a test parses it by splitting on commas, so no inline comments inside it.
const APPEARANCE_ICONS = ['fa-tag', 'fa-dollar-sign', 'fa-calendar-day', 'fa-inbox', 'fa-book',
  'fa-circle-check', 'fa-clipboard-check', 'fa-calculator', 'fa-image', 'fa-folder-open',
  'fa-pen', 'fa-dice-d20', 'fa-circle-nodes', 'fa-link',
  'fa-star', 'fa-heart', 'fa-shield', 'fa-droplet', 'fa-skull', 'fa-hourglass-half',
  'fa-triangle-exclamation', 'fa-list-check', 'fa-bars-progress', 'fa-file-lines', 'fa-code',
  'fa-magnifying-glass'];
// A valid hashtag name: `[\w-]+` segments joined by `/` (mirrors the mdInline / collectTags
// grammar, incl. the #827 first-segment-needs-a-letter rule — a bare number like "1" could
// never render as a #tag). Used to reject a color on a name that could never render. Pure.
function isValidTagName(name) {
  return /^(?=[\d_-]*[a-zA-Z])[\w-]+(?:\/[\w-]+)*$/.test(String(name || '').replace(/^#/, ''));
}
// The swatch color for a tag, or null. Hierarchical like tag search: a color set on `thread`
// also colors `thread/torn-letter` (the nearest configured ancestor wins). Pure.
function tagColorOf(name, appearance = root?.appearance) {
  const tags = appearance?.tags;
  if (!tags) return null;
  let key = String(name || '').replace(/^#/, '').toLowerCase();
  while (key) {
    const c = tags[key];
    if (APPEARANCE_COLORS.includes(c)) return c;
    const cut = key.lastIndexOf('/');
    if (cut < 0) break;
    key = key.slice(0, cut);   // walk up the tag hierarchy
  }
  return null;
}
// The FA icon configured for a property key, or null. Pure.
function propIconOf(key, appearance = root?.appearance) {
  const i = appearance?.props?.[String(key || '').trim().toLowerCase()];
  return APPEARANCE_ICONS.includes(i) ? i : null;
}
// Set (or, with a falsy value, clear) a tag color / prop icon on the appearance config. Mutates
// and normalizes the key. Pure-ish (mutates the passed appearance object); the caller markDirty()s.
function setTagColor(appearance, name, color) {
  const k = String(name || '').replace(/^#/, '').toLowerCase();
  if (!k) return appearance;
  appearance.tags = appearance.tags || {};
  if (color == null || color === '') delete appearance.tags[k];         // explicit clear
  else if (APPEARANCE_COLORS.includes(color)) appearance.tags[k] = color; // set a known swatch; an unknown one is a no-op
  return appearance;
}
function setPropIcon(appearance, key, icon) {
  const k = String(key || '').trim().toLowerCase();
  if (!k) return appearance;
  appearance.props = appearance.props || {};
  if (icon == null || icon === '') delete appearance.props[k];        // explicit clear
  else if (APPEARANCE_ICONS.includes(icon)) appearance.props[k] = icon; // set a known icon; an unknown one is a no-op
  return appearance;
}
// Load-time validator: keep only well-shaped {tags, props} of name→known-value. Never throws.
function normalizeAppearance(a) {
  const out = { tags: {}, props: {} };
  if (a && typeof a === 'object') {
    for (const [k, v] of Object.entries(a.tags || {})) { const c = APPEARANCE_COLOR_ALIAS[v] || v; if (APPEARANCE_COLORS.includes(c)) out.tags[String(k).toLowerCase()] = c; }
    for (const [k, v] of Object.entries(a.props || {})) if (APPEARANCE_ICONS.includes(v)) out.props[String(k).toLowerCase()] = v;
  }
  return out;
}

// Reserved timestamp properties (#467): `created` is stamped once when a point first gets
// text; `edited` is re-stamped whenever the point's OWN text/note changes (the exitEdit
// commit chokepoint — NOT structural moves, NOT a child changing). Both hold a local ISO
// datetime to the minute (YYYY-MM-DDTHH:MM). These are the FIRST app-MAINTAINED props (not
// user-authored), so they are hidden from the generic Properties editor, cannot be forged via
// a typed {prop …}, and a point with neither is "unknown" (never epoch 0). Round-trip via _props.
const CREATED_KEY = 'created', EDITED_KEY = 'edited';
const TIMESTAMP_KEYS = new Set([CREATED_KEY, EDITED_KEY]);
// A local wall-clock ISO datetime to the minute. `d` is injectable for tests.
function nowStamp(d = new Date()) {
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
// Parse a stored timestamp to epoch-ms for sorting/compare, or null if absent/unparseable
// (an unknown timestamp is NOT 0 — callers treat null as "sorts last / never recently-edited").
function parseStamp(val) {
  if (!val) return null;
  const ms = Date.parse(String(val).trim());
  return Number.isFinite(ms) ? ms : null;
}
// This point's `created` / `edited` timestamp epoch-ms, or null. (timestampOf(node, key))
function timestampOf(node, key) {
  const p = (node?.props || []).find(x => (x.key || '').trim().toLowerCase() === key);
  return p ? parseStamp(p.val) : null;
}
// The window `is:recently-edited` matches: the last 48 hours. `recentEditNow` is a seam so
// the search core reads one clock (and tests can stub it via _recentEditNowOverride).
const RECENT_EDIT_MS = 48 * 60 * 60 * 1000;
let _recentEditNowOverride = null;
function recentEditNow() { return _recentEditNowOverride ?? Date.now(); }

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

// ─── dates: start + due ────────────────────────────────────────────────────────
// Dates live as properties with key "start" and/or "due", value YYYY-MM-DD (or
// relative expressions: "today", "today+N", "today-N", "tomorrow") — a point can
// carry a start→due range. Epoch-day numbers are the internal currency — the same
// integer unit evalMath uses for `today`. Both keys parse through parseDueDate.

// ─── custom calendars (#527, Tier 1) ──────────────────────────────────────────
// The epoch-day INTEGER is always the source of truth; a calendar only changes the
// integer↔(year,month,day) bijection + the display labels + the in-fiction "now".
// root.calendar (null = Gregorian) is a regular fixed-table calendar:
//   { id, name, epochDay, months:[{name,days}], week:{length,days:[]}, eras:[{name,yearZero}], current }
// `epochDay` is the epoch-day integer that == this calendar's year 1, month 1, day 1.
// So arithmetic, sort, agendaGantt, due:< — everything on the raw integer — is
// calendar-agnostic and untouched. Only the parse/format/component seam routes here.
// The active calendar for the live doc; a param lets the pure cores stay testable.
// This is the DOCUMENT DEFAULT (root.calendar) — every context-free date call (search windows,
// the agenda's own month anchor, math component fns) still resolves against it.
// calendarForNode (below) is the per-scope override on top of it.
function activeCalendar() { return (typeof root !== 'undefined' && root && root.calendar) || null; }

// #653 calendar coexistence (minimal two-log slice). Solo/GM play wants BOTH calendars live at
// once: Gregorian for the journal + real scheduling, an in-world calendar for the campaign log.
// The clean model is calendar-per-SUBTREE, not per-date: a date string carries no calendar marker;
// its calendar is decided by WHERE the point lives. So no per-value tagging and zero migration of
// existing dates. root.calendars is the keyed store of NAMED extra calendars ({id: cal}); the
// document default stays on root.calendar (so activeCalendar + all 28 seams are unchanged until a
// second calendar is actually bound). root.gamelog = {targetId, calendarId} binds ONE in-world-log
// subtree to one of those calendars. #653 scopes this to the two logs; a general per-subtree
// `calendar:` prop is the deferred wider version.

// Pure core: given a node's ancestor-id chain (root-first … node-last, ids only), which calendar-id
// applies? Three distinct outcomes, because "journal" and "unbound" differ when the DOCUMENT DEFAULT
// is itself a fiction calendar: a named calendars-key string (the in-world log), the CAL_GREGORIAN
// sentinel (the journal subtree, pinned to IRL even in a fiction-default doc), or null (unbound →
// the document default). Injecting the chain + home ids keeps it DOM-free and Node-testable.
// Precedence: the nearest bound home on the chain wins — walk root-first, the DEEPEST match decides,
// so a journal nested inside a game log reads IRL and vice versa (last-match-on-the-root→node chain).
const CAL_GREGORIAN = "@gregorian@";   // reserved sentinel; the @...@ wrapper cannot collide with a real calendar id (id defaults to 'custom')
function resolveCalendarId(chainIds, journalHomeId, gamelogHomeId, gamelogCalId) {
  if (!Array.isArray(chainIds)) return null;
  let result = null;   // unbound → document default, until a home is crossed
  for (const id of chainIds) {   // root-first, so the deepest (last) crossed home wins
    if (gamelogHomeId && id === gamelogHomeId) result = gamelogCalId || null;   // in-world log subtree
    else if (journalHomeId && id === journalHomeId) result = CAL_GREGORIAN;     // journal subtree = IRL
  }
  return result;
}
// The extra named calendars keyed by id (never the default, which lives on root.calendar). Each is
// re-validated through normalizeCalendar so a tampered autosave can't activate a broken bijection.
function namedCalendars() {
  const raw = (typeof root !== 'undefined' && root && root.calendars) || null;
  if (!raw || typeof raw !== 'object') return {};
  const out = {};
  for (const k of Object.keys(raw)) { const c = normalizeCalendar(raw[k]); if (c) out[k] = c; }
  return out;
}
// Guarantee the {calendars, gamelog} shape on a root and re-validate each named calendar (mirrors
// the root.calendar re-validate). A pre-feature autosave has neither field; a tampered blob could
// carry a broken calendar or a malformed binding. Mutates + returns the root. Pure (no DOM).
function normalizeCalendarBindings(r) {
  if (!r || typeof r !== 'object') return r;
  const cals = {};
  if (r.calendars && typeof r.calendars === 'object') {
    for (const k of Object.keys(r.calendars)) { const c = normalizeCalendar(r.calendars[k]); if (c) cals[k] = c; }
  }
  r.calendars = cals;
  const g = r.gamelog;
  // #652: the in-world cursor is a persisted epoch-day integer (the "current" in-world day the
  // chronicle strip files beats under). Absent/garbage → null (the strip seeds it from the calendar).
  r.gamelog = (g && typeof g === 'object' && typeof g.targetId === 'string')
    ? { targetId: g.targetId, calendarId: typeof g.calendarId === 'string' ? g.calendarId : null, cursor: Number.isSafeInteger(g.cursor) ? g.cursor : null }
    : null;
  return r;
}
// The calendar a given live node's dates resolve under — the per-scope override on activeCalendar().
// Walks the node's ancestor chain to the nearest bound log home. DOM-bound (uses pathTo/root config);
// the pure decision is resolveCalendarId.
function calendarForNode(node) {
  if (typeof root === 'undefined' || !root || !node) return activeCalendar();
  const gl = root.gamelog;
  const glHomeId = gl?.targetId || null;
  // Only pin the journal to Gregorian when the DOCUMENT DEFAULT is a fiction calendar — otherwise
  // the default already IS Gregorian and the walk is pure overhead. So journalHomeId is consulted
  // only in a fiction-default doc; a plain Gregorian doc takes the fast path below.
  const jHomeId = activeCalendar() ? (root.journal?.targetId || journalHomeId()) : null;
  if (!glHomeId && !jHomeId) return activeCalendar();           // nothing to override: fast path = default
  const path = (typeof pathTo === 'function' && pathTo(node.id)) || [node];
  const calId = resolveCalendarId(path.map(n => n.id), jHomeId, glHomeId, gl?.calendarId);
  if (calId === CAL_GREGORIAN) return null;                     // journal subtree: IRL, never the fiction default
  if (calId == null) return activeCalendar();                   // unbound: the document default
  return namedCalendars()[calId] || activeCalendar();
}
// The current Journal home's id WITHOUT creating one (findOrCreateJournalHome mutates). Read-only.
function journalHomeId() {
  if (typeof root === 'undefined' || !root) return null;
  if (root.journal?.targetId && (typeof nodeById !== 'function' || nodeById(root.journal.targetId))) return root.journal.targetId;
  const home = (root.children || []).find(c => (c.text || '').split('\n', 1)[0].trim() === 'Journal');
  return home ? home.id : null;
}
// Every valid fiction epoch lives inside this window (±~27k years of epoch-days). Outside it,
// integer math loses precision (breaking the bijection) and a Gantt axis over the range freezes
// the tab, the fiction twin of the Gregorian arm's 1900–2200 typo window (#527).
const CAL_EPOCH_MAX = 1e7;
// Validate + normalize a calendar def; returns null (= Gregorian) if unusable. Pure.
// REJECT-WHOLE, never filter (#527): silently dropping one malformed month/era entry
// CHANGES THE BIJECTION (a shorter year shifts every stored date by thousands of days) — a
// typo'd calendar must fall back to Gregorian visibly, not corrupt quietly. Absent fields
// default; a PRESENT-but-garbage field rejects. The size caps keep a hostile <_calendar>
// from wedging the per-render epochToCal month walk.
function normalizeCalendar(c) {
  if (!c || typeof c !== 'object') return null;
  const validMonth = m => m && typeof m.name === 'string' && Number.isInteger(m.days) && m.days > 0 && m.days <= 1e6;
  const validEra   = e => e && typeof e.name === 'string' && Number.isInteger(e.yearZero);
  if (!Array.isArray(c.months) || !c.months.length || c.months.length > 1000 || !c.months.every(validMonth)) return null;
  if (c.eras != null && (!Array.isArray(c.eras) || c.eras.length > 100 || !c.eras.every(validEra))) return null;
  if (c.week != null && !(Number.isInteger(c.week.length) && c.week.length > 0 && c.week.length <= 1000)) return null;
  if (c.epochDay != null && !(Number.isSafeInteger(c.epochDay) && Math.abs(c.epochDay) <= CAL_EPOCH_MAX)) return null;
  if (c.current  != null && !(Number.isSafeInteger(c.current)  && Math.abs(c.current)  <= CAL_EPOCH_MAX)) return null;
  const wl = c.week ? c.week.length : 7;
  return {
    id: String(c.id || 'custom'), name: String(c.name || 'Calendar'),
    epochDay: c.epochDay ?? 0,
    months: c.months.map(m => ({ name: m.name, days: m.days })),
    week: { length: wl, days: Array.isArray(c.week?.days) ? c.week.days.slice(0, wl).map(String) : [] },
    eras: (c.eras || []).map(e => ({ name: e.name, yearZero: e.yearZero })),
    current: c.current ?? null,
  };
}
// Days in one full year of a fixed-table calendar. Pure.
function calYearLength(cal) { return cal.months.reduce((n, m) => n + m.days, 0); }
// epoch-day integer → { year, month (1-based), day (1-based), weekday (0-based) } for a
// fixed-table calendar. year is relative to the calendar's own year 1 (era offsets are a
// display concern). Uses div/mod over a cumulative month table — no leap branching. Pure.
// NOTE (contract for the format layer, RISK-1): `weekday` is in [0, week.length),
// which may EXCEED week.days.length (the two are validated independently). A weekday-NAME lookup
// MUST fall back to String(weekday) when week.days[weekday] is absent — never assume a name exists.
// NOTE (deliberate, #527): there IS a year 0 (the day before year 1 day 1 is year 0), and
// years go negative below the epoch. This is internally consistent and round-trips; a "1 BR / 1 AR"
// (no-year-zero) era convention, if ever wanted, is the era-display layer's job, not the bijection's.
function epochToCal(ep, cal) {
  if (!Number.isInteger(ep)) return null;                // null on invalid input (house rule): never emit a NaN/fractional label
  const yearLen = calYearLength(cal);
  let rel = ep - cal.epochDay;                           // days since year 1, day 1 (day 0 = that day)
  const weekday = ((rel % cal.week.length) + cal.week.length) % cal.week.length;
  let year = Math.floor(rel / yearLen) + 1;              // year 1 is the epoch year
  let doy = rel - (year - 1) * yearLen;                  // 0-based day of year
  let month = 1;
  for (const m of cal.months) { if (doy < m.days) break; doy -= m.days; month++; }
  return { year, month, day: doy + 1, weekday };
}
// { year, month, day } → epoch-day integer for a fixed-table calendar, or null if the
// (month, day) is out of range for this calendar. Inverse of epochToCal. Pure.
function calToEpoch(year, month, day, cal) {
  // guard EVERY arg with Number.isInteger first — a NaN month slips past `< 1 || > length`
  // (NaN compares false both ways) and would index cal.months[NaN] → throw; a float day would
  // return a fractional epoch that poisons sort/timeline. Null on any non-integer (house rule).
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
  if (month < 1 || month > cal.months.length) return null;
  const md = cal.months[month - 1].days;
  if (day < 1 || day > md) return null;
  let days = (year - 1) * calYearLength(cal);
  for (let i = 0; i < month - 1; i++) days += cal.months[i].days;
  days += day - 1;
  const ep = cal.epochDay + days;
  // overflow window (#527): a huge typed year makes a non-safe-integer epoch,
  // precision-lossy (breaks the bijection round-trip) and, once in a prop, a rangeDays that
  // freezes the Gantt axis loop. Outside ±CAL_EPOCH_MAX → null (unparseable, visibly).
  return (Number.isSafeInteger(ep) && Math.abs(ep) <= CAL_EPOCH_MAX) ? ep : null;
}
// The display year for a given era (default = the calendar's intrinsic year). Pure.
function calEraYear(year, cal, eraName) {
  const era = cal.eras.find(e => e.name === eraName) || cal.eras[0];
  return era ? year + era.yearZero : year;
}
// Inverse of calEraYear — a user TYPES a display year ("1005 DR"); the parse layer MUST convert
// it back to the calendar-intrinsic year (subtract yearZero) before calling calToEpoch, or the
// bijection is off by the era offset. This is that contract, as a core so the parse layer can't
// get it wrong. Pure.
function calYearFromEra(displayYear, cal, eraName) {
  const era = cal.eras.find(e => e.name === eraName) || cal.eras[0];
  return era ? displayYear - era.yearZero : displayYear;
}

// Name resolvers for the LABEL layer (RISK-1). A custom calendar may name none, some, or all of
// its weekdays/months — week.days can be shorter than week.length, and months always have names but
// a bad index must not throw. Both fall back to a bare ordinal string ("Day 3", "Month 5") so a
// half-configured calendar still prints something legible instead of "undefined". Pure.
function calWeekdayName(cal, wd) {
  const nm = cal.week.days[wd];
  return (typeof nm === 'string' && nm) ? nm : 'Day ' + (wd + 1);
}
function calMonthName(cal, monthIdx) { // monthIdx is 1-based, matching epochToCal's .month
  const m = cal.months[monthIdx - 1];
  return (m && m.name) ? m.name : 'Month ' + monthIdx;
}

// The COMPUTE seam for evalMath's date component fns (year/month/day/weekday/quarter). Pulling a
// component is COMPUTE, not display: under a fictional calendar it must read the fiction's own
// values. This is the whole branch as a pure fn of (epoch, cal) so it's Node-testable — the FN1
// lambdas are then one-line field picks that read the global calendar. `year` is the ERA-display
// year (matching the label layer); `weekday` is the index into THIS calendar's week (0 = the day
// epochDay fell on), a different origin from Gregorian's 0=Sunday because a fictional week has no
// Sunday. cal=null → the Gregorian values. Pure.
function calComponents(epoch, cal = activeCalendar()) {   // #527 PR-A: defaults like every other seam core — a one-arg call site must never silently fall to Gregorian under an active fiction
  const ep = Math.round(epoch);
  if (cal) {
    const c = epochToCal(ep, cal);
    // totality (#527): a NaN/Infinity epoch → null here; fall through to the Gregorian
    // arm, which yields the no-calendar twin's NaN-field garbage; the
    // contract is "garbage in, garbage out, NEVER throw" (these run naked at chip-render sites).
    if (c) return {
      year: cal.eras.length ? calEraYear(c.year, cal) : c.year,
      month: c.month, day: c.day, weekday: c.weekday,
      // quarter is bounded 1..4 for any month count; for a tiny calendar (< 4 months) the
      // quarters are sparse/jumpy (a 2-month year yields Q1/Q3) — documented, not clamped.
      quarter: Math.floor((c.month - 1) / (cal.months.length / 4)) + 1,
    };
  }
  const d = new Date(ep * 86400000);
  return {
    year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate(),
    weekday: d.getUTCDay(), quarter: Math.floor(d.getUTCMonth() / 3) + 1,
  };
}

// ── the render-label layer (#527 PR-A): every grid/tick/aria label the calendar touches ─────
// Five shared cores so the six render sites (agenda Month/Week, the Bases calendar view, the
// Schedule date picker, the Gantt ticks) make ZERO calendar decisions of their own — they ask
// these. Each has a byte-identical Gregorian arm (cal=null), pinned like the rest of the seam.

// The week's column count — THE grid-geometry question, asked by CSS var setters + keyboard nav.
function calWeekLen(cal = activeCalendar()) { return cal ? cal.week.length : 7; }

// Header pairs for a day-of-week row: short = the 2-char visual eyebrow, full = the aria-label.
// A fiction week with unnamed days flows calWeekdayName's ordinal fallback into BOTH (the RISK-1
// contract: never let an absent name reach an aria-label as "undefined"). Pure.
function calWeekHeads(cal = activeCalendar()) {
  if (cal) return Array.from({ length: cal.week.length }, (_, i) => {
    const full = calWeekdayName(cal, i);            // "Sul" or the "Day 3" fallback
    return { short: /^Day \d+$/.test(full) ? String(i + 1) : full.slice(0, 2), full };
  });
  return CAL_DOW.map((d, i) => ({ short: d, full: CAL_DOW_FULL[i] }));
}

// The month-pane title: "July 2026" | "Hammer 1005" (era-display year, matching every other label).
// Garbage epoch under a fiction → the Gregorian arm's own garbage (never throws), like calComponents.
function calMonthTitle(epochDay, cal = activeCalendar()) {
  const cc = cal && epochToCal(Math.round(epochDay || 0), cal);
  if (cc) return calMonthName(cal, cc.month) + ' ' + (cal.eras.length ? calEraYear(cc.year, cal) : cc.year);
  const d = new Date((epochDay || 0) * 86400000);
  return CAL_MONTHS[d.getUTCMonth()] + ' ' + d.getUTCFullYear();
}

// A full spoken date for aria-labels: "Sunday, July 12, 2026" | "Sul, Hammer 12, 1005". Pure.
function calDayLabel(epochDay, cal = activeCalendar()) {
  const cc = cal && epochToCal(Math.round(epochDay || 0), cal);
  if (cc) {
    const y = cal.eras.length ? calEraYear(cc.year, cal) : cc.year;
    return `${calWeekdayName(cal, cc.weekday)}, ${calMonthName(cal, cc.month)} ${cc.day}, ${y}`;
  }
  const d = new Date((epochDay || 0) * 86400000);
  return `${CAL_DOW_FULL[d.getUTCDay()]}, ${CAL_MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
}

// The compact tick/hover form: "Jul 12" | "Hammer 12" (fiction month names stay whole — slicing
// an invented name to 3 chars makes it unreadable; Gregorian keeps its familiar Jul/Aug). Pure.
function calDayShort(epochDay, cal = activeCalendar()) {
  const cc = cal && epochToCal(Math.round(epochDay || 0), cal);
  if (cc) return `${calMonthName(cal, cc.month)} ${cc.day}`;
  const d = new Date((epochDay || 0) * 86400000);
  return `${(CAL_MONTHS[d.getUTCMonth()] || '').slice(0, 3)} ${d.getUTCDate()}`;   // || '': a garbage epoch indexes nothing — garbage out, never a throw
}

// The search-window span for `due:week` / `due:month` (QX-2). "This week / month" means today
// through today + N days; N is 7 / 30 under Gregorian. Under a fiction a week is week.length days,
// and a month is the length of the month `today` falls in (months can differ, so use the current
// one — the honest "roughly a month out"). cal=null → the Gregorian 7 / 30. Pure.
function dueWindowDays(unit, cal, today) {
  if (cal) {
    if (unit === 'week') return cal.week.length;
    const c = epochToCal(today, cal);
    if (c) return cal.months[c.month - 1].days;
    // totality (#527): a garbage `today` falls back to the Gregorian span, never throws
  }
  return unit === 'week' ? 7 : 30;
}

function dueDateToday(cal = activeCalendar()) {
  // #527: in a fictional calendar there is no wall-clock "today" — use the document's
  // in-fiction `current` when a calendar with one is active, else the real clock.
  // The `cal` arg is the SAME calendar its caller renders against, so "today" and the
  // date being labelled always come from one calendar (a pure function of its input).
  if (cal && Number.isInteger(cal.current)) return cal.current;
  const d = new Date();
  return Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000);
}

// ── the Calendar dialog line grammars (#527 PR-C) ────────────────────────────────
// The dialog authors a calendar as TEXT (one month per line, the seq/qbase/data-pack
// pattern), so each field needs a parser with LINE-LEVEL errors — normalizeCalendar
// stays the reject-whole validator for hostile input; these say WHICH line is wrong
// (P4, human-grade feedback). Each returns { value, error }: on the first bad line,
// value is null and error names it. All pure, Node-tested.
function parseCalMonths(text) {
  const months = [];
  const lines = String(text || '').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const m = line.match(/^(.+?)[:\s]\s*(\d+)$/);   // "Hammer: 30" | "Hammer 30" (the last number is the day count)
    if (!m) return { value: null, error: `Line ${i + 1}: "${line}" needs a day count, like "Hammer: 30"` };
    const days = +m[2];
    if (!(days > 0 && days <= 1e6)) return { value: null, error: `Line ${i + 1}: the day count must be at least 1` };
    months.push({ name: m[1].trim(), days });
  }
  if (!months.length) return { value: null, error: 'Add at least one month line, like "Hammer: 30"' };
  if (months.length > 1000) return { value: null, error: 'At most 1000 months' };
  return { value: months, error: null };
}
// One line, three forms: "10" (an unnamed 10-day week) | "Sul Mol Dul" (length = the name
// count) | "10: Sul Mol Dul" (explicit length, first days named — the rest fall back to
// ordinals per the RISK-1 contract). Blank = the 7-day default.
function parseCalWeek(text) {
  const s = String(text || '').trim();
  if (!s) return { value: { length: 7, days: [] }, error: null };
  const ln = s.match(/^(\d+)\s*(?::\s*(.*))?$/);
  if (ln) {
    const len = +ln[1];
    if (!(len > 0 && len <= 1000)) return { value: null, error: 'The week length must be between 1 and 1000' };
    const days = ln[2] ? ln[2].split(/\s+/).filter(Boolean).slice(0, len) : [];
    return { value: { length: len, days }, error: null };
  }
  const names = s.split(/\s+/).filter(Boolean);
  return { value: { length: names.length, days: names }, error: null };
}
function parseCalEras(text) {
  const eras = [];
  const lines = String(text || '').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const m = line.match(/^(.+?)[:\s]\s*(-?\d+)$/);   // "DR: 1000" — year 1 displays as 1001 DR
    if (!m) return { value: null, error: `Line ${i + 1}: "${line}" needs a year offset, like "DR: 1000"` };
    eras.push({ name: m[1].trim(), yearZero: +m[2] });
  }
  if (eras.length > 100) return { value: null, error: 'At most 100 eras' };
  return { value: eras, error: null };   // empty is fine — years then display unadorned
}
// The inverse: an existing calendar back into the dialog's field texts (for editing). Pure.
function calendarToText(cal) {
  if (!cal) return { name: '', months: '', week: '', eras: '', current: '' };
  return {
    name: cal.name,
    months: cal.months.map(m => `${m.name}: ${m.days}`).join('\n'),
    week: cal.week.days.length
      ? (cal.week.days.length === cal.week.length ? cal.week.days.join(' ') : `${cal.week.length}: ${cal.week.days.join(' ')}`)
      : String(cal.week.length),
    eras: cal.eras.map(e => `${e.name}: ${e.yearZero}`).join('\n'),
    current: Number.isInteger(cal.current) ? formatEpochDays(cal.current, cal) : '',
  };
}

// ── the calendar-switch audit (#527 PR-C, adversarial review #5) ─────────────────
// Dates persist as STRINGS re-parsed per render, so changing root.calendar silently
// reinterprets or hides them ("2026-01-31" is null under a 30-day-month fiction and
// drops out of the agenda). This core classifies what would happen to every stored
// date under the candidate calendar so the dialog can warn BEFORE committing. It
// gates EVERY bijection change — activate, edit-in-place, switch, deactivate — and
// classifies only, never judges, never writes. Relative forms (today/today±N) are
// matched by regex, not parsed: floating with "now" is their point, not a change.
// Repeat descriptors always parse but silently reinterpret (fiction weekdays/months),
// so they're listed as their own informational bucket. Pure, Node-tested.
function auditCalendarSwitch(rootNode, oldCal, newCal) {
  const changed = [], broken = [], adopted = [], relative = [], repeats = [];
  let ok = 0, total = 0;
  const walk = (n) => {
    for (const p of (n.props || [])) {
      const key = p.key.toLowerCase();
      if (key === 'repeat') {
        const d = parseRepeat(p.val);
        if (d) repeats.push({ id: n.id, title: textForDisplay(n), val: p.val, kind: d.kind });
        continue;
      }
      if (!DATE_KEYS.has(key)) continue;
      total++;
      if (/^(today([+-]\d+)?|tomorrow)$/i.test(String(p.val).trim())) {
        relative.push({ id: n.id, title: textForDisplay(n), key, val: p.val }); ok++; continue;
      }
      const oldEp = parseDueDate(p.val, oldCal);
      const newEp = parseDueDate(p.val, newCal);
      const item = { id: n.id, title: textForDisplay(n), key, val: p.val, oldEp, newEp };
      if (oldEp != null && newEp == null) broken.push(item);          // readable now, unreadable after
      else if (oldEp == null && newEp != null) adopted.push(item);    // the symmetric honesty
      else if (oldEp != null && oldEp !== newEp) changed.push(item);  // both parse, different day
      else ok++;                                                      // same day, or garbage under both
    }
    for (const c of (n.children || [])) walk(c);
  };
  walk(rootNode);
  return { changed, broken, adopted, relative, repeats, ok, total };
}

// ─── journal / daily-notes pure cores ────────────────────────────────────────
// todayISO() — pure, but depends on current time. Returns 'YYYY-MM-DD'.
//
// BOTH nulls are load-bearing and mean the same thing: the REAL day, in the REAL calendar.
// This is the day label for the two logs that record what you actually did — the journal (six
// call sites) and the roll log — and #653 already decided those are IRL: resolveCalendarId maps
// the journal subtree to CAL_GREGORIAN so every date INSIDE it reads real, the timeline's journal
// collector reads the rungs with `Date.UTC(...)  // Gregorian, regardless of any active fiction
// calendar`, logRoll stamps a wall-clock HH:MM under the day it files, and the Chronicle exists
// precisely to be the fiction-dated log ("the journal records the day you actually wrote an
// entry; a chronicle records the day you decide"). Defaulting either argument to activeCalendar()
// would name those real-world rungs in the fiction calendar while everything that reads them back
// assumes Gregorian.
function todayISO() { return formatEpochDays(dueDateToday(null), null); }

// journalFileName(iso) — pure, Node-testable. One file per day: iso + '.opml'.
function journalFileName(iso) { return iso + '.opml'; }

// Split a 'Y-M-D' label into its three rungs. A NEGATIVE display year is legal under a fiction
// era ("-1004-01-01", before the era's yearZero) and breaks a naive split('-') into a leading
// empty rung (#527), so anchor the match instead. Non-date input falls back to a
// plain split. Pure.
function isoParts(iso) {
  const m = String(iso).match(/^(-?\d+)-(\d+)-(\d+)$/);
  return m ? [m[1], m[2], m[3]] : String(iso).split('-');
}

// findOrCreateChild(parent, label, mk, fuzzy) — find-or-create one direct child.
// Matches a child whose first line is exactly `label` (or, when fuzzy, starts with
// `label `/`label:` so a day node may carry a title suffix). mk(text) builds the node.
function findOrCreateChild(parent, label, mk, fuzzy) {
  for (const ch of (parent.children || [])) {
    const line = (ch.text || '').split('\n', 1)[0].trim();
    if (line === label || (fuzzy && (line.startsWith(label + ' ') || line.startsWith(label + ':')))) {
      return { entry: ch, created: false };
    }
  }
  const entry = mk(label, parent);
  parent.children.push(entry);
  return { entry, created: true };
}

// findOrCreateDatedEntry(home, iso, mk) — pure tree operation, no DOM, Node-testable.
// Nests the date under `home` as year > month > day (e.g. '2026' > '06' > '16'),
// finding or creating each rung. The leaf day node matches fuzzily so a titled day
// ('16 Tuesday') is reused. `created` is true if any rung was newly made (so the
// caller knows to render). mk(text) is called for each created node.
function findOrCreateDatedEntry(home, iso, mk) {
  const [y, mo, d] = isoParts(iso);   // negative-year-safe (#527: a fiction era below yearZero)
  let parent = home, anyCreated = false, entry = home;
  const segs = [[y, false], [mo, false], [d, true]];
  for (const [label, fuzzy] of segs) {
    const r = findOrCreateChild(parent, label, mk, fuzzy);
    anyCreated = anyCreated || r.created;
    entry = r.entry;
    parent = r.entry;
  }
  return { entry, created: anyCreated };
}

// Parse a due-property value string → epoch-day number, or null on failure.
// The accepted date forms, in one place so every "invalid date" message stays
// in sync with what parseDueDate actually accepts (P1: one error, one wording).
// The one wording for "what date forms are accepted" (P1: one error, one wording) — and under a
// custom calendar the accepted form CHANGES (fiction Year-Month-Day, not Gregorian ISO), so the
// hint must follow the active calendar or it teaches a format parseDueDate would reject. (#527)
function dateFormsHint(cal = activeCalendar()) {
  if (cal) return `Use Year-Month-Day in ${cal.name} (like ${formatEpochDays(dueDateToday(cal), cal)}), today, tomorrow, or today+N.`;
  return 'Use YYYY-MM-DD, today, tomorrow or today+N.';
}

// Pure for absolute dates; depends on current time only for relative forms.
// Impossible calendar dates (2026-02-30, 2026-13-01, day 00) are rejected:
// Date.UTC silently overflow-normalizes (Feb 30 → Mar 2), so we round-trip the
// parsed epoch back to y/m/d and require an exact match.
function parseDueDate(val, cal = activeCalendar()) {
  if (val == null) return null;
  const s = String(val).trim().toLowerCase();
  // relative forms resolve against the SAME calendar this parse renders under (#527:
  // a bare dueDateToday() here reads the global, mixing calendars for any explicit-cal caller).
  if (s === 'today')    return dueDateToday(cal);
  if (s === 'tomorrow') return dueDateToday(cal) + 1;
  const rel = s.match(/^today([+-]\d+)$/);
  if (rel) {
    const e = dueDateToday(cal) + parseInt(rel[1], 10);
    // Bound the result — an unbounded today+1e11 makes a garbage epoch that renders NaN-NaN-NaN
    // in the chip/agenda. Gregorian keeps its 1900-2200 typo window; a fiction bounds to the
    // calendar epoch window instead (its `current` can legitimately sit far outside 1900-2200).
    if (cal) return (Number.isSafeInteger(e) && Math.abs(e) <= CAL_EPOCH_MAX) ? e : null;
    // ~ epoch-days for 1900-01-01 and 2200-12-31 (day 0 = 1970-01-01).
    return (e < -25600 || e > 84100) ? null : e;
  }
  if (cal) {
    // #527: a custom-calendar date "Y-M-D" where Y is the ERA-DISPLAY year (what formatEpochDays
    // emits). Convert the display year back to intrinsic (calYearFromEra), then calToEpoch validates
    // (m/d in range for THIS calendar) and returns the integer, or null. Digits are not month-padded
    // (a 13-month calendar can't assume 2-digit months), so match a loose Y-M-D and let calToEpoch judge.
    const cm = s.match(/^(-?\d+)-(\d+)-(\d+)$/);
    if (cm) {
      const intrinsicY = cal.eras.length ? calYearFromEra(+cm[1], cal) : +cm[1];
      return calToEpoch(intrinsicY, +cm[2], +cm[3], cal);   // null on out-of-range for the calendar
    }
    return null;    // in a fictional calendar, a Gregorian ISO date is not meaningful → not parsed
  }
  // Any year is a date (#1198): history (a parish record dated 1812) and a
  // worldbuilder's chronicle (a siege in 1347, a campaign event in 3200) need it.
  // A date means a date across every key and every view; the ONLY real limit is
  // the epoch-day bound the fiction arm already uses (±CAL_EPOCH_MAX — past it, integer math loses
  // precision and the Gantt axis can't be drawn), so a genuine typo shows as a visible far-year
  // chip, never silent corruption. Two JS footguns: a 4-digit-only regex
  // (would block years 1-999) and Date.UTC's silent remap of years 0-99 to 1900-1999 (setUTCFullYear does
  // not remap). The overflow round-trip below still rejects Feb-30 / month-13.
  const iso = s.match(/^(-?\d+)-(\d{1,2})-(\d{1,2})$/);
  if (iso) {
    const y = +iso[1], mo = +iso[2], d = +iso[3];
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    const dt = new Date(Date.UTC(2000, mo - 1, d));   // a safe year for the m/d validation…
    dt.setUTCFullYear(y);                             // …then set the real year (no 0-99 → 1900s remap, unlike Date.UTC)
    const ms = dt.getTime();
    if (isNaN(ms)) return null;
    // reject overflow-normalized impossibles (Feb 30, Apr 31, …)
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
    const ep = Math.floor(ms / 86400000);
    // The fiction arm's bound: outside ±CAL_EPOCH_MAX the epoch loses precision and a Gantt over the
    // range can't render. A year that far out is unparseable, visibly — never a garbage epoch.
    return (Number.isSafeInteger(ep) && Math.abs(ep) <= CAL_EPOCH_MAX) ? ep : null;
  }
  return null;
}

// Turn an epoch-day into { iso, label, state } for display.
// state: 'overdue' | 'today' | 'soon' (≤6 days) | 'future'
function formatDueDate(epochDay, cal = activeCalendar()) {
  const today = dueDateToday(cal);
  const diff = epochDay - today;
  const iso = formatEpochDays(epochDay, cal);
  let label, state;
  // The relative words (Today/Tomorrow/overdue) are pure diff arithmetic — calendar-neutral, since
  // epoch-days are the unit. Only the day-of-week and month-name lookups need the calendar; a custom
  // one supplies both via calWeekdayName/calMonthName (Gregorian is just the default calendar here).
  if (diff < -1)      { label = Math.abs(diff) + 'd overdue'; state = 'overdue'; }
  else if (diff === -1) { label = 'Yesterday';  state = 'overdue'; }
  else if (diff === 0)  { label = 'Today';      state = 'today';   }
  else if (diff === 1)  { label = 'Tomorrow';   state = 'soon';    }
  // the weekday-name window is ONE WEEK OUT in the active calendar's own week (#527): a fixed
  // <=6 would leave days 7..9 of a 10-day fiction week unnamed and make a 3-day week's
  // names ambiguous inside the window. Gregorian keeps its exact diff <= 6.
  else if (cal ? diff < cal.week.length : diff <= 6) {
    // totality (#527): epochToCal → null on a garbage epoch; fall back to the iso
    // label (same garbage-not-throw contract as the Gregorian arm's undefined-name behavior).
    const cc = cal && epochToCal(epochDay, cal);
    if (cc)      { label = calWeekdayName(cal, cc.weekday); }
    else if (cal) { label = iso; }
    else {
      const d = new Date(epochDay * 86400000);
      label = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][d.getUTCDay()];
    }
    state = 'soon';
  } else {
    const cc = cal && epochToCal(epochDay, cal);
    if (cc)      { label = calMonthName(cal, cc.month) + ' ' + cc.day; }
    else if (cal) { label = iso; }
    else {
      const d = new Date(epochDay * 86400000);
      const mo = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][d.getUTCMonth()];
      label = mo + ' ' + d.getUTCDate();
    }
    state = 'future';
  }
  return { iso, label, state };
}

// A concrete, unambiguous date label for a CONFIRMATION context (e.g. the capture strip's
// pending-due chip): unlike formatDueDate's urgency label ("Wed" — ambiguous when several
// Wednesdays are visible), this always carries the day number. "Today"/"Tomorrow" keep their
// friendly word but still show the date, so the user sees exactly which day they picked.
function formatDateConcrete(epochDay, cal = activeCalendar()) {
  // totality (#527): the cal arm guards the epochToCal null (garbage epoch) and falls
  // through to the Gregorian arm's garbage-not-throw output, matching the no-calendar twin.
  let date;
  const cc = cal && epochToCal(epochDay, cal);
  if (cc) {
    date = `${calWeekdayName(cal, cc.weekday)} ${calMonthName(cal, cc.month)} ${cc.day}`;
  } else {
    const d = new Date(epochDay * 86400000);
    const wd = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][d.getUTCDay()];
    const mo = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][d.getUTCMonth()];
    date = `${wd} ${mo} ${d.getUTCDate()}`;
  }
  const rel = formatDueDate(epochDay, cal).label;
  return (rel === 'Today' || rel === 'Tomorrow') ? `${rel} (${date})` : date;
}

// parseDateSlash(query) — pure, Node-testable. The keyboard bridge for scheduling
// without the dialog: a slash query like "due:tomorrow" or "start:2026-07-01" →
// { key, raw } where key is 'due'|'start' and raw is the date string to validate
// with parseDueDate. Returns null when the query isn't a date verb with a value,
// so a bare "/due" still falls through to the Schedule dialog. Case-insensitive on
// the key; the value keeps its case (parseDueDate lowercases internally).
function parseDateSlash(query) {
  const m = String(query || '').match(/^(due|start):(.+)$/i);
  if (!m) return null;
  const raw = m[2].trim();
  if (!raw) return null;
  return { key: m[1].toLowerCase(), raw };
}

// parsePropArg(rest) — pure. The payload half of a /prop one-shot: "key=value" or "key:value" →
// { key, val }, or null when there is no separator or no key (a bare /prop falls through to writing
// the fill-in-the-blank stub). #1119: split out of parsePropSlash so the slash arm can feed it
// `rawArg`, which preserves the case the user typed. parseSlashQuery's `query` is LOWERCASED because
// it doubles as the strip-length token (pinned: query.length === raw.length), so reading a VALUE out
// of it would mangle it (/prop:owner=Priya would store `priya`). Node-testable.
function parsePropArg(rest) {
  const kv = String(rest || '').match(/^([^=:]+)[=:](.*)$/);   // key = value | key : value
  if (!kv) return null;
  const key = kv[1].trim(), val = kv[2].trim();
  if (!key) return null;
  return { key, val };
}
// parsePropSlash(query) — pure. The /prop:key=value (or key:value) one-shot inline bridge. The slash
// query arrives as "prop:REST"; REST is "key=value" or "key:value". Returns { key, val } or null when
// there's no value. Kept as the prefix-stripping wrapper over parsePropArg so its contract (and its
// pins) are unchanged; the live slash arm now calls parsePropArg directly with `rawArg`. Node-testable.
// test hook: only tests/test.mjs calls it; the app calls parsePropArg.
function parsePropSlash(query) {
  const m = String(query || '').match(/^prop:(.+)$/i);
  return m ? parsePropArg(m[1]) : null;
}
// propWriteRoute(key, val) — pure. #1121: which WRITER a /prop:key=value payload belongs to.
//   'baddate' — a due/start key whose value no calendar can read. Refuse and say why.
//   'date'    — route through setDateProp, the validated writer.
//   'prop'    — the ordinary generic bag, setProp.
// Why this exists: `/prop:` is the typed twin of the generic Properties editor, and that dialog's
// posture is KEY ALLOWED, VALUE VALIDATED (it deliberately lets a typed reserved key override the
// preserved one, then rejects an unreadable date with dateFormsHint before saving). Skipping the
// validation would let `/prop:due=friday` write a string nothing can
// parse: the point keeps a due chip and silently vanishes from the agenda, the week grid and every
// date view. Routing also keeps #808/UXP-202: setDateProp RESOLVES a relative date at commit,
// so `/prop:due=tomorrow` stores an absolute date instead of a literal that re-anchors daily.
// An EMPTY value is 'date', not 'baddate': that is the documented clear, not a malformed date.
// REPEAT_KEY rides setDateProp with a phrase value ("every Monday"), so it is not date-validated —
// matching the dialog, whose validation is DATE_KEYS-only.
// `check` and `aliases` deliberately stay 'prop' (scope call, #1121): an invalid check already
// renders a visible error chip, so it is self-signalling; a bad date is the one that disappears.
function propWriteRoute(key, val) {
  const lk = String(key || '').trim().toLowerCase();
  if (DATE_KEYS.has(lk)) return (val && parseDueDate(val) === null) ? 'baddate' : 'date';
  if (lk === REPEAT_KEY) return 'date';
  return 'prop';
}

// parsePropLines(text) — pure. #948: a multi-line block of `key: value` (or `key = value`) lines,
// one per line, → [{ key, val }]. The batch-entry bridge so a stat block or a line-item set drops
// in at once (paste into the Properties dialog) instead of one Add-property trip each. A line with
// no separator or an empty key is skipped (so a pasted title/blank line is ignored, not an error).
// The value keeps interior spaces; only the ends are trimmed. Node-testable.
function parsePropLines(text) {
  const out = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = line.match(/^\s*([^:=\n]+?)\s*[:=]\s*(.*?)\s*$/);
    if (m && m[1].trim()) out.push({ key: m[1].trim(), val: m[2] });
  }
  return out;
}

// parseBaseSlash(query) — pure. LEAN FLOOR: /base:RxC (e.g. /base:3x4) → { rows, cols } clamped to a
// sane grid, so a base can be created keyboard-only without the size picker. Returns null when there's
// no valid RxC (a bare /base defaults to 3x3 directly). Node-testable.
function parseBaseSlash(query) {
  const m = String(query || '').match(/^base:\s*(\d+)\s*[x×]\s*(\d+)\s*$/i);
  if (!m) return null;
  const rows = Math.max(1, Math.min(50, +m[1])), cols = Math.max(1, Math.min(20, +m[2]));
  return { rows, cols };
}

// Set (or, with a falsy val, leave untouched) one date property on a node, replacing
// any existing same-key prop. Shared by the Schedule dialog and the /due:val slash path.
function setDateProp(node, key, val) {
  // Resolve relative date input at COMMIT (#808, UXP-202). "tomorrow" /
  // "today+7" / weekday names stored literally re-anchor every day, so a deadline typed
  // relatively never actually arrives (and "3d overdue" stays 3d overdue forever). Every
  // peer scheduler fixes the date at entry; the chip title already implied it. Only the
  // DATE_KEYS normalize — REPEAT_KEY rides this setter with a phrase value, and an
  // unparsable value stays as typed (the callers reject it visibly, P4).
  if (val && DATE_KEYS.has(key) && !/^\d{4}-\d{2}-\d{2}$/.test(String(val).trim())) {
    const ep = parseDueDate(val);
    if (ep !== null) val = formatEpochDays(ep);
  }
  const props = (node.props || []).filter(p => p.key.toLowerCase() !== key);
  if (val) props.push({ key, val });
  node.props = props;
}

// #467: stamp the point's timestamps. `created` is set only if absent (first content);
// `edited` is always (re)set to now. Called on an edit commit only when the point's own
// text/note actually changed — structural moves and child edits don't stamp. `now` is
// injectable for tests. Pure (mutates node.props via setDateProp); no DOM.
function stampEdit(node, now = nowStamp()) {
  if (!node) return;
  const has = k => (node.props || []).some(p => (p.key || '').trim().toLowerCase() === k);
  if (!has(CREATED_KEY)) setDateProp(node, CREATED_KEY, now);
  setDateProp(node, EDITED_KEY, now);
}

// #1596: does this commit stamp the point, and what does the next commit judge against? An edit is
// judged against the text the point held when the reader began it (`prevText`, or `carried` when an
// earlier commit handed one on). Opening the command browser takes focus from the point, and that
// blur commits whatever the point holds, INCLUDING the trigger the reader typed to open it (`/`, `@`,
// the `{` of a Browse). The trigger is the browser's, not the point's: an apply strips it and a
// dismissal hands the typed run back. Stamping on that blur would mark a point nobody had
// changed, and every later "is this point empty?" would see content.
// `builderOwn` is the point's text minus the run the browser holds, or null
// when no browser holds this point. The blur stamps only for what the reader typed besides the
// trigger, and carries that text on, so what the browser leaves in the point (a command applied,
// the typed run handed back) is judged when the reader leaves the point again. Pure.
function editStampVerdict({ text, prevText, carried = null, builderOwn = null }) {
  const base = carried != null ? carried : prevText;
  if (builderOwn != null) return { stamp: builderOwn !== base, carry: builderOwn };
  return { stamp: text !== base, carry: null };
}

// #1614: stamp the points a paste, a drop or a Patterns recipe just wrote, as typing them would.
// The door is the reader's (a multi-line or spreadsheet paste, a dropped image, a recipe), and its
// points are built whole, so none passes through a commit that sees its text change: the last one
// is put into edit with its own text as the baseline. A new point starts from no text, so each one
// that holds text is judged by editStampVerdict against '' and its subpoints the same way; a point
// left empty is not stamped, as an empty typed point is not. A copy keeps its source's stamps, and
// an import keeps whatever stamps its file carried (none is unknown, never now), so neither calls
// this. Returns how many it stamped. Pure; `now` is injectable for tests.
function stampNewPoints(points, now = nowStamp()) {
  let stamped = 0;
  const walk = n => {
    if (!n) return;
    if (editStampVerdict({ text: n.text || '', prevText: '' }).stamp) { stampEdit(n, now); stamped++; }
    (n.children || []).forEach(walk);
  };
  (points || []).forEach(walk);
  return stamped;
}

// Opted-in /-verbs that take a typed ":value" (the keyboard bridge that skips the
// dialog). Gated narrowly: a colon after any OTHER verb stays plain text (P1). `due`
// and `start` set a date; `check`/`alias` set a reserved property; `template` stamps.
// The arm is `/`-only: `@`-insertions are already typeable as `{…}` / markdown at the
// caret, so an `@verb:value` colon-arg would just duplicate the brace grammar.
const SLASH_ARG_VERBS = /^(due|start|check|alias|template|prop|base|savetemplate|refile)$/;

// parseSlashQuery(rawQuery, trigger) — pure, Node-testable. Splits a captured slash
// query (original case, e.g. "check:sum(cost) <= budget") into its parts and applies
// the per-verb `:value` gate. Returns { word, query, hasArg, rawArg, matchWord }:
//   word     — the command part, lowercased (before any colon)
//   query    — what to strip from the text (lowercased; word only when the colon is
//              NOT an opted-in arg, so a stray ":x" stays in the node text)
//   hasArg   — a colon-value was typed AND this verb opts in
//   rawArg   — the value after the colon, ORIGINAL case (empty unless hasArg)
//   matchWord— word, but start→due (the alias) for menu matching
// The `:value` arm is `/`-only and limited to SLASH_ARG_VERBS; anything else drops the
// colon-tail (a colon means the same thing — nothing — after every other verb, P1).
function parseSlashQuery(rawQuery, trigger) {
  const query0 = String(rawQuery || '').toLowerCase();
  const word = query0.split(':', 1)[0];
  const optedIn = trigger === '/' && SLASH_ARG_VERBS.test(word);
  const hasArg = query0.length > word.length && optedIn;
  const query = optedIn ? query0 : word;              // non-arg colon stays in node text
  const rawArg = hasArg ? String(rawQuery).slice(String(rawQuery).indexOf(':') + 1) : '';
  const matchWord = (trigger === '/' && word === 'start') ? 'due' : word;
  return { word, query, hasArg, rawArg, matchWord };
}

// Set (or, with an empty val, clear) the reserved `check` constraint property.
// Shared by the Check dialog and the /check:expr slash path so there is ONE write.
function setCheckProp(node, expr) {
  const props = (node.props || []).filter(p => p.key.trim().toLowerCase() !== CHECK_KEY);
  if (expr) props.push({ key: CHECK_KEY, val: expr });
  node.props = props;
}
// Set (or clear) the reserved `aliases` property from a comma-separated string.
// Shared by the Aliases dialog and the /alias:a,b slash path.
function setAliasProp(node, csv) {
  const list = String(csv || '').split(',').map(s => s.trim()).filter(Boolean);
  const others = (node.props || []).filter(p => p.key.trim().toLowerCase() !== ALIAS_KEY);
  node.props = list.length ? [...others, { key: ALIAS_KEY, val: list.join(', ') }] : others;
}

// Walk the tree and collect every point with a parseable "start" and/or "due"
// property — a point can carry a date range (start → due, project-management
// style). Each item carries both epoch dates plus derived running/done state;
// the agenda render splits them into the Due row (deadlines not yet started) and
// the Running row (started points, with elapsed time + their deadline).
// `epochDay`/`iso`/`label`/`state` describe the PRIMARY date (the due if present,
// else the start), so the legacy due-only callers/tests are unchanged. Pure
// given root.
// Returns [{ id, title, path, start, due, started, done, runningDays,
//            epochDay, iso, label, state }] sorted by primary date ascending.
// UXP-109: order org priorities A < B < C < … with "no priority" last. A→0, B→1, …, null→99.
// Pure + Node-testable.
function priorityRank(p) { return p ? (p.toUpperCase().charCodeAt(0) - 65) : 99; }
function collectDueDates(rootNode = root, seqs = allSequences()) {
  const items = [];
  function walk(n, path) {
    const props = n.props || [];
    const dueProp   = props.find(p => p.key.toLowerCase() === 'due');
    const startProp = props.find(p => p.key.toLowerCase() === 'start');
    // #653: parse each point's dates under ITS OWN calendar (a game-log task's "50-06-15" is a Vale
    // date; a journal/default task stays on the document default). The resulting epoch is a plain
    // integer, so sorting/positioning downstream is calendar-agnostic; only the parse axis differs.
    const nodeCal = calendarForNode(n);
    // #769: measure started/elapsed against the point's OWN calendar's today, the SAME calendar
    // formatDueDate labels under. The global (active-calendar) today would desync the two for a
    // point on a non-active fiction calendar (a "Today" label with a 200-day elapsed, or vice versa).
    const nodeToday = dueDateToday(nodeCal);
    const due   = dueProp   ? parseDueDate(dueProp.val, nodeCal)   : null;
    const start = startProp ? parseDueDate(startProp.val, nodeCal) : null;
    if (due !== null || start !== null) {
      const started = start !== null && start <= nodeToday;
      const primary = due !== null ? due : start; // deadline drives display when present
      const { iso, label, state } = formatDueDate(primary, nodeCal);   // #653: label under the point's own calendar
      // UXP-162: carry held-ness so a BLOCKED dated task reads waiting here too, not full-urgency.
      // Structural (keywordIsHeld reads the sequence's held band), like the Actions row. Overdue-red
      // is NOT suppressed (a blocked-but-past-deadline task is real trouble the planner wants loud).
      const km = (n.text || '').match(LEAD_WORD_RE);
      const keyword = km && sequenceForKeyword(km[1], seqs) ? km[1] : '';
      items.push({
        id: n.id,
        title: textForDisplay(n) || '(untitled)',
        path: path.slice(),
        start, due, started,
        done: todoDoneFromText(n.text),
        runningDays: started ? nodeToday - start : null,
        priority: parseTodo(n.text).priority,   // UXP-109: 'A'|'B'|… or null, for agenda ordering
        keyword,
        waiting: !!keyword && keywordIsHeld(keyword, seqs),
        epochDay: primary, iso, label, state,
      });
    }
    const childPath = path.concat(textForDisplay(n) || '(untitled)');
    for (const c of (n.children || [])) walk(c, childPath);
  }
  for (const c of (rootNode?.children || [])) walk(c, []);
  items.sort(dueItemOrder);
  return items;
}

// UXP-109: same date first, then higher priority (A < B < … < none) as the tiebreak, so the agenda
// surfaces the most urgent work within a given day rather than tree order.
// #1099: a named core rather than an inline comparator, because the FOLDER agenda merges several
// already-sorted per-document lists and has to re-sort the union. A second copy of this rule is how
// the two scopes would quietly order differently. Pure; the epochDay/priority pair is all it reads.
function dueItemOrder(a, b) {
  return a.epochDay - b.epochDay || priorityRank(a.priority) - priorityRank(b.priority);
}

// #1099: the same gather over the FOLDER's reading set. wsAllDocRoots substitutes the LIVE root for
// this document (§5.3 own-doc liveness) and hands the others as saved, which is the whole
// staleness story: your own edits are instant, another window's are as of its last write.
//
// Each tree is read with ITS OWN allSequences, because a held/blocked keyword is defined per
// document — reading a foreign doc's states through this one's sequences would mislabel its rows.
//
// Memoised on (workspaceIndex.gen, _varsVer), the pair 4c established: a foreign change bumps the
// generation (rescan / refresh-on-save), an own-doc edit bumps _varsVer, everything else is a map
// hit. The folder walk is 1.5-31ms measured (cross-document-direction §3), so it must never run per
// render pass. `skipped` counts docs in the index that produced no tree, so the UI can say "across
// 4 of 5 documents" rather than quietly under-reporting (§5.5).
let _addMemo = null, _addGen = -1, _addVer = -1;   // doc-cache: agendaFolderDue (see DOC_CACHES)
regDocCache('agendaFolderDue', { reset: () => { _addMemo = null; } });
function collectDueDatesFolder() {
  const gen = workspaceIndex?.gen || 0;
  if (gen !== _addGen || _varsVer !== _addVer) { _addMemo = null; _addGen = gen; _addVer = _varsVer; }
  if (_addMemo) return _addMemo;
  const items = [];
  let docs = 0, skipped = 0;
  for (const [docId, r] of wsAllDocRoots()) {
    if (!r) { skipped++; continue; }
    docs++;
    for (const it of collectDueDates(r, allSequences(r))) items.push({ ...it, docId });
  }
  items.sort(dueItemOrder);          // ONE rule, shared with the per-document scope
  _addMemo = { items, docs, skipped };
  return _addMemo;
}

// The line the agenda shows when folder scope is on. Pure so it is pinnable without a browser
// (the overlayCountMessage shape, UXP-241). Staleness is stated, never implied: a folder total
// that silently lags a document edited in another window is a silent wrong value (§5.5, #887-#889).
function agendaScopeMessage(docs, skipped) {
  const d = Math.max(0, docs | 0), s = Math.max(0, skipped | 0);
  if (!d) return 'No documents readable in this folder';
  const total = d + s;
  const across = s ? `across ${d} of ${total} documents` : `across ${d} document${d === 1 ? '' : 's'}`;
  return `${across}, as saved`;
}

// #647 timeline sources 2 + 3. The timeline reads collectDueDates (tasks) plus two more sources so
// history, not just scheduled work, lines up in time. All pure + Node-testable.

// Source 2 — JOURNAL: entries are dated by TREE POSITION (home 'Journal' > YYYY > MM > DD), not a
// property, so every existing journal appears with zero migration. Derive the epoch from the three
// rungs (the day rung may be titled, e.g. '13 Monday', so read its leading number). Journal dates are
// IRL/Gregorian by design (#647); a mixed-calendar timeline is #653's job, not this one.
function collectJournalDates(rootNode = root) {
  const items = [];
  const first = n => (n.text || '').split('\n', 1)[0].trim();
  const home = (rootNode?.children || []).find(c => first(c) === 'Journal');
  if (!home) return items;
  for (const yNode of (home.children || [])) {
    const y = first(yNode);
    if (!/^-?\d+$/.test(y)) continue;                             // a year rung is a bare (possibly negative) number
    for (const mNode of (yNode.children || [])) {
      const mo = first(mNode).match(/^\d{1,2}/);                  // '07' or '7'
      if (!mo) continue;
      for (const dNode of (mNode.children || [])) {
        const dd = first(dNode).match(/^\d{1,2}/);                // '13' or '13 Monday'
        if (!dd) continue;
        const Y = +y, MO = +mo[0], D = +dd[0];
        const ep = Math.floor(utcMs(Y, MO - 1, D) / DAY_MS);   // Gregorian, regardless of any active fiction calendar
        if (!Number.isFinite(ep)) continue;
        // The day rung ('13') is just a wrapper; the ENTRIES are its children. Emit one row per
        // entry so the timeline shows what you journaled, not a bare date. A day with no entries
        // yet still shows one row for the day itself (so an empty-but-created day isn't invisible).
        const entries = (dNode.children || []);
        if (entries.length) {
          for (const e of entries) items.push({ id: e.id, title: textForDisplay(e) || first(e) || 'journal', epochDay: ep, source: 'journal' });
        } else {
          items.push({ id: dNode.id, title: textForDisplay(dNode) || first(dNode) || 'journal', epochDay: ep, source: 'journal' });
        }
      }
    }
  }
  return items;
}
// Source 3 — LORE: a point carrying a `when:` or `date:` property = "this happened". A neutral
// history row (no urgency/done). ponytail: no task/lore dedup — `when`/`date` are distinct keys from
// the task `due`/`start`, so a normal task never lands here; a point deliberately given both shows on
// both rows, which is defensible. Add a dedup pass only if that double-listing is reported as a bug.
function collectLoreDates(rootNode = root) {
  const items = [];
  (function walk(n) {
    const p = (n.props || []).find(x => { const k = x.key.toLowerCase(); return k === 'when' || k === 'date'; });
    if (p) { const ep = parseDueDate(p.val); if (ep !== null) items.push({ id: n.id, title: textForDisplay(n) || '(untitled)', epochDay: ep, source: 'lore' }); }
    for (const c of (n.children || [])) walk(c);
  })({ children: rootNode?.children || [] });
  return items;
}
// Source 4 — CHRONICLE (#652): the in-world game log. Like the journal it is dated by TREE POSITION
// (game-log home > Y > M > D), but the rungs are the GAME calendar's year/month/day, so the epoch is
// read via calToEpoch(cal) rather than Gregorian Date.UTC. `homeId` = root.gamelog.targetId, `cal` =
// its bound calendar (null → falls back to Gregorian parsing, same as the journal). Pure + testable
// (inject homeId + cal so no DOM). Rows tag as 'chronicle' so they toggle separately from the journal.
function collectChronicleDates(rootNode = root, homeId = null, cal = null) {
  const items = [];
  if (!homeId) return items;
  const first = n => (n.text || '').split('\n', 1)[0].trim();
  const find = (n, id) => { if (!n) return null; if (n.id === id) return n; for (const c of (n.children || [])) { const r = find(c, id); if (r) return r; } return null; };
  const home = find({ children: rootNode?.children || [] }, homeId);
  if (!home) return items;
  for (const yNode of (home.children || [])) {
    const ym = first(yNode).match(/^-?\d+/); if (!ym) continue;
    for (const mNode of (yNode.children || [])) {
      const mo = first(mNode).match(/^\d{1,2}/); if (!mo) continue;
      for (const dNode of (mNode.children || [])) {
        const dd = first(dNode).match(/^\d{1,2}/); if (!dd) continue;
        const Y = +ym[0], MO = +mo[0], D = +dd[0];
        // parse the rungs under the GAME calendar; calToEpoch returns null for an out-of-range m/d.
        const ep = cal ? calToEpoch(Y, MO, D, cal) : Math.floor(utcMs(Y, MO - 1, D) / DAY_MS);
        if (ep == null || !Number.isFinite(ep)) continue;
        // like the journal: the day rung is a wrapper; emit one row per logged BEAT (its children),
        // falling back to the day node itself only when the day has no beats yet.
        const beats = (dNode.children || []);
        if (beats.length) {
          for (const b of beats) items.push({ id: b.id, title: textForDisplay(b) || first(b) || 'chronicle', epochDay: ep, source: 'chronicle' });
        } else {
          items.push({ id: dNode.id, title: textForDisplay(dNode) || first(dNode) || 'chronicle', epochDay: ep, source: 'chronicle' });
        }
      }
    }
  }
  return items;
}
// The timeline's date-sources merged and tagged for filtering. Tasks keep their urgency fields;
// journal / lore / chronicle are neutral history rows. `sources` = {task, journal, lore, chronicle}
// booleans (all on by default). The chronicle source needs its home id + calendar, which only the
// live app has, so a bare-root caller (tests) passes them explicitly via `opts`.
function collectTimelineItems(rootNode = root, sources = { task: true, journal: true, lore: true, chronicle: true }, opts = {}) {
  const items = [];
  if (sources.task) for (const it of collectDueDates(rootNode)) items.push({ ...it, source: 'task' });
  if (sources.journal) items.push(...collectJournalDates(rootNode));
  if (sources.lore) items.push(...collectLoreDates(rootNode));
  if (sources.chronicle !== false) {   // default-on, but only yields rows when a game log is bound
    const homeId = opts.chronicleHomeId ?? (typeof root !== 'undefined' && root && root.gamelog?.targetId) ?? null;
    const cal = opts.chronicleCal ?? ((typeof namedCalendars === 'function' && (typeof root !== 'undefined' && root && root.gamelog?.calendarId) && namedCalendars()[root.gamelog.calendarId]) || null);
    if (homeId) items.push(...collectChronicleDates(rootNode, homeId, cal));
  }
  items.sort((a, b) => a.epochDay - b.epochDay);
  return items;
}

// UXP-112: the agenda's companion to collectDueDates — UNDATED actionable to-dos (the GTD
// next-actions that never get a date). A point qualifies when it reads as a to-do (a task line
// `- [ ]` or a leading recognized #keyword state) AND carries no `due`/`start` date. Done-ness
// via todoDoneFromText; ordered by priority then tree order. Pure + Node-testable, mirroring
// collectDueDates minus the date gate. `seqs` defaults to the live sequences for the keyword test.
function collectActions(rootNode = root, seqs = allSequences()) {
  const items = [];
  function walk(n, path) {
    const props = n.props || [];
    const hasDate = props.some(p => (p.key.toLowerCase() === 'due' || p.key.toLowerCase() === 'start') && parseDueDate(p.val) !== null);
    const km = (n.text || '').match(LEAD_WORD_RE);
    const isTodo = (km && !!sequenceForKeyword(km[1], seqs)) || isTaskFirst(n.text);
    if (isTodo && !hasDate) {
      const keyword = km && sequenceForKeyword(km[1], seqs) ? km[1] : '';
      items.push({
        id: n.id,
        title: textForDisplay(n) || '(untitled)',
        path: path.slice(),
        done: todoDoneFromText(n.text, seqs),
        priority: parseTodo(n.text, new Set(seqs.flatMap(s => s.states))).priority,
        keyword,                          // UXP-129: the leading state keyword ('' for a bare task)
        // Held/blocked is STRUCTURAL (the sequence's held band, UXP-158). The built-in
        // default puts WAITING in that band; a custom sequence's own held state (e.g. BLOCKED) reads as blocked too.
        waiting: !!keyword && keywordIsHeld(keyword, seqs),
      });
    }
    const childPath = path.concat(textForDisplay(n) || '(untitled)');
    for (const c of (n.children || [])) walk(c, childPath);
  }
  for (const c of (rootNode?.children || [])) walk(c, []);
  // UXP-129: live actionable first, then WAITING (blocked, not mine to act on), then done. Within
  // each tier, higher priority first. WAITING is the one built-in blocked keyword — do NOT invent a
  // general "states after the first active one are blocked" notion (the model carries only doneFrom).
  const tier = it => it.done ? 2 : (it.waiting ? 1 : 0);
  items.sort((a, b) => tier(a) - tier(b) || priorityRank(a.priority) - priorityRank(b.priority));
  return items;
}

// Pure: given any epoch-day, return the 42 epoch-days (6 weeks × 7 columns) of
// that month's calendar grid, starting on the Sunday on/before the 1st. Used by
// the date-picker calendar; Node-testable without the DOM.
function calendarMonthGrid(epochDay, cal = activeCalendar()) {
  // totality (#527): a garbage anchor epoch nulls the decomposition, so fall through to
  // the Gregorian arm (same garbage-not-throw NaN grid the no-calendar twin produces).
  const c = cal && epochToCal(Math.round(epochDay || 0), cal);  // c.year is the INTRINSIC year
  if (c) {
    // A fictional month grid: `cols` = the calendar's week length, `rows` = enough weeks to hold
    // the month's days after the first-of-month's weekday offset. So a 10-day-week / 30-day-month
    // calendar yields a 10-col × N-row grid, not the Gregorian 7×6. Cells outside the month are
    // still real epoch-days (leading/trailing spill), matching the Gregorian behavior.
    const first = calToEpoch(c.year, c.month, 1, cal);      // first-of-this-month epoch
    const firstWd = epochToCal(first, cal).weekday;         // 0..week.length-1
    const cols = cal.week.length;
    const monthDays = cal.months[c.month - 1].days;
    const rows = Math.ceil((firstWd + monthDays) / cols);
    const start = first - firstWd;
    const grid = [];
    for (let i = 0; i < cols * rows; i++) grid.push(start + i);
    return grid;
  }
  const d = new Date((epochDay || 0) * 86400000);
  const first = Math.floor(utcMs(d.getUTCFullYear(), d.getUTCMonth(), 1) / 86400000);
  const firstDow = new Date(first * 86400000).getUTCDay(); // 0=Sun … 6=Sat
  const start = first - firstDow;
  const grid = [];
  for (let i = 0; i < 42; i++) grid.push(start + i);
  return grid;
}

// Pure: build the Gantt layout for the agenda Timeline view. Each dated item
// becomes a horizontal bar on a shared day axis:
//   • due + start → a range bar from start to due ('bar')
//   • due only    → a 1-day bar at the deadline ('bar')
//   • start only, already started (start ≤ today) → an open-ended bar start→today ('ongoing')
//   • start only, NOT yet started (start > today)  → a 1-day marker at its future start ('pending', #768)
// The axis range spans every bar plus today (so the "today" line is always in
// frame), padded one day each side. Offsets/spans are in DAYS (pixels are a
// render concern). Rows sort by start day. Returns
// { rangeStart, rangeEnd, rangeDays, rows:[{…item, kind, offsetDays, spanDays}], clamped, offWindow, trueDays }.
// Node-testable.
// #1198: the widest a day-per-column Gantt draws before it clamps (see the clamp inside). ~30 years —
// generous for any real plan, far short of the tab-freezing span two any-year dates can produce.
const GANTT_MAX_DAYS = 11000;
function agendaGantt(items, today = dueDateToday()) {
  const rows = [];
  let lo = Infinity, hi = -Infinity;
  for (const it of (items || [])) {
    let s, e, kind;
    if (it.due != null)        { s = it.start != null ? Math.min(it.start, it.due) : it.due; e = it.due; kind = 'bar'; }
    else if (it.start != null) {
      // #768: only a STARTED point (start ≤ today) is 'ongoing' (a dashed start→today bar). A
      // future-dated start with no deadline hasn't begun — render it as a 1-day 'pending' marker
      // at its start, not a neutral "in progress" bar that misreads as currently running.
      const started = it.start <= today;
      s = it.start; e = started ? today : it.start; kind = started ? 'ongoing' : 'pending';
    }
    else continue;
    rows.push({ ...it, kind, _s: s, _e: e });
    lo = Math.min(lo, s); hi = Math.max(hi, e);
  }
  if (!rows.length) return { rangeStart: today, rangeEnd: today, rangeDays: 1, rows: [], clamped: false, offWindow: 0, trueDays: 1 };
  lo = Math.min(lo, today); hi = Math.max(hi, today);
  // Dates are any year (a 1347 siege, a 3200 campaign event, #1198), so the span between two real
  // dates can be centuries — and a day-per-column Gantt over ~248k days would spawn thousands of ticks
  // and a multi-million-px axis, freezing the tab.
  // Clamp the DRAWN window to GANTT_MAX_DAYS around today; rows outside it are NOT dropped
  // (they stay in the List/Month views and are counted here so the render says so, P4). A window that
  // fits is untouched — this only trips on a genuinely millennium-spanning set.
  let rangeStart = lo - 1, rangeEnd = hi + 1;       // one day of padding each side
  let trueDays = rangeEnd - rangeStart + 1;
  let clamped = false, offWindow = 0;
  if (trueDays > GANTT_MAX_DAYS) {
    clamped = true;
    const half = Math.floor(GANTT_MAX_DAYS / 2);
    rangeStart = today - half; rangeEnd = today + half;
    offWindow = rows.filter(r => r._e < rangeStart || r._s > rangeEnd).length;
  }
  const rangeDays = rangeEnd - rangeStart + 1;
  // Coherent Gantt order: active bars first (done sinks to the bottom), then earliest bar
  // start (its left edge), then earliest end — so bars cascade top-to-bottom by where they
  // begin, with completed work grouped below.
  rows.sort((a, b) => (a.done ? 1 : 0) - (b.done ? 1 : 0) || a._s - b._s || a._e - b._e);
  for (const r of rows) { r.offsetDays = r._s - rangeStart; r.spanDays = r._e - r._s + 1; delete r._s; delete r._e; }
  return { rangeStart, rangeEnd, rangeDays, rows, clamped, offWindow, trueDays };
}

// Pure: shift an epoch-day by whole months, clamping the day to the target
// month's length (Jan 31 + 1 → Feb 28/29, not Mar 3). Used for calendar month nav.
function addMonths(epochDay, delta, cal = activeCalendar()) {
  const _cc = cal && epochToCal(Math.round(epochDay || 0), cal);
  if (_cc) {
    // Walk `delta` months through the calendar's own month list (wrapping the year), then clamp
    // the day to the target month's length — Harptos month N day 30 + 1 → next month day ≤30.
    // (Totality #527: a garbage epoch nulls the decomposition → fall through to the
    // Gregorian arm's garbage-not-throw NaN, matching the no-calendar twin.)
    const c = _cc;
    const nMonths = cal.months.length;
    let idx = (c.month - 1) + delta;                       // 0-based target month, may be out of range
    const yearShift = Math.floor(idx / nMonths);
    idx = ((idx % nMonths) + nMonths) % nMonths;           // wrap into 0..nMonths-1
    const targetMonth = idx + 1, targetYear = c.year + yearShift;
    const clampedDay = Math.min(c.day, cal.months[idx].days);
    return calToEpoch(targetYear, targetMonth, clampedDay, cal);
  }
  const d = new Date((epochDay || 0) * 86400000);
  const y = d.getUTCFullYear(), m = d.getUTCMonth(), day = d.getUTCDate();
  const lastOfTarget = new Date(utcMs(y, m + delta + 1, 0)).getUTCDate();
  return Math.floor(utcMs(y, m + delta, Math.min(day, lastOfTarget)) / 86400000);
}

// Pure: map dated items onto a month's 42-cell calendar grid for the agenda
// Calendar view. Items are placed by primary date (it.epochDay); a cell carries
// all items that fall on its day. Returns 42 cells (6 weeks × 7 cols, Sunday-
// aligned — see calendarMonthGrid): [{ epochDay, dom, inMonth, isToday, isPast,
// items:[…] }]. `monthEpoch` is any day in the month to show. Node-testable.
function agendaMonthCells(items, monthEpoch, today = null, cal = activeCalendar()) {
  if (today == null) today = dueDateToday(cal);   // resolved here so it reads the SAME calendar
  const byDay = new Map();
  for (const it of (items || [])) {
    if (it.epochDay == null) continue;
    if (!byDay.has(it.epochDay)) byDay.set(it.epochDay, []);
    byDay.get(it.epochDay).push(it);
  }
  // The grid's shape AND its dom/inMonth come from ONE calendar, or a fiction month
  // gets the wrong day numbers (#527).
  const anchor = cal && epochToCal(Math.round(monthEpoch || 0), cal);
  if (anchor) {
    return calendarMonthGrid(monthEpoch, cal).map(ep => {
      const cc = epochToCal(ep, cal);
      return {
        epochDay: ep,
        dom: cc.day,
        inMonth: cc.month === anchor.month && cc.year === anchor.year,
        isToday: ep === today,
        isPast: ep < today,
        items: byDay.get(ep) || [],
      };
    });
  }
  const vm = new Date((monthEpoch || 0) * 86400000).getUTCMonth();
  return calendarMonthGrid(monthEpoch, null).map(ep => {
    const d = new Date(ep * 86400000);
    return {
      epochDay: ep,
      dom: d.getUTCDate(),
      inMonth: d.getUTCMonth() === vm,
      isToday: ep === today,
      isPast: ep < today,
      items: byDay.get(ep) || [],
    };
  });
}

// Pure: build the Week view — 7 day cells (Sun→Sat) for the week containing weekEpoch,
// plus an `earlier` bucket for still-relevant items dated BEFORE this week (overdue
// deadlines and started-but-not-done ranges) so nothing hides off the left edge. Each
// item is placed by its primary date (it.epochDay). Node-testable.
function agendaWeekCells(items, weekEpoch, today = null, cal = activeCalendar()) {
  if (today == null) today = dueDateToday(cal);   // resolved here so it reads the SAME calendar
  const base = (weekEpoch == null ? today : weekEpoch);
  // The week is the ACTIVE calendar's week (#527): its own length, its
  // own weekday-0 anchor — not a hardcoded Gregorian Sunday-aligned 7. One calendar throughout.
  const bc = cal && epochToCal(base, cal);
  const len = bc ? cal.week.length : 7;
  const start = base - (bc ? bc.weekday : new Date(base * 86400000).getUTCDay());   // back up to weekday 0
  const byDay = new Map();
  const earlier = [];
  for (const it of (items || [])) {
    if (it.epochDay == null) continue;
    if (it.epochDay < start) { if (!it.done) earlier.push(it); continue; }   // spilled off the left
    if (it.epochDay >= start + len) continue;                                // next week or later
    if (!byDay.has(it.epochDay)) byDay.set(it.epochDay, []);
    byDay.get(it.epochDay).push(it);
  }
  earlier.sort((a, b) => a.epochDay - b.epochDay);   // most-overdue first
  const days = [];
  for (let i = 0; i < len; i++) {
    const ep = start + i;
    if (bc) {
      const cc = epochToCal(ep, cal);
      days.push({ epochDay: ep, dom: cc.day, dow: cc.weekday, isToday: ep === today, isPast: ep < today, items: byDay.get(ep) || [] });
    } else {
      const d = new Date(ep * 86400000);
      days.push({ epochDay: ep, dom: d.getUTCDate(), dow: d.getUTCDay(), isToday: ep === today, isPast: ep < today, items: byDay.get(ep) || [] });
    }
  }
  return { start, days, earlier };
}

// Pure: for a day's items, split into active-first order (done sinks) and a {todo, done}
// count. `todo` = items to do that day (not done); `done` = items marked complete. Used by
// the Week/Month cells to show a "x to do · y done" summary and to prioritise active items
// when a cell overflows. Node-testable.
function agendaDayStats(items) {
  const list = items || [];
  let done = 0;
  for (const it of list) if (it.done) done++;
  // active first, then done; both keep incoming (chronological) order via a stable sort
  const ordered = list.slice().sort((a, b) => (a.done ? 1 : 0) - (b.done ? 1 : 0));
  return { ordered, todo: list.length - done, done };
}
// Pure: shift a week by `delta` weeks — 7-day steps under Gregorian, week.length-day steps
// under the active calendar (#527: a 10-day fiction week must advance 10). Node-testable.
function addWeeks(epochDay, delta, cal = activeCalendar()) {
  return (epochDay == null ? dueDateToday(cal) : epochDay) + delta * (cal ? cal.week.length : 7);
}

// ─── recurring tasks (#462) ───────────────────────────────────────────────────
// A reserved `repeat` property (same model as due/start/check) holds a tiny recurrence
// phrase. parseRepeat is the pure, null-on-miss core (mirrors parseDueDate): it returns a
// small descriptor, never applies it. The closed grammar (P5 sign-off, ux-discipline.md §2):
//   INTERVAL:  every [N] day|week|month|year   (+ daily/weekly/monthly/yearly = every 1 …)
//   WEEKDAY:   every <weekday>[,<weekday>…]     (e.g. "every Monday", "every Tue,Fri")
//   MONTHDAY:  every month on the <Nth> | monthly on the <Nth>   (1..31, clamped per month)
// Descriptors: {kind:'interval', unit:'day'|'week'|'month'|'year', n}
//              {kind:'weekday', days:[0..6…]}          (0=Sun … 6=Sat, sorted, deduped)
//              {kind:'monthday', day:1..31}
const _WD = { sunday:0, sun:0, monday:1, mon:1, tuesday:2, tue:2, tues:2, wednesday:3, wed:3,
  thursday:4, thu:4, thur:4, thurs:4, friday:5, fri:5, saturday:6, sat:6 };
const _UNIT_ALIAS = { daily:'day', weekly:'week', monthly:'month', yearly:'year' };
function parseRepeat(val) {
  if (val == null) return null;
  let s = String(val).trim().toLowerCase().replace(/\s+/g, ' ');
  if (!s) return null;
  // bare aliases: daily / weekly / monthly / yearly → every-1-unit
  if (_UNIT_ALIAS[s]) return { kind: 'interval', unit: _UNIT_ALIAS[s], n: 1 };
  // "monthly on the 15th" / "every month on the 1st"
  let m = s.match(/^(?:monthly|every month) on the (\d{1,2})(?:st|nd|rd|th)?$/);
  if (m) { const d = +m[1]; return (d >= 1 && d <= 31) ? { kind: 'monthday', day: d } : null; }
  // everything else starts with "every"
  m = s.match(/^every (.+)$/);
  if (!m) return null;
  const rest = m[1];
  // interval: "[N] day|week|month|year" (plural tolerated)
  const iv = rest.match(/^(?:(\d{1,3}) )?(day|week|month|year)s?$/);
  if (iv) { const n = iv[1] ? +iv[1] : 1; return (n >= 1 && n <= 366) ? { kind: 'interval', unit: iv[2], n } : null; }
  // weekday list: "monday" / "tue,fri" / "mon, wed, fri"
  const parts = rest.split(',').map(p => p.trim()).filter(Boolean);
  if (parts.length && parts.every(p => p in _WD)) {
    const days = [...new Set(parts.map(p => _WD[p]))].sort((a, b) => a - b);
    return { kind: 'weekday', days };
  }
  return null;
}

// Given a repeat descriptor and the occurrence's OWN date (the old due, fixed-cadence base),
// return the NEXT occurrence's epoch-day. Anchored off `fromEpochDay` (not "today"), so a late
// completion doesn't drift the schedule; but if that next date is still ≤ today (task was very
// overdue), snap forward until it lands strictly after today so it never reschedules to the past.
// Pure + Node-testable. `today` is injectable for tests.
function nextOccurrence(desc, fromEpochDay, today = null, cal = activeCalendar()) {
  if (!desc || fromEpochDay == null) return null;
  if (today == null) today = dueDateToday(cal);   // resolved here so it reads the SAME calendar
  const step = (from) => {
    if (desc.kind === 'interval') {
      if (desc.unit === 'day')   return from + desc.n;
      if (desc.unit === 'week')  return addWeeks(from, desc.n, cal);
      if (desc.unit === 'month') return addMonths(from, desc.n, cal);
      // a fiction year is its OWN length (#527: addMonths(n*12) would walk 12 fiction
      // months, 1.2 years on a 10-month calendar). All fiction years are equal (no leap in
      // Tier 1), so a whole-year step preserves the month/day exactly.
      if (desc.unit === 'year')  return cal ? from + desc.n * calYearLength(cal) : addMonths(from, desc.n * 12, null);
    }
    if (desc.kind === 'weekday') {
      if (cal) {
        // fiction weekdays: desc.days are indices into THIS calendar's week (a fiction has no
        // "Monday"). An index past week.length can never occur — skipped; none valid → null
        // (the caller reads null as "no next occurrence"), never a garbage +8.
        const cc = epochToCal(from, cal);
        if (!cc) return null;
        const len = cal.week.length;
        let best = Infinity;
        for (const d of desc.days) {
          if (!Number.isInteger(d) || d < 0 || d >= len) continue;
          const off = ((d - cc.weekday) % len + len) % len || len;
          if (off < best) best = off;
        }
        return Number.isFinite(best) ? from + best : null;
      }
      const wd = new Date(from * 86400000).getUTCDay();
      // smallest positive offset to one of the target weekdays
      let best = 8;
      for (const d of desc.days) { const off = ((d - wd) % 7 + 7) % 7 || 7; if (off < best) best = off; }
      return from + best;
    }
    if (desc.kind === 'monthday') {
      if (cal) {
        // next fiction month's clamped Nth (wrapping the year), same shape as the Gregorian arm
        const cc = epochToCal(from, cal);
        if (!cc) return null;
        const n = cal.months.length;
        const mIdx = cc.month % n;                                   // 0-based index of the NEXT month
        const yr = cc.year + (cc.month === n ? 1 : 0);
        return calToEpoch(yr, mIdx + 1, Math.min(desc.day, cal.months[mIdx].days), cal);
      }
      // next month's clamped Nth (from the 1st of the month AFTER `from`, then set the day)
      const d = new Date(from * 86400000);
      const y = d.getUTCFullYear(), mo = d.getUTCMonth();
      const lastOfNext = new Date(utcMs(y, mo + 2, 0)).getUTCDate();
      return Math.floor(utcMs(y, mo + 1, Math.min(desc.day, lastOfNext)) / 86400000);
    }
    return null;
  };
  let next = step(fromEpochDay);
  if (next == null) return null;
  // guard against a stale base leaving `next` in the past: advance until strictly future.
  let guard = 0;
  while (next != null && next <= today && guard++ < 500) next = step(next);
  return next;
}

// Human-readable phrase for a repeat descriptor (dialog preview + toast). Pure.
const _WD_NAME = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
function describeRepeat(desc, cal = activeCalendar()) {
  if (!desc) return '';
  if (desc.kind === 'interval') {
    const u = desc.unit;
    return desc.n === 1 ? `every ${u}` : `every ${desc.n} ${u}s`;
  }
  // weekday NAMES come from the active calendar (#527): a fiction has no "Monday"; unnamed
  // fiction weekdays fall back to calWeekdayName's ordinal ("Day 3"), never undefined.
  if (desc.kind === 'weekday') return 'every ' + desc.days.map(d => cal ? calWeekdayName(cal, d) : _WD_NAME[d]).join(', ');
  if (desc.kind === 'monthday') {
    const ord = ordinalSuffix(desc.day);
    return `monthly on the ${desc.day}${ord}`;
  }
  return '';
}
// 1→st 2→nd 3→rd 4→th … 11-13→th. Pure.
function ordinalSuffix(n) {
  const t = n % 100;
  if (t >= 11 && t <= 13) return 'th';
  return ['th','st','nd','rd'][n % 10] || 'th';
}

// Pure: a non-colour urgency cue prefixed onto agenda labels (the visual twin of
// the aria-label, which already states urgency). Only the critical 'overdue'
// state earns a marker; the rest return '' so the cue stays meaningful (P3-4).
// Node-testable.
function urgencyMark(state) {
  return state === 'overdue' ? '! ' : '';
}

// Pure: the urgency state the AGENDA should render for an item, given done-ness.
// A done item (checked `- [x]` or a DONE/sequence-done keyword) is no longer urgent:
// a past deadline that's already met is NOT overdue, so collapse 'overdue' (and any
// other live-urgency state) to 'done'. The `.done` class still dims/strikes it; this
// just stops the red. A non-done item keeps its date-derived state. Node-testable.
function agendaState(it) {
  return it && it.done ? 'done' : (it ? it.state : 'none');
}

// Pure: the agenda badge label for an item. A done item's "Nd overdue" is wrong (the
// deadline was met), so a done + overdue item reads "done" instead; otherwise the
// date-derived label (e.g. "3d overdue", "Tomorrow") stands. Node-testable.
function agendaLabel(it) {
  if (it && it.done && it.state === 'overdue') return 'done';
  return it ? it.label : '';
}


// start with so the format continues (a new to-do gets its `- [ ]`, a new quote
// its `> `). Keyword form continues with the same #keyword; #DONE restarts as
// #FIRST (the new task isn't done). '' = no aid — plain text, type markdown yourself.
function continuationPrefix(text, seqs = allSequences()) {
  const s = text == null ? '' : String(text);
  // resolve the keyword against the GIVEN sequences (not the doc-default set),
  // so the explicit-seqs form is a pure function of its arguments
  const km = s.match(LEAD_WORD_RE);
  const sq = km ? sequenceForKeyword(km[1], seqs) : null;
  // a done keyword restarts at its sequence's FIRST state (#DONE → #TODO)
  if (sq) return '#' + (keywordIsDone(km[1], seqs) ? sq.states[0] : km[1]) + ' ';
  if (TASK_FIRST_RE.test(s)) return '- [ ] ';
  if (OL_RE.test(s.split('\n', 1)[0])) return '1. ';
  if (s.startsWith('> ')) return '> ';
  return '';
}

// Legacy migration: a `_type="todo"` node from before the markdown-first refactor
// carried its to-do-ness in the type flag alone. Write the task marker into the
// text so the node is self-consistent (runs once per load via migrateNodePrefixes).
function migrateTodoText(text, checked) {
  const s = text == null ? '' : String(text);
  if (parseTodo(s).keyword || TASK_FIRST_RE.test(s)) return s;
  return (checked ? '- [x] ' : '- [ ] ') + s;
}

// Render a whole-node code block (node.type === 'code'). The text is `\`\`\`` +
// content; this strips an optional language token on the opening line and an
// optional closing `\`\`\`` fence, so a pasted ```lang … ``` block renders cleanly
// instead of showing the literal language tag and trailing fence.
function codeNodeHTML(node) {
  // Tokens back to the source the user typed (#1463 A4). A code block is LITERAL text, so the thing
  // to show is the authored `{2d6}` — not the opaque `[[dice:rm224ex2]]` the model stores, which is
  // an internal name that means nothing to a reader and cannot be typed back. Reuses #1467's pure
  // core rather than growing a second
  // unfolder: `node.text` is untouched, so converting away still restores the pill with its frozen
  // roll.
  const { lang, body } = codeBlockSource(node);
  const esc = body.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  return `<pre class="md-code"><code${lang ? ` class="language-${escQ(lang)}"` : ''}>${esc}</code></pre>`;
}

// The code-block reader, as a pure core, because THREE surfaces need it (#1493).
// Input is the text with its leading ``` already dropped (textForDisplay's job); output separates an
// optional language token on line 1 from the body, and drops an optional closing fence.
//
// The ONE reading of a code block: its SOURCE, fence and language stripped. Every surface that shows
// a code block calls this, so the screen, the Markdown export and the web page cannot show three
// different strings for one literal block. A code block is
// literal text (#1463 A4), so resolving its pills to values would contradict the block's own meaning; and
// keeping the source means an exported block re-imports as a working pill rather than a dead number.
function codeBlockSource(node) {
  return codeBlockParts(unfoldTokensIn(textForDisplay(node), node));
}

const CODE_OPEN_RE = /^(`*|~{3,})([\w+-]*)[ \t]*\r?\n/;
function codeFenceLines(node) {   // which fences stand on a line of their own: lines the editor shows and the closed box does not
  const text = unfoldTokensIn(textForDisplay(node), node), { body } = codeBlockParts(text), top = CODE_OPEN_RE.test(text);
  const end = text.split('\n').length - (body ? body.split('\n').length : 0) - top > 0;
  return [top && 'top', end && 'end'].filter(Boolean).join(' ');
}
function codeBlockParts(text) {
  let t = String(text == null ? '' : text);
  // #1738: the opening fence is the stripped ``` plus any extra backticks, or a ~~~ fence; the
  // closing fence is the same character and at least as long (CommonMark), so an inner ``` stays code.
  const om = t.match(CODE_OPEN_RE);   // rest of the fence, then a lone language token
  const fence = om && om[1][0] === '~' ? om[1] : '```' + (om ? om[1] : '');
  const lang = om ? om[2] : '';
  if (om) t = t.slice(om[0].length);
  t = t.replace(new RegExp('\\r?\\n?\\' + fence[0] + '{' + fence.length + ',}[ \\t]*$'), '');   // drop a closing fence
  return { lang, body: t, fence };
}

// #1470: the two attributes every focusable control rendered INSIDE a point carries, as ONE string
// so they cannot come apart. `tabindex="-1"` makes it reachable by assistive tech and by our own
// focus() calls; `contenteditable="false"` makes it an ATOMIC island the editing host will not
// swallow. Both are needed and only the first looks necessary.
//
// What the missing half costs: with the control still editable, Chromium retargets focus to the
// editing host on the first keystroke, BEFORE keydown is dispatched. The keyboard twin in onKeyDown
// then reads `e.target` as the point itself, skips its branch, and Enter falls through to "split the
// point" -- so pressing Enter on a footnote marker typed the footnote into the document instead.
// It only bites while the host has no selection yet, i.e. on a point never focused this session,
// which is every point on a freshly loaded document.
//
// Measured across the whole family (driven, one fresh page each): the five artifact pills, the
// node link and the pill pencils already carried it and behaved; .fn-ref, .clock, .act-pill,
// .hashtag, .md-task-check, .md-spoiler, .todo-state, .todo-prio, .meter-bad and .web-img-blocked
// did not, and all TEN split the point. A driven census in tests/browser.mjs now enumerates the
// family, and a source ratchet reads the keyboard twins in onKeyDown so the eleventh cannot ship.
//
// The RULE is the contenteditable half; the tabindex is each control's own business, and two
// members take the first without the second. `.md-task-check` is a native <input type=checkbox>,
// already focusable, and -1 would pull a natively tabbable control OUT of the Tab order to fix a
// bug it does not have. `.web-img-blocked` deliberately carries tabindex="0" because a blocked
// image is a consent prompt worth tabbing to. Both write `contenteditable="false"` themselves.
const INLINE_CTL = 'contenteditable="false" tabindex="-1"';

// Whether this row may need positional variables or document grammar. Conservatively keep
// context for every artifact/foreign-link token and raw brace, including escaped/code text.
// Same-document links need none at the outer row: mirrors bind their TARGET's scope in
// renderNodeInline, and raw-brace diagnostics can collect rules on demand in mdInline.
function needsScopedRenderContext(text) {
  return /\[\[(?!#)|\{/.test(text || '');
}

// An Org-keyword line: its state badge and priority chip, then the body as normal markdown.
function todoLineHtml(keyword, priority, body) {
  const kw = keyword.toLowerCase();
  // done-states of ANY sequence get the muted "done" look (DONE keeps its own class)
  const doneCls = keywordIsDone(keyword) ? ' todo-state-isdone' : '';
  const heldCls = !doneCls && keywordIsHeld(keyword) ? ' todo-state-isheld' : '';   // UXP-161: held reads muted
  // UXP-177: the badge is a real click-to-open control (→ showTodoPicker), so it carries the pill
  // a11y kit — role/tabindex/name/title — and gets an Enter/Space keydown twin in the content
  // handler (beside its mousedown, caret invariant). tabindex="-1" = programmatic/AT focus, as
  // every peer inline chip uses.
  const badge = `<span class="todo-state todo-state-${kw}${doneCls}${heldCls}" data-todo-state="${keyword}" role="button" ${INLINE_CTL} aria-label="State: ${keyword}. Change state or priority" title="Change state or priority">${keyword}</span>`;
  const chip = priority ? `<span class="todo-prio todo-prio-${priority.toLowerCase()}" role="button" ${INLINE_CTL} aria-label="Priority ${priority}. Change state or priority" title="Change state or priority">${priority}</span>` : '';
  const bodyHtml = mdToHtml(body || '');
  // inject badges inside the first block-open tag so they flow inline with the text
  const m = bodyHtml.match(/^(<(?:p|li|h[1-6]|blockquote|div)[^>]*>)/);
  return m ? m[1] + badge + chip + bodyHtml.slice(m[1].length) : badge + chip + bodyHtml;
}

// Render a node's display HTML with its dice/markov/grammar data in scope so
// inline tokens ([[dice:KEY]] etc.) can resolve. mdToHtml is synchronous, so
// the globals are safe (no re-entrance).
function renderContentHTML(node) {
  // Per-row boundary: a pill renderer that throws on a malformed record (a shared file, or a tampered
  // autosave that skipped arrAttr) costs THIS row its pills, not the whole render (which would abort,
  // get autosaved, and then throw again on every boot).
  let html;
  try {
    _longDecimalShown = null;   // #1584: only a pill THIS paint shows may teach the decimals door
    const needsScope = needsScopedRenderContext(node.text);
    const docVars = collectVars();
    // Positional resolution (Stage B): this node's pills resolve {name} against the variables
    // visible AT this node (declarations above it), not the document-wide last-wins map. The
    // render-path readers (renderVarPill, the math-pill eval below) use renderVarMap; search /
    // check eval use the document-wide collectVars() (#1581: never this snapshot, see globalVarMap).
    // Plain rows do not use grammar: rules null clears the previous row's snapshot; a mirrored
    // target's raw-brace diagnostics can request the current cached rules through mdInline's fallback.
    html = withRenderContext(node, {
      docVars,
      rules:   needsScope ? collectRules() : null,
      vars:    needsScope ? varMapAt(node) : docVars,
      posVars: needsScope ? renderPosVarMaps(node) : null,   // #767: declarations within this point
    }, () => {
    // Pass the RAW text (with any `# `, `> ` prefix intact) so mdToHtml renders the
    // block element itself — headings/quotes are markdown-driven now, not CSS-on-prefix.
    // Whole-node code blocks get their own fence-aware renderer.
    // An Org keyword at the start of the TEXT (markdown-first — no type gate): render
    // keyword badge + priority chip, then the body (sans keyword) as normal markdown.
    if (node.type === 'code') {
      html = codeNodeHTML(node);
    } else {
      const { keyword, priority, body } = parseTodo(node.text);
      if (keyword) {
        html = todoLineHtml(keyword, priority, body);
      } else if (node.type === 'ol') {
        // Strip N. prefix before mdToHtml; the .ol-num DOM span provides the visual
        // ordinal (display-computed from sibling position, UXP-25)
        const om = node.text.match(/^\s*\d+\.\s+([\s\S]*)/);
        html = mdToHtml(om ? om[1] : node.text);
      } else {
        html = mdToHtml(node.text);
      }
    }
    return html;
    });
  } catch (e) {
    console.error('renderContentHTML: row', node && node.id, 'shown as plain text:', e);
    html = escHtml(node.text);
  }
  // #1832: withRenderContext put back the per-point globals (#451: on a throw too).
  sayLongDecimalShown();
  return html;
}

// Count display-only `{name}` references to a variable across the document (the
// declaration nodes themselves are excluded — a reference has an empty expr). Used by the
// typed-declaration ripple warning to say "N references". Pure walk over the live tree.
function countVarRefs(name) {
  const target = (name || '').toLowerCase();
  let n = 0;
  (function walk(node) {
    if (!node) return;
    for (const v of node.vars || []) {
      if (!v.expr && (v.name || '').toLowerCase() === target) n++;
    }
    for (const c of node.children || []) walk(c);
  })(root);
  return n;
}

// Snapshot a node's TYPED variable declarations as name→displayValue, for before/after
// comparison on edit-commit (the ripple warning). Value = the frozen pick `rolled` or the
// formula `expr`. Only typed declarations participate (dialog vars edit via the dialog).
function typedVarDeclSnapshot(node) {
  const m = Object.create(null);
  for (const v of node.vars || []) {
    if (v.typed && v.name && v.expr) m[v.name.toLowerCase()] = v.kind === 'pick' ? String(v.rolled ?? '') : v.expr;
  }
  return m;
}

// Ripple warning for a typed `{name := expr}` declaration edited in this node (O1a):
//  - VALUE change (same name, new value), references exist  → announce-after (non-blocking).
//  - RENAME (old name gone, references to it now orphaned)  → announce + confirm-after with
//    one-click Undo (the edit already committed; Undo reverts via the recorded text edit).
// `before` is the name→value map captured pre-edit; `node` is post-promote; `prevText` is the
// pre-edit text for the revert. Reference counts use the just-rebuilt tree (post-markDirty the
// caller bumps _varsVer; we count against `root` which already includes this node's new text).
function warnVarDeclRipple(node, before, prevText) {
  const after = typedVarDeclSnapshot(node);
  // VALUE changes: a name present before and after with a different value.
  for (const nm of Object.keys(after)) {
    if (nm in before && before[nm] !== after[nm]) {
      const refs = countVarRefs(nm);
      if (refs > 0) announce(`Updated ${nm}. ${refs} reference${refs === 1 ? '' : 's'} now show${refs === 1 ? 's' : ''} ${after[nm]}.`);   // #616: conjugate the verb on the count
    }
  }
  // RENAMES: a name present before but gone after, whose references are now orphaned. Only
  // warn when it looks like a rename (the declaration didn't simply get deleted — a new typed
  // decl with the OLD value appeared), and only when references actually existed.
  for (const nm of Object.keys(before)) {
    if (nm in after) continue;                       // still declared → not a rename-away
    const refs = countVarRefs(nm);                   // references to the OLD name, now undefined
    if (refs === 0) continue;                        // nothing orphaned → silent
    const newName = Object.keys(after).find(k => !(k in before) && after[k] === before[nm]);
    const what = newName ? `Renamed ${nm} to ${newName}.` : `Removed ${nm}.`;
    announce(`${what} ${refs} reference${refs === 1 ? '' : 's'} ${refs === 1 ? 'is' : 'are'} now undefined.`);
    // Confirm-after with revert. The edit already stands; offer a keyboard-solvable undo.
    openConfirmDialog({
      title: newName ? 'Rename variable?' : 'Remove variable?',
      message: `${what} ${refs} point${refs === 1 ? '' : 's'} that reference${refs === 1 ? 's' : ''} ${nm} now show${refs === 1 ? 's' : ''} an undefined variable. Keep this change or undo it?`,
      confirmLabel: 'Keep', cancelLabel: 'Undo',
    }).then(keep => {
      if (keep) return;
      // Undo: restore the pre-edit text for this node and re-render.
      node.text = prevText;
      resetDocCaches(); buildIndex(root, null); markDirty(); render();
      announce(`Reverted. ${nm} restored.`);
    });
    break; // one rename warning per commit is enough
  }
}

// Identify shadowed declarations POSITIONALLY (Stage B) from the ordered events stream
// ({name, key, isDecl} in document order). A declaration is shadowed ONLY when a LATER
// same-name declaration exists AND no reference falls in its range (after it, before that
// later declaration). With no later declaration, nothing shadows it: a variable consumed
// only by math/grammar pills (which emit no reference events) stays LIVE, and the
// "Shadowed by a later declaration" tooltip is true by construction (#403). Pure, Node-testable.
function shadowedDeclKeys(events) {
  const out = new Set();
  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    if (!e.isDecl) continue;
    let live = false, laterDecl = false;
    for (let j = i + 1; j < events.length; j++) {
      if (events[j].name !== e.name) continue;
      if (events[j].isDecl) { laterDecl = true; break; }  // the next same-name declaration ends the range
      live = true; break;                                  // a reference falls in range
    }
    if (!live && laterDecl) out.add(e.key);
  }
  return out;
}

// Walk the entire tree in document order, evaluating each [[var:KEY]] token's
// expression to build a name→number map available in math and dice formulas.
// Variables may reference OTHER variables (e.g. area = pi*r^2 where r is a var);
// references are resolved lazily and reference cycles (a→b→a) are detected and
// broken instead of overflowing the stack. Result is cached per markDirty() gen.
// #1146: how many display-only references to `name` would be left with no value if the
// document's declarations of that name were gone. Freezing a DECLARATION pill to text drops its
// record (pruneArtifacts), so the name leaves collectVars and every {name} elsewhere degrades to
// the `var-undef` dash. The references DO say so on their own (dashed --del border, "Variable not
// found. Click to edit"), but they can be anywhere in the document, including off screen, so the
// destructive action names them.
//
// Counted POSITIONALLY, because that is how a reference actually resolves: `{name}` reads the
// nearest declaration ABOVE it in document order (#767 renderPosVarMaps / Stage B), not the
// document-wide last-win: with the surviving declaration BELOW the
// reference, the reference reads the dash. So walk in
// pre-order and count references that have seen no declaration of the name yet.
// DOM-free: takes a root, walks the same [[var:key]] + node.vars pairing collectVars does.
// #1418: does this expression NAME this variable? The same identifier scan mathErrorReason uses --
// a dotted name is ONE identifier, and a name followed by '(' is a function call, not a variable --
// lifted here so the orphan count and the error reason agree about what a reference is. Pure.
function exprNamesVar(expr, name) {
  const nm = String(name || '').toLowerCase();
  if (!nm) return false;
  const s = String(expr || '');
  const re = /[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*/g;
  let m;
  while ((m = re.exec(s)) !== null) {
    if (/^\s*\(/.test(s.slice(re.lastIndex))) continue;   // a call, not a variable
    if (m[0].toLowerCase() === nm) return true;
  }
  return false;
}

function orphanedVarRefCount(rootNode, name) {
  const nm = String(name || '').toLowerCase();
  if (!nm) return 0;
  let orphans = 0, declaredAbove = false;
  (function walk(node) {
    if (!node) return;
    const re = /\[\[var:([a-z0-9]+)\]\]/gi;
    let m;
    while ((m = re.exec(node.text || '')) !== null) {
      const v = node.vars?.find(v => v.key === m[1]);
      if (!v?.name || v.name.toLowerCase() !== nm) continue;
      if (v.expr) declaredAbove = true;            // a declaration covers every reference after it
      else if (!declaredAbove) orphans++;          // a reference with nothing above it has no value
    }
    // A reference is a reference whichever engine holds it (#1418): count the EXPRESSION pills that
    // name it too, or freezing a declaration says "nothing broken" while `{= total * 2}` drops to #ERR.
    //
    // Within a single point the var tokens are read before the expressions, so a point that both
    // declares and uses the name on one line is treated as declaration-first. That is the common
    // reading order and the count is a warning rather than a contract; it is not worth a second pass.
    for (const rec of [...(node.math || []), ...(node.est || [])])
      if (node.text.includes(`[[math:${rec.key}]]`) || node.text.includes(`[[est:${rec.key}]]`))
        if (!declaredAbove && exprNamesVar(rec.expr, nm)) orphans++;
    // a variable whose own expression names it breaks too, and its dependents after it -- counted
    // one level, which is what the sentence can honestly claim.
    for (const v of node.vars || [])
      if (v.expr && v.name && v.name.toLowerCase() !== nm && node.text.includes(`[[var:${v.key}]]`)
          && !declaredAbove && exprNamesVar(v.expr, nm)) orphans++;
    for (const c of node.children || []) walk(c);
  })(rootNode);
  return orphans;
}

// #1146: the sentence appended to the freeze's own confirmation. Empty when nothing broke, so
// the common case reads unchanged. Names the remedy (undo), per the house rule
// that a message names the fix and not just the miss. AP punctuation, no em dash.
function freezeOrphanNote(name, n) {
  if (!n || n < 1) return '';
  return ` ${n} point${n === 1 ? '' : 's'} using ${name} now show${n === 1 ? 's' : ''} no value. Undo to put it back.`;
}

function collectVars(rootNode) {
  const useCache = rootNode === undefined;
  if (useCache) rootNode = root;
  if (useCache && _varsCacheVer === _varsVer) return _varsCached;
  // Pass 1: gather declarations in document order (last declaration of a name wins).
  // All name-keyed maps are null-proto: VAR_NAME_RE accepts `constructor`/`__proto__`,
  // and on a plain object those hit Object.prototype (`'constructor' in {}` is true,
  // `allKeysForName.constructor` is a truthy function — `||= []` skips, `.push` throws).
  const defs = Object.create(null);         // lowercase name -> expr string (last wins)
  const pickVals = Object.create(null);     // lowercase name -> frozen rolled string (random picks only)
  const dists = Object.create(null);        // lowercase name -> distribution record (#952 — the sibling lane)
  const order = [];        // names in first-seen order, for deterministic resolution
  const lastKeyForName = Object.create(null); // name -> key of last declaration seen
  const allKeysForName = Object.create(null); // name -> [all keys seen]
  // Ordered event stream for positional shadowing: each declaration and each reference,
  // in document order, as { name, key, isDecl }. A declaration is "shadowed" (dead) only if
  // NO reference falls in its range — between it and the next same-name declaration (Stage B).
  const events = [];
  const propScopes = Object.create(null), ancStack = [];   // #1657: props at each name's declaring point
  // #1870: per name, the last declaration whose expression does not read the name itself. A later
  // `{hp := hp - 1}` loops, and that must not erase a valid `{hp := 10}` for every doc-wide reader.
  const stable = Object.create(null);
  function gather(node) {
    const re = /\[\[var:([a-z0-9]+)\]\]/gi;
    let m, ps;
    while ((m = re.exec(node.text)) !== null) {
      const v = node.vars?.find(v => v.key === m[1]);
      if (!v?.name) continue;
      const nm = v.name.toLowerCase();
      if (v.expr) {              // declaration
        if (!(nm in defs)) order.push(nm);
        defs[nm] = v.expr;
        // A random pick's value is its frozen `rolled` string, never an evaluation
        // of expr (which holds the grammar source). Last declaration of a name wins
        // across kinds, so a later formula clears an earlier pick and vice versa.
        if (v.kind === 'pick') pickVals[nm] = String(v.rolled ?? '');
        else delete pickVals[nm];
        // #952: a distribution declaration claims the name in the sibling lane and, because a
        // later formula/pick of the same name must clear it, the delete is unconditional first.
        const lane = varLaneRec(v); if (lane) dists[nm] = lane; else delete dists[nm];   // G5: a captured roll's faces too
        propScopes[nm] = ps ??= resolveNodeScope(node, ancStack.slice().reverse());
        if (v.kind === 'pick' || !exprNamesVar(v.expr, nm)) stable[nm] = { expr: v.expr, pick: pickVals[nm], lane, ps: propScopes[nm] };
        lastKeyForName[nm] = v.key;
        (allKeysForName[nm] ||= []).push(v.key);
        events.push({ name: nm, key: v.key, isDecl: true });
      } else {                  // display-only reference
        events.push({ name: nm, key: v.key, isDecl: false });
      }
    }
    // A variable base projects its rows as dotted defs at ITS document position (the same
    // last-wins ordering as any declaration). Not pushed into `events`: there is no
    // per-name [[var:]] pill to shadow-mark (cosmetic gap, documented in bases-direction).
    if (isVarBase(node)) {
      for (const d of varBaseDefsMemo(node)) {
        if (!(d.name in defs)) order.push(d.name);
        defs[d.name] = d.expr;
        if (d.pick !== undefined) pickVals[d.name] = d.pick;
        else delete pickVals[d.name];
        delete dists[d.name];   // #952: a base row redeclaring the name clears any distribution above it
        delete propScopes[d.name];
      }
    }
    ancStack.push(node);
    for (const c of node.children) gather(c);
    ancStack.pop();
  }
  // Pack variables (formula-only) declared FIRST, so a document var of the same name
  // overrides on collision (last-wins). They resolve through the same evalMath +
  // cycle-detection path below, so a bad/cyclic pack expr fails visibly like any var.
  for (const pv of packVarDefs(rootNode?.plugins)) {
    const nm = pv.name.toLowerCase();
    if (!(nm in defs)) order.push(nm);
    defs[nm] = pv.expr;
    if (pv.kind === 'pick') pickVals[nm] = String(pv.rolled ?? '');   // #585: a pack pick var resolves to its frozen roll
    else delete pickVals[nm];
  }
  if (rootNode?.children) for (const c of rootNode.children) gather(c);
  let { resolved, cycles } = resolveVarDefs(defs, pickVals, order, propScopes);
  // #1870: a name whose last declaration loops reads its last declaration that does not, document-wide.
  // The loop stays in `cycles`, so the looping pill and the panel still say so.
  const back = [...cycles].filter(nm => stable[nm] && stable[nm].expr !== defs[nm]);
  if (back.length) {
    const d2 = Object.assign(Object.create(null), defs);   // defs stays the active exprs the panel shows
    for (const nm of back) {
      const st = stable[nm];
      d2[nm] = st.expr;
      if (st.pick !== undefined) pickVals[nm] = st.pick; else delete pickVals[nm];
      if (st.lane) dists[nm] = st.lane; else delete dists[nm];
      if (st.ps) propScopes[nm] = st.ps; else delete propScopes[nm];
    }
    resolved = resolveVarDefs(d2, pickVals, order, propScopes).resolved;
  }
  attachVarDists(resolved, dists);
  // Only the live-document pass owns the display globals. An explicit-root call
  // (e.g. workspace search resolving a FOREIGN doc's vars) must not clobber them:
  // the next live collectVars() returns early on the still-valid cache and never
  // refreshes these, so a foreign write would persist into the current doc's var
  // panel / pill markers until the next markDirty().
  if (useCache) {
    _varShadowedKeys = shadowedDeclKeys(events);
    _varActiveExprs  = defs;
    _varCycles       = cycles;
    _varsCacheVer = _varsVer; _varsCached = resolved;
  }
  return resolved;
}

// Positional variable resolution (Stage B): the map of variables visible AT a given node,
// i.e. resolved from only the declarations that PRECEDE targetNode in document (depth-first)
// order, nearest-preceding winning. A {name} reference reads the last declaration of `name`
// above it, not one global value — so the same name can hold different values at different
// points in the document (the deliberate model change recorded in
// guidance/typed-var-declaration-proposal.md §9 / generation-direction.md §2).
//
// The map at a node depends only on HOW MANY declaring points precede it (its own included), so
// varDeclIndex walks the document once per _varsVer generation and the resolved maps are cached by
// that count: every row between two declarations shares one map, and a document that declares
// nothing resolves once. (A walk per node is O(position), and one edit reads hundreds of nodes, the
// window's rows plus the backlinks scan's pill-bearing points: guidance/performance.md, "varMapAt".)
// Shared across rows, so a returned map is read-only (resolveNodeScope copies; nothing writes one).
// Pack vars (plugin formula vars) are global and always precede document declarations, as before.
let _varDeclIdxVer = -1, _varDeclIdx = null; // doc-cache: varMapAt (one walk per generation; see DOC_CACHES)
regDocCache('varMapAt', { read: () => varDeclIndex() });
function varMapAt(targetNode) {
  if (!targetNode) return collectVars();                 // no anchor → global map (back-compat)
  const idx = varDeclIndex(targetNode);
  // own declarations count ({a:=5}{a} in one point resolves); a point outside the tree sees them all
  return varDeclResolved(idx, idx.at.get(targetNode)?.[1] ?? idx.steps.length).resolved;
}
// The resolveVarDefs result after the first k declaring points, cached per k. Each builds on the
// nearest cached count below it, so only the names declared in between (and their readers) evaluate.
function varDeclResolved(idx, k) {
  let rec = idx.maps.get(k);
  if (rec) return rec;
  let j = -1;
  for (const c of idx.maps.keys()) if (c < k && c > j) j = c;
  const prev = idx.maps.get(j), s = varDeclState(idx, k);
  rec = resolveVarDefs(s.defs, s.pickVals, s.order, s.propScopes, prev, prev && idx.steps.slice(j, k).flatMap(st => st.map(a => a[0])));
  attachVarDists(rec.resolved, s.dists);
  idx.maps.set(k, rec);
  return rec;
}
// One depth-first walk: steps[i] = the add() calls of the i-th declaring point, in token order;
// at(node) = [declaring points strictly before node, ... at or before it]. Rebuilt on a new
// generation, a new root, or a target the walk never met (a point added before the bump).
function varDeclIndex(target) {
  if (_varDeclIdxVer !== _varsVer || _varDeclIdx.root !== root || (target && !_varDeclIdx.at.has(target))) {
    const steps = [], at = new Map(), anc = [];   // anc: #1657, nearest-first
    (function walk(node) {
      if (!node) return;
      const mine = [], before = steps.length;
      collectNodeDecls(node, (...a) => mine.push(a), anc);
      if (mine.length) steps.push(mine);
      at.set(node, [before, steps.length]);
      if (node !== root) anc.unshift(node);
      for (const c of node.children || []) walk(c);
      if (node !== root) anc.shift();
    })(root);
    _varDeclIdx = { root, steps, at, maps: new Map() }; _varDeclIdxVer = _varsVer;
  }
  return _varDeclIdx;
}
// The accumulator after pack vars and the first k declaring points: what both positional readers
// resolve from (renderPosVarMaps keeps adding the point's own declarations token by token).
function varDeclState(idx, k) {
  const defs = Object.create(null), pickVals = Object.create(null), dists = Object.create(null), order = [];
  const propScopes = Object.create(null);
  const add = (nm, expr, pick, dist, ps) => {
    if (!(nm in defs)) order.push(nm);
    defs[nm] = expr;
    if (pick !== undefined) pickVals[nm] = pick; else delete pickVals[nm];
    if (dist !== undefined) dists[nm] = dist; else delete dists[nm];   // #952 sibling lane
    if (ps) propScopes[nm] = ps; else delete propScopes[nm];
    return nm;
  };
  // Pack (plugin) vars first — global, always in scope, overridden by any document decl above.
  // #585: a pack pick var passes its frozen roll through the `pick` slot, like a document pick.
  for (const pv of packVarDefs(root?.plugins)) add(pv.name.toLowerCase(), pv.expr, pv.kind === 'pick' ? String(pv.rolled ?? '') : undefined);
  for (let i = 0; i < k; i++) for (const a of idx.steps[i]) add(...a);
  return { defs, pickVals, dists, order, propScopes, add };
}

// Pull a node's variable DECLARATIONS (name → expr, with frozen pick value) into the
// accumulator via `add(name, expr, pickVal|undefined)`, in the token order they appear in
// the text. Mirrors collectVars' gather for one node. Display-only refs (empty expr) skipped.
// `anc` (nearest-first) gives each declaration the props of its point (#1657), passed as add's 5th arg.
function collectNodeDecls(node, add, anc = []) {
  const re = /\[\[var:([a-z0-9]+)\]\]/gi;
  let m, ps;
  while ((m = re.exec(node.text || '')) !== null) {
    const v = node.vars?.find(v => v.key === m[1]);
    if (v?.name && v.expr) add(v.name.toLowerCase(), v.expr, v.kind === 'pick' ? String(v.rolled ?? '') : undefined,
                               varLaneRec(v), ps ??= resolveNodeScope(node, anc));
  }
  // A variable base is a declaration site like any other: its projected rows enter the
  // positional walk here (covers varMapAt AND renderPosVarMaps), after the node's own
  // token decls. Guarded so a plain or query base contributes nothing.
  if (isVarBase(node)) {
    for (const d of varBaseDefsMemo(node)) add(d.name, d.expr, d.pick);
  }
}

// #767: per-pill POSITIONAL variable maps for a point that declares a variable in its OWN text.
// varMapAt gives one map per point (this point's own declarations collapsed last-wins), but the
// model is nearest-declaration-ABOVE-the-reference — which, within a single point, means a {name}
// reads only the declarations that appear before ITS token, and a reference before its declaration
// sees nothing. So resolve, per inline-able token, the vars visible AT that token: every declaration
// in points above (all precede every token here), plus this point's own declarations appearing
// before the token. resolveVarDefs eagerly snapshots, so `defs` can grow in place between tokens.
// Returns Map(key -> resolved map), or null for the common point that declares nothing inline —
// every pill then shares varMapAt(node), an identical result at zero extra cost. Cached on _varsVer.
let _posVarMapCacheVer = -1, _posVarMapCache = new Map(); // doc-cache: renderPosVarMaps (per-node; see DOC_CACHES)
regDocCache('renderPosVarMaps', {});
function renderPosVarMaps(node) {
  if (!node || !(node.vars || []).some(v => v.name && v.expr && node.text.includes('[[var:' + v.key + ']]'))) return null;
  if (_posVarMapCacheVer !== _varsVer) { _posVarMapCache = new Map(); _posVarMapCacheVer = _varsVer; }
  if (node.id != null && _posVarMapCache.has(node.id)) return _posVarMapCache.get(node.id);
  // every declaration from the points ABOVE this one (document order), from the shared index
  const idx = varDeclIndex(node), k = idx.at.get(node)?.[0] ?? idx.steps.length;
  const byKey = new Map(), ownProps = resolveNodeScope(node, ancestorsOf(node));
  const RE = /\[\[(dice|math|var|grammar|est|markov|seq|query):([a-z0-9]+)\]\]/gi;
  // Each token builds on the map before it; a token with no declaration since then shares that map
  // (maps are read-only), and the first one is varMapAt's map for the points above.
  let m, st = null, cur = varDeclResolved(idx, k), pending = [];
  while ((m = RE.exec(node.text || '')) !== null) {
    if (pending.length) {
      st ??= varDeclState(idx, k);
      const changed = pending.map(a => st.add(...a)); pending = [];
      cur = resolveVarDefs(st.defs, st.pickVals, st.order, st.propScopes, cur, changed);
      // the dists lane is a snapshot too — copy it, or every token would share the final map (#952)
      attachVarDists(cur.resolved, Object.assign(Object.create(null), st.dists));
    }
    byKey.set(m[2], cur.resolved);
    if (m[1] === 'var') {                                              // a declaration adds itself, so a
      const v = node.vars?.find(x => x.key === m[2]);                  // LATER ref sees it, an earlier one not
      if (v?.name && v.expr) pending.push([v.name.toLowerCase(), v.expr, v.kind === 'pick' ? String(v.rolled ?? '') : undefined,
                                           varLaneRec(v), ownProps]);
    }
  }
  if (node.id != null) _posVarMapCache.set(node.id, byKey);
  return byKey;
}

// #952: THE DISTRIBUTION LANE. A variable may hold an uncertain quantity ({cost := 100 to 200}),
// and that value is not a number or a string — it is a distribution. resolveVarDefs' contract is
// `number | string` and every consumer assumes it (evalMath, mathErrorReason, formatVarValue,
// vpRow, parseDice, computeTable, aggregateVarBaseColumn, the OPML round-trip), so a distribution
// must NOT enter `resolved`. It rides a SIBLING channel instead, the way frozen picks already do.
//
// The channel is a non-enumerable property on the resolved map rather than a fourth return value,
// so every existing call site that passes `resolved` around as `vars` carries the lane for free
// and no signature changes. The key holds a '#' — illegal in a variable name (VAR_NAME_RE), so it
// can never collide with a declared variable, and non-enumerable keeps it out of Object.keys /
// JSON.stringify (the var panel's change signature, the base preview).
const VAR_DISTS_KEY = '#dists';
function varDistsOf(vars) {
  return (vars && typeof vars === 'object' && vars[VAR_DISTS_KEY]) || null;
}
// #1870: is THIS declaration in a loop? Only when its own expression reads a looping name: an earlier,
// valid `{hp := 10}` of a name that `{hp := hp - 1}` later loops is not, and keeps its value. Pure.
function declInCycle(name, expr, cycles) {
  return !!cycles?.has(String(name || '').toLowerCase()) && [...cycles].some(c => exprNamesVar(expr, c));
}
function attachVarDists(resolved, dists) {
  if (dists && Object.keys(dists).length) {
    Object.defineProperty(resolved, VAR_DISTS_KEY, { value: dists, enumerable: false, configurable: true });
  }
  return resolved;
}
// A distribution record for a name visible in `vars`, or null. Positional by construction: the
// lane is built by the same walk that builds `resolved`, so a name resolves to the NEAREST
// declaration above the reader. That is what makes correlation scope to the declaration rather
// than to the name — a later redeclaration is a different record with its own seed.
function varDistRec(vars, name) {
  const d = varDistsOf(vars);
  const rec = d && d[String(name || '').toLowerCase()];
  return rec && rec.kind === 'dist' ? rec : null;
}
// G5: the lane also carries a CAPTURED ROLL ({c := 2d10}): its total is the number in `resolved`,
// and its faces ride here, so face(c, n) can read one die. The record a declaration puts in the
// lane, or undefined for a kind that rides `resolved` alone.
function varLaneRec(v) {
  return v && (v.kind === 'dist' || (v.kind === 'pick' && Array.isArray(v.faces))) ? v : undefined;
}
// G5: the faces of the captured roll `name` visible in `vars`, or null when it is not one.
function varRollFaces(vars, name) {
  const d = varDistsOf(vars);
  const rec = d && d[String(name || '').toLowerCase()];
  return rec && rec.kind === 'pick' && Array.isArray(rec.faces) ? rec.faces : null;
}

// Resolve a name→expr `defs` map (+ frozen `pickVals` + first-seen `order`) into a
// name→value map, shared by collectVars (global) and varMapAt (positional). A Proxy lets
// evalMath's `name in vars` / `vars[name]` drive on-demand resolution of dependencies;
// `stack` tracks the active chain so a re-entered name is recognised as a cycle (and every
// member of that cycle is flagged) rather than recursing forever. Pure: no globals, no DOM.
// #1657: `propScopes` (optional) maps a name to the props visible at its DECLARING point
// (resolveNodeScope over that point and its ancestors), so `{tot := r1 + r2}` reads the point's
// own `r1` exactly as a `{= r1 + r2}` beside it does. Props win over variables, as in a pill.
// Incremental: `prev` is an earlier result over a SUBSET of these declarations and `changed` the
// names declared since. A name whose expression never looked up a changed name (directly or through
// what it read) has the same value, so it is replayed from `prev` instead of evaluated: its reads are
// re-resolved in the same order, which keeps `resolved`'s key order and the cycle flags identical.
// That turns the positional maps (one per declaration count) from O(n^2) evaluations into O(n).
function resolveVarDefs(defs, pickVals, order, propScopes, prev, changed) {
  const resolved = Object.create(null);   // name -> number (successful only; the returned map)
  const memo = Object.create(null);       // name -> number | undefined (incl. failures) — null-proto, or `'constructor' in memo` short-circuits to the Object function
  const stack = [];
  const cycles = new Set();
  // deps: per name, what its expression looked up (seen) and, in order, what it resolved (gets)
  const deps = Object.create(null);
  const note = (l, get) => {
    const d = deps[stack[stack.length - 1]] ??= { gets: [], seen: [] };
    d.seen.push(l); if (get) d.gets.push(l);
    return l;
  };
  // rev: name -> the names whose expression looked it up, shared down a chain of results. It only
  // grows (a redeclared name keeps its old edges), which can over-mark a name dirty, never under-mark.
  const rev = prev?.rev ?? Object.create(null);
  let dirty = null;
  if (prev) {   // the changed names and everything that looked one up, transitively
    dirty = new Set(changed);
    for (const nm of dirty) for (const r of rev[nm] || []) dirty.add(r);
  }
  const proxy = new Proxy({}, {
    has: (_, k) => typeof k === 'string' && note(k.toLowerCase()) in defs,
    get: (_, k) => resolve(note(String(k).toLowerCase(), true)),
  });
  const scopeOf = name => {
    const ps = propScopes?.[name];
    if (!ps || !Object.keys(ps).length) return proxy;
    return new Proxy({}, {
      has: (_, k) => typeof k === 'string' && (k.toLowerCase() in ps || note(k.toLowerCase()) in defs),
      get: (_, k) => { const l = String(k).toLowerCase(); return l in ps ? ps[l] : resolve(note(l, true)); },
    });
  };
  function resolve(name) {
    if (name in memo) return memo[name];
    // Random pick: return the frozen rolled value. The grammar engine ran at
    // declaration / explicit re-roll time — resolution must never re-roll, or the
    // value would change on every render pass. A roll that IS a number resolves as
    // one, so a captured die ({r := 1d20}) composes with conditionals and math
    // ({r == 20: …}, {= r + mod}); any other pick stays a string and fails math
    // visibly (the type-safety contract is for text, not for numbers it mislabels).
    if (name in pickVals) {
      const s = pickVals[name];
      const n = (typeof s === 'string' && s.trim() !== '' && Number.isFinite(Number(s))) ? Number(s) : s;
      memo[name] = n; resolved[name] = n; return n;
    }
    if (!(name in defs)) return undefined;
    const idx = stack.indexOf(name);
    if (idx !== -1) {                       // cycle: flag the whole loop, bail
      for (let i = idx; i < stack.length; i++) cycles.add(stack[i]);
      cycles.add(name);
      return undefined;
    }
    stack.push(name);
    let val, ok;
    if (dirty && !dirty.has(name) && name in prev.memo) {
      const d = prev.deps[name];
      if (d) for (const g of (deps[name] = d).gets) resolve(g);
      val = prev.memo[name]; ok = val !== undefined;   // prev.memo holds only finite numbers or undefined
    } else {
      val = evalMath(defs[name], scopeOf(name)); ok = val !== null && isFinite(val);
      for (const l of deps[name]?.seen || []) (rev[l] ??= new Set()).add(name);
    }
    stack.pop();
    ok = ok && !cycles.has(name);
    memo[name] = ok ? val : undefined;
    if (ok) resolved[name] = val;
    return memo[name];
  }
  for (const nm of order) resolve(nm);
  return { resolved, cycles, memo, deps, rev };
}

// Add block prefix to nodes that have a type but no prefix in text (migration)
// NOTE: bare keywords from pre-`#STATUS` saves (`TODO body`) are NOT migrated —
// a load-time rewrite would also capture plain prose typed after the change
// (re-introducing the bare-word false-positive this syntax removes). Pre-release,
// old bare-keyword to-dos simply become plain text; retype as `#KEYWORD` if meant
// as statuses.
// UXP-27: fold a legacy whole-node italic/underline flag into the text as inline
// markdown (*…* / ++…++), per line, after any block prefix so headings/quotes/list
// items keep their structure. Structural lines (blank, fences and fenced content,
// thematic breaks, table rows, #+TBLFM recipes) are left untouched — emphasis has
// no meaning there. Pure; returns the migrated text.
function migrateEmphasisText(text, italic, underline) {
  if (!italic && !underline) return text;
  const open  = (italic ? '*' : '') + (underline ? '++' : '');
  const close = (underline ? '++' : '') + (italic ? '*' : '');
  let inFence = false;
  // Block-prefix matcher: heading/quote/list-lead, then a task box that is a prefix
  // only when followed by a space OR end-of-line (so an empty `- [ ]` stays a task and
  // its bracket isn't emphasised — the empty-todo grammar's 4th site). Shares TASK_BOX.
  const prefixRe = new RegExp('^(\\s*(?:#{1,6} |> |(?:[-*+]|\\d+[.)]) (?:' + TASK_BOX.source + '(?: |$))?)?)(.*)$');
  return (text || '').split('\n').map(line => {
    if (/^\s*(```|~~~)/.test(line)) { inFence = !inFence; return line; }
    if (inFence || !line.trim()) return line;
    if (HR_RE.test(line)) return line;
    if (/^\s*\|/.test(line)) return line;                 // table row
    if (/^#\+TBLFM:/i.test(line.trim())) return line;     // recipe line
    const m = line.match(prefixRe);
    const pre = m[1] || '', body = m[2] || '';
    if (!body.trim()) return line;
    return pre + open + body + close;
  }).join('\n');
}

function migrateNodePrefixes(n) {
  const prefix = BLOCK_PREFIX_MAP[n.type];
  if (prefix && !n.text.startsWith(prefix)) n.text = prefix + n.text;
  // legacy whole-node italic/underline flags (UXP-27) — fold into the text as
  // inline markdown, then drop the flags; OPML no longer writes them.
  if (n.italic || n.underline) n.text = migrateEmphasisText(n.text, n.italic, n.underline);
  delete n.italic; delete n.underline;
  // legacy `_type="todo"` carried to-do-ness in the type alone — write the marker
  // into the text so the node is self-consistent, then re-derive the checked cache
  if (n.type === 'todo') {
    n.text = migrateTodoText(n.text, n.checked);
    n.checked = todoDoneFromText(n.text);
  }
  // legacy `_type="divider"` carried the rule in the type alone (text = optional
  // hover label) — write the thematic break into the text so the node is
  // self-consistent (markdown-first, UXP-26), label preserved below the break
  if (n.type === 'divider' && !HR_RE.test(n.text.split('\n', 1)[0])) {
    n.text = n.text.trim() ? '---\n' + n.text : '---';
  }
  // legacy `_type="ol"` carried list-ness in the type alone — write 1. into
  // the text so the node is self-consistent (markdown-first, UXP-25)
  if (n.type === 'ol' && !OL_RE.test(n.text.split('\n', 1)[0])) {
    n.text = '1. ' + n.text;
  }
  // legacy [[rolltable:KEY]] artifacts collapse into grammar records (tables
  // are one-rule grammars; frozen result preserved — see migrateRolltables)
  migrateRolltables(n);
  n.children.forEach(migrateNodePrefixes);
}

// #1639: a full REBUILD, not an add. Every caller passes the whole root, and a root swap (snapshot
// undo, adoptDoc, the autosave reconcile) or a splice that skipped deregisterSubtree would otherwise
// leave points that are no longer in the tree answering nodeById. Clearing first is the one place
// all of them route through.
function indexTree(rootNode, nmap, pmap) {
  nmap.clear(); pmap.clear();
  const walk = (n, parent) => {
    nmap.set(n.id, n);
    pmap.set(n.id, parent);
    for (const c of n.children) walk(c, n);
  };
  walk(rootNode, null);
}
function buildIndex(rootNode) { indexTree(rootNode, nodeMap, parentMap); }
function deregisterSubtree(n) {
  nodeMap.delete(n.id);
  parentMap.delete(n.id);
  heightCache.delete(n.id);
  for (const c of n.children) deregisterSubtree(c);
}
function nodeById(id) { return nodeMap.get(id) ?? null; }
function parentOf(id) { return parentMap.has(id) ? parentMap.get(id) : undefined; }
// The chain of ancestor NODES above `node`, nearest-first (parent, grandparent, …),
// stopping at the root (the root's config-only node is excluded — it holds no user props).
// The bridge that feeds resolveNodeScope its `ancestors` at each of the four scope sites (#461).
function ancestorsOf(node) {
  const chain = [];
  let p = node ? parentOf(node.id) : undefined;
  while (p && p !== root) { chain.push(p); p = parentOf(p.id); }
  return chain;
}
function pathTo(id) {
  if (!nodeMap.has(id)) return null;
  const path = [];
  let cur = nodeMap.get(id);
  while (cur) { path.push(cur); cur = parentMap.get(cur.id) ?? null; }
  path.reverse();
  return path;
}
