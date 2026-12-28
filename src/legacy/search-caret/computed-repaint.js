
// #801 (UXP-194): repaint visible points whose DISPLAY depends on
// document-wide computed state — math pills (vars, rollups, words()), var pills,
// estimate rollups, query pills, progress cookies — plus visible check chips. A full
// render() is unsafe here (exitEdit runs inside a blur that may be mid-click into
// another point), so patch innerHTML per node: the same surgical idiom as the
// backlink-source repaint in exitEdit. Skips the just-committed node (already
// repainted), live editors (never clobber a caret), and bases (own machinery).
// #1109: does this point's rendered output depend on document-wide state? Pure + DOM-free so it
// can be pinned in Node. Math/var/estimate/query pills read the variable map or the tree; a progress
// cookie counts children. Generative pills (dice/grammar/markov/roll) are deliberately absent: they
// freeze until clicked, so repainting them would silently change a value the user is reading.
function isComputedNode(node) {
  if (!node) return false;
  return !!((node.math?.length) || (node.vars?.length) || (node.est?.length) || (node.query?.length)
    || /\[[\/%]/.test(node.text || ''));
}

function repaintComputedDependents(exceptId) {
  // #1109: the worklist is derived from the MOUNTED ROWS, not from a set filled as a render side
  // effect: a DOC_CACHES-registered set would be emptied by the resetDocCaches() that
  // promoteBraceBodyIn runs inside exitEdit BEFORE this sweep, and a lazily populated set misses
  // points not yet rendered. The rows are bounded by virtualization and the predicate is a field test, so
  // the scan costs far less than the innerHTML rebuilds it gates.
  for (const el of document.querySelectorAll('.node-content[data-id]')) {
    const nid = el.dataset.id;
    if (nid === exceptId || el.dataset.editing) continue;
    const n = nodeById(nid);
    if (!n || n.type === 'base' || !isComputedNode(n)) continue;
    el.innerHTML = renderContentHTML(n); applyPillTitlePolicy(el);
  }
  document.querySelectorAll('.prop-check[data-props-id]').forEach(chip => {
    const n = nodeById(chip.dataset.propsId);
    if (!n) return;
    const fresh = buildCheckChip(n);
    if (fresh) chip.replaceWith(fresh); else chip.remove();
  });
}
