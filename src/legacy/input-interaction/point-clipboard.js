
// An internal [[#id|...]] link (a mirror/embed, or a same-doc jump) points at a node id, which the clone
// regenerates. Without remapping, a STAMPED subtree (a starter, a captured template, a pasted copy) has
// its internal embeds dangle to plain text, because they still name the SOURCE's ids. So the public clone
// records an old->new id map and rewrites same-doc links whose target was INSIDE the cloned subtree; a
// cross-doc link ([[doc#id]]) or a link OUT of the subtree is left untouched (it still points where it
// did). WLINK_RE is the same matcher render/index use, so the rewrite and the resolver agree.
function deepCloneNodeNewIds(node) {
  const idMap = new Map();
  const clone = _cloneNodeNewIds(node, idMap);
  remapClonedLinks(clone, idMap);
  return clone;
}
function remapClonedLinks(node, idMap) {
  const remap = s => s.replace(WLINK_RE, (m, docId, id, label) =>
    (!docId && idMap.has(id)) ? `[[#${idMap.get(id)}${label !== undefined ? '|' + label : ''}]]` : m);
  if (node.text) node.text = remap(node.text);
  if (node.note) node.note = remap(node.note);   // #1846: a link in the note or a property value is the same link
  for (const p of (node.props || [])) if (typeof p.val === 'string') p.val = remap(p.val);
  for (const c of (node.children || [])) remapClonedLinks(c, idMap);
}
function _cloneNodeNewIds(node, idMap) {
  const newId = uid();
  idMap.set(node.id, newId);
  // #1580: `_provisional` marks the one point render minted for an empty view, which is what lets
  // dropProvisionalChild remove it with no undo step. A copy is a point the reader made, so it
  // never inherits the mark.
  const { _provisional, ...own } = node;
  const clone = {
    ...own,
    id: newId,
    // deep-copy per-node data so the clone doesn't share mutable arrays. Footnotes are doc-level,
    // but a clone still carries any LEGACY per-node footnotes so the import path
    // (appendOpmlSubtrees -> migrateFootnotesToStore) can lift them into the live store; a live
    // store-based node has an empty array here, so this is a harmless copy for stamping.
    footnotes: (node.footnotes || []).map(f => ({ ...f })),
    dice: (node.dice || []).map(d => ({ ...d, parts: (d.parts || []).map(p => ({ ...p, rolls: p.rolls ? [...p.rolls] : undefined })) })),
    markov: (node.markov || []).map(m => ({ ...m, path: [...(m.path || [])] })),
    math:      (node.math      || []).map(m => ({ ...m })),
    vars:      (node.vars      || []).map(v => ({ ...v })),
    grammar:   (node.grammar   || []).map(g => ({ ...g,
      // #518: {...g} is shallow, so a deck's `items`/`bag` (and a named grammar's rules/steps/parts)
      // would alias the source by reference, and drawing from a STAMPED deck would splice the source's bag,
      // corrupting a template's / pack's stored deck. Deep-copy the record's nested arrays too.
      ...(g.items ? { items: [...g.items] } : {}),
      ...(g.bag   ? { bag:   [...g.bag] }   : {}),
      ...(g.rules ? { rules: g.rules.map(r => Array.isArray(r) ? [...r] : r) } : {}),
      ...(g.steps ? { steps: g.steps.map(s => ({ ...s })) } : {}),
      ...(g.parts ? { parts: [...g.parts] } : {}),
    })),
    seq:       (node.seq       || []).map(s => ({ ...s, states: [...(s.states || [])] })),
    props:     (node.props     || []).map(p => ({ ...p })),
    est:       (node.est       || []).map(e => ({ ...e })),   // #583: copied, or a
    query:     (node.query     || []).map(q => ({ ...q })),   // stamped estimate/query would share the source's sidecar
    // #518: the interactive-base config (colW/colRole/view/qbase) would otherwise ride the
    // {...node} spread by REFERENCE, so a stamped base would alias the source's columns/view, and
    // editing one copy would mutate the template's / pack's stored base. Deep-copy
    // them when present. qbase.cols is a nested array, so it needs its own copy.
    ...(node.colW    ? { colW:    [...node.colW] }    : {}),
    ...(node.colRole ? { colRole: [...node.colRole] } : {}),
    ...(node.colFmt  ? { colFmt:  node.colFmt.map(f => f ? { ...f } : f) } : {}), // ε: deep-copy per-column format records too
    ...(node.view    ? { view:    { ...node.view } }  : {}),
    ...(node.qbase   ? { qbase:   { ...node.qbase, ...(node.qbase.cols ? { cols: node.qbase.cols.map(c => ({ ...c })) } : {}) } } : {}),
    children: (node.children   || []).map(c => _cloneNodeNewIds(c, idMap)),
  };
  rekeyPills(clone);
  return clone;
}

// Plain-text clipboard form: preserve editable source where a pill can round-trip, but never leak an
// opaque sidecar key for an atomic pill. Those pills have no lossless source shorthand, so expose
// the value they currently show instead. This text is also held in nodeClipboard for #1617 matching.
function clipboardTextForNode(node) {
  const source = unfoldTokensIn(node.text, node);
  return source.replace(artifactTokenRe(), (full, type, key) => {
    const shown = frozenTokenText(type, key, node, varMapAt(node), root, node.type === 'para');
    return shown === '' ? full : shown;
  });
}

