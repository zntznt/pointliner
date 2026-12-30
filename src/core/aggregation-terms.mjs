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
function parseAuditTerms(expr, resolveScopeDepth) {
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
export { foldAggCase, parseAuditTerms };
