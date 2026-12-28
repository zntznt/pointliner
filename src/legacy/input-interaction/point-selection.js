
// ─── multi-select ─────────────────────────────────────────────────────────────

function clearSelection() {
  // #1465: focus in the bar we are about to hide goes back to the outline, or Escape strands it on <body>.
  const bar = document.getElementById('node-sel-bar');
  const wasInBar = bar && bar.contains(document.activeElement);
  const back = pointSelection.cursor || pointSelection.anchor || activeContentId;
  dropSelection();
  if (wasInBar && back && nodeById(back)) focusNode(back);
}
// For a press in the outline: the hand-back redraws the rows and drops it.
function dropSelection(at = null) {   // at: the row the cursor stays on, when nothing is being opened
  pointSelection.cursorTo(at);
  updateSelVisuals();
  updateNodeSelBar();
}

// ── #1490: the row cursor, said out loud and reachable ───────────────────────
// Escape out of an edit lands on <body> by design — the ladder's last rung IS "blur", and focus
// cannot go to the point instead, because `.node-content`'s focus listener enters edit, so landing
// there would undo the Escape. The row cursor is the state you are actually left in (the arrows move
// it; activeElement never changes), so it is announced and painted at once, and Enter leads back IN.
//
// Pure: what the cursor says. Position matters here more than anywhere else in the app, because
// there is no focused element for a screen reader to fall back on.
function rowCursorSay(title, i, total) {
  const name = String(title == null ? '' : title).trim() || '(empty point)';
  return Number.isFinite(i) && Number.isFinite(total) && total > 0 ? `${name}, ${i + 1} of ${total}` : name;
}