function serializeNodesToText(nodes) {
  function lines(n, depth) {
    const r = ['  '.repeat(depth) + '- ' + clipboardTextForNode(n)];
    for (const c of n.children) r.push(...lines(c, depth + 1));
    return r;
  }
  return nodes.flatMap(n => lines(n, 0)).join('\n');
}

// #1617: Ctrl+C or Ctrl+X on a selection holds the points AND writes their text to the system
// clipboard, and Ctrl+C hands the caret back to a point. So the very next Ctrl+V is usually a paste
// INTO a point, which arrives as that text, and handlePaste would split it into new points and lose
// every pill, note and property. A paste that carries exactly the text the copy wrote is those
// points, so it pastes them, as Ctrl+V from the row does (P1). Anything else is text: the reader
// copied something in between, in another app or from a point, and that is what they paste.

// #1617: the one form two copies of the clipboard text are compared in. Pure. An OS clipboard may
// hand it back with \r\n line ends or a trailing newline added or dropped, and nothing else.
function clipboardTextKey(s) {
  return String(s == null ? '' : s).replace(/\r\n?/g, '\n').replace(/\s+$/, '');
}
// #1617: is this pasted text the points the in-app clipboard holds? `held` is nodeClipboard. Pure.
function isHeldClipboardText(text, held) {
  if (!held || !Array.isArray(held.nodes) || !held.nodes.length || typeof held.text !== 'string') return false;
  const want = clipboardTextKey(held.text);
  return want !== '' && clipboardTextKey(text) === want;
}
// #1617: where a paste of the held points goes, as a splice on the list `kids`, asked from the point
// at index `at` in it. Pure. `from` is the door:
//   'row'   - Ctrl+V from the row cursor or a selection: the copies follow the point.
//   'edit'  - Ctrl+V in a point being edited. A point that holds something keeps it, and the copies
//             follow it, as from the row. An empty one is filled in place, by the rule every fill
//             door uses (isEmptyPoint with ignoreStamps, #1580/#1596), so a point with only a note
//             is never replaced.
//   'title' - Ctrl+V in the zoom title. The zoomed point is the page, so the copies open its list,
//             right under the title, and fill the one empty point a fresh page holds.
function heldPastePlan(kids, at, from) {
  if (!Array.isArray(kids)) return null;
  if (from === 'title') return { index: 0, remove: kids.length === 1 && isEmptyPoint(kids[0], { ignoreStamps: true }) ? 1 : 0 };
  if (!Number.isInteger(at) || at < 0 || at >= kids.length) return null;
  if (from === 'edit' && isEmptyPoint(kids[at], { ignoreStamps: true })) return { index: at, remove: 1 };
  return { index: at + 1, remove: 0 };
}
// #1617: the <input> types a reader types text into (takesTypedText).
const TYPED_INPUT_TYPES = new Set(['text', 'search', 'url', 'email', 'tel', 'password', 'number']);
// #1617: does the focused element take typed text? Pure over the element's shape. Ctrl+C, Ctrl+X and
// Ctrl+V on the document act on POINTS, and without this would claim the keys in every field that
// does not stop them itself (the search boxes, a dialog's key field, a base cell, the zoom title).
// A field that takes text owns those keys for its text.
function takesTypedText(el) {
  if (!el) return false;
  if (el.isContentEditable === true) return true;
  const tag = String(el.tagName || '').toUpperCase();
  if (tag === 'TEXTAREA') return true;
  return tag === 'INPUT' && TYPED_INPUT_TYPES.has(String(el.type || 'text').toLowerCase());
}

function copySelection() {
  if (pointSelection.size === 0) return;
  const tops = getTopLevelSelected();
  if (!tops.length) return;
  const text = serializeNodesToText(tops);
  nodeClipboard = { nodes: tops.map(n => structuredClone(n)), text, footnotes: root.footnotes };   // #1617: the text, so a paste can tell it is these points; #1787: the store the markers point at
  const count = tops.reduce((n, t) => n + countPoints(t), 0);
  // #1585: "Copied N points" only once the system clipboard has them. On a refused write the
  // points are still held for an in-app paste, and the failure says so.
  copyTextToClipboard(text, `Copied ${ptsLabel(count)}`, clipboardFailMessage('copy', count, MOD));
  clearSelection();
}

// #1585: Ctrl+X is copy, then remove (P1: the guide and the shortcut list pair "copy / cut"), so it
// writes the system clipboard exactly as copy does. The
// points can never be lost to a refused write: they are held for an in-app paste BEFORE anything is
// removed, the removal is one undo step, and a refused write says both of those out loud.
function cutSelection() {
  if (pointSelection.size === 0) return;
  const tops = getTopLevelSelected();
  if (!tops.length) return;
  const text = serializeNodesToText(tops);
  nodeClipboard = { nodes: tops.map(n => structuredClone(n)), text, footnotes: root.footnotes };   // #1617, #1787: as copySelection
  const count = tops.reduce((n, t) => n + countPoints(t), 0);
  const wrote = writeClipboard(text);                         // started inside the gesture
  deleteSelected('Cut');                                      // says "Cut N points. ⌘+Z to undo"
  wrote.then(ok => { if (!ok) flashError(clipboardFailMessage('cut', count, MOD)); });
}
