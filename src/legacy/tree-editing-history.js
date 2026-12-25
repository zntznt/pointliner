

// ══════════════════════ DOMAIN: Tree editing & history ══════════════════════
// ─── node type / checked ─────────────────────────────────────────────────────

// Flip the Nth task-list checkbox (- [ ] / - [x]) in a node's text, then refresh
// just that node's rendered content in place (no edit-mode, no full re-render).
// node.checked is re-derived from the text; a node-level done-state change needs
// a full render (strikethrough class on the row, hide-done filter).
function toggleTaskInNode(node, taskIndex) {
  if (!node) return;
  // Ticking a box is a document edit and belongs in history, or undo reverts whatever came before it.
  // Snapshot here rather than at the call sites, because there are two (the display-mode mousedown
  // branch and the `change` listener for Space on a focused box). Both are display-mode only, and
  // there is no load/migration caller, so this is
  // safe. It also still precedes propagateCheckboxToSelection, which runs after the toggle, so a
  // bulk tick stays a single undo unit exactly as that call site's comment promises.
  pushUndo();
  let n = 0;
  const lines = node.text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    // TASK_LINE_RE shares the checkbox token with TASK_RE/renderListItem, so the
    // data-task index here can't desync from the rendered checkboxes (the empty-todo
    // bug's twin). m → [, prefix, state, tail?].
    const m = lines[i].match(TASK_LINE_RE);
    if (!m) continue;
    if (n === taskIndex) {
      const checked = m[2].toLowerCase() === 'x';
      lines[i] = `${m[1]}[${checked ? ' ' : 'x'}]${m[3] || ''}`;
      break;
    }
    n++;
  }
  const wasDone = node.checked;
  node.text = lines.join('\n');
  const rescheduled = commitTodoDone(node, wasDone, flashHint);
  markDirty();
  if (rescheduled) { render(); return; }
  if (node.checked !== wasDone) {
    flashHiddenIfDone(node, wasDone); render(); return;
  }
  // done-ness unchanged → targeted repaint of this node (skips a full render)…
  const el = document.querySelector(`.node-content[data-id="${node.id}"]`);
  if (el && !el.dataset.editing) { el.innerHTML = renderContentHTML(node); applyPillTitlePolicy(el); }
  // …plus any ANCESTOR carrying a progress cookie that counts this child, so the tally stays live
  // when a multi-marker child only partly completes (P4). UXP-159: a bare [/] only counts direct
  // children (so just the parent matters), but a scoped [/subtree] / [/N] can count a deep
  // descendant, so walk up and refresh every cookie-bearing ancestor within reach.
  const COOKIE_ANY = /\[(?:\/|%)(?:self|children|subtree|\d+)?\]/;
  const COOKIE_DEEP = /\[(?:\/|%)(?:subtree|\d+)\]/;   // a scope that can reach past direct children
  let anc = parentOf(node.id), depthUp = 1;
  while (anc) {
    const text = anc.text || '';
    // the direct parent always matters for a bare cookie; deeper ancestors only if they carry a
    // deep-scoped cookie whose reach includes this node (bounded loosely by "has a deep cookie").
    if ((depthUp === 1 && COOKIE_ANY.test(text)) || (depthUp > 1 && COOKIE_DEEP.test(text))) {
      const ael = document.querySelector(`.node-content[data-id="${anc.id}"]`);
      if (ael && !ael.dataset.editing) { ael.innerHTML = renderContentHTML(anc); applyPillTitlePolicy(ael); }
    }
    anc = parentOf(anc.id); depthUp++;
    if (depthUp > 64) break;   // guard against a pathological cycle
  }
}

// Pure: is the point's FIRST task box checked? null if it doesn't open with a task box.
function firstTaskChecked(node) {
  const first = (node?.text || '').split('\n')[0];
  if (!isTaskFirst(node?.text)) return null;
  const m = first.match(TASK_LINE_RE);
  return m ? m[2].toLowerCase() === 'x' : null;
}
// Set the point's first task box to `checked` (idempotent — a no-op if already there).
// Returns true if it changed the text. DOM/render is the caller's job.
function setFirstTaskChecked(node, checked) {
  if (firstTaskChecked(node) === checked) return false;   // already in the wanted state, or not a task point
  const lines = node.text.split('\n');
  const m = lines[0].match(TASK_LINE_RE);
  if (!m) return false;
  lines[0] = `${m[1]}[${checked ? 'x' : ' '}]${m[3] || ''}`;
  node.text = lines.join('\n');
  node.checked = todoDoneFromText(node.text);
  return true;
}

// Bulk checkbox toggle across a selection: when the clicked checkbox belongs to a point
// that's part of a multi-point selection, propagate its RESULTING state to every other
// selected point that also OPENS with a task box. So checking one checks the rest; a mixed
// selection resolves to all-checked when you click an unchecked box (and all-unchecked when
// you click a checked one). `clickedId` has already been toggled by the caller.
function propagateCheckboxToSelection(clickedId) {
  if (selectedIds.size < 2 || !selectedIds.has(clickedId)) return false;
  const clicked = nodeById(clickedId);
  const target = firstTaskChecked(clicked);
  if (target == null) return false;   // clicked point isn't a task-first point
  let changed = false;
  for (const id of selectedIds) {
    if (id === clickedId) continue;
    const n = nodeById(id);
    if (n && isTaskFirst(n.text) && setFirstTaskChecked(n, target)) changed = true;
  }
  return changed;
}

// Re-roll a dice token in place (click handler), keeping its formula.
// B1 (bases round 1): a projecting variable base's TEXT edit also changes variable values,
// so referencing points elsewhere must repaint — but the cell focusout handler must never
// render() synchronously (it would steal focus from the next-clicked cell). Also the
// deferred-repaint path for a query base's write-through commits (Phase C). Defer one tick:
// if focus is still inside the base (cell-to-cell nav) skip — the NEXT focusout re-schedules;
// if another editor went live, hand off to its exitEdit via the pending flag; else render now.
let _pendingVarBaseRender = false;
function scheduleVarBaseRender(host) {
  setTimeout(() => {
    if (host && host.contains(document.activeElement)) return;
    if (activeContentId != null) { _pendingVarBaseRender = true; return; }
    render();
  }, 0);
}

// Repaint after a roll/edit changed a pill's frozen value. A PROJECTING variable base's
// cell pill IS a variable value ({Orc.HP}), so every referencing point must repaint —
// full render(), the rerollPickVar idiom; any other node keeps the cheap single-node
// repaint. Returns the node's content element (for the celebratory flash class).
function repaintAfterRoll(node) {
  // A logged roll appended an entry on the log-home subtree; a varbase re-roll
  // changes document-wide projections — both need a full render, not a single-node repaint.
  const logged = _rollLogged; _rollLogged = false;
  if (logged || isVarBase(node)) {
    render();
    return document.querySelector(`.node-content[data-id="${CSS.escape(node.id)}"]`);
  }
  return repaintNodeContent(node);
}

function rerollDice(node, key) {
  const d = node?.dice?.find(x => x.key === key);
  if (!d) return;
  const terms = parseDice(d.expr, collectVars());
  if (!terms) return;
  if (activeContentId == null) pushUndo();   // display-mode re-roll is undoable (E2); in edit
                                             // mode the text-edit undo machinery owns the stack
  const { total, parts } = rollParsed(terms);
  d.total = total; d.parts = parts;
  markDirty();
  announce(`${d.expr} re-rolled: ${diceTotalStr(d)}`);
  logRoll(node, d.expr, diceTotalStr(d));   // #918
  const el = repaintAfterRoll(node);
  el?.querySelector(`.dice-roll[data-key="${CSS.escape(key)}"]`)?.classList.add('dice-rolled');
}

// Open the editor for an existing dice token; on submit, replace its formula
// and re-roll (mirrors editMarkov / editGrammar).
function editDice(node, key) {
  const d = node?.dice?.find(x => x.key === key);
  if (!d) return;
  openDiceDialog({
    title: 'Edit dice',
    submitLabel: 'Save',
    expr: d.expr, existing: key, last: diceRecipe(d),
    onResult: roll => {
      Object.assign(d, { expr: roll.expr, total: roll.total, parts: roll.parts });
      markDirty();
      repaintAfterRoll(node);
    },
  });
}

