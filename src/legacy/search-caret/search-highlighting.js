
// Single post-order pass: record every node whose subtree (incl. self) matches,
// so the flatten pass is O(n) instead of re-scanning subtrees at every level.
// Tag inheritance: `anc` accumulates one level per descent, so the search's full-tree walk pays
// O(1) per node instead of re-deriving each node's chain. This is THE hot path — performance.md
// puts an applied query at ~372 ms at 50k on the slower machine — so the accumulation is not an
// optimisation to add later.
function computeMatchSet(node, set, anc = '', states = knownStates(),
                        needTags = searchTerms.some(t => t.kind === 'tag')) {
  let any = nodeMatchesSearch(node, anc);
  // Only accumulate when the query actually has a tag term: a text or is: query has nothing to
  // inherit, so it should not pay for the chain at all. ('' is passed, not undefined, so
  // termMatchesNode's ancestorsOf default stays out of the hot path.)
  const kids = needTags ? extendAncTagText(anc, node.text, states) : '';
  for (const c of node.children) { if (computeMatchSet(c, set, kids, states, needTags)) any = true; }
  if (any) set.add(node.id);
  return any;
}

// Every non-overlapping hit of any needle (lowercase) in `text`, left to right, as [start, end)
// pairs: at each step the earliest needle wins, the longer one on a tie. Empty needles are skipped:
// indexOf('') matches everywhere and the scan would never advance.
function highlightRanges(text, needles) {
  const lo = text.toLowerCase(), out = [];
  for (let from = 0;;) {
    let idx = -1, len = 0;
    for (const nd of needles) {
      if (!nd) continue;
      const i = lo.indexOf(nd, from);
      if (i !== -1 && (idx === -1 || i < idx || (i === idx && nd.length > len))) { idx = i; len = nd.length; }
    }
    if (idx === -1) return out;
    out.push([idx, idx + len]);
    from = idx + len;
  }
}

function highlightContent(el, query) {
  if (!query) return;
  const needles = searchHighlightNeedles(searchTerms);
  if (!needles.length) return;
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const nodes = [];
  let n;
  while ((n = walker.nextNode())) nodes.push(n);
  for (const tn of nodes) {
    const text = tn.textContent;
    const ranges = highlightRanges(text, needles);
    if (!ranges.length) continue;
    const frag = document.createDocumentFragment();
    let from = 0;
    for (const [s, e] of ranges) {
      if (s > from) frag.appendChild(document.createTextNode(text.slice(from, s)));
      const mark = document.createElement('mark');
      mark.textContent = text.slice(s, e);
      frag.appendChild(mark);
      from = e;
    }
    if (from < text.length) frag.appendChild(document.createTextNode(text.slice(from)));
    tn.parentNode.replaceChild(frag, tn);
  }
}
