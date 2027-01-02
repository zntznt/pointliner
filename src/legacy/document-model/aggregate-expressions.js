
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

function expandAggExpr(expr, node, vars = null, diagnosis = null) {
  if (!expr) return expr;
  let e = foldAggCase(expr);
  const whole = diagnosis && e.trim();
  const documentArm = (term, fn, prop) => {
    const evidence = term === whole && fn !== 'count' ? diagnosis : null;
    if (evidence) { evidence.prop = prop; evidence.present = 0; }
    return '(' + aggregateChildren(root, fn, prop, Infinity, evidence) + ')';
  };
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
        if (sc === 'document' || sc === 'doc') return documentArm(m, fn, prop);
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
        if (sc === 'document' || sc === 'doc') return documentArm(m, fn, prop);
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