// Drop every sidecar record whose inline token no longer appears in node.text — the
// exit-edit cleanup, reused by the caret-split (UXP-60) so each half sheds the other
// half's orphaned artifact records.
// The sidecar arrays prune walks. This is ARTIFACT_SIDECARS (the split/merge carry list, declared
// below) MINUS `footnotes`, which is deliberately absent: footnotes are a DOCUMENT store, so an
// orphan persists and is deleted only through the manager. A test pins that relationship, because
// two hand-maintained lists of the same family is how a sidecar gets left out of one of them.
const PRUNABLE_SIDECARS = ['dice', 'markov', 'math', 'est', 'vars', 'grammar', 'seq', 'query'];
// Returns what it DROPPED, `{sidecar: [record,…]}` or null. This is the one place in the app that
// knows which records are about to stop existing; undo needs them, or it restores the token with
// nothing behind it, a "(missing data)" pill that in-row editing cannot repair (#1507).
function pruneArtifacts(node) {
  const before = {};
  for (const k of PRUNABLE_SIDECARS) if (node[k]?.length) before[k] = node[k];
  pruneDice(node); pruneMarkov(node); pruneMath(node); pruneEst(node);
  pruneVars(node); pruneGrammar(node); pruneSeqs(node); pruneQueries(node);   // Phase A: footnotes are NOT pruned (doc store; orphans persist, deleted only via the manager)
  let dropped = null;
  for (const k of Object.keys(before)) {
    // each prune* rebuilds its array with filter(), so `before[k]` still holds the originals
    const kept = new Set((node[k] || []).map(r => r.key));
    const gone = before[k].filter(r => !kept.has(r.key));
    if (gone.length) (dropped ||= {})[k] = gone;
  }
  return dropped;
}
// Put records back, skipping any key the point already carries. The caller prunes straight after, so
// only the ones the restored TEXT actually names survive -- which makes undo and redo the same code.
function restoreArtifacts(node, dropped) {
  for (const k of Object.keys(dropped || {})) {
    const have = new Set((node[k] || []).map(r => r.key));
    node[k] = [...(node[k] || []), ...dropped[k].filter(r => !have.has(r.key))];
  }
}
// The point's records whose token `text` names, in the shape pruneArtifacts returns, or null. Pure.
function namedArtifacts(node, text) {
  let named = null;
  for (const k of PRUNABLE_SIDECARS) {
    const list = (node?.[k] || []).filter(r => text.includes(':' + r.key + ']]'));
    if (list.length) (named ||= {})[k] = list;
  }
  return named;
}
// Union two `dropped` maps by record key, per sidecar kind (#1571). The prune that runs INSIDE
// applyEntry orphans records of its own, and what it reports has to JOIN whatever the original edit
// already carried rather than replace it -- one point can lose one pill to the edit and a different
// one to the undo. Left wins on a duplicate key.
// Pure, DOM-free, and returns a fresh object rather than mutating either side.
function mergeDropped(a, b) {
  if (!a) return b || null;
  if (!b) return a;
  const out = {};
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const seen = new Set(), list = [];
    for (const r of [...(a[k] || []), ...(b[k] || [])]) {
      if (!r || seen.has(r.key)) continue;
      seen.add(r.key); list.push(r);
    }
    out[k] = list;
  }
  return out;
}
// Drop dice records whose [[dice:KEY]] token no longer appears in the text.
function pruneDice(node) {
  if (!node.dice?.length) return;
  node.dice = node.dice.filter(d => node.text.includes(`[[dice:${d.key}]]`));
}

// Re-walk a markov chain in place (click handler), keeping its definition.
function rerollMarkov(node, key) {
  const mk = node?.markov?.find(x => x.key === key);
  if (!mk) return;
  const parsed = parseMarkov(mk.def);
  if (!parsed) return;
  if (activeContentId == null) pushUndo();   // undoable in display mode (E2; see rerollDice)
  mk.path = walkMarkov(parsed, mk.start, mk.steps);
  markDirty();
  announce(`${mk.name || 'Chain'} re-rolled: ${mk.path.join(' → ')}`);
  logRoll(node, mk.name || 'chain', mk.path.join(' → '));   // #918
  const el = repaintAfterRoll(node);   // full-render when the roll logged, so the log shows live
  el?.querySelector(`.mk-roll[data-key="${CSS.escape(key)}"]`)?.classList.add('mk-rolled');
}

// Open the editor for an existing chain; on submit, replace its def + re-walk.
function editMarkov(node, key) {
  const mk = node?.markov?.find(x => x.key === key);
  if (!mk) return;
  openMarkovDialog({
    title: 'Edit Markov chain',
    submitLabel: 'Save',
    def: mk.def, start: mk.start, steps: mk.steps, name: mk.name || '', existing: key,
    onResult: roll => {
      Object.assign(mk, { def: roll.def, start: roll.start, steps: roll.steps, name: roll.name, path: roll.path });
      markDirty();
      repaintNodeContent(node);
    },
  });
}

// Drop markov records whose [[markov:KEY]] token no longer appears in the text.
function pruneMarkov(node) {
  if (!node.markov?.length) return;
  node.markov = node.markov.filter(m => node.text.includes(`[[markov:${m.key}]]`));
}

function rerenderNode(id) {
  const node = nodeById(id);
  render();
  if (node && node.type === 'divider') {
    if (document.activeElement?.blur) document.activeElement.blur();
    window.getSelection()?.removeAllRanges();
  } else if (node) focusNode(id);
}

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
    pushUndo();                                   // flush typing (folded) + snapshot tree
    ed.blur();                                    // exit edit: refold + promote + prune → srcNode.text folded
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
  pushUndo();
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
  else if (parent.id !== root.id && parent.id !== focusedId) target = parent;
  if (!target || target.type === 'base' || target.type === 'code') return false;

  pushUndo();
  const ed = document.querySelector(`.node-content[data-id="${id}"][data-editing]`);
  if (ed) ed.blur();                              // commit the active edit → node.text final + folded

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

// A structural op on the point being edited preserves the caret (#814): focusNode alone
// collapses it to end-of-line, fighting the indent-mid-thought flow. The offset is captured against the edit
// buffer and restored into the identical re-rendered buffer (the text doesn't change, so
// unfolded coordinates round-trip).
function caretOffsetIfEditing(id) {
  const ed = document.querySelector(`.node-content[data-id="${id}"][data-editing]`);
  return ed ? getCaretOffset(ed) : null;
}

// Can point `id` move sideways (#1589)? right = indent (needs a previous sibling), left = outdent
// (needs a parent that is neither the root, the zoom root nor detached). The ONE answer the swipe
// cue and indentNode/outdentNode share, so the chip never offers a move the action would refuse.
// Pure: tests pass pOf/rootNode/focusId; live callers take the defaults.
function canShiftPoint(id, right, pOf = parentOf, rootNode = root, focusId = focusedId) {
  const p = pOf(id);
  if (!p) return false;
  if (right) return p.children.findIndex(c => c.id === id) > 0;
  return p !== rootNode && !(focusId && p.id === focusId) && !!pOf(p.id);
}

// #1881: refocus=false is the display-mode swipe: focusing would enter edit and raise the soft keyboard.
function indentNode(id, refocus = true) {
  if (!canShiftPoint(id, true)) return;
  const parent = parentOf(id);
  const idx = parent.children.findIndex(c => c.id === id);
  const np = parent.children[idx-1];
  const off = caretOffsetIfEditing(id);   // #814
  pushUndo();
  const [node] = parent.children.splice(idx,1);
  np.children.push(node);
  parentMap.set(node.id, np);
  if (np.collapsed) np.collapsed = false;
  markDirty(); render();
  if (off !== null) resumeAtOffset(id, off); else if (refocus) focusNode(id);
}

function outdentNode(id, refocus = true) {
  if (!canShiftPoint(id, false)) return;
  const parent = parentOf(id), gp = parentOf(parent.id);
  const off = caretOffsetIfEditing(id);   // #814
  pushUndo();
  // An outdented point whose text is STILL the bare continuation prefix (an
  // untouched #TODO/- [ ]/>/1. scaffold, never typed into since the Enter that created it) drops
  // the marker: outdenting is a clear "this isn't the next item in that list, it's a new branch"
  // signal. Scoped tight: only the untouched scaffold, never a point the
  // user actually typed content into (text is truth, never rewritten once real content exists).
  // Blur first (mirrors insertSiblingAfter): the DOM buffer may still be live and would
  // otherwise recommit the unchanged text over this mutation on its own later blur.
  const srcNode = nodeById(id);
  const cont = srcNode ? continuationPrefix(srcNode.text) : '';
  if (srcNode && cont && srcNode.text === cont) {
    const ed = document.querySelector(`.node-content[data-id="${id}"][data-editing]`);
    if (ed) ed.blur();
    srcNode.text = '';
    rederiveFromText(srcNode);
  }
  const idx = parent.children.findIndex(c => c.id === id);
  const [node] = parent.children.splice(idx,1);
  const pi = gp.children.findIndex(c => c.id === parent.id);
  gp.children.splice(pi+1, 0, node);
  parentMap.set(node.id, gp);
  markDirty(); render();
  if (off !== null) resumeAtOffset(id, off); else if (refocus) focusNode(id);
}

