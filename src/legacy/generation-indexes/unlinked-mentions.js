
// Minimum title length for unlinked-reference matching (1-2 char titles would match too broadly).
const UNLINKED_MIN_LEN = 3;

// Pure: list points that mention any of targetId's names (canonical title OR an
// alias) in plain prose without already linking to it. Whole-word, case-insensitive;
// strips [[…]] tokens before matching (same as collectTags). The noise floor
// (UNLINKED_MIN_LEN) is applied per name, so a short title with a long alias still
// matches on the alias. Pure over rootNode (pass explicit root for tests; omit for
// live document).
// The candidate-name builder behind every unlinked-reference matcher (same-doc scan, cross-doc
// scan, and the link graph's textual-match edges): a node's title + aliases, tag-stripped
// (stripCaptionTags, the #943 rule — a tag is metadata on the target's OWN line, never present in
// another point's prose mention of the title) and length-filtered (UNLINKED_MIN_LEN). Accepts an
// optional precomputed `displayTitle` (displayText(target,{forMatch:true})) so a caller that
// already has it (the graph's single tree-walk) doesn't pay for it twice; omit it to compute fresh.
function matchableNodeNames(target, displayTitle) {
  const own = displayTitle !== undefined ? displayTitle : displayText(target, { forMatch: true });
  return [own, ...aliasesOf(target)]
    .map(s => stripCaptionTags(s)).filter((s, i, a) => s.length >= UNLINKED_MIN_LEN && a.indexOf(s) === i);
}

