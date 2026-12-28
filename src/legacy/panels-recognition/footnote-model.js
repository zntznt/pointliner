
// ─── footnotes ────────────────────────────────────────────────────────────────

function getFnRefs(text) {
  const refs = [], seen = new Set();
  const re = /\[\^([^\]]+)\]/g; let m;
  while ((m = re.exec(text || '')) !== null) {
    if (!seen.has(m[1])) { seen.add(m[1]); refs.push(m[1]); }
  }
  return refs;
}

// A footnote id: a stable opaque token (the pill-id style), the KEY inside a [^id] marker and the
// identity in the doc store. It never renumbers — the displayed number is derived (footnoteOrder).
function fnId() { return 'f' + Math.random().toString(36).slice(2, 9); }

// Create a footnote in the doc store and return its stable id (the key to put in a [^id] marker).
// The single write door for the @ menu and convert-to-footnote.
function newFootnote(text) {
  if (!Array.isArray(root.footnotes)) root.footnotes = [];
  const id = fnId();
  root.footnotes.push({ id, text: String(text || '') });
  return id;
}

// Lift a node's legacy per-node footnotes into the doc-level store, remapping [^key] -> [^id] in the
// node's text so the marker now points at the store entry. Pure and idempotent: it clears
// node.footnotes after lifting, so a second pass is a no-op. `mint` returns a fresh unique id
// (injected so tests are deterministic). One store entry per legacy record — an unreferenced legacy
// footnote (no [^key] in the text) still lifts, so it persists as an orphan (no auto-prune). Two
// points that both used [^1] become two distinct store ids, which fixes the point-local collision.
// A record may ask to KEEP its key as the store id (`stable: true`). The minted id is right
// for a legacy `[^1]`, which is point-local and meaningless outside its own text, but a cite key is
// the opposite: `ives2019` is the name your reference manager knows the source by. Keeping it lets
// `[^ives2019]` cite with the syntax that already exists, so no `[^@key]` form is needed (P5, #1244).
//
// Collision still wins: a stable key already in the store falls back to a mint, so the cross-point
// `[^1]` divergence this function exists for is untouched, and so is every non-stable record.
function migrateNodeFootnotes(node, store, mint) {
  const legacy = node && node.footnotes;
  if (!Array.isArray(legacy) || !legacy.length) return;
  for (const fn of legacy) {
    if (!fn || typeof fn.key !== 'string') continue;
    const keepable = fn.stable === true && fn.key !== '' && !store.some(f => f.id === fn.key);
    const id = keepable ? fn.key : mint();
    store.push({ id, text: String(fn.text || '') });
    // A no-op when the key was kept; the marker already reads [^key].
    node.text = String(node.text || '').split(`[^${fn.key}]`).join(`[^${id}]`);
  }
  node.footnotes = [];
}

// Walk `subtree` (INCLUDING its root) migrating every node's legacy footnotes into `store`. Used at
// load (per top-level point, store = root.footnotes) and on subtree insert (store = the LIVE
// root.footnotes, so an inserted doc's footnotes merge into the current store).
function migrateFootnotesToStore(subtree, store) {
  (function walk(node) {
    migrateNodeFootnotes(node, store, fnId);
    for (const c of (node.children || [])) walk(c);
  })(subtree);
}

// #1787: points that move between documents (Import points, a paste from another document) bring
// the store entries their [^id] markers point at. `from` is the store they left. An id `store`
// lacks joins with its text; one it holds with the same text is the same note; one it holds with
// other text is a different note, so it re-mints and the markers follow, never re-pointing either.
function carryFootnotes(subtrees, from, store, mint) {
  const src = new Map((from || []).map(f => [f.id, String(f.text || '')]));
  const remap = new Map();
  const each = fn => subtrees.forEach(function walk(n) { fn(n); (n.children || []).forEach(walk); });
  each(n => getFnRefs(n.text).forEach(id => {
    if (!src.has(id) || remap.has(id)) return;
    const text = src.get(id), have = store.find(f => f.id === id);
    const nid = !have || String(have.text || '') === text ? id : mint();
    if (!have || nid !== id) store.push({ id: nid, text });
    remap.set(id, nid);
  }));
  each(n => { for (const [id, nid] of remap) if (id !== nid) n.text = String(n.text).split(`[^${id}]`).join(`[^${nid}]`); });
}

