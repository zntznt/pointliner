
// Ids of every point whose display title collides (case-insensitively) with at least one
// OTHER point's title — the data behind `is:duplicate-title` (#468). Built ONCE per search
// (a doc-cache keyed on _varsVer, mirroring collectTags), not per node, so the search loop
// stays O(n). Empty titles never collide. Titles are the prefix-stripped display text
// (textForDisplay), so `# Draft` and `Draft` collide but `## Draft` vs `# Draft` do not
// differ by prefix (both read "Draft"). Aliases are deliberately out — a title collision is
// the plain-title case; alias overlap is a separate, fuzzier notion.
let _dupTitleCacheVer = -1, _dupTitleCached = null; // doc-cache: duplicateTitleIds (see DOC_CACHES)
regDocCache('duplicateTitleIds', { read: () => duplicateTitleIds(), reset: () => { _dupTitleCached = null; } });
function duplicateTitleIds(rootNode) {
  const useCache = rootNode === undefined;
  if (useCache) rootNode = root;
  if (useCache && _dupTitleCacheVer === _varsVer && _dupTitleCached) return _dupTitleCached;
  const byTitle = new Map();   // lowercased title -> [ids]
  function walk(n) {
    const t = (textForDisplay(n) || '').trim().toLowerCase();
    if (t) { const a = byTitle.get(t) || []; a.push(n.id); byTitle.set(t, a); }
    for (const c of n.children || []) walk(c);
  }
  // walk CHILDREN, not the root itself (a container point has no title) — mirrors collectTags.
  if (rootNode?.children) for (const c of rootNode.children) walk(c);
  const dup = new Set();
  for (const ids of byTitle.values()) if (ids.length > 1) for (const id of ids) dup.add(id);
  if (useCache) { _dupTitleCacheVer = _varsVer; _dupTitleCached = dup; }
  return dup;
}

