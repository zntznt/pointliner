
// ── §5 spine helpers (cross-document-direction.md) ───────────────────────────────
// wsDocRoot: THE own-doc-liveness chokepoint (§5.3). Every cross-doc read resolves a docId
// through here so the CURRENT doc always reads live — the index's copy of self is only as
// fresh as the last disk write, and serving it for the doc being edited would be the silent
// staleness class this arc exists to avoid. Foreign docs read the index's retained tree.
function wsDocRoot(docId) {
  if (!docId) return null;
  if (root && (root.docId || '') === docId) return root;
  return workspaceIndex?.roots?.get(docId) || null;
}

// 4c: the folder READING SET — [docId, root] pairs covering every indexed doc, with the
// CURRENT doc always live (wsDocRoot's rule applied across the folder). No workspace → a
// folder of one: just the live doc, so a folder-scoped pill/reducer degrades to the document
// (the folder genuinely contains only this document there), never to an empty answer.
function wsAllDocRoots() {
  if (!workspaceIndex?.roots) return [[root?.docId || '', root]];
  const out = [];
  let sawOwn = false;
  for (const [docId, r] of workspaceIndex.roots) {
    const own = root && (root.docId || '') === docId;
    if (own) sawOwn = true;
    out.push([docId, own ? root : r]);
  }
  if (!sawOwn && root) out.push([root.docId || '', root]);
  return out;
}

// Find a node by id inside an arbitrary parsed tree — nodeById only knows the live doc's
// nodeMap, so cross-doc targets (mirrors, backlink previews) walk the retained root. Pure DFS.
function findNodeInRoot(rootNode, id) {
  if (!rootNode || id == null) return null;
  const stack = [...(rootNode.children || [])];
  while (stack.length) {
    const n = stack.pop();
    if (n.id === id) return n;
    for (const c of n.children || []) stack.push(c);
  }
  return null;
}

// Resolved variable map of ANOTHER doc, memoized on the index generation (§5.1). collectVars
// with an explicit root is pure and UNCACHED, so the mirror render path must not re-walk a
// foreign tree on every render pass; the generation key means a rescan (or refreshOwnDocInIndex)
// invalidates for free. The live doc routes to its own per-_varsVer cache (identity path).
// gen is monotonic (++_wsIndexGen), so the key alone is sound; the reset is the doc-swap clear its
// folder-memo siblings (_qrfMemo, _qpfMemo) carry, so resetDocCaches covers it too (#1581).
const _wsVarsMemo = new Map();   // doc-cache: wsDocVars (docId -> { gen, vars }; see DOC_CACHES)
regDocCache('wsDocVars', { reset: () => _wsVarsMemo.clear() });
function wsDocVars(docId) {
  if (root && (root.docId || '') === docId) return collectVars();
  const gen = workspaceIndex?.gen || 0;
  const hit = _wsVarsMemo.get(docId);
  if (hit && hit.gen === gen) return hit.vars;
  const r = wsDocRoot(docId);
  const vars = r ? collectVars(r) : {};
  _wsVarsMemo.set(docId, { gen, vars });
  return vars;
}

// 4d: the context a backlink row shows under its title — the source LINE around the first link
// token targeting `targetId` (same-doc [[#id…]] or cross-doc [[doc#id…]] form), windowed, with
// markdown/link tokens rendered legibly. '' when the token isn't found (the row shows title-only).
function backlinkSnippet(text, targetId, win = 120) {
  const t = String(text || '');
  const m = t.match(new RegExp('\\[\\[(?:[a-z0-9]+#|#)' + targetId + '(?:\\|[^\\]\\n]*)?\\]\\]', 'i'));
  if (!m) return '';
  const ls = t.lastIndexOf('\n', m.index) + 1;
  const leRaw = t.indexOf('\n', m.index);
  const le = leRaw < 0 ? t.length : leRaw;
  let line = t.slice(ls, le);
  const pos = m.index - ls;
  if (line.length > win) {
    const a = Math.max(0, pos - Math.floor(win / 3));
    const b = Math.min(line.length, a + win);
    line = (a > 0 ? '…' : '') + line.slice(a, b) + (b < line.length ? '…' : '');
  }
  return stripMd(linkText(line)).trim();
}