// Doc-level load hook: lift every point's legacy per-node footnotes into the root store. Skips the
// root itself (its .footnotes IS the store, not a legacy per-node array). Idempotent — runs after
// migrateNodePrefixes at each load site; a new-format doc has nothing to lift.
function migrateDocFootnotes(rootNode) {
  if (!rootNode) return;
  if (!Array.isArray(rootNode.footnotes)) rootNode.footnotes = [];
  for (const c of (rootNode.children || [])) migrateFootnotesToStore(c, rootNode.footnotes);
}

// doc-cache: footnoteOrder — document-order footnote numbering. Walk points in render order; each
// [^id] marker's FIRST appearance gets the next number (1-based) -> Map<id, number>. This is what
// the render marker, the fn-panel and the exports display, so a footnote reads as [1],[2],[3] through
// the whole document regardless of its stable id, and renumbers for free when points move.
const footnoteOrder = makeDocCache('footnoteOrder', (rootNode) => {
  const map = new Map();
  let n = 0;
  (function walk(node) {
    for (const c of (node.children || [])) {
      for (const id of getFnRefs(c.text)) if (!map.has(id)) map.set(id, ++n);
      walk(c);
    }
  })(rootNode || { children: [] });
  return map;
});

// Phase B: the Footnotes manager model (pure). Every store entry with its document-order number (null
// when unreferenced -> an orphan), its text, how many markers reference it, and the first referencing
// point (to jump to). Sorted numbered-first (document order) then orphans, so the list reads like the
// document with the loose ends gathered at the end.
function footnoteReport(rootNode) {
  const store = (rootNode && rootNode.footnotes) || [];
  const order = footnoteOrder(rootNode);
  const refCount = new Map(), firstRef = new Map();
  (function walk(node) {
    for (const c of (node.children || [])) {
      for (const id of getFnRefs(c.text)) {
        refCount.set(id, (refCount.get(id) || 0) + 1);
        if (!firstRef.has(id)) firstRef.set(id, c.id);
      }
      walk(c);
    }
  })(rootNode || { children: [] });
  return store.map(f => ({
    id: f.id,
    number: order.has(f.id) ? order.get(f.id) : null,
    text: String(f.text || ''),
    refCount: refCount.get(f.id) || 0,
    firstRefId: firstRef.get(f.id) || null,
  })).sort((a, b) => {
    if (a.number != null && b.number != null) return a.number - b.number;
    if (a.number != null) return -1;   // referenced (numbered) rows first
    if (b.number != null) return 1;
    return 0;                          // orphans keep store order among themselves
  });
}

// UXP-237: is this footnote actually written? The ONE definition, shared by the render cue
// (.fn-ref-empty), the export definition lines, and the marker strip below. Opening the footnote
// editor creates {key, text:''} before anything is typed, so a record-existence test is not enough —
// a missing record and a blank one both mean "never written".
// Phase A: `store` is the doc-level footnote store (r.footnotes = [{id,text}]); a footnote is written
// when its store entry has non-blank text. Blank-but-present still means "never written" (the fn-panel
// creates {id, text:''} the moment you open the editor).
function fnIsWritten(store, id) {
  const fn = (store || []).find(f => f.id === id);
  return !!(fn && String(fn.text || '').trim());
}