function deleteNode(id, refocus = true) {   // refocus as moveNode: a list table puts focus back itself
  const parent = parentOf(id);
  if (!parent) return;
  pushUndo();
  const idx = parent.children.findIndex(c => c.id === id);
  const [removedNode] = parent.children.splice(idx,1);
  deregisterSubtree(removedNode);
  markDirty();
  // Confirm destruction of real content (UXP-12). Backspace on an empty leaf is
  // an editing-flow delete — visible at the caret — and stays quiet.
  if (removedNode.children.length || removedNode.text.trim()) {
    flashHint(`Deleted ${ptsLabel(countPoints(removedNode))}. ${undoHint(IS_TOUCH, MOD)}`);
  }
  let ft = null;
  if (idx > 0) ft = lastVis(parent.children[idx-1]).id;
  else if (parent.id !== root.id && parent.id !== focusedId) ft = parent.id;
  render();
  if (ft && refocus) focusNode(ft);
}
// The outline's delete and its confirm (a base asks first). True when deleted. Bullet and row menus share it.
async function deletePointConfirmed(id, refocus = true) {
  if (nodeById(id)?.type === 'base' && !await openConfirmDialog({
    title: 'Delete base?',
    message: 'This base and all its cell data will be removed. You can undo with ' + MOD + '+Z.',
    confirmLabel: 'Delete base',
  })) return false;
  if (!parentOf(id)) return false;
  deleteNode(id, refocus);
  return true;
}

// Duplicate a point and its whole subtree, inserting the copy as the next sibling. Fresh
// ids on every node (deepCloneNodeNewIds), same insert+reindex pattern as a template stamp.
function duplicateNode(id) {
  const parent = parentOf(id);
  const cur = nodeById(id);
  if (!parent || !cur) return;
  const idx = parent.children.findIndex(c => c.id === id);
  if (idx === -1) return;
  pushUndo();
  const clone = deepCloneNodeNewIds(cur);
  parent.children.splice(idx + 1, 0, clone);
  buildIndex(root, null);   // re-index the cloned subtree
  markDirty();
  render();
  focusNode(clone.id);
  flashHint(`Duplicated ${ptsLabel(countPoints(clone))}. ${undoHint(IS_TOUCH, MOD)}`);
}

function lastVis(node) {
  if (node.collapsed || !node.children.some(isVisible)) return node;
  const v = node.children.filter(isVisible);
  return lastVis(v[v.length-1]);
}

function moveNode(id, dir, refocus = true) {   // #1881: refocus as indentNode
  const parent = parentOf(id);
  if (!parent) return;
  const idx = parent.children.findIndex(c => c.id === id);
  const ni = idx + dir;
  if (ni < 0 || ni >= parent.children.length) {
    // A refused move must say why, not silently no-op (P4, #825).
    flashHint(dir < 0 ? 'Already first under its parent' : 'Already last under its parent');
    return;
  }
  const off = caretOffsetIfEditing(id);   // #814
  pushUndo();
  [parent.children[idx], parent.children[ni]] = [parent.children[ni], parent.children[idx]];
  markDirty();
  render();
  if (off !== null) resumeAtOffset(id, off); else if (refocus) focusNode(id);
}

function setCollapsed(id, val) {
  const node = nodeById(id);
  if (!node) return;
  node.collapsed = val; markDirty();
  const editing = activeContentId === id;
  render();
  if (editing) focusNode(id);
}
function toggleCollapse(id) { const n=nodeById(id); if(n) setCollapsed(id,!n.collapsed); }

// Paragraph first-line collapse ("fold"). A separate state from `collapsed` (which hides
// children) so folding a paragraph never disturbs an existing child-collapse and vice versa.
// Only meaningful on `para` nodes; the render, the bullet-click, and the menu all gate on type.
function setFolded(id, val) {
  const node = nodeById(id);
  if (!node || node.type !== 'para') return;
  node.folded = val; markDirty();
  const editing = activeContentId === id;
  render();
  if (editing) focusNode(id);
}
function toggleFold(id) { const n = nodeById(id); if (n && n.type === 'para') setFolded(id, !n.folded); }

// Collapse the whole (current viewport) outline so only its first `n` levels show.
// Depth is counted from the viewport root's direct children (depth 0). A node at
// depth d is collapsed once d >= n-1, so its children at depth n and deeper hide;
// shallower nodes are expanded. n=1 → only top level; n=2 → two levels; etc.
function collapseToLevel(n) {
  const vp = focusedId ? nodeById(focusedId) : root;
  if (!vp) return;
  (function walk(node, depth) {
    if (node.children.length) node.collapsed = depth >= (n - 1);
    for (const c of node.children) walk(c, depth + 1);
  })(vp, -1); // vp itself is the container (depth -1, never collapsed); children are depth 0
  markDirty();
  render();
}
// Expand every node in the current viewport (show all levels).
function expandAll() {
  const vp = focusedId ? nodeById(focusedId) : root;
  if (!vp) return;
  (function walk(node) { if (node.children.length) node.collapsed = false; node.children.forEach(walk); })(vp);
  markDirty();
  render();
}

// Focus a point's row; focus lands SYNCHRONOUSLY when the row already exists in the DOM
// (#803): a rAF deferral leaves a ~1-frame gap after Enter/Tab during which keystrokes land
// on a stale element or nowhere (silent text corruption at fast typing speeds). Structural ops render()
// before focusing, so the row is present and the caret is live before the next keystroke
// can arrive. The rAF fallback remains for callers whose row isn't rendered yet
// (virtual-window scroll-ins).
function focusNode(id) { _focusNodeGo(id, null); }
function _focusNodeGo(id, offset) {
  const go = () => {
    ensureRowVisible(id); // bring the row into the rendered window if it was offscreen
    const el = document.querySelector(`.node-content[data-id="${id}"]`);
    if (!el) return;
    const node = nodeById(id);
    // Table nodes manage their own cell focus; don't force text-edit mode on navigation.
    if (node?.type === 'base') return;
    if (!el.dataset.editing && node) enterEdit(el, node);
    el.focus();
    if (offset === null) {
      const r = document.createRange();
      r.selectNodeContents(el); r.collapse(false);
      const s = window.getSelection(); s.removeAllRanges(); s.addRange(r);
    } else {
      try { setCaretByOffset(el, offset); }
      catch (_) {
        const r = document.createRange();
        r.selectNodeContents(el); r.collapse(false);
        const s = window.getSelection(); s.removeAllRanges(); s.addRange(r);
      }
    }
    if (keyboardInset()) keepCaretInView(el);   // focus() scrolls for the page, not for the keyboard and its bar
  };
  if (document.querySelector(`.node-content[data-id="${id}"]`)) go();
  else requestAnimationFrame(go);
}

// Like focusNode but lands the caret at a logical character `offset` (unfolded
// coordinates — enterEdit unfolds first) instead of at the end. Used by the
// caret-split (UXP-60) to park the caret at the start of the new half's body.
// Same sync-when-possible policy as focusNode, one shared body (_focusNodeGo, #803).
function focusNodeAtOffset(id, offset) { _focusNodeGo(id, offset); }
// For an offset read off the live edit BEFORE a re-render that committed it (a move, a zoom, a repaint).
function resumeAtOffset(id, offset) { _focusNodeGo(id, reopenedOffset(nodeById(id), offset)); }

// ─── arrow-key cross-node navigation ─────────────────────────────────────────

function lineH(el) { return parseFloat(getComputedStyle(el).lineHeight) || 28; }
// Shift+Enter: add a newline inside the same point (multi-line content).
// We insert a literal '\n' text node (not a <br>) so it survives the
// content.textContent round-trip used to store node.text; white-space:pre-wrap
// renders it as a line break. A trailing '\n' at the very end of the block is
// followed by a zero-width space so Chrome shows the caret on the new line.
function insertLineBreak(content) {
  const sel = window.getSelection();
  if (!sel.rangeCount) return;
  const r = sel.getRangeAt(0);
  r.deleteContents();
  // A trailing '\n' in white-space:pre-wrap renders no line and can't hold a caret,
  // so Chrome collapses the caret back before it. We follow the '\n' with a
  // zero-width space to give the new line real content (and a stable caret spot);
  // editableText() strips these ZWSPs so they never reach node.text.
  const nl = document.createTextNode('\n');
  const zw = document.createTextNode(ZWSP);
  r.insertNode(zw);
  r.insertNode(nl);
  r.setStart(zw, 1); r.collapse(true);
  sel.removeAllRanges(); sel.addRange(r);
}

