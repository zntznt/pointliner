
// A root-shaped COPY with every `noexport` subtree removed, for the one serializer whose output
// is a shared artifact rather than a save: exportSelfContainedHtml. #954 gave the flag to the
// markdown/text exports, which skip inside their own emit walks; the HTML export embeds raw OPML,
// so it needs the tree pruned before toOpml ever sees it.
//
// A COPY, and pruning rather than an option on toOpml, both deliberately. toOpml has eleven
// callers and ten of them are SAVES (safeWriteOpml, the file-handle write, the workspace copy,
// the crash buffer) that must keep every point; a `skipNoexport` flag would put silent data loss
// one wrong argument away from all of them. The input tree is never mutated, because the save
// paths run on that same live object.
//
// Shallow per node ({...n}) so the sidecar arrays are shared by reference: toOpml only reads them
// (JSON.stringify), so a deep copy would buy nothing and cost a full traversal of every artifact.
//
// The doc-level footnote store rides in the head, so a footnote cited ONLY by excluded points
// is dropped here (#1698); one no point cites at all (an orphan) is not about the
// exclusion and stays, so a document with nothing excluded serializes exactly as before.
function pruneNoexport(r) {
  const keep = n => n.noexport ? null : { ...n, children: (n.children || []).map(keep).filter(Boolean) };
  const p = { ...r, children: (r.children || []).map(keep).filter(Boolean) };
  if (Array.isArray(r.footnotes)) {
    const cited = t => new Set(footnoteReport(t).filter(f => f.refCount).map(f => f.id));
    const before = cited(r), after = cited(p);
    p.footnotes = r.footnotes.filter(f => !before.has(f.id) || after.has(f.id));
  }
  return p;
}

// #1698: the ids of every point inside an excluded subtree. The prose exports resolve a link with an
// empty label to its target's live TITLE, so a kept point linking to an excluded one would print the
// excluded title; linkText takes this set and names such a target neutrally instead.
function noexportIds(rootNode) {
  const ids = new Set();
  const all = n => { ids.add(n.id); (n.children || []).forEach(all); };
  (function walk(n) { for (const c of (n.children || [])) c.noexport ? all(c) : walk(c); })(rootNode || {});
  return ids;
}

// What a shared copy loses to those exclusions, so the person exporting learns it BEFORE they hand
// the file over. Diffs the two trees through the collectors that already exist — collectVars and
// collectLinks each take an explicit rootNode and bypass their _varsVer cache when given one — so
// no new traversal is written and no cache is polluted with a pruned-tree answer.
//
// Why this is needed at all: the GUIDE's own first example of what to exclude is "variable
// declarations". Markdown and text get away with that because they resolve pills to VALUES before
// writing, so a frozen 100 survives. The HTML export ships the live tree and re-resolves on open,
// so pruning a declaration changes what a KEPT point computes. Honoring the flag without saying so
// would trade a privacy leak for a correctness break, on the flag's own documented main use.
//
// The copy is phrased "any point using them", true whether or not such a point exists, which is
// what lets this stay a two-collector diff instead of a reference scan.
function exportExclusionImpact(full, pruned) {
  let excluded = 0;
  const size = n => 1 + (n.children || []).reduce((s, c) => s + size(c), 0);
  (function walk(n) {
    for (const c of (n.children || [])) { if (c.noexport) excluded += size(c); else walk(c); }
  })(full);
  if (!excluded) return { excluded: 0, lostVars: [], lostRules: [], lostSeqs: [], lostFootnotes: 0, newBroken: 0 };
  const gone = (a, b) => Object.keys(a).filter(k => !(k in b));
  // Variables and rules fail LOUDLY in the copy (the .brace-attempt cue). A sequence degrades
  // QUIETLY instead: a kept point whose leading #BLOCKED keyword no longer belongs to any
  // sequence just renders as ordinary text, with no badge and no cue. The toast builds one merged LIST
  // carrying a kind word per item, so this is a third item type, not a third clause. The quiet
  // degradation is the reason it belongs there most: it is the one you would never notice.
  const lostVars  = gone(collectVars(full),  collectVars(pruned));
  const lostRules = gone(collectRules(full), collectRules(pruned));
  // collectSequences returns an ARRAY of records, not a name-keyed map, so this diffs on name.
  const seqNames = t => new Set(collectSequences(t).map(s => String(s.name || '').toLowerCase()).filter(Boolean));
  const afterSeq = seqNames(pruned);
  const lostSeqs = [...seqNames(full)].filter(n => !afterSeq.has(n));
  const brokenCount = t => (collectLinks(t).broken || []).length;   // broken is an ARRAY of target ids
  const lostFootnotes = ((full.footnotes || []).length) - ((pruned.footnotes || []).length);   // #1698: pruneNoexport drops these
  return { excluded, lostVars, lostRules, lostSeqs, lostFootnotes, newBroken: Math.max(0, brokenCount(pruned) - brokenCount(full)) };
}