// The shared name-matcher behind BOTH the same-doc and cross-doc unlinked-reference scans: build a
// word-boundary regex over the target's display title + aliases (>= UNLINKED_MIN_LEN chars), matched
// against a source's displayText(forMatch) so markdown/pills/link+footnote tokens never trip a false
// ref. Returns null when the target has no matchable name (so the caller skips the scan). Factored out
// (backlog #3) so the cross-doc scan reuses the exact same-doc matching rules — no drift between them.
function unlinkedNameRegex(target) {
  const names = matchableNodeNames(target);
  if (!names.length) return null;
  const alt = names.map(s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  return new RegExp(`(?<![a-zA-Z0-9])(?:${alt})(?![a-zA-Z0-9])`, 'i');
}

// doc-cache: unlinkedMatchTexts: every point (root included, tree order) with its matchable text:
// DISPLAYED text only, markdown stripped, pills/{…} resolved to their shown values, link + footnote
// tokens removed, so syntax never trips a false ref and a name living only inside an existing link
// doesn't count. Rendering it is the whole cost of the scan, and the row focus listener runs the scan
// on every caret move (#1795), so it is built once per generation.
const unlinkedMatchTexts = makeDocCache('unlinkedMatchTexts', (rootNode) => {
  const out = [];
  (function walk(n) {
    out.push({ node: n, text: displayText(n, { forMatch: true }) });
    for (const c of n.children || []) walk(c);
  })(rootNode);
  return out;
});

function collectUnlinkedRefs(targetId, rootNode) {
  const index = unlinkedMatchTexts(rootNode);
  const target = (index.find(e => e.node.id === targetId) || {}).node;
  if (!target) return [];
  const re = unlinkedNameRegex(target);
  if (!re) return [];
  const linkers = new Set(collectLinks(rootNode).backlinks[targetId] || []);
  const out = [];
  for (const { node: n, text } of index)
    if (n.id !== targetId && !linkers.has(n.id) && re.test(text))
      out.push({ id: n.id, title: displayText(n) || '(untitled)' });  // row label: legible (links resolved)
  return out;
}

// The foreign twin of unlinkedMatchTexts, memoized on the folder generation like wsDocVars (#1795):
// a scan that runs on every caret move must not render every other document's points each time.
// varMap:{}: a foreign-doc node must NOT resolve its pills against the LIVE doc's vars (varMapAt
// reads the current doc); name-matching only needs the prose, so pass an empty map. No generation
// (a hand-built index) means no memo.
let _wsUnlinkedMemo = new WeakMap();   // doc-cache: wsUnlinkedTexts (foreign docRoot -> { gen, list }; see DOC_CACHES)
regDocCache('wsUnlinkedTexts', { reset: () => { _wsUnlinkedMemo = new WeakMap(); } });
function wsUnlinkedTexts(docRoot, gen) {
  const hit = gen != null && _wsUnlinkedMemo.get(docRoot);
  if (hit && hit.gen === gen) return hit.list;
  const list = [];
  (function walk(n) {
    list.push({ node: n, text: displayText(n, { forMatch: true, varMap: {} }) });
    for (const c of n.children || []) walk(c);
  })(docRoot);
  if (gen != null) _wsUnlinkedMemo.set(docRoot, { gen, list });
  return list;
}

// Cross-document unlinked references (backlog #3, view-only): the same name-scan as collectUnlinkedRefs
// but across EVERY OTHER doc's retained tree in the workspace index (wsIndex.roots), so "who mentions
// this point by name, in the whole folder, without linking it?" Pure: target is the live node, ownDocId
// its doc, wsIndex the workspace index ({ roots: Map(docId->root), nameByDocId, backlinks }). Excludes a
// source that ALREADY cross-links to the target (wsIndex.backlinks) so a linked mention never double-lists.
// Deliberately NO auto-link write (the risky write-into-an-unopened-file the backlog fenced off) — a row
// only navigates. Returns [{ docId, docName, nodeId, title }] sorted by doc then title.
function collectCrossUnlinkedRefs(target, ownDocId, wsIndex) {
  if (!target || !wsIndex || !wsIndex.roots) return [];
  const re = unlinkedNameRegex(target);
  if (!re) return [];
  // sources that already cross-link to this target (dstDocId#dstNodeId) — skip them
  const already = new Set();
  const bl = wsIndex.backlinks && wsIndex.backlinks.get(ownDocId + '#' + target.id);
  for (const s of bl || []) already.add(s.srcDocId + '#' + s.srcNodeId);
  const out = [];
  for (const [docId, docRoot] of wsIndex.roots) {
    if (docId === ownDocId) continue;                                  // same-doc is collectUnlinkedRefs' job
    const docName = (wsIndex.nameByDocId && wsIndex.nameByDocId.get(docId)) || null;
    for (const { node: n, text } of wsUnlinkedTexts(docRoot, wsIndex.gen))
      if (!already.has(docId + '#' + n.id) && re.test(text))
        out.push({ docId, docName, nodeId: n.id, title: displayText(n, { varMap: {}, homeDocId: docId }) || '(untitled)' });   // #1528: its links belong to ITS doc, like its vars
  }
  out.sort((a, b) => (a.docName || '').localeCompare(b.docName || '') || a.title.localeCompare(b.title));
  return out;
}

// Pure: replace the first outside-token occurrence of title in text with [[#targetId|]].
// Returns the new text, or null if no outside-token occurrence was found.
function linkifyMention(text, title, targetId) {
  const esc = (title || '').trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (!esc) return null;
  const re = new RegExp(`(?<![a-zA-Z0-9])${esc}(?![a-zA-Z0-9])`, 'i');
  const spans = [];
  let t;
  const tok = /\[\[[^\]]*\]\]/g;
  while ((t = tok.exec(text))) spans.push([t.index, t.index + t[0].length]);
  let from = 0;
  while (from <= text.length) {
    const m = re.exec(text.slice(from));
    if (!m) return null;
    const i = from + m.index, e = i + m[0].length;
    if (!spans.some(([a, b]) => i < b && e > a)) {
      // #805: PRESERVE the mention as the label — one-click Link must never rewrite what
      // the user wrote (an empty label would render a transclusion in its place).
      return text.slice(0, i) + `[[#${targetId}|${text.slice(i, e)}]]` + text.slice(e);
    }
    from = i + 1;
  }
  return null;
}