// How far to scroll so the caret is visible, in pixels to ADD to the scroll position; 0 when it is
// already comfortably inside. Pure, so the rule lives somewhere testable rather than inside an event
// handler. Everything is in viewport coordinates.
//
// "Only when needed" is the whole point: with the viewport no longer pinned to the caret, typing at
// a caret you can already see must not move the page at all, or we would have replaced an arrest
// with a twitch. `margin` keeps the caret off the exact edge so the line stays readable.
//
// A caret taller than the usable box (a huge line height, or a zoomed page) aligns to its TOP:
// showing the start of the line you are typing on beats showing its end.
function caretScrollDelta(caretTop, caretBottom, viewTop, viewBottom, margin = 0) {
  const t = Number(caretTop), bm = Number(caretBottom);
  const vt = Number(viewTop), vb = Number(viewBottom), m = Math.max(0, Number(margin) || 0);
  if (![t, bm, vt, vb].every(Number.isFinite) || vb <= vt) return 0;
  const top = vt + m, bot = vb - m;
  if (bot <= top) return t - vt;                 // margins swallow the box: just align the top
  if (bm - t > bot - top) return t - top;        // taller than the usable box: align its top
  if (t < top) return t - top;                   // above the fold: negative (scroll up)
  if (bm > bot) return bm - bot;                 // below it: positive (scroll down)
  return 0;                                      // already visible: do not move
}

// A click on the empty canvas (below the last point, or in the wide margins of a short
// document) lands on bare <body>, which cannot hold an edit caret, so the browser focuses <body>
// and the user's typing is silently dropped (#1210).

// Every outliner routes such a click to a point: below all points → the last; above → the first;
// between two rows → the vertically nearer. Given the click Y and each visible row's {id, top,
// bottom}, this returns the point id to focus, or null when there are no rows. Pure + Node-testable;
// the DOM handler (a document mousedown, guarded to only fire on genuine empty space) reads the row
// rects and calls focusNode on the result. Rows need not be pre-sorted.
function nearestPointToClick(clickY, rows) {
  const y = Number(clickY);
  const list = (rows || []).filter(r => r && r.id != null && Number.isFinite(Number(r.top)) && Number.isFinite(Number(r.bottom)));
  if (!Number.isFinite(y) || !list.length) return null;
  const sorted = list.slice().sort((a, b) => Number(a.top) - Number(b.top));
  if (y <= Number(sorted[0].top)) return sorted[0].id;                              // above everything → first
  const last = sorted[sorted.length - 1];
  if (y >= Number(last.bottom)) return last.id;                                     // below everything → last
  // inside the stack: the row whose band contains y, else the vertically nearest edge
  let best = sorted[0], bestD = Infinity;
  for (const r of sorted) {
    const t = Number(r.top), b = Number(r.bottom);
    if (y >= t && y <= b) return r.id;                                              // directly on a row's band
    const d = y < t ? t - y : y - b;
    if (d < bestD) { bestD = d; best = r; }
  }
  return best.id;
}

// The caret's rect, or the element's as a fallback — a collapsed range yields no rects on an empty
// line, which is exactly where a naive reader would return nothing and scroll to the wrong place.
// Same idiom isAtFirstLine/isAtLastLine already use.
function caretRectIn(el) {
  const sel = window.getSelection();
  if (sel && sel.rangeCount) {
    const rects = sel.getRangeAt(0).getClientRects();
    if (rects.length) return rects[0];
    const r = sel.getRangeAt(0).getBoundingClientRect();
    if (r && (r.top || r.bottom)) return r;
  }
  return el ? el.getBoundingClientRect() : null;
}

// Bring the caret back into view, but only if it has left it. Called when the user WORKS (types or
// moves the caret), never on render or scroll — that distinction is the feature: browse freely, and
// the moment you do something at the caret, the view returns to it.
// On touch the usable box is the visual viewport, which the on-screen keyboard shrinks; using
// innerHeight there would scroll the caret to a spot the keyboard is covering.
function keepCaretInView(el) {
  if (!el || !el.dataset.editing) return;
  const r = caretRectIn(el);
  if (!r) return;
  const bar = editBar.classList.contains('on') ? editBar.offsetHeight : 0;
  const [viewTop, viewBottom] = caretViewBand(window.visualViewport, window.innerHeight, bar);
  const d = caretScrollDelta(r.top, r.bottom, viewTop, viewBottom, CARET_KEEP_MARGIN);
  if (d) window.scrollBy(0, d);
}
// #1883: the visible band in layout-viewport coordinates (the caret rect's). iOS does not shrink
// the layout viewport for the keyboard, it PANS the visual one, so the band starts at offsetTop;
// the touch edit bar rides on its bottom edge and covers `barH` of it. Pure.
function caretViewBand(vv, innerH, barH = 0) {
  const top = vv ? Number(vv.offsetTop) || 0 : 0;
  return [top, top + (vv ? vv.height : innerH) - (Number(barH) || 0)];
}
const CARET_KEEP_MARGIN = 48;   // keep the caret off the exact edge, about two lines of breathing room
// The keys that mean "I am working at the caret" without producing input. Escape and chords are
// excluded on purpose: a command must not move the page.
const CARET_KEEP_KEYS = new Set(['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Home','End','PageUp','PageDown']);

function isAtFirstLine(el) {
  const sel = window.getSelection();
  if (!sel.rangeCount || !sel.isCollapsed) return false;
  const rects = sel.getRangeAt(0).getClientRects();
  if (!rects.length) return true;
  const pt = parseFloat(getComputedStyle(el).paddingTop) || 0;
  return rects[0].bottom <= el.getBoundingClientRect().top + pt + lineH(el);
}
function isAtLastLine(el) {
  const sel = window.getSelection();
  if (!sel.rangeCount || !sel.isCollapsed) return false;
  const rects = sel.getRangeAt(0).getClientRects();
  if (!rects.length) return true;
  const pb = parseFloat(getComputedStyle(el).paddingBottom) || 0;
  return rects[0].top >= el.getBoundingClientRect().bottom - pb - lineH(el);
}
function navigateToPrev(id) {
  const fi = flatIndex.get(id);
  if (fi == null || fi === 0) return;
  const prevNode = flatRows[fi - 1].node;
  ensureRowVisible(prevNode.id);
  if (prevNode.type === 'base') {
    // arrow into a base from below: land in its last cell
    requestAnimationFrame(() => {
      const m = mtModel(prevNode);
      if (!mtFocusCell(prevNode, m.rows.length - 1, m.aligns.length - 1)) {
        document.querySelector(`.node-content[data-id="${prevNode.id}"]`)?.focus();
      }
    });
    return;
  }
  requestAnimationFrame(() => {
    const el = document.querySelector(`.node-content[data-id="${prevNode.id}"]`);
    if (!el) return;
    el.focus();
    const r = document.createRange(); r.selectNodeContents(el); r.collapse(false);
    const s = window.getSelection(); s.removeAllRanges(); s.addRange(r);
  });
}
function navigateToNext(id) {
  const fi = flatIndex.get(id);
  if (fi == null || fi >= flatRows.length - 1) return;
  const nextNode = flatRows[fi + 1].node;
  ensureRowVisible(nextNode.id);
  if (nextNode.type === 'base') {
    // arrow into a base from above: land in its first data cell (header if no rows)
    requestAnimationFrame(() => {
      const m = mtModel(nextNode);
      if (!mtFocusCell(nextNode, m.rows.length > 1 ? 1 : 0, 0)) {
        document.querySelector(`.node-content[data-id="${nextNode.id}"]`)?.focus();
      }
    });
    return;
  }
  requestAnimationFrame(() => {
    const el = document.querySelector(`.node-content[data-id="${nextNode.id}"]`);
    if (!el) return;
    el.focus();
    // DOWNWARD entry lands on the FIRST line (collapse to start, #815): landing at the end
    // would make a multi-line point's interior lines unreachable by
    // vertical navigation (Down entered at line N, one more Down exited). Upward entry
    // (navigateToPrev) keeps its end-landing: that IS the last line, the symmetric twin.
    const r = document.createRange(); r.selectNodeContents(el); r.collapse(true);
    const s = window.getSelection(); s.removeAllRanges(); s.addRange(r);
  });
}

// ─── drag and drop ───────────────────────────────────────────────────────────

let dragId = null;
let dragIds = null;
let dragDropInfo = null;
let bulletDragMoved = false;
const dropLine = document.getElementById('drop-line');

function isDescOf(ancId, nodeId) {
  const anc = nodeById(ancId);
  if (!anc) return false;
  function walk(n) { for (const c of n.children) { if (c.id === nodeId || walk(c)) return true; } return false; }
  return walk(anc);
}

function clearDropVisuals() {
  dropLine.style.display = 'none';
}
// One mark for mouse and touch: a line where the point will land, stepped in when it lands as a child.
function showDropLine(rr, cLeft, position) {
  const left = cLeft + (position === 'child' ? IND : 0);
  dropLine.style.display = 'block';
  dropLine.style.top   = (position === 'before' ? rr.top : rr.bottom) - 1 + 'px';
  dropLine.style.left  = left + 'px';
  dropLine.style.width = Math.max(0, rr.right - left - 8) + 'px';
}

