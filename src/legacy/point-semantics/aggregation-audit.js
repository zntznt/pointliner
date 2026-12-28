// #809: does an aggregated property in `expr` skip a child's NON-EMPTY, non-numeric value?
// A check must ERROR over a skipped value ("12o", stray text), never silently pass a sum
// computed around the hole — the exact silent-wrong-success P4 exists to prevent. Bare
// idents only (dotted base.col totals aggregate a base, not children — different animal);
// date-shaped values parse to epoch-days, so they never flag. Pure; Node-testable.
function aggHasSkippedValues(node, expr) {
  let bad = false;
  // The scope argument is READ, not ignored (#1503): a non-numeric value three levels down under
  // `sum(cost, subtree)` must flag. Same regex and same collectScoped walk as auditAgg, so the two
  // agree about what a rollup counts.
  foldAggCase(expr).replace(/\b(?:sum|avg|count|min|max)\s*\(\s*([A-Za-z_]\w*)\s*(?:,\s*(subtree|\d+))?\s*\)/g, (m, prop, scope) => {
    const depth = scope === 'subtree' ? Infinity : scope ? Number(scope) : 1;
    for (const ch of collectScoped(node, depth)) {
      const p = (ch.props || []).find(x => (x.key || '').trim().toLowerCase() === prop.toLowerCase());
      if (p && String(p.val).trim() !== '' && childPropNumber(ch, prop) === null) bad = true;
    }
    return m;
  });
  return bad;
}

// #1863: the rollup words (reducer names and scope keywords) lowercased, outside "quoted queries".
// Rollups are substituted BEFORE evalMath, by lowercase regexes, so SUM(cost) stayed literal and failed
// as an out-of-scope name while MAX(1,2) worked: evalMath reads every name case-blind. Every reader of
// the rollup shapes folds first. Only these words change, so a preview still echoes "Total" as typed.
function foldAggCase(expr) {
  return String(expr ?? '').replace(/("[^"]*")|\b(?:sum|avg|count|min|max|here|words|self|children|subtree|document|doc|folder|notes)\b/gi,
    (m, q) => q || m.toLowerCase());
}

// The "explain this number" audit behind a child-rollup pill (#1284).
// Given a point and a math expression, if the expression is a bare sum|avg|count|min|max(prop[, scope])
// child rollup, return every row that CONTRIBUTES (title + value) AND every row silently LEFT OUT (a
// point in scope with no numeric value for that property, the silent wrong total: a row
// with no `cost`, or a `cost` that is not a number). null when the expression is not a simple rollup
// (a plain arithmetic pill has nothing to audit). Pure; mirrors aggregateChildren's own scope/read.
// The cheap shape test behind auditAgg (#1321): is there a child-prop rollup here whose total is worth an
// Explain breakdown? Gates the pill's visible Explain affordance (a magnifier beside the edit pencil)
// without walking the subtree every render; the full auditAgg still runs when the breakdown is opened.
// Same shape auditAgg matches, so the visible door and the action-menu row appear in lockstep.
function isAuditableAgg(expr) {
  return /\b(?:sum|avg|count|min|max)\s*\(\s*[A-Za-z_]\w*\s*(?:,\s*(?:subtree|\d+))?\s*\)/.test(foldAggCase(expr));
}
function auditAgg(node, expr) {
  const m = /\b(sum|avg|count|min|max)\s*\(\s*([A-Za-z_]\w*)\s*(?:,\s*(subtree|\d+))?\s*\)/.exec(foldAggCase(expr));
  if (!m || !node) return null;
  const fn = m[1].toLowerCase(), prop = m[2];
  const depth = m[3] === 'subtree' ? Infinity : m[3] ? Number(m[3]) : 1;
  const contributors = [], missing = [];
  const scoped = collectScoped(node, depth);
  const inScope = new Set(scoped);
  for (const c of scoped) {
    const v = childPropNumber(c, prop);
    const title = auditTitle(c.text);
    if (v !== null) contributors.push({ title, value: v });
    else {
      const has = (c.props || []).some(p => (p.key || '').trim().toLowerCase() === prop.toLowerCase());
      // "no cost" is true and misleading when the point CONTAINS priced descendants the
      // scope excludes (#1284): sum(cost) = 1,500 over a 1,200 + 300 kitchen with a 900 oven one level
      // deeper would read as an unpriced row rather than a total missing 900.
      const hidden = hiddenBelowScope(c, prop, inScope);
      missing.push({ title, reason: has ? 'not a number' : 'no ' + prop, hidden });
    }
  }
  return { fn, prop, depth, contributors, missing, hiddenTotal: missing.reduce((t, x) => t + (x.hidden ? x.hidden.sum : 0), 0),
           result: reduceAgg(fn, contributors.map(x => x.value)) };
}
// #1284: the value a scope-excluded point is HIDING, as { count, sum } or null. Walks the point's
// whole subtree and counts only descendants the rollup did NOT already see, so a row that is itself
// a contributor is never double-reported. Pure; no DOM (the caller supplies the in-scope set).
function hiddenBelowScope(node, prop, inScope) {
  let count = 0, sum = 0;
  const walk = n => {
    for (const c of (n.children || [])) {
      if (!inScope || !inScope.has(c)) {
        const v = childPropNumber(c, prop);
        if (v !== null) { count++; sum += v; }
      }
      walk(c);
    }
  };
  walk(node);
  return count ? { count, sum } : null;
}

// #1284: how a hidden-value row reads. Named separately so the copy is pinnable and says the AMOUNT,
// which is the whole point: "no cost" sends a reader looking for an unpriced row, "900 below" tells
// them the total is wrong and by how much. Pure.
function auditHiddenNote(hidden) {
  if (!hidden || !hidden.count) return '';
  return `${groupThousands(String(hidden.sum))} in ${hidden.count} point${hidden.count === 1 ? '' : 's'} below`;
}

// A point's plain title for the audit rows: drop pill tokens ([[type:key]]) and any {…} bodies, then a
// leading markdown marker (heading / checkbox / bullet / quote). Pure; parity with rollLabel's cleanup.
function auditTitle(text) {
  let t = String(text == null ? '' : text).replace(/\[\[[^\]]*\]\]/g, '').replace(/\{[^{}]*\}/g, '');
  t = t.replace(/^#{1,6}\s+/, '').replace(/^[-*]\s+\[[ xX]\]\s+/, '').replace(/^[-*>]\s+/, '');
  return t.replace(/\s+/g, ' ').trim() || '(untitled)';
}
