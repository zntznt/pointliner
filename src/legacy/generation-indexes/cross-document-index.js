
// ── cross-document link index (CF-1: the workspace-wide link/backlink foundation) ──
// The same-doc link path above (collectLinks) is per-document. This is its cross-file
// analog: a pure index builder over MANY already-parsed docs, the foundation CF-2 (the
// cross-doc token), CF-3 (the picker) and CF-4 (cross-doc backlinks) all read. A cross-doc
// token carries an optional docId before the '#' ([[docB#nodeId|label]]); a bare
// [[#nodeId]] targets the doc it is written in. The workspace index is NOT a _varsVer
// doc-cache (it spans documents and is rebuilt on filesystem events, not per-edit; see
// scanWorkspace/refreshWorkspaceIndex).
//
// #1584: THE link-token grammar, written once. Group 1 = optional docId, 2 = nodeId, 3 = the
// caption, undefined when there is no pipe. That last bit carries meaning (#805): [[#id]] shows
// the target's live title, [[#id|]] mirrors it, [[#id|text]] is a fixed caption. Every reader in
// the app builds from this one source: the renderer (mdInline), collectLinks, the has:link
// filter, graph labels, tokenUnderCaret, parseLinkToken and WLINK_RE below.
// A function, not a const, so a reader above this line can never hit the TDZ.
// Returns a FRESH regex: a reader that scans owns its lastIndex.
function linkTokenRe(flags) { return new RegExp(/\[\[([a-z0-9]+)?#([a-z0-9]+)(?:\|([^\]\n]*))?\]\]/.source, flags || 'gi'); }
// The shared global instance (g+i: reset lastIndex before each scan).
const WLINK_RE = linkTokenRe();

// Pure: parse a SINGLE [[...]] token (anchored) -> { docId|null, nodeId, label }, else null.
// Absent docId => same-doc (null). `label` is undefined when the token has no pipe, the same
// contract the renderer and collectLinks read (#805); collapsing it to '' would turn every plain
// link into a mirror. Read by the paste door, which asks whether the paste IS one link token.
function parseLinkToken(raw) {
  const m = new RegExp('^(?:' + linkTokenRe().source + ')$', 'i').exec(String(raw ?? ''));
  if (!m) return null;
  return { docId: m[1] || null, nodeId: m[2], label: m[3] };
}

// Pure: find the link token at or spanning `offset` in `text` (edit-mode caret offset).
// Returns { docId, nodeId, label, start, end } when the caret is inside a [[...]] link
// token, null otherwise. Both same-doc [[#id|label]] and cross-doc [[docId#id|label]]
// are matched. Offset at either boundary (start or end) counts as inside.
function tokenUnderCaret(text, offset) {
  const re = linkTokenRe();
  let m;
  while ((m = re.exec(text)) !== null) {
    const start = m.index, end = m.index + m[0].length;
    if (end < offset) continue;        // token ends before caret — keep searching
    if (start > offset) return null;   // token starts after caret — no match possible
    return { docId: m[1] || null, nodeId: m[2], label: m[3] ?? '', start, end };
  }
  return null;
}

// Pure: build the whole-workspace link index from already-parsed docs.
//   docs = [{ docId, name, root }]   (root = a parsed tree; its .children are the points)
// Returns:
//   titles      Map(docId -> Map(nodeId -> title))          what each point SHOWS: textForDisplay with
//               artifact pills flattened to their value, link tokens left raw for the caller (#1526; may be '')
//   outgoing    [{ srcDocId, srcNodeId, dstDocId, dstNodeId, label }]   every token occurrence
//   backlinks   Map("dstDocId#dstNodeId" -> [{ srcDocId, srcNodeId }]) the reverse map (CF-4 payoff)
//   candidates  [{ docId, nodeId, title, docName }]         titled points only (the CF-3 source)
//   nameByDocId Map(docId -> name)                          so a resolver can switch to the file
// A bare [[#n]] resolves to its own doc (dstDocId = the token's docId || ownDocId). Mirrors
// collectLinks: outgoing keeps every occurrence; backlinks dedupe per source node. titles
// holds EVERY point (empty title -> '') so a resolver can tell "exists, untitled" from
// "missing" — the cross-doc analog of collectLinks' id set. Walks points only (root.children),
// never the doc-title root, exactly like collectLinks/linkCandidates.
// #745: find docIds shared by more than one file. A duplicate docId (a file copied on disk,
// or a sync-tool conflict copy) collapses the two files in every docId-keyed structure — the
// cross-doc index (buildWorkspaceIndex's Maps are last-file-wins), backlinks, and the per-doc
// restore store — so one file silently shadows the other. entries: [{docId, name}]. Returns
// [{docId, names:[…]}] for each docId in >1 file (names sorted), for the reconcile prompt. Pure.
function dupDocIdGroups(entries) {
  const byId = new Map();
  for (const e of (entries || [])) {
    if (!e || !e.docId || !e.name) continue;
    let arr = byId.get(e.docId); if (!arr) { arr = []; byId.set(e.docId, arr); }
    if (!arr.includes(e.name)) arr.push(e.name);
  }
  const groups = [];
  for (const [docId, names] of byId) if (names.length > 1) groups.push({ docId, names: names.slice().sort() });
  return groups;
}
function buildWorkspaceIndex(docs) {
  const titles = new Map();
  const outgoing = [];
  const backlinks = new Map();
  const candidates = [];
  const nameByDocId = new Map();
  const roots = new Map();   // WS-1: retain each doc's parsed tree so workspace search can run the in-doc engine over it
  for (const d of (docs || [])) {
    if (!d || !d.docId || !d.root) continue;
    const ownDocId = d.docId;
    nameByDocId.set(ownDocId, d.name);
    roots.set(ownDocId, d.root);
    let titleMap = titles.get(ownDocId);
    if (!titleMap) { titleMap = new Map(); titles.set(ownDocId, titleMap); }
    // #1526: the titles map is READ as a caption -- by the cross-doc link pill, the graph's and
    // Cards' foreign labels, the workspace backlink rows and the `[[` picker's other-doc rows --
    // so it must hold what the point SHOWS, not `[[math:key]]`.
    // Artifacts only: link tokens stay unresolved on purpose, because `linkText`
    // resolves `[[#id]]` against the LIVE document and these ids belong to a foreign one -- every
    // consumer already resolves them with its own doc-anchored resolver (#1110, #1402). The var
    // scope is the foreign doc's own, doc-wide, built at most once per doc and only if some title
    // in it actually carries a token (ART_SNIFF, the #953 guard).
    let docVars = null;
    const varsForDoc = () => (docVars || (docVars = collectVars(d.root)));
    const walk = (n) => {
      const raw = textForDisplay(n) || '';
      const title = ART_SNIFF.test(raw) ? flattenArtifacts(raw, n, varsForDoc()) : raw;
      titleMap.set(n.id, title);
      if (title) candidates.push({ docId: ownDocId, nodeId: n.id, title, docName: d.name });
      const seen = new Set();
      let m; WLINK_RE.lastIndex = 0;
      while ((m = WLINK_RE.exec(n.text || '')) !== null) {
        const dstDocId = m[1] || ownDocId, dstNodeId = m[2], label = m[3] ?? '';
        outgoing.push({ srcDocId: ownDocId, srcNodeId: n.id, dstDocId, dstNodeId, label });
        const key = dstDocId + '#' + dstNodeId;
        if (!seen.has(key)) {
          seen.add(key);
          let arr = backlinks.get(key);
          if (!arr) { arr = []; backlinks.set(key, arr); }
          arr.push({ srcDocId: ownDocId, srcNodeId: n.id });
        }
      }
      for (const c of (n.children || [])) walk(c);
    };
    for (const c of (d.root.children || [])) walk(c);
  }
  return { titles, outgoing, backlinks, candidates, nameByDocId, roots };
}

// CF-4: other-doc points that link TO targetDocId#targetNodeId, read from the CF-1 index's
// reverse map. Same-doc sources are EXCLUDED here — the backlinks panel already gathers them
// live from collectLinks, so including them would dupe (and serve a staler scan-time copy).
// Shape mirrors the panel's needs ({ docId, nodeId, title, docName }); title/docName resolve
// through the index. Pure; absent/empty index or no entry → [].
function workspaceBacklinks(targetDocId, targetNodeId, index) {
  if (!index || !index.backlinks) return [];
  const srcs = index.backlinks.get(`${targetDocId}#${targetNodeId}`) || [];
  const out = [];
  for (const s of srcs) {
    if (s.srcDocId === targetDocId) continue;          // same-doc handled by collectLinks
    out.push({
      docId: s.srcDocId, nodeId: s.srcNodeId,
      title: index.titles.get(s.srcDocId)?.get(s.srcNodeId) || '(untitled)',
      docName: index.nameByDocId.get(s.srcDocId),
    });
  }
  return out;
}