function clearAllDrag() {
  clearDropVisuals();
  document.querySelectorAll('.dragging').forEach(el => el.classList.remove('dragging'));
}

// The bullet's "usual operations" (#1343): click zooms into the point (a paragraph folds instead), Enter/Space
// or a right-click opens the point menu, and a 200ms hover dwell does too (not while THIS point is being
// edited, so the menu never covers the text you are typing). Corkboard cards share it. The caller still wires drag (attachDragHandlers) and, on touch, attachBulletTouchGestures.
let bpopDue = 0;   // when the menu a hover asked for is due
function attachBulletMenuGestures(bullet, node) {
  bullet.addEventListener('click', () => {
    clearTimeout(bpopShowTimer);   // #1873: a click inside the hover dwell must not open the menu after it zooms
    if (bulletDragMoved || bulletLongPressed) { bulletLongPressed = false; return; }
    if (node.type === 'divider') return;
    if (node.type === 'para') { hideBpop(); toggleFold(node.id); return; }
    hideBpop(); zoomInto(node.id);
    if (!_zoomToastShown) { _zoomToastShown = true; flashHint(IS_TOUCH ? 'Zoomed into one point. Tap Home at the top to go back' : 'Zoomed into one point. Esc or the breadcrumb takes you back'); }
  });
  bullet.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); showBulletPopup(node.id, bullet, { keyboard: true }); }
  });
  if (IS_TOUCH) return;   // touch opens the menu via attachBulletTouchGestures (long-press), wired by the caller
  // On movement, not on entry: rows redrawn or scrolled under a still mouse ask for nothing, and after a key closed it a nudge brings it back.
  bullet.addEventListener('mousemove', e => {
    if (!pointerReal || e.buttons) return;
    if (bpop.classList.contains('on') && bpop.dataset.id === node.id && !bpop.dataset.pill) { clearTimeout(bpopTimer); return; }
    if (performance.now() < bpopDue) return;
    bpopDue = performance.now() + 200; clearTimeout(bpopShowTimer);
    bpopShowTimer = setTimeout(() => {
      const editingEl = document.querySelector('.node-content[data-editing]');
      // #1873: a re-render may have replaced this bullet; a detached one would pin the menu at 0,0
      if (!dragId && bullet.isConnected && editingEl?.dataset.id !== node.id) showBulletPopup(node.id, bullet);
    }, 200);
  });
  bullet.addEventListener('mouseleave', () => { bpopDue = 0; clearTimeout(bpopShowTimer); scheduleBpopHide(); });
  // Not left to the dwell: a shortcut pressed first went to another point.
  bullet.addEventListener('contextmenu', e => { e.preventDefault(); showBulletPopup(node.id, bullet); bpop.dataset.asked = node.id; });
  bullet.addEventListener('keydown', e => {   // the menu key sends a contextmenu too, but wants focus in the menu
    if (e.key !== 'ContextMenu' && !(e.key === 'F10' && e.shiftKey)) return;
    e.preventDefault(); e.stopPropagation(); showBulletPopup(node.id, bullet, { keyboard: true });
  });
}
function attachDragHandlers(bullet, row, node) {
  // HTML5 drag-and-drop never fires on touch; skip it there (long-press menu covers
  // reordering via Move up/down) so a touch-hold doesn't trigger native drag artifacts.
  bullet.draggable = !IS_TOUCH;

  bullet.addEventListener('pointerdown', () => { bulletDragMoved = false; });

  bullet.addEventListener('dragstart', e => {
    bulletDragMoved = true;
    hideBpop();
    dragId = node.id;
    dragIds = (selectedIds.has(node.id) && selectedIds.size > 1) ? new Set(selectedIds) : null;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', node.id);
    // Custom ghost image showing node text (or count when multi-dragging)
    const ghost = document.createElement('div');
    ghost.textContent = dragIds ? `${dragIds.size} points` : (textForDisplay(node) || '…');
    ghost.style.cssText = 'position:fixed;top:-999px;padding:4px 12px;background:var(--hbg);border:1px solid var(--bdr);border-radius:var(--r-sm);font-size:var(--fs-lg);max-width:280px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;box-shadow:var(--sh-1)';
    document.body.appendChild(ghost);
    e.dataTransfer.setDragImage(ghost, 16, 16);
    setTimeout(() => ghost.remove(), 0);
    requestAnimationFrame(() => {
      if (dragIds) {
        dragIds.forEach(id => document.querySelector(`.node[data-id="${id}"]`)?.classList.add('dragging'));
      } else {
        document.querySelector(`.node[data-id="${node.id}"]`)?.classList.add('dragging');
      }
    });
  });

  bullet.addEventListener('dragend', () => {
    dragId = null;
    dragIds = null;
    dragDropInfo = null;
    clearAllDrag();
  });

  row.addEventListener('dragover', e => {
    if (!dragId) return;
    if (dragIds) {
      if (dragIds.has(node.id) || [...dragIds].some(id => isDescOf(id, node.id))) return;
    } else {
      if (dragId === node.id || isDescOf(dragId, node.id)) return;
    }
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';

    const rr = row.getBoundingClientRect();
    const isTop = e.clientY < rr.top + rr.height * 0.45;
    const contentEl = row.querySelector('.node-content');
    const cLeft = contentEl ? contentEl.getBoundingClientRect().left : rr.left + 36;
    const isChild = !isTop && e.clientX > cLeft;

    const position = isTop ? 'before' : isChild ? 'child' : 'after';
    dragDropInfo = { targetId: node.id, position };

    showDropLine(rr, cLeft, position);
  });

  row.addEventListener('drop', e => {
    e.preventDefault();
    if (!dragId || !dragDropInfo) return;
    const { targetId, position } = dragDropInfo;
    const fromId = dragId;
    const fromIds = dragIds;
    dragId = null; dragIds = null; dragDropInfo = null;
    clearAllDrag();
    if (fromIds) performMultiDrop(fromIds, targetId, position);
    else performDrop(fromId, targetId, position);
  });
}

// Touch gestures on a bullet (HTML5 drag never fires on touch, so this is the touch
// front door for BOTH the node menu AND drag-to-reorder/nest — the latter being the
// only way to change nesting depth on a phone, the whole point of an outliner):
//   • hold still ~450ms                → open the node menu (the desktop hover popup)
//   • move horizontally past a threshold → pick up and DRAG (reorder + nest), like the
//     mouse HTML5 drag; vertical movement first is a scroll and cancels (unchanged).
// The drag reuses the mouse path's drop model exactly (before/after/child via the same
// Y-45%/X-past-content math, the same #drop-line, performDrop).
function attachBulletTouchGestures(bullet, node) {
  let timer = null, sx = 0, sy = 0, dragging = false;
  const cancelTimer = () => { if (timer) { clearTimeout(timer); timer = null; } };

  // Resolve the drop target+position under a touch point, mirroring the dragover handler.
  function dropAt(clientX, clientY) {
    const el = document.elementFromPoint(clientX, clientY);
    const targetRow = el?.closest?.('.node-row');
    const targetNodeEl = targetRow?.closest?.('.node');
    const targetId = targetNodeEl?.dataset?.id;
    if (!targetId || targetId === node.id || isDescOf(node.id, targetId)) return null;
    const rr = targetRow.getBoundingClientRect();
    const isTop = clientY < rr.top + rr.height * 0.45;
    const contentEl = targetRow.querySelector('.node-content');
    const cLeft = contentEl ? contentEl.getBoundingClientRect().left : rr.left + 36;
    const isChild = !isTop && clientX > cLeft;
    return { targetId, position: isTop ? 'before' : isChild ? 'child' : 'after', rr, cLeft };
  }
  function paintDrop(info) {
    if (info) showDropLine(info.rr, info.cLeft, info.position); else clearDropVisuals();
  }
  const endDrag = (commit, clientX, clientY) => {
    if (!dragging) return;
    dragging = false;
    document.querySelector(`.node[data-id="${node.id}"]`)?.classList.remove('dragging');
    const info = commit ? dropAt(clientX, clientY) : null;
    dragDropInfo = null; dragId = null;
    clearDropVisuals();
    if (info) performDrop(node.id, info.targetId, info.position);
    // The flag suppresses the trailing click's zoom; a post-move touchend may not emit a
    // click at all, so clear it ourselves after any such click would have fired — else the
    // NEXT tap on a bullet gets swallowed.
    setTimeout(() => { bulletLongPressed = false; }, 350);
  };

  bullet.addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse') return;   // a real mouse still uses hover (hybrid devices)
    sx = e.clientX; sy = e.clientY; dragging = false;
    cancelTimer();
    timer = setTimeout(() => {
      timer = null;
      bulletLongPressed = true;              // suppress the trailing click's zoom
      if (navigator.vibrate) try { navigator.vibrate(8); } catch (_) {}
      showBulletPopup(node.id, bullet);
    }, 450);
  });
  bullet.addEventListener('pointermove', e => {
    if (dragging) {
      e.preventDefault();
      paintDrop(dropAt(e.clientX, e.clientY));
      return;
    }
    if (!timer) return;
    const dx = e.clientX - sx, dy = e.clientY - sy;
    // Horizontal intent (and past threshold) → start a drag. A vertical-first move is a
    // scroll: cancel the menu and let the page scroll.
    if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy)) {
      cancelTimer();
      dragging = true;
      bulletLongPressed = true;              // the trailing click must not also zoom
      // (scroll can't steal the drag: .bullet carries touch-action:none in the hover:none CSS)
      try { bullet.setPointerCapture(e.pointerId); } catch (_) {}
      if (navigator.vibrate) try { navigator.vibrate(8); } catch (_) {}
      dragId = node.id;
      document.querySelector(`.node[data-id="${node.id}"]`)?.classList.add('dragging');
      paintDrop(dropAt(e.clientX, e.clientY));
    } else if (Math.hypot(dx, dy) > 10) {
      cancelTimer();                          // a vertical/scroll move cancels the menu
    }
  });
  bullet.addEventListener('pointerup', e => { cancelTimer(); endDrag(true, e.clientX, e.clientY); });
  bullet.addEventListener('pointercancel', () => { cancelTimer(); endDrag(false); });
}