// Resolve bare typed `[[Title]]` spans (no `#`) against the live document. The `[[` picker
// writes a canonical `[[#id]]` token; a user who types the target's name by hand instead is
// left with dead literal text (the link grammar only matches `#id` tokens). This turns the unambiguous
// case into the same token the picker would have inserted, at commit time.
//   - `[[#id]]` tokens are NEVER touched (the inner regex requires the first char to be non-`#`).
//   - Exactly one point (title OR alias, case-insensitive, excluding `selfId`) answers to the
//     name → rewrite that span to `[[#id]]` (round-trips through OPML like any link).
//   - Zero or many candidates → leave the text literal, report the title in `unresolved` so the
//     caller can point at the `[[` picker. A title/alias collision across two points is ambiguous
//     too (stricter than duplicateTitleIds, which is title-only) — better literal than wrong.
// Pure: no DOM, no cache. Early-returns before the tree walk when there is no `[[` to resolve.
function resolveTypedLinks(text, rootNode, selfId) {
  const src = String(text || '');
  if (!src.includes('[[')) return { text: src, unresolved: [], edits: [] };
  const byName = new Map();   // lowercased name -> Set(ids)
  function walk(n) {
    if (n.id !== selfId) {
      for (const name of nodeNames(n)) {
        const k = name.trim().toLowerCase();
        if (k) { let s = byName.get(k); if (!s) byName.set(k, s = new Set()); s.add(n.id); }
      }
    }
    for (const c of n.children || []) walk(c);
  }
  // walk CHILDREN, not the container root (which has no title) — mirrors duplicateTitleIds.
  if (rootNode?.children) for (const c of rootNode.children) walk(c);
  const unresolved = [], edits = [];   // edits: each new token, as rebaseSpans takes them
  let grown = 0;
  const out = src.replace(/\[\[([^#\]\n][^\]\n]*)\]\]/g, (whole, inner, i) => {
    const title = inner.trim();
    // Never treat a NON-title token as a hand-typed link. Two forms slip through the "first char
    // is not #" guard and must be left alone: a promoted pill's artifact token `[[type:key]]`
    // (e.g. `[[grammar:gszo7102]]`, `[[query:qy1axoqvd]]` — a lowercase type, a colon, an
    // alphanumeric key, no spaces) and a cross-doc link token `[[docId#id]]` (a `#` anywhere in
    // the inner). Without this, an ordinary oracle/query pill would fire a
    // "link to grammar:…" nudge that leaks the internal sidecar id.
    // A real title with a colon ("Act 1: Rising") has a space and never matches the token shape.
    if (title.includes('#') || /^[a-z][a-z0-9]*:[a-z0-9]+$/i.test(title)) return whole;
    const ids = byName.get(title.toLowerCase());
    if (ids && ids.size === 1) {
      const token = `[[#${[...ids][0]}]]`;
      edits.push({ at: i + grown, len: token.length, width: whole.length });
      grown += token.length - whole.length;
      return token;
    }
    unresolved.push(title);
    return whole;
  });
  return { text: out, unresolved, edits };
}

// Filter a collectTags() list by prefix (case-insensitive, anchored at start).
// A lone match that IS the typed prefix offers nothing to complete → empty
// (the menu dismisses itself once the tag is fully typed). Pure.
function filterTagCandidates(tags, prefix) {
  const lo = (prefix || '').toLowerCase();
  const out = lo ? tags.filter(t => t.name.toLowerCase().startsWith(lo)) : tags;
  return (out.length === 1 && out[0].name.toLowerCase() === lo) ? [] : out;
}

// ─── node links (same-document) ──────────────────────────────────────────────
// A link is a [[#TARGETID|label]] token in node.text pointing at another node by id.
// `label` is only a fallback caption — display resolves the target's LIVE title.
// Pure over rootNode; cached on _varsVer for the live document (mirrors collectVars).
// doc-cache: collectLinks (see DOC_CACHES), built by makeDocCache; the hoisted wrapper keeps earlier callers and load-cores harvesting unchanged.
function collectLinks(rootNode) { return _linksCache(rootNode); }
const _linksCache = makeDocCache('collectLinks', (rootNode) => {
  const outgoing = Object.create(null);   // sourceId -> [{ target, label, mirror }]  (every occurrence)
  const backlinks = Object.create(null);  // targetId -> [sourceId]                   (each source once)
  const ids = new Set(); // every node id, to flag broken targets
  // Log entries carry a link back to the point that produced them, which would otherwise
  // make every logged result a backlink on that point and a node in the link graph. A machine-written
  // bookkeeping line is not authored intent, and a heavy user would drown the backlinks panel and the
  // graph in dated noise, so the log subtree is indexed for IDENTITY (ids, so links INTO it still
  // resolve) but its tokens only protect removal, like notes and properties.
  const logHome = rollLogHome(rootNode);
  const localTargets = new Set(); // removal also protects log references and qualified links to this document
  // #1584: the one link grammar, read whole and the cross-doc tokens skipped (those are the
  // workspace index's). A same-doc-only regex would find `[[#x]]` INSIDE the caption of
  // `[[d#n|[[#x]]`, a backlink to x that the renderer, which reads one cross-doc link, never draws.
  const re = linkTokenRe();
  function scan(text, source) {
    const seen = source && new Set();
    let m; re.lastIndex = 0;
    while ((m = re.exec(text)) !== null) {
      if (!m[1] || m[1] === rootNode.docId) localTargets.add(m[2]);
      if (!source) continue;
      if (m[1]) continue;   // [[docId#…]]: a cross-doc link, not this document's
      // m[3] distinguishes the two empty-caption forms that both collapse to label '':
      //   [[#id]]   → m[3] === undefined → a PLAIN link (renders the target's title)
      //   [[#id|]]  → m[3] === ''        → a MIRROR (the pipe-with-empty-label transclusion form)
      // A non-empty label ([[#id|text]]) is a fixed caption, never a mirror. `mirror` carries
      // the bit `?? ''` would otherwise lose, so the index can tell a transclusion from a plain ref.
      const target = m[2], label = m[3] ?? '', mirror = m[3] === '';
      (outgoing[source.id] ||= []).push({ target, label, mirror });
      if (!seen.has(target)) { seen.add(target); (backlinks[target] ||= []).push(source.id); }
    }
  }
  function walk(n, inLog) {
    ids.add(n.id);
    scan(n.text, inLog ? null : n);
    if (n.note) scan(n.note);
    for (const p of n.props || []) if (p?.val) scan(p.val);
    for (const c of n.children) walk(c, inLog);
  }
  for (const f of rootNode?.footnotes || []) if (f?.text) scan(f.text);
  if (rootNode?.children) for (const c of rootNode.children) walk(c, c === logHome);
  const broken = Object.keys(backlinks).filter(t => !ids.has(t));
  const result = { outgoing, backlinks, broken, localTargets };
  return result;
});
