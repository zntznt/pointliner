// Explicit children keeps its Explain label but walks the same rows as an implicit scope.
function isChildAuditScope(scopeLabel) {
  return !scopeLabel || scopeLabel === 'children';
}

// #809: does an aggregated property in `expr` skip a child's NON-EMPTY, non-numeric value?
// A check must ERROR over a skipped value ("12o", stray text), never silently pass a sum
// computed around the hole — the exact silent-wrong-success P4 exists to prevent. Bare
// idents only (dotted base.col totals aggregate a base, not children — different animal);
// date-shaped values parse to epoch-days, so they never flag. Pure; Node-testable.
function aggHasSkippedValues(node, expr) {
  return !!firstSkippedChildTerm(node, auditTerms(expr));
}

function firstSkippedChildTerm(node, terms) {
  // Keep this render/check path local: never run a search for an Explain affordance.
  for (const term of terms) {
    const { prop, depth, scopeLabel } = term;
    let bad = false;
    if (!isChildAuditScope(scopeLabel)) continue;
    for (const ch of collectScoped(node, depth)) {
      const p = (ch.props || []).find(x => (x.key || '').trim().toLowerCase() === prop.toLowerCase());
      if (p && String(p.val).trim() !== '' && childPropNumber(ch, prop) === null) bad = true;
    }
    if (bad) return term;
  }
  return null;
}

// #1863: the rollup words (reducer names and scope keywords) lowercased, outside "quoted queries".
// Rollups are substituted BEFORE evalMath, by lowercase regexes, so SUM(cost) stayed literal and failed
// as an out-of-scope name while MAX(1,2) worked: evalMath reads every name case-blind. Every reader of
// the rollup shapes folds first. Only these words change, so a preview still echoes "Total" as typed.
function foldAggCase(expr) {
  return String(expr ?? '').replace(/("[^"]*")|\b(?:sum|avg|count|min|max|here|words|self|children|subtree|doc|document|document|doc|folder|notes)\b/gi,
    (m, q) => q || m.toLowerCase());
}

// Shape only: no document access on the eligibility path. Consume quoted strings
// even outside supported calls so a search for "sum(cost)" isn't a child rollup.
function auditTerms(expr) {
  const terms = [];
  if (!/\b(?:sum|avg|count|min|max)\s*\(/i.test(expr)) return terms;
  const re = /\b(sum|avg|count|min|max)\s*\(\s*(?:([A-Za-z_]\w*)\s*(?:,\s*(self|children|subtree|doc|document|\d+))?|"([^"]*)"\s*(?:,\s*([A-Za-z_]\w*)\s*)?(?:,\s*(doc|document|folder))?)\s*\)|"[^"]*"/g;
  for (const [term, fn, key, scope, query, field, area] of foldAggCase(expr).matchAll(re)) {
    if (!fn) continue;
    if (query !== undefined) {
      // count takes just the query and optional scope. All others require a field.
      const count = fn === 'count';
      if (count ? area || (field && !/^(?:doc|document|folder)$/.test(field)) : !field) continue;
      const target = count ? field : area;
      const scopeLabel = !target ? 'search' : target === 'folder' ? 'folder' : 'document';
      terms.push({ term, fn, prop: count ? '' : field, depth: Infinity, query, scopeLabel });
      continue;
    }
    // A numeric second argument to min/max belongs to scalar math (#448).
    if ((fn === 'min' || fn === 'max') && /^\d+$/.test(scope)) continue;
    if (scope === 'doc' || scope === 'document') {
      terms.push({ term, fn, prop: key, depth: Infinity, scopeLabel: 'document' });
      continue;
    }
    const depth = scope === undefined ? 1 : resolveScopeDepth(scope);
    if (depth === null) continue;
    const label = scope === 'self' || scope === 'children' ? { scopeLabel: scope } : {};
    terms.push({ term, fn, prop: key, depth, ...label });
  }
  return terms;
}
function isAuditableAgg(expr) {
  return auditTerms(expr).length > 0;
}
function auditAgg(node, expr) {
  const terms = auditTerms(expr);
  if (!terms.length || !node) return null;
  // Explain the term that caused the warning, not an unrelated complete total.
  const local = terms.filter(t => isChildAuditScope(t.scopeLabel));
  const match = (local.length > 1 && firstSkippedChildTerm(node, local)) || local[0] || terms[0];
  const { query, ...info } = match;
  const { fn, prop, depth, scopeLabel } = info;
  const contributors = [], missing = [];
  const visit = (c, value, docId) => {
    const row = { title: auditTitle(c.text) };
    if (scopeLabel === 'folder') {
      row.live = docId === (root.docId || '');
      row.source = workspaceIndex?.nameByDocId?.get(docId) || docId || 'This document';
    }
    if (value !== null) contributors.push({ ...row, value });
    else {
      const has = (c.props || []).some(p => (p.key || '').trim().toLowerCase() === prop.toLowerCase());
      const miss = { ...row, hasProperty: has, reason: has ? 'not a number' : 'no ' + prop, hidden: null };
      missing.push(miss);
      return miss;
    }
  };
  let result;
  if (query !== undefined) {
    result = scopeLabel === 'folder' ? reduceFolderMatches(fn, query, prop, visit)
      : queryReduce(fn, query, prop, scopeLabel === 'search' ? node : root, allSequences(), collectVars(), visit);
  } else {
    // aggregateChildren uses descendants even for self (depth zero means no rows).
    const scoped = collectScoped(scopeLabel === 'document' ? root : node, depth);
    const inScope = new Set(scoped);
    for (const c of scoped) {
      const miss = visit(c, childPropNumber(c, prop));
      // Search nonmatches aren't hidden amounts. Only bounded child scopes
      // can leave priced descendants below a missing row (#1284).
      if (miss && depth !== Infinity) {
        const hidden = hiddenBelowScope(c, prop, inScope);
        miss.hidden = hidden;
      }
    }
    result = reduceAgg(fn, contributors.map(x => x.value));
  }
  return { ...info, contributors, missing, result,
           hiddenTotal: missing.reduce((t, x) => t + (x.hidden ? x.hidden.sum : 0), 0) };
}

// Once a non-empty invalid value triggers the partial cue, include blank values
// too, but not rows without the property. Never infer membership from dialog copy.
function auditNonNumericRows(audit) {
  return (audit?.missing || []).filter(row => row.hasProperty);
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