function performDrop(fromId, targetId, position) {
  if (fromId === targetId || isDescOf(fromId, targetId)) return;
  const fromParent = parentOf(fromId);
  const fromNode   = nodeById(fromId);
  if (!fromParent || !fromNode) return;

  pushUndo();   // single-node drag-reorder must be undoable, like every other structural move
  const fromIdx = fromParent.children.findIndex(c => c.id === fromId);
  fromParent.children.splice(fromIdx, 1);

  if (position === 'child') {
    const target = nodeById(targetId);
    if (!target) { fromParent.children.splice(fromIdx, 0, fromNode); return; }
    if (target.collapsed) target.collapsed = false;
    target.children.push(fromNode);
    parentMap.set(fromNode.id, target);
  } else {
    const tParent = parentOf(targetId);
    if (!tParent) { fromParent.children.splice(fromIdx, 0, fromNode); return; }
    let ti = tParent.children.findIndex(c => c.id === targetId);
    if (ti === -1) { fromParent.children.splice(fromIdx, 0, fromNode); return; }
    if (position === 'after') ti++;
    tParent.children.splice(ti, 0, fromNode);
    parentMap.set(fromNode.id, tParent);
  }

  markDirty();
  render();
}

function performMultiDrop(ids, targetId, position) {
  const toMove = flatRows
    .filter(r => ids.has(r.node.id))
    .filter(r => {
      let p = parentOf(r.node.id);
      while (p && p !== root) { if (ids.has(p.id)) return false; p = parentOf(p.id); }
      return true;
    })
    .map(r => r.node);
  if (!toMove.length) return;
  if (toMove.some(n => n.id === targetId || isDescOf(n.id, targetId))) return;

  pushUndo();
  for (const node of toMove) {
    const par = parentOf(node.id);
    if (!par) continue;
    const idx = par.children.findIndex(c => c.id === node.id);
    if (idx >= 0) par.children.splice(idx, 1);
  }

  if (position === 'child') {
    const target = nodeById(targetId);
    if (!target) return;
    if (target.collapsed) target.collapsed = false;
    for (const node of toMove) { target.children.push(node); parentMap.set(node.id, target); }
  } else {
    const tParent = parentOf(targetId);
    if (!tParent) return;
    let ti = tParent.children.findIndex(c => c.id === targetId);
    if (ti === -1) return;
    if (position === 'after') ti++;
    for (let i = 0; i < toMove.length; i++) {
      tParent.children.splice(ti + i, 0, toMove[i]);
      parentMap.set(toMove[i].id, tParent);
    }
  }

  markDirty();
  clearSelection();
  render();
}

// ─── dirty ────────────────────────────────────────────────────────────────────

// Invalidate every registered document cache. This bump is the single invalidation point shared
// with markDirty(); both do `_varsVer++`, and the explicit-clear family's resets run here too.
//
// THE REGISTRY IS DOC_CACHES (declared at the top of the script), not a list in this comment.
// The hand-kept eleven-called-nine list that used to live here is exactly what drifted: every new
// cache needed three unconnected manual edits (marker, this list, the test), and by cache 11 all
// three disagreed. Now `regDocCache` at the cache site is the one edit; the marker-parity test
// holds `// doc-cache: <name>` markers and registrations in set-equality, and the derived protocol
// test in tests/test.mjs exercises every entry that carries a `read`. New whole-tree caches go
// through makeDocCache (collectPropKeys is the living example) and are auto-covered the day they
// land.
//
// markDirty does this on every edit, but a fresh document load (newFile/openFile/restore) replaces
// `root` without an edit — so the previous document's caches would be served until the first
// keystroke (UXP-32). Call beside every buildIndex(root, null) that swaps the tree.
function resetDocCaches() { _varsVer++; for (const e of DOC_CACHES) if (e.reset) e.reset(); }
let _seenToday = null;   // #1866: the day syncDayRollover last saw
// #1866: a new day is an invalidation with no edit. evalMath reads `today` per call, but collectVars,
// queryRowsMemo (due:overdue) and every makeDocCache key on _varsVer, so a planner left open overnight
// showed yesterday's variables and agenda beside a current {= today} pill. Checked on the refocus
// hooks and the 30s poll; true when the day moved and the caches were dropped. Mid-edit it waits for
// the next tick: a full render commits the edit, and each keystroke already bumps _varsVer.
function syncDayRollover(today = dueDateToday()) {
  if (_seenToday === null) _seenToday = today;
  if (today === _seenToday || activeContentId != null) return false;
  _seenToday = today;
  resetDocCaches(); render(); scheduleVarPanelUpdate(); scheduleAgendaRender();
  return true;
}

// UXP-103: the persistence signals must all mean the SAME thing — "unsaved to a named disk
// target," not "there is any unpersisted keystroke." In default (no-handle) mode autosave keeps
// the work safe in OPFS/localStorage, so a dirty dot and a "discard permanently" prompt there are
// lies that train the user to click Discard reflexively. Two shared predicates keep the dot, the
// beforeunload guard, and the New/Open confirms in agreement (P1).
//   diskTargetOpen()  — a file handle or a folder-backed doc is the write destination
//   unsavedToDisk()   — dirty AND there is a target we haven't written to (or one that vanished:
//                       a shared snapshot has no target, and autosaveDisabled+no-OPFS means the
//                       browser backup itself failed, so those are genuine loss risks too).
function diskTargetOpen() { return !!(fileHandle || workspaceFile); }
function unsavedToDisk() {
  if (!dirty) return false;
  if (diskTargetOpen()) return true;                        // a named target with unwritten edits
  if (loadedFromEmbed) return true;                         // a shared snapshot: reload discards edits (UXP-102)
  if (autosaveDisabled && !opfsOk) return true;             // #1113: capability, not presence -- browser auto-backup failed, only memory holds it
  return false;                                             // pure default mode: autosave has it, not a loss risk
}
function updateDirtyDot() {
  // The dot tracks unsavedToDisk(), not the raw dirty flag, so it stops sitting permanently
  // "on" for an auto-saving default-mode doc.
  const show = unsavedToDisk();
  document.getElementById('toolbar-row').classList.toggle('dirty', show);
  document.getElementById('fm-dirty-dot').style.display = show ? 'block' : 'none';
  updateSaveStatus();   // #1268: the same save truth drives the toolbar chip
}
function markDirty() {
  dirty = true; _editGen++;
  // UXP-126: the first edit to the Examples doc means the user engaged — it becomes their doc, so
  // stop suppressing autosave and drop the "these are examples" banner. (Guarded so it's a no-op
  // in normal use; the flag only exists during a fresh first-run.)
  if (typeof _showingExamples !== 'undefined' && _showingExamples) { _showingExamples = false; hideExamplesBanner(); }
  // Hide the blank-canvas invite the moment typing makes the doc non-blank (a full
  // render may not run mid-edit; markDirty does, via the reconcile). No-op unless the invite is up,
  // and the doc is tiny whenever it is, so the docIsBlank walk inside is cheap.
  if (_blankInviteReady && _warnAction === 'blankexamples') syncBlankInvite();
  _varsVer++; // invalidate collectVars() cache
  updateDirtyDot();
  scheduleAutosave();
  scheduleVarPanelUpdate();
  scheduleAgendaRender();
}
// markDirty fires per keystroke (prose and base cells alike); rebuilding the whole
// variables panel synchronously on every one is work the user can't perceive — and a
// projecting variable base multiplies the panel's row count. One trailing rebuild after
// a quiet beat instead. openVarPanel still updates synchronously, so opening is instant.
let _varPanelTimer = null;
function scheduleVarPanelUpdate() {
  if (!document.getElementById('var-panel')?.classList.contains('on')) return;
  if (_varPanelTimer) return;
  _varPanelTimer = setTimeout(() => {
    _varPanelTimer = null;
    if (document.getElementById('var-panel')?.classList.contains('on')) updateVarPanelContent();
  }, 150);
}
// The open agenda strip, likewise: renderAgenda gathers every dated point (~100 ms at 10k points),
// so a keystroke schedules one trailing rebuild. Callers that must see the strip now call
// renderAgenda() directly, which cancels the pending one.
let _agendaTimer = null;
function scheduleAgendaRender() {
  if (!agendaOpen || _agendaTimer) return;
  _agendaTimer = setTimeout(() => {
    _agendaTimer = null;
    if (agendaOpen) renderAgenda();
  }, 150);
}

