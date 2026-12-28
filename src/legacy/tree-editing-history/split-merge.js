
// ─── tree mutations ───────────────────────────────────────────────────────────

// Pure core (UXP-60): split `text` at `offset` for an Enter-keystroke sibling.
// The leading half stays on the source; the trailing half — prefixed with the
// format-continuation marker so a split to-do/quote stays one — becomes the new
// sibling. Offset is clamped to [0, len]; an offset at len yields an empty trailing
// half (the classic "append an empty continuation" case the caller falls through to).
function splitForSibling(text, offset, contPrefix) {
  const s = text == null ? '' : String(text);
  const o = Math.max(0, Math.min(offset | 0, s.length));
  return { before: s.slice(0, o), after: (contPrefix || '') + s.slice(o) };
}

// Pure (issue #405): would a split at `offset` break a fenced code block of `text`?
// Splitting mid-fence leaves an unterminated opener on one half and an orphaned closer
// on the other — code silently demoted to prose. "Inside" is STRICTLY between a fence
// region's outer edges: offset exactly BEFORE the opening ``` line or exactly AFTER the
// closing fence line splits into two VALID halves and stays allowed (so does any offset
// outside a fence). An unclosed opener counts to end-of-text (still broken if split).
function inFence(text, offset) {
  const s = text == null ? '' : String(text);
  const o = Math.max(0, Math.min(offset | 0, s.length));
  let open = -1, pos = 0;
  for (const line of s.split('\n')) {
    const end = pos + line.length;
    if (/^\s*```/.test(line)) {
      if (open < 0) open = pos;
      else { if (o > open && o < end) return true; open = -1; }
    }
    pos = end + 1;
  }
  return open >= 0 && o > open;
}

// Pure core (UXP-68): merge `body` (the prefix-stripped trailing point) onto the end of
// `prevText` (the previous visible point) when Backspace is pressed at offset 0 — the
// inverse of splitForSibling. Joins FLUSH onto the target's last *content* line: a
// trailing blank line on the target (a stray `\n` — e.g. one saved from a contenteditable
// filler `<br>` before #1612, common on parent points) and a leading blank line
// on the body are trimmed at the seam, so the body never lands on a spurious second line.
// The returned `offset` is the FOLDED join position, turned into a caret by
// unfoldedPrefixLen at the call site.
function mergeUpText(prevText, body) {
  const p = (prevText == null ? '' : String(prevText)).replace(/\n+$/, '');
  const b = (body == null ? '' : String(body)).replace(/^\n+/, '');
  return { text: p + b, offset: p.length };
}

// The body a merge carries up (#818): the marker/keyword prefix
// stripped but the whitespace that FOLLOWED it preserved, so a caret-split point rejoins
// byte-identically. textForDisplay is wrong here: it trims (right for breadcrumbs), which
// would glue `- [ ] alpha|beta` back together as `alphabeta`. Each form strips its marker plus
// at most ONE canonical space; any further boundary whitespace is content. Pure.
function mergeBodyText(node) {
  const t = node?.text == null ? '' : String(node.text);
  const prefix = BLOCK_PREFIX_MAP[node?.type];
  if (prefix && t.startsWith(prefix)) return t.slice(prefix.length);   // heading/quote: exact slice, no trim
  if (node?.type === 'divider') return textForDisplay(node);           // break line is the "prefix" — label only
  if (node?.type === 'ol') {
    const m = t.match(/^\s*\d+\.[ \t]?/);
    if (m) return t.slice(m[0].length);
  }
  const tm = t.match(TASK_STRIP_ONE);                                  // `- [ ] ` (one space) — extra spaces survive
  if (tm) return t.slice(tm[0].length);
  const pt = parseTodo(t);
  if (pt.keyword) {                                                    // `#KW [#A] ` — one space each, escape the keyword
    const kw = pt.keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const km = t.match(new RegExp('^#' + kw + '[ \\t]?(?:\\[#[A-Za-z0-9]\\][ \\t]?)?'));
    if (km) return t.slice(km[0].length);
  }
  return t;
}

// Token-keyed sidecars (the 8 with prune functions). Cloned whole onto a split's new
// half; each node's pruneArtifacts then sheds the records whose token lives elsewhere
// (clone-both-then-prune — safer than partitioning by key). props/note stay on the
// source: a split continues the text, not the point's metadata.
// The token-in-text sidecars carried across an Enter-split / Backspace-merge (they follow their
// [[type:key]] token in node.text). `query` belongs here: a [[query:KEY]] token moves with the
// text, and without its node.query record the embedded search renders as query-bad ("missing
// data"). props/note/baseRows are point-level
// METADATA, deliberately NOT carried — a split continues the text, not the point's metadata.
const ARTIFACT_SIDECARS = ['footnotes','dice','markov','math','vars','grammar','est','seq','query'];
function cloneArtifactSidecars(srcNode, dst) {
  for (const k of ARTIFACT_SIDECARS) {
    if (Array.isArray(srcNode[k])) dst[k] = srcNode[k].map(r => structuredClone(r));
  }
}

// New keys for a point's pills, in its records and its text, so a copied or joined pill is never taken for another. Fresh
// records: removedPills may hold the old ones. Footnote keys name the document's store and stay.
function rekeyPills(node) {
  const to = new Map();
  for (const k of PRUNABLE_SIDECARS) if (node[k]?.length) node[k] = node[k].map(r => { const key = to.get(r.key) || uid(); to.set(r.key, key); return { ...r, key }; });
  if (to.size) node.text = node.text.replace(/\[\[([a-z]+):([a-z0-9]+)\]\]/gi, (m, type, key) => to.has(key) ? `[[${type}:${to.get(key)}]]` : m);
}
// Merge counterpart (UXP-68): append a merged-away point's sidecar records onto the
// surviving point; pruneArtifacts then drops any whose token didn't come along.
// Concatenates (cloneArtifactSidecars *replaces* — a merge keeps both sides' records).
function mergeArtifactSidecars(srcNode, dst) {
  for (const k of ARTIFACT_SIDECARS) {
    if (Array.isArray(srcNode[k]) && srcNode[k].length) {
      const cloned = srcNode[k].map(r => structuredClone(r));
      dst[k] = (Array.isArray(dst[k]) ? dst[k] : []).concat(cloned);
    }
  }
}

// Is this point a placeholder, or did a reader put something in it? ONE answer (#1580), shared by
// every door that removes, replaces or fills a point it judges empty (dropProvisionalChild,
// stampTemplate, insertRecipe, the spreadsheet paste) and by docIsBlank, so no door keeps its own
// field list that misses something the save path keeps.
//
// The fields are the ones toOpml writes for a point (plus the legacy per-point footnotes an old file
// can still carry until they are lifted into the store), minus `children` (judged by isEmptyPoint, so
// docIsBlank can walk them itself) and minus pure STATE: id, type, checked, collapsed, folded, cards,
// noexport and baseRows say how a point is shown, and a placeholder carrying one is still a
// placeholder. A test reads toOpml and fails on any persisted field left unclassified, so this list
// cannot drift from what a save keeps.
const POINT_CONTENT_FIELDS = ['text', 'note', 'props', ...ARTIFACT_SIDECARS, 'qbase', 'varbase', 'view', 'colW', 'colRole', 'colFmt', 'xattrs'];   // xattrs: a newer build's data (#1842)
// A field holds something when toOpml would write it: non-blank text, an array with a non-null entry
// (an all-null colW is skipped on save), or any other set value.
//
// `ignoreStamps` is for the doors that FILL or REPLACE a point in place: /template, a Patterns recipe
// and a pasted spreadsheet. The created/edited stamps show no chip (hasVisibleProps), so a point the
// reader typed into and cleared again looks exactly like a fresh one while it still carries them.
// Counting them would send a recipe or a table below that blank line, the orphan the in-place fill
// exists to avoid (#1596). A fill writes
// the point's props or replaces the point, so the stamps leave with the placeholder they described.
// A note or any other property still counts. Removing the point render minted for a zoom
// (provisionalToDrop, #1613) asks the same way, for the same reason: the stamps are all a cleared point
// keeps. The default (counting them) is still what docIsBlank uses.
function pointHasOwnContent(n, { ignoreStamps = false } = {}) {
  return !!n && POINT_CONTENT_FIELDS.some(k => {
    const v = n[k];
    if (k === 'props' && ignoreStamps) return Array.isArray(v) && v.some(p => p && !TIMESTAMP_KEYS.has(String(p.key || '').trim().toLowerCase()));
    if (typeof v === 'string') return v.trim() !== '';
    if (Array.isArray(v)) return v.some(x => x != null);
    return !!v;
  });
}
// Empty means no own content and no children: the shape of a fresh mkNode and of the point render mints.
function isEmptyPoint(n, opts) {
  return !pointHasOwnContent(n, opts) && !((n && n.children) || []).length;
}

function insertSiblingAfter(id) {
  const parent = parentOf(id);
  if (!parent) return;
  const idx = parent.children.findIndex(c => c.id === id);
  const srcNode = nodeById(id);

  // Caret-aware split (UXP-60): when the source point is actively being edited and
  // the caret has a trailing half, that half moves to the new sibling (children stay
  // on the leading half — peer-standard). An empty trailing half falls through to the
  // classic empty-continuation append below. Mirrors applyInlineReplace's fold dance:
  // capture the unfolded caret, blur to commit (refold + promote + prune → folded
  // text), then foldedOffsetFor translates — and snaps the caret out of any unfolded
  // {…} pill (never severs a working artifact) and absorbs promotions.
  const ed = (srcNode && srcNode.type !== 'base')
    ? document.querySelector(`.node-content[data-id="${id}"][data-editing]`)
    : null;
  const off = ed ? getCaretOffset(ed) : -1;
  const buf = ed ? editableText(ed) : '';
  // Mid-fence Enter never splits (issue #405): both halves would be broken (unterminated
  // opener + orphaned closer, code demoted to prose). Fall through to the eject arm below —
  // the advertised "Enter exits to a new point" — leaving the block intact.
  if (ed && off >= 0 && off < buf.length && !inFence(buf, off)) {
    flushActiveTextEdit();                        // the typing is a step of its own, first
    ed.blur();                                    // exit edit: refold + promote + prune → srcNode.text folded
    pushUndo(id);                                 // last: a pill the blur makes is a step on the WHOLE text, so it goes under the split
    const foff = foldedOffsetFor(srcNode, off);
    const cont = continuationPrefix(srcNode.text);
    // Enter at the very START never splits (#819): the leading half
    // would be EMPTY, and (children stay on the leading half, the mid-text rule) it would
    // divorce the children onto an empty point. Peer-standard instead: an empty continuation
    // sibling ABOVE; text + children stay together; caret stays at the start of the text.
    if (foff === 0) {
      const nn0 = cont ? mkNode(cont, deriveTypeFromText(cont) || 'ul')
                       : mkNode('', inheritedType(srcNode.type));
      parent.children.splice(idx, 0, nn0);
      nodeMap.set(nn0.id, nn0); parentMap.set(nn0.id, parent);
      markDirty();
      render();
      focusNodeAtOffset(id, 0);
      return;
    }
    const { before, after } = splitForSibling(srcNode.text, foff, cont);
    const nn = mkNode(after, deriveTypeFromText(after) || 'ul');
    cloneArtifactSidecars(srcNode, nn);           // clone-both-then-prune
    nn.checked = todoDoneFromText(after);
    srcNode.text = before;
    const bt = deriveTypeFromText(before);
    if (bt) srcNode.type = bt;
    else if (srcNode.type in BLOCK_PREFIX_MAP || srcNode.type === 'todo' || srcNode.type === 'divider' || srcNode.type === 'ol') srcNode.type = 'ul';
    srcNode.checked = todoDoneFromText(before);
    pruneArtifacts(srcNode);                       // source text is final → drop the moved half's orphans
    parent.children.splice(idx + 1, 0, nn);
    nodeMap.set(nn.id, nn); parentMap.set(nn.id, parent);
    markDirty();
    render();
    focusNodeAtOffset(nn.id, cont.length);         // caret at the START of the new half's body
    return;
  }

  // Classic empty-continuation append: inside a formatted node the next point
  // continues the format BY TEXT — a new to-do gets its `- [ ]` (keyword form
  // continues the same keyword, DONE restarts as TODO), a new quote its `> `. The
  // type then derives from that markdown. Elsewhere, type inheritance covers ul/ol/para.
  const cont = srcNode ? continuationPrefix(srcNode.text) : '';
  // Enter on an ALREADY-empty continuation stub (text BYTE-IDENTICAL to
  // the bare prefix continuationPrefix just produced, i.e. this very node was created by a
  // PRIOR Enter and nothing has been typed into it since) EXITS the format instead of
  // perpetuating another prefixed sibling. The standard "press Enter twice to break out of
  // a list" convention (Notion, WorkFlowy, org-mode). Without this, a #TODO/- [ ]/>/1. list
  // has no keyboard way to stop continuing: every following point (a section heading, a plain
  // note) silently inherits the marker until manually deleted. Scoped tight: only fires on the
  // untouched scaffold itself, never
  // on a point the user has actually typed content into (text is truth, never silently rewritten
  // once real content exists).
  if (cont && srcNode.text === cont) {
    pushUndo();
    // Blur BEFORE mutating (mirrors the caret-split branch above): the node is still the
    // live-focused contenteditable, whose DOM buffer still shows the untouched "#TODO "/etc.
    // Without this, exitEdit's own blur handler fires later (e.g. off the focusNode() call
    // below) and recommits that stale DOM text over this mutation, silently reverting it.
    if (ed) ed.blur();
    srcNode.text = '';
    rederiveFromText(srcNode);
    markDirty();
    render();
    focusNode(id);
    return;
  }
  const nn = cont
    ? mkNode(cont, deriveTypeFromText(cont) || 'ul')
    : mkNode('', srcNode ? inheritedType(srcNode.type) : 'ul');
  closeThenPushUndo(id);
  parent.children.splice(idx+1, 0, nn);
  nodeMap.set(nn.id, nn); parentMap.set(nn.id, parent);
  markDirty();
  render(); focusNode(nn.id);
}

// UXP-68: Backspace at offset 0 of a non-empty point merges it UP into the previous
// visible point — the inverse of insertSiblingAfter's caret-split. Target = the row
// directly above (deleteNode's focus model: the previous sibling's last visible
// descendant, else the parent). Mirrors the UXP-60 fold dance — blur to commit the
// active edit (refold + promote + prune → folded text), append the prefix-stripped body,
// carry the children + sidecars, drop the emptied point, land the caret at the join.
// Returns true when it merged (caller preventDefaults), false when there is no valid
// target above (first point, or a base/code block that text must not merge into).
function mergeUpInto(id) {
  const node = nodeById(id);
  const parent = parentOf(id);
  if (!node || !parent || node.type === 'code') return false;
  const idx = parent.children.findIndex(c => c.id === id);
  let target = null;                              // the previous visible point
  if (idx > 0) target = lastVis(parent.children[idx - 1]);
  else if (parent.id !== root.id && parent.id !== zoomRoot.id) target = parent;
  if (!target || target.type === 'base' || target.type === 'code') return false;

  const ed = document.querySelector(`.node-content[data-id="${id}"][data-editing]`);
  if (ed) { flushActiveTextEdit(); ed.blur(); }   // commit the active edit → node.text final + folded
  pushUndo(ed ? id : undefined);                  // last, as in the split

  rekeyPills(node);
  const oldPrevText = target.text;
  const body = mergeBodyText(node);               // marker stripped, boundary whitespace PRESERVED (#818); folded tokens intact
  const { text: merged, offset: joinFolded } = mergeUpText(oldPrevText, body);
  const joinPrefix = merged.slice(0, joinFolded); // target's text minus any trailing blank line — the seam
  target.text = merged;
  mergeArtifactSidecars(node, target);            // target gains node's records…
  target.checked = todoDoneFromText(target.text);
  pruneArtifacts(target);                          // …then shed any whose token didn't come along

  if (node.children.length) {                      // carry the children up, reparented
    for (const c of node.children) parentMap.set(c.id, target);
    target.children.push(...node.children);
    node.children = [];
    if (target.collapsed) target.collapsed = false;
  }
  const ix = parent.children.findIndex(c => c.id === id);
  parent.children.splice(ix, 1);                   // drop the emptied source point
  deregisterSubtree(node);
  markDirty();
  render();
  focusNodeAtOffset(target.id, unfoldedPrefixLen(target, joinPrefix)); // caret at the join
  return true;
}