// A pill token, the only text that reads variables when flattened (flattenArtifacts).
const PILL_TOKEN_SNIFF = /\[\[(?:dice|markov|math|var|grammar|seq|est|query):/i;
// #1818/#1822: the words a row is known by, to the row cursor AND to the tree. A base's text is its
// Markdown table source, so it reads as a summary built from the model instead of pipe soup; a
// divider's text is a rule, so it says what it is before its label. Every other point is its
// display text. Pure.
function rowSpokenName(node) {
  if (!node) return '';
  if (node.type === 'base') {
    if (node.qbase) return node.qbase.scope === 'siblings' ? 'Table view' : 'Query base';
    const t = parseTable(node.text);
    if (!t) return 'Base';
    const cols = t.rows[0].length, rows = t.rows.length - 1 - (mtHasFooter(extractTblfm(node.text)) ? 1 : 0);
    return `Base, ${cols} column${cols === 1 ? '' : 's'}, ${rows} row${rows === 1 ? '' : 's'}`;
  }
  // Only a pill token reads variables; a link or a brace does not, and this runs for every built row, so a
  // plain outline must not pay for the document's variable map (the lazy render context).
  const shown = displayText(node, PILL_TOKEN_SNIFF.test(node.text || '') ? {} : { varMap: EMPTY_VARMAP });
  if (node.type === 'divider') return shown ? `Divider, ${shown}` : 'Divider';   // a section label is kept
  return shown;
}

// #1824: the row cursor's home. Focus parks on the tree (#vlist, which carries the cursor row as its
// aria-activedescendant) so screen readers switch to focus mode and pass the arrows through; <body>
// stays home too, because any re-render replaces #vlist and drops its focus there. Pure.
function isRowCursorHome(a, body) {
  return !a || a === body || a.id === 'vlist';
}

// #1823: a pill is an activatable atom (Enter/Space, plus its mousedown door), so it is a button to
// assistive tech; ARIA prohibits naming a generic, which is all a bare <span aria-label> maps to. A
// pill with no tabindex (the missing-data state) does nothing, so it is a labelled image. Pure.
function pillWithRole(html) {
  const s = String(html == null ? '' : html);
  if (!/^<\w+/.test(s) || /^<\w+[^>]*\srole="/.test(s)) return s;
  const role = /^<\w+[^>]*\stabindex="-1"/.test(s) ? 'button' : 'img';
  return s.replace(/^<(\w+)/, `<$1 role="${role}"`);
}

// Put the row cursor on a point and say so. One writer, so the arrows, the Escape rung and any
// later caller cannot drift on what the cursor does or how it reads.
function moveRowCursor(id, opts) {
  if (id == null) return false;
  pointSelection.cursorTo(id);
  ensureRowVisible(id);
  updateSelVisuals();
  updateNodeSelBar();
  // #1824: park focus on the tree, never over a field or dialog that holds it.
  if (vlist && isRowCursorHome(document.activeElement, document.body)) vlist.focus({ preventScroll: true });
  if (opts && opts.silent) return true;
  const i = typeof flatIndex !== 'undefined' ? flatIndex.get(id) : null;
  announce(rowCursorSay(rowSpokenName(nodeById(id)), i, flatRows.length));
  return true;
}

document.addEventListener('pointerdown', () => document.body.classList.add('pointer-nav'), true);   // the row cursor is a keyboard cursor
document.addEventListener('keydown', () => document.body.classList.remove('pointer-nav'), true);
function updateSelVisuals() {
  if (!vlist) return;
  const showCursor = pointSelection.size === 0 && activeContentId == null;
  let active = null;
  vlist.querySelectorAll('.node[data-id]').forEach(el => {
    const sel = pointSelection.has(el.dataset.id);
    el.classList.toggle('node-selected', sel);
    el.setAttribute('aria-selected', sel ? 'true' : 'false'); // treeitem state (UXP-19)
    const cur = showCursor && el.dataset.id === pointSelection.cursor;
    el.classList.toggle('node-cursor', cur);
    if (cur) active = el.id;
  });
  // #1824: the painted cursor row is the tree's active descendant, what AT reads when #vlist has focus.
  if (active) vlist.setAttribute('aria-activedescendant', active); else vlist.removeAttribute('aria-activedescendant');
}

let _nsbSaid = 0;   // #1465: last announced selection size, so re-renders do not re-announce
function updateNodeSelBar() {
  const bar = document.getElementById('node-sel-bar');
  if (pointSelection.size === 0) { bar.classList.remove('on'); _nsbSaid = 0; return; }
  const wasOff = !bar.classList.contains('on');
  bar.classList.add('on');
  document.getElementById('nsb-count').textContent = `${pointSelection.size} selected`;
  // #1465: say the selection out loud, or a screen-reader user gets a toolbar and no word it exists.
  // Announce the count, and only when it CHANGES: updateNodeSelBar also runs on plain re-renders.
  if (pointSelection.size !== _nsbSaid) {
    _nsbSaid = pointSelection.size;
    announce(`${pointSelection.size} points selected`);
  }
  // #1465: the bar's keyboard door. Tab cannot be it -- Tab is depth in this
  // app's grammar ("plain = text, Tab = depth"), and it correctly indents the selection instead. The
  // app's own answer for a surface that appears is the one the graph, the timeline and (since #1464)
  // the agenda use: move focus into it. Measured: focus is on <body> when the bar
  // appears, so nothing is taken from anywhere real; Shift+arrows still extend the selection from
  // inside the bar; and Escape still clears it. Claim focus ONLY when it is homeless, so a mouse
  // drag or a caret still in the outline is never yanked mid-gesture.
  if (wasOff && isRowCursorHome(document.activeElement, document.body)) {
    requestAnimationFrame(() => {
      if (!bar.classList.contains('on')) return;
      if (!isRowCursorHome(document.activeElement, document.body)) return;
      bar.querySelector('button')?.focus();
    });
  }
}

// #1465: ←/→ rove the bar's buttons, the "one stop for the group, arrows inside it" convention this
// app already applies to the graph, the timeline, the calendar grid and the table grid (UXP-240).
// Plain arrows have no other meaning here. Shift+arrows are
// deliberately NOT touched: they still extend the selection, which is what Shift means everywhere.
document.getElementById('node-sel-bar').addEventListener('keydown', e => {
  if (e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Home' && e.key !== 'End') return;
  const btns = [...document.querySelectorAll('#node-sel-bar button')].filter(x => x.offsetParent !== null);
  if (!btns.length) return;
  const at = btns.indexOf(document.activeElement);
  if (at < 0) return;
  const to = roveIndex(e.key, at, btns.length);   // shared core: takes the key, clamps at the ends
  if (to === null) return;
  e.preventDefault(); e.stopPropagation();
  btns[to].focus();
});

// Cmd/Ctrl-click: add or remove ONE point, the file-manager toggle.
function toggleSelect(id) {
  pointSelection.toggle(id);
  if (pointSelection.size === 0) { clearSelection(); return; }
  updateSelVisuals();
  updateNodeSelBar();
}

function rangeSelectTo(id) {
  pointSelection.rangeTo(id, flatRows, flatIndex);
  updateSelVisuals();
  updateNodeSelBar();
}

// #1522: which remembered id the arrows act from, or null when neither is still on screen. A STALE
// id is not a nullish one, so a bare `??` chain never reaches its fallback. `live` is the membership test. Pure.
function rowCursorAnchorId(focusId, anchorId, live) {
  const ok = id => id != null && !!live(id);
  return ok(focusId) ? focusId : ok(anchorId) ? anchorId : null;
}
// Pure: where the cursor LANDS when the arrows fire with no live cursor in this document -- the near
// end for the direction, rather than a step away from a row it was never on.
function rowCursorEntryIndex(dir, count) {
  if (!Number.isInteger(count) || count <= 0) return null;
  return dir > 0 ? 0 : count - 1;
}

function flatRowStep(id, dir, rows, idx) {
  rows = rows != null ? rows : flatRows;
  idx  = idx  != null ? idx  : flatIndex;
  const i = idx.get(id);
  if (i == null) return null;
  const ni = i + dir;
  if (ni < 0 || ni >= rows.length) return null;
  return rows[ni].node.id;
}

function getTopLevelSelected() {
  return flatRows
    .filter(r => pointSelection.has(r.node.id))
    .filter(r => {
      let p = parentOf(r.node.id);
      while (p && p !== root) {
        if (pointSelection.has(p.id)) return false;
        p = parentOf(p.id);
      }
      return true;
    })
    .map(r => r.node);
}