// ─── undo / redo ─────────────────────────────────────────────────────────────

// Snapshots are JSON strings, not live object graphs, which cost several times as much heap. The stack is
// bounded by both an entry count and a total-bytes budget.
const UNDO_MAX_ENTRIES = 100;
const UNDO_MAX_BYTES    = 24 * 1024 * 1024; // ~24MB of undo history

// #1796: one whole-tree string per structural op let a single snapshot of a 50k-point doc fill the
// budget, so history collapsed to one step. A snapshot is now one JSON piece per point, in pre-order,
// with `children` as a count. A piece equal to the last snapshot's piece for that id reuses that very
// string, so consecutive snapshots share every unchanged point: an entry costs what changed plus a
// pointer per point. Pure: `prev` is the byId of the previous pack (or null).
function packTree(tree, prev) {
  const pieces = [], byId = new Map(), todo = [tree];
  let fresh = 0;
  while (todo.length) {
    const n = todo.pop();
    const kids = n.children;   // a leaf's `children: []` round-trips as is, so only parents pay for a copy
    let s = JSON.stringify(kids && kids.length ? { ...n, children: kids.length } : n);
    const old = prev ? prev.get(n.id) : undefined;
    if (old === s) s = old; else fresh += s.length;
    byId.set(n.id, s);
    pieces.push(s);
    if (kids) for (let j = kids.length; j--;) todo.push(kids[j]);
  }
  return { pieces, byId, size: fresh + pieces.length * 8 };
}
function unpackTree(pieces) {
  let top = null;
  const open = [];   // [node, children still to read]
  for (const p of pieces) {
    const n = JSON.parse(p), k = n.children;
    if (open.length) {
      const f = open[open.length - 1];
      f[0].children.push(n);
      if (--f[1] === 0) open.pop();
    } else top = n;
    if (typeof k === 'number') { n.children = []; open.push([n, k]); }   // packTree writes a count only when k > 0
  }
  return top;
}
// The last snapshot's pieces by id, so the next one can share them. Content-compared, never stale.
// Sizes count only fresh pieces, so a string still shared with an entry trimStack dropped is held
// uncounted: at most one tree's worth over the budget.
let _undoPieces = null;
function snapshot() {
  const p = withFoldedActive(() => packTree(root, _undoPieces));
  _undoPieces = p.byId;
  return { kind: 'snapshot', pieces: p.pieces, focusedId, at: activeContentId ?? selFocusId ?? null, open: activeContentId != null, size: p.size };   // `at`: the point you were on, `open` for typing or not
}
function trimStack(stack) {
  while (stack.length > UNDO_MAX_ENTRIES) stack.shift();
  let bytes = 0;
  for (const e of stack) bytes += e.size;
  // keep at least one entry even if a single snapshot exceeds the budget
  while (stack.length > 1 && bytes > UNDO_MAX_BYTES) bytes -= stack.shift().size;
}
// #1420: the fields an undo must NOT move. A snapshot is the whole root, so every document-level
// field rides in it -- MEASURED, all eight of them revert when an undo reaches back past the change.
// The boundary is therefore not "which ones move" but "which ones should", and these three should
// not:
//   docId           IDENTITY. autosave and the earlier-version lookup are keyed by it. No user door
//                   reaches it today (adoptDoc clears the undo stack, so a snapshot never crosses
//                   documents), so this is safety rather than a live bug -- and it costs one word.
//   allowWebImages  a SECURITY opt-in (#1325/#1328). Ctrl+Z silently re-granting a permission the
//                   reader revoked is the worst outcome of the eight, and the least expected.
//   rollLog         a PREFERENCE whose own toggle deliberately does not pushUndo, so it never asked
//                   to be in a snapshot at all (#1405).
// Everything else -- appearance, calendar, units, seed, and a base's colW -- is authored CONTENT and
// belongs in the snapshot. The other half of the rule: a mutation that reshapes the document has to
// RECORD an undo of its own (as mtSetColWidth does).
const SNAPSHOT_PRESERVE = ['docId', 'allowWebImages', 'rollLog'];
function restoreSnapshot(snap) {
  const keep = {};
  for (const k of SNAPSHOT_PRESERVE) if (k in root) keep[k] = root[k];
  root = unpackTree(snap.pieces);
  Object.assign(root, keep);
  focusedId = snap.focusedId;
  buildIndex(root, null); resetDocCaches();
  // The toolbar toggle follows whatever root now holds (#1405). rollLog is preserved above, but the
  // sync keeps any other path that replaces root honest.
  syncRollLogLabel();
}

// Text edits are recorded as tiny {prev,next} entries instead of full-tree
// snapshots, so editing a node is O(1) no matter how large the outline is.
// A text entry may also carry the point's PROPERTY list (#1369), because a `{prop k: v}` / `{date k: v}`
// brace is CONSUMED into node.props and leaves no inline token behind. Restoring the text alone
// would un-type the brace while the property stayed, a visible chip with nothing in the text to explain it.
//
// Prune only ever DELETES, so by the time undo restores a TOKEN, the record it names is already gone
// and the pill shows "(missing data)" (#1507).
// So the entry carries the records this edit ORPHANED, and applyEntry offers them back before letting
// the text decide which survive. Props remain the only sidecar restored WHOLESALE, because they have
// no token to reconcile against; the token-keyed ones are reconciled by the token.
function recordTextEdit(nodeId, prev, next, propsPrev, propsNext, dropped) {
  const propsMoved = propsPrev !== undefined && propsPrev !== propsNext;
  if (prev === next && !propsMoved) return; // no-op edit (focus + blur, or unchanged)
  const e = { kind: 'text', nodeId, prev, next, focusedId, size: prev.length + next.length + 64 };
  if (propsMoved) { e.props = { prev: propsPrev, next: propsNext }; e.size += propsPrev.length + propsNext.length; }
  // #1507: serialized, like props above, so nothing that happens later can reach into the entry.
  // Every record either text NAMES is carried, not only the orphaned: a point closed unchanged makes its pill with no
  // entry, so another step can drop a record this one needs. Not a table's: it never closes so, and can hold hundreds.
  const node = nodeById(nodeId), named = node?.type === 'base' ? dropped : mergeDropped(dropped, namedArtifacts(node, prev + next));
  if (named) { e.dropped = JSON.stringify(named); e.size += e.dropped.length; }
  undoStack.push(e);
  trimStack(undoStack);
  redoStack.length = 0;
}
// Commit an in-progress text edit before a structural op snapshots the tree,
// so the typing and the structural change become separate undo steps.
function flushActiveTextEdit() {
  if (activeContentId == null) return;
  const el = document.querySelector(`.node-content[data-id="${activeContentId}"][data-editing]`);
  if (!el) return;
  const node = nodeById(activeContentId);
  if (!node) return;
  const prev = el.dataset.prevText ?? '';
  const propsJsonBefore = JSON.stringify(node.props || []);
  node.text = editableText(el);
  // Undo entries live in FOLDED coordinates (UXP-31): the live buffer transiently
  // holds {…} for unfolded artifacts, and recording it would let a later undo
  // restore raw shorthand into node.text outside edit mode — the refold pairs no
  // longer apply there, so the artifact's frozen roll + key would be lost and the
  // next edit/exit would re-promote it as a fresh pill. prevText is folded too
  // (enterEdit sets it before unfoldArtifacts), so entries stay folded↔folded.
  const next = foldedTextForSave(node);
  // A structural edit advances this baseline before exitEdit can see the typing. Stamp the
  // content here, and carry the prop snapshots in the same undo entry so undo removes the stamp.
  if (editStampVerdict({ text: next, prevText: prev }).stamp) stampEdit(node);
  recordTextEdit(activeContentId, prev, next, propsJsonBefore, JSON.stringify(node.props || []));
  if (next !== prev) delete el.dataset.openText;   // typed in: closing it is an edit even if the text is back as it was
  el.dataset.prevText = next; // folded baseline so exitEdit won't double-record
}