// WS-1: workspace-wide search. Points across the folder (excluding the current doc, which
// the in-outline filter already covers) that match the SAME query engine as in-doc search —
// queryMatchesNode/termMatchesNode are pure and node-object-based, so they run verbatim over
// other docs' parsed trees (retained on the index as `roots`). No new query language, no new
// operators. Walks each doc's POINTS (root.children), skipping the doc-title root container —
// consistent with buildWorkspaceIndex/collectLinks, so every nodeId is a navigable point.
// Pure given the index; cap bounds the result count.
//
// Operator accuracy: ALL operators are exact across docs. text / phrase / -NOT / #tag /
// has: / key:value / due: / start: read only the node's own text/props; the context-reading
// ones — is:done / is:todo (need this doc's sequences) and is:failing (needs this doc's
// resolved vars) — get THIS doc's allSequences(root) / collectVars(root) (pure over the
// retained root), computed once per doc and only when an is: term is present (needsCtx).
// Context-aware snippet for workspace search results (UXP-64). Given the
// matching node and the parsed search terms, returns a window around the
// first text/tag needle hit, or a field label for structural (is:/prop:/due:)
// hits, or the title slice as a fallback.
function searchSnippet(node, terms) {
  const text = stripMd(textForDisplay(node));
  const body = text + (node.note ? ' ' + node.note : '');
  const needles = searchHighlightNeedles(terms).filter(nd => typeof nd === 'string');
  for (const nd of needles) {
    const src = nd[0] === '#' ? (node.text || '') : body;
    const i = src.toLowerCase().indexOf(nd.toLowerCase());
    if (i >= 0) {
      const a = Math.max(0, i - 40), b = Math.min(src.length, i + nd.length + 80);
      return (a ? '…' : '') + src.slice(a, b).trim() + (b < src.length ? '…' : '');
    }
  }
  for (const t of terms) {
    if (t.neg) continue;
    if (t.kind === 'prop') { const p = (node.props || []).find(p => p.key.toLowerCase() === t.key);   if (p) return p.key + ': ' + p.val; }
    if (t.kind === 'has')  { const p = (node.props || []).find(p => p.key.toLowerCase() === t.value); if (p) return p.key + ': ' + p.val; }
    if (t.kind === 'is')   return 'is:' + t.value;
    if (t.kind === 'due' || t.kind === 'start') { const p = (node.props || []).find(p => p.key.toLowerCase() === t.kind); if (p) return t.kind + ': ' + p.val; }
  }
  return text.slice(0, 120);
}

function searchWorkspace(query, index, currentDocId, cap = 50) {
  if (!index || !index.roots) return [];
  const terms = parseSearchQuery(query);
  if (!terms.length) return [];
  const needsCtx = terms.some(t => t.kind === 'is');      // only is:* reads seqs/vars — compute lazily
  // QX-6: link filters read THIS doc's link index (backlinks/broken are doc-relative)
  const needsLinks = terms.some(t => (t.kind === 'is' && (t.value === 'broken' || t.value === 'orphan')) || (t.kind === 'has' && t.value === 'backlink'));
  const out = [];
  for (const [docId, root] of index.roots) {
    if (docId === currentDocId) continue;                 // current doc → the in-outline filter
    const docName = index.nameByDocId?.get(docId);
    const seqs = needsCtx ? allSequences(root) : undefined;   // THIS doc's sequences → exact is:done/is:todo
    const vars = needsCtx ? collectVars(root)  : undefined;   // THIS doc's resolved vars → exact is:failing
    const links = needsLinks ? collectLinks(root) : undefined; // THIS doc's link index → exact has:backlink/is:broken (QX-6)
    const tagStates = knownStates(root);
    const walk = (n, anc) => {
      if (out.length >= cap) return;
      if (queryMatchesNode(terms, n, seqs, vars, links, anc)) {
        out.push({ docId, nodeId: n.id, docName,
                   title: textForDisplay(n) || '(untitled)',
                   snippet: searchSnippet(n, terms) });
      }
      const kids = extendAncTagText(anc, n.text, tagStates);
      for (const c of (n.children || [])) walk(c, kids);
    };
    for (const c of (root?.children || [])) walk(c, '');
    if (out.length >= cap) break;
  }
  // UXP-146: signal truncation so the count doesn't read as complete (P4). The array's items are
  // unchanged; `.capped` rides on the array object (the sole caller reads it, iteration is unaffected).
  if (out.length >= cap) out.capped = true;
  return out;
}
