
// Broken-links report (backlog #4). Pure: enumerate every link whose target is missing, same-doc AND
// cross-doc, from data already computed elsewhere — collectLinks().{outgoing,broken} for same-doc, and
// the workspaceIndex.outgoing for cross-doc. Returns a flat list of
// { scope:'same'|'cross', srcId, srcTitle, target, dstDocId, dstDocName, label } sorted by source
// title, one entry per broken occurrence. Args are plain data so it's Node-testable:
//   links      = collectLinks() result ({ outgoing, broken })
//   titleOf    = (nodeId) => title string  (same-doc titles)
//   wsIndex    = workspaceIndex or null    ({ titles: Map(docId->Map(nodeId->title)), nameByDocId })
//   ownDocId   = the current doc's docId (skip its own entries in the cross-doc pass — same-doc covers them)
// UXP-242: what a BROKEN graph node says when you activate it. Every node is a role="button" and a
// tab stop, so the dot you most want to investigate must answer
// when activated (P4-1).
//
// The name is the LABEL the author typed (`[[#id|Chapter 3]]`), because once the target is deleted
// that caption is the only human-readable name the missing point ever had — the id is opaque and
// graphModel deliberately does not use it as a title. `sources` are the points (or, in folder scope,
// the documents) that link here, which is where the fix has to happen; the Broken links report makes
// the same choice, jumping to the SOURCE rather than the missing target.
//
// `what` is the noun ('target' / 'document').
//
// Names are TRUNCATED at the same 28 characters the graph already caps its node labels to. A point's
// title here is its whole first line, which in real prose is a sentence, not a word.
const BROKEN_NAME_MAX = 28;
function brokenNodeMessage(label, sources, what = 'target') {
  const trim = s => {
    const t = String(s).trim();
    return t.length > BROKEN_NAME_MAX ? t.slice(0, BROKEN_NAME_MAX - 1).trimEnd() + '…' : t;
  };
  const names = (sources || []).filter(s => s && String(s).trim()).map(trim);
  const uniq = [...new Set(names)];
  const head = label && String(label).trim()
    ? `“${trim(label)}” is missing.`
    : `That ${what} is missing.`;
  if (!uniq.length) return head;
  const from = uniq.length === 1
    ? `“${uniq[0]}”`
    : `“${uniq[0]}” and ${uniq.length - 1} other${uniq.length - 1 === 1 ? '' : 's'}`;
  return `${head} Linked from ${from}.`;
}

function collectBrokenLinks(links, titleOf, wsIndex, ownDocId) {
  const out = [];
  const brokenSet = new Set((links && links.broken) || []);
  // same-doc: an outgoing link whose target isn't a live node id
  for (const srcId of Object.keys((links && links.outgoing) || {})) {
    for (const l of links.outgoing[srcId]) {
      if (brokenSet.has(l.target)) {
        out.push({ scope: 'same', srcId, srcTitle: titleOf(srcId) || '(untitled)', target: l.target, dstDocId: null, dstDocName: null, label: l.label || '' });
      }
    }
  }
  // cross-doc: iterate the workspace outgoing list; broken = the dst doc or dst node is absent from titles
  if (wsIndex && Array.isArray(wsIndex.outgoing)) {
    for (const e of wsIndex.outgoing) {
      if (e.srcDocId !== ownDocId) continue;                       // only THIS doc's outgoing cross-links (the one in memory)
      const dstTitles = wsIndex.titles && wsIndex.titles.get(e.dstDocId);
      const present = dstTitles && dstTitles.has(e.dstNodeId);
      if (!present) {
        const dstDocName = (wsIndex.nameByDocId && wsIndex.nameByDocId.get(e.dstDocId)) || null;
        out.push({ scope: 'cross', srcId: e.srcNodeId, srcTitle: titleOf(e.srcNodeId) || '(untitled)', target: e.dstNodeId, dstDocId: e.dstDocId, dstDocName, label: e.label || '' });
      }
    }
  }
  out.sort((a, b) => a.srcTitle.localeCompare(b.srcTitle) || a.target.localeCompare(b.target));
  return out;
}