let _undoHeld = false;   // G4: rerollPoint already pushed its one step, so its pills add none
// structural ops: flush any in-progress text edit, then snapshot the whole tree
function pushUndo() {
  flushActiveTextEdit();
  if (_undoHeld) return;
  undoStack.push(snapshot());
  trimStack(undoStack);
  redoStack.length = 0;
}

// apply one history entry; `dir` is 'prev' for undo, 'next' for redo
// The point an undo step is about, from the pieces it leaves (`now`) and restores (`then`), in reading order: the one
// that comes back, changes back or moves back, or the one before those that go. `at`, where you were for the change,
// is taken only when it is part of it: the row cursor can be anywhere when the mouse does the work. Pure.
function undoLanding(now, then, at, parentOf) {
  const bare = p => p.replace(/"children":(?:\d+|\[\])/, ''), same = (a, b) => a === b || (a != null && b != null && bare(a) === bare(b));
  const id = p => p == null ? null : JSON.parse(p).id, isAt = p => at != null && p.includes('"id":' + JSON.stringify(at));
  let i = 1; while (i < now.length && i < then.length && same(now[i], then[i])) i++;   // 0 is the document itself
  let n = now.length, t = then.length; while (n > i && t > i && same(now[n - 1], then[t - 1])) { n--; t--; }
  if (i < t) return then.slice(i, t).some(isAt) ? at : id(n > i && t - i > 1 && same(now[i + 1], then[i]) ? now[i] : then[i]);
  const before = i > 1 ? id(then[i - 1]) : null, after = id(then[i]);
  if (i < n) {
    if (at != null && at === after) return at;
    for (let a = before; a != null; a = parentOf(a)) if (a === at) return at;   // a copy goes after the whole of what it copies
    return before ?? after;
  }
  const nested = then.filter((p, j) => p !== now[j]).map(id);   // the order is the same: only parents changed
  return at != null && nested.includes(parentOf(at)) ? at : nested.find(x => x !== id(then[0])) ?? null;
}
// Leave the open point without closing it: render() fires its blur, and exitEdit would write over what undo restores, or
// promote a `{…}` as a NEW edit, which ends the redo branch. Its model text may still be the unfolded buffer, so refold
// here or raw shorthand leaks into node.text and loses the frozen roll and key (UXP-31).
function abandonActiveEdit() {
  if (activeContentId == null) return;
  const el = document.querySelector(`.node-content[data-id="${activeContentId}"][data-editing]`), node = nodeById(activeContentId);
  if (el) { delete el.dataset.editing; delete el.dataset.prevText; }
  if (node) refoldArtifacts(node);
  activeContentId = null;
}
function applyEntry(entry, intoStack, dir) {
  // Both branches re-render, detaching every content element — an inline picker left open
  // would survive pointing at the DETACHED pre-undo element while focusNode re-arms keydown
  // on the new one: the next Enter would braceApply against the detached DOM, silently
  // reverting the undo in node.text and autosaving text the user cannot see. Undo/redo is
  // not a caret move or an input event, so no other teardown path covers it.
  hideInlineMenus();
  if (entry.kind === 'text') {
    const node = nodeById(entry.nodeId);
    intoStack.push(entry); // same entry reverses symmetrically
    abandonActiveEdit();
    if (node) {
      node.text = entry[dir];
      // #1369: a consumed `{prop k: v}` leaves no token in the text, so the text alone cannot carry
      // it back. Restored BEFORE rederiveFromText, which reads the point's state to re-derive.
      if (entry.props) { try { node.props = JSON.parse(entry.props[dir]); } catch (_) {} }
      // #1507: offer the orphaned records back, then let prune keep only the ones the restored TEXT
      // actually names. That is deliberately ONE path for both directions: undoing brings the token
      // back so the record survives, redoing takes the token away so it is dropped again. A `dir`
      // branch here would be two behaviours to keep in step, and the token is already the authority.
      if (entry.dropped) { try { restoreArtifacts(node, JSON.parse(entry.dropped)); } catch (_) {} }
      // THIS prune orphans records too, and the very next Ctrl+Shift+Z needs them (#1571). Merged onto the entry, the
      // same object just pushed onto the opposite stack, they are offered back and pruned against the text IT restores.
      const orphaned = pruneArtifacts(node);
      if (orphaned) {
        let carried = null;
        try { carried = entry.dropped ? JSON.parse(entry.dropped) : null; } catch (_) {}
        const merged = JSON.stringify(mergeDropped(orphaned, carried));   // what the point had just now over the copy from back then
        entry.size += merged.length - (entry.dropped ? entry.dropped.length : 0);   // keep trimStack honest
        entry.dropped = merged;
      }
      rederiveFromText(node);   // type AND checked (type alone lets an undone to-do vanish with Show-Done off)
    }
    markDirty(); render();
    if (node) { ensureRowVisible(entry.nodeId); focusNode(entry.nodeId); }
  } else {
    const editing = activeContentId != null, now = snapshot();
    const here = editing ? activeContentId : document.querySelector('.node-cursor')?.dataset.id;   // a place you can see
    intoStack.push(now);
    abandonActiveEdit();
    restoreSnapshot(entry);
    markDirty(); render();
    // Back to what changed. Into its text only if it was open for the change and one is now, or a letter typed next lands
    // in a point nobody opened. A selection, a table cell or a strip's field keeps its own place.
    const parentOf = id => parentMap.get(id)?.id;
    let to = undoLanding(now.pieces, entry.pieces, entry.at, parentOf) ?? (nodeById(here) ? here : null);
    const type = editing && entry.open && to != null && to === entry.at && flatIndex.get(to) != null;
    while (to != null && flatIndex.get(to) == null) to = parentOf(to);   // folded away or hidden: the row it is under
    if (to == null) { if (focusedId) focusNode(focusedId); }
    else if (!selectedIds.size && !mtSel && isRowCursorHome(document.activeElement, document.body)) {
      if (type) { ensureRowVisible(to); focusNode(to); } else moveRowCursor(to);
    }
  }
  trimStack(intoStack);
}

function undo() {
  flushActiveTextEdit();
  if (!undoStack.length) { flashHint('Nothing more to undo'); return; }   // #1796: P4, never a silent no-op
  applyEntry(undoStack.pop(), redoStack, 'prev');
}

function redo() {
  flushActiveTextEdit();   // #1702: record fresh typing first, which ends the redo branch
  if (!redoStack.length) { flashHint('Nothing more to redo'); return; }
  applyEntry(redoStack.pop(), undoStack, 'next');
}
function markClean() {
  dirty = false;
  updateDirtyDot();
  updateSaveStatus();   // #1268: a save-to-file clears the unsaved-to-disk chip too
}
// Pure: what a write that just landed may claim. It serialized document `doc0` at edit generation
// `gen0`. If another document is open now it says nothing about that one ('swapped'); if an edit
// landed during the await the file lacks it ('edited': stay dirty, so the debounce that edit
// scheduled writes again); only otherwise is the document clean.
function writeOutcome(gen0, gen1, doc0, doc1) {
  if (doc0 !== doc1) return 'swapped';
  return gen0 === gen1 ? 'clean' : 'edited';
}
// Pure: the user-facing name for a stored filename , drop the .opml extension and
// show the placeholder for the unsaved sentinel. The extension is an implementation
// detail (the app owns its files); users see/edit the bare name. Node-testable.
function displayName(name) {
  if (!name || name === 'unsaved') return 'Untitled';
  return name.replace(/\.opml$/i, '');
}
// Pure: turn a user-typed/bare name back into a storage filename (sanitize + ensure
// .opml). Empty/whitespace falls back to 'outline'. Mirrors workspaceFileName's intent
// for the single-file path. Node-testable.
function toFileName(name) {
  const stem = String(name || '').trim().replace(/\.opml$/i, '').replace(/[\/\\:*?"<>|]/g, '-').slice(0, 120).trim();
  return (stem || 'outline') + '.opml';
}
function updateTitle() {
  document.title = fileName === 'unsaved' ? 'Pointliner' : `${displayName(fileName)} · Pointliner`;
}
// Refresh the menu-header filename display (bare name, no extension).
function renderFileName() {
  const el = document.getElementById('file-name');
  if (el) el.textContent = displayName(fileName);
}