// UXP-237: an unwritten footnote's MARKER must not survive into an exported file. Both text exports
// already skip the definition line for a note with no text, which is exactly what leaves `[^ghost]`
// dangling in the prose — a real CommonMark renderer then prints it as raw bracket syntax
// mid-sentence, visible junk to whoever receives the file.
//
// Dropping it rather than inventing a placeholder is the rule this file already applies to links:
// linkText resolves an unresolvable one to a bare id, "better than the raw token". A link keeps
// that id because it occupies a slot in the sentence; a footnote marker is an annotation attached
// to a word, so removing it leaves the prose intact.
//
// The leading `\s*` matters: "one [^ghost] and" would otherwise export as "one  and" with a
// doubled space where the marker used to be.
function stripUnwrittenFnRefs(text, store) {
  const s = String(text ?? '');
  if (!s || s.indexOf('[^') === -1) return s;
  return s.replace(/\s*\[\^([^\]]+)\]/g, (whole, id) => (fnIsWritten(store, id) ? whole : ''));
}

// Phase A: exports display the document-order NUMBER, not the raw store id, so an exported file reads
// [^1]/[^2]. `order` is footnoteOrder(rootNode). An id with no order entry (should not happen for an
// exported marker) is left as-is rather than dropped.
function renumberFnMarkers(text, order) {
  const s = String(text ?? '');
  if (!s || !order || s.indexOf('[^') === -1) return s;
  return s.replace(/\[\^([^\]]+)\]/g, (whole, id) => (order.has(id) ? `[^${order.get(id)}]` : whole));
}

// How many markers an export will drop, so the toast can say so rather than removing them silently.
// Mirrors both emit()s' `if (node.noexport) return` — a marker inside an excluded subtree was never
// going to be exported, so counting it would over-report what actually changed.
function countUnwrittenFnRefs(rootNode) {
  let n = 0;
  const store = (rootNode && rootNode.footnotes) || [];   // Phase A: written-ness lives in the doc store
  (function walk(node) {
    for (const c of (node?.children || [])) {
      if (c.noexport) continue;
      for (const id of getFnRefs(c.text)) if (!fnIsWritten(store, id)) n++;
      walk(c);
    }
  })(rootNode || { children: [] });
  return n;
}

// #1111: how many links the PLAIN-TEXT export will dissolve into prose, so the toast can say so.
// Markdown keeps them now (mdLinkOut), but plain text has no link form and never will, so the
// honest move is the UXP-237 one: do the lossy thing and report it.
//
// WLINK_RE, not collectLinks. `collectLinks` keeps SAME-DOC links only, so a count built on
// it would silently under-report every cross-doc link - and this counter exists precisely to stop
// under-reporting. It also counts every sink linkText actually reaches: text, note, properties and
// footnote text.
//
// Mirrors countUnwrittenFnRefs' `noexport` skip: a link inside an excluded subtree was never going
// to be exported, so counting it would over-report what changed.
function countExportLinks(rootNode) {
  let n = 0;
  const inStr = (s) => {
    if (!s) return;
    WLINK_RE.lastIndex = 0;
    while (WLINK_RE.exec(String(s))) n++;
  };
  const refIds = new Set();
  (function walk(node) {
    for (const c of (node?.children || [])) {
      if (c.noexport) continue;
      inStr(c.text);
      inStr(c.note);
      for (const p of (c.props || [])) inStr(p.val);
      for (const id of getFnRefs(c.text)) refIds.add(id);
      walk(c);
    }
  })(rootNode || { children: [] });
  // Phase A: footnote text lives in the doc store; count links once per referenced+written footnote,
  // which is exactly the set the export emits a definition line for.
  for (const f of ((rootNode && rootNode.footnotes) || [])) if (refIds.has(f.id) && String(f.text || '').trim()) inStr(f.text);
  return n;
}

