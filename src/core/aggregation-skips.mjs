// Explicit children keeps its Explain label but walks the same rows as an implicit scope.
function isChildAuditScope(scopeLabel) {
  return !scopeLabel || scopeLabel === 'children';
}

function findSkippedChildTerm(node, terms, collectScoped, childPropNumber) {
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
export { isChildAuditScope, findSkippedChildTerm };