// #1142: how many MIRRORS a text export will flatten to a single title line, so the toast can say so.
//
// A caption-less `[[#id|]]` alone on a line transcludes the target's whole subtree on screen (up to
// MIRROR_ROW_CAP = 40 rows). Every text export ships ONE line: the target's title. So a document
// assembled from mirrors -- a reasonable way to build a manuscript or a review from parts -- exports
// as a table of contents rather than the thing the author was looking at, silently.
//
// The owner's call was NOT to inline the transclusion. Inlining trades one silent loss for another:
// the same subtree mirrored twice duplicates in the file, and the 40-row cap becomes an INVISIBLE
// truncation inside a document. The exported reference already records where it pointed (#1111), so
// the reference is honest; what is lost is the rows. Do the lossy thing and report
// it -- the UXP-237 shape, verbatim, and the same one countExportLinks uses.
//
// MIRROR_LINE_RE is the render gate's own test (see renderNodeInline's `_mirrorBlockLine`), kept in
// one place so the counter cannot drift from what actually transcludes. The `children.length` half
// matters: a caption-less link to a LEAF is just a link, and counting it would over-report.
//
// Skips `noexport` like both siblings: a mirror inside an excluded subtree was never going to be
// exported, so counting it would over-report what changed.
function countMirrorRefs(rootNode, findNode) {
  const find = findNode || ((id) => nodeById(id));
  let n = 0;
  (function walk(node) {
    for (const c of (node?.children || [])) {
      if (c.noexport) continue;
      for (const line of String(c.text || '').split('\n')) {
        const m = MIRROR_LINE_RE.exec(line);
        if (!m) continue;
        const id = (line.match(/#([a-z0-9]+)\|/i) || [])[1];
        const tn = id ? find(id) : null;
        if (tn && (tn.children || []).length > 0) n++;
      }
      walk(c);
    }
  })(rootNode || { children: [] });
  return n;
}

// Phase A: ensure the doc store has an entry for every [^id] marker this node carries (a blank
// placeholder if it is a marker the panel has not written yet). The store is doc-level, so this
// backfills entries for markers that arrived by paste/import without going through newFootnote.
function syncFnEntries(node) {
  if (!Array.isArray(root.footnotes)) root.footnotes = [];
  getFnRefs(node.text).forEach(id => {
    if (!root.footnotes.find(f => f.id === id)) root.footnotes.push({ id, text: '' });
  });
}

// Phase A: NO auto-prune. A footnote persists in the doc store even when no marker references it
// (it becomes an orphan), so it survives deleting the point that hosted it; the Footnotes manager
// (Phase B) is the only place footnotes are deleted.

// detect [^id] pattern under a mouse point (for raw-edit-mode hover)
function getFnKeyAtPoint(x, y) {
  let range = null;
  try {
    if (document.caretRangeFromPoint) {
      range = document.caretRangeFromPoint(x, y);
    } else if (document.caretPositionFromPoint) {
      const pos = document.caretPositionFromPoint(x, y);
      if (pos) { range = document.createRange(); range.setStart(pos.offsetNode, pos.offset); }
    }
  } catch(_) {}
  if (!range) return null;
  const tn = range.startContainer;
  if (tn.nodeType !== Node.TEXT_NODE) return null;
  const text = tn.textContent, offset = range.startOffset;
  const re = /\[\^([^\]]+)\]/g; let m;
  while ((m = re.exec(text)) !== null) {
    if (offset >= m.index && offset <= m.index + m[0].length) return m[1];
  }
  return null;
}

// highlight fn-panel item for a given key (no cursor movement)
function hiFnItem(key) {
  document.querySelectorAll('#fn-list .fn-key.hi').forEach(el => el.classList.remove('hi'));
  if (!key) return;
  document.querySelectorAll(`#fn-list .fn-item[data-key="${CSS.escape(key)}"] .fn-key`).forEach(el => {
    el.classList.add('hi');
    el.closest('.fn-item')?.scrollIntoView({ block: 'nearest' });
  });
}

let fnNodeId = null, fnHideTimer = null, fnLocked = false;

function scheduleFnHide() {
  clearTimeout(fnHideTimer);
  fnHideTimer = setTimeout(() => {
    if (fnLocked) return;
    if (focusedDockedPanel()) return;   // #1465 C2: the sibling strips keep each other open too
    if (document.activeElement?.classList.contains('node-content')) return;
    hideFnPanel();
  }, 150);
}
