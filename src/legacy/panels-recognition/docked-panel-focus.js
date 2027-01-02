
// #1473: what a docked panel says when it appears. Pure, and deliberately NOT new copy: it speaks
// the panel's own header, which the app already keeps count-aware ("Footnote" for one, "Footnotes ·
// 3", "Linked from · 2"). The interpunct becomes a comma, because it is a visual separator and a
// screen reader should hear a pause, not a glyph. `n` is for the one panel whose name carries no
// count of its own (the variables panel), where the count is exactly what you cannot see.
function panelOpenSay(name, n) {
  const nm = String(name == null ? '' : name).replace(/\s*·\s*/g, ', ').trim();
  if (!nm) return '';
  return Number.isFinite(n) ? `${nm}, ${n}` : nm;
}

// Say that a panel appeared, ONCE per appearance. Only for panels that appear WITHOUT taking
// focus: the five that do move focus into themselves (graph, timeline, agenda, capture, journal)
// are announced by that focus move, and speaking here as well would double up on every open.
// Measured across all eight docked panels; the three that reach this are the footnote strip and
// the backlinks strip, which appear as a side effect of moving the caret and must leave the caret
// where it is, and the variables panel, which is asked for but lands focus nowhere.
const _panelSaid = Object.create(null);
// The name the accessibility tree reads for a panel. ONE source, so what is announced and what
// the region is called cannot drift apart — the appearance announcement and the F6 arrival
// (#1465 C2) both read it here.
function panelAccName(panelEl) {
  if (!panelEl) return '';
  return panelEl.getAttribute('aria-label')
    || (document.getElementById(panelEl.getAttribute('aria-labelledby') || '')?.textContent || '').trim();
}
function announcePanelOpen(panelEl, n) {
  if (!panelEl) return;
  const say = panelOpenSay(panelAccName(panelEl), n);
  // Re-announcing on every caret move would make the strips unusable; only a CHANGE speaks.
  if (!say || _panelSaid[panelEl.id] === say) return;
  _panelSaid[panelEl.id] = say;
  announce(say);
}
function forgetPanelSaid(id) { delete _panelSaid[id]; }

// ── #1465 C2: the docked-panel ring (F6) ─────────────────────────────────────
// The same three panels as the comment above: the ones that appear WITHOUT taking focus, so nothing
// moves focus into them, and the outline claims Tab unconditionally as indent, so Tab cannot reach
// them either.
// F6 is the platform "cycle panes" key, chosen on the argument that chose F1 for the picker's help
// (ux-discipline §3): the outline is a text field, so every printable key must keep typing, and a
// function key is collision-free by construction.
// Each panel paired with the container holding its ROWS, so F6 lands on a row and not on the
// header's close button. `zoom-bl` is the in-flow twin of the backlinks strip (#953: "same rows,
// same model, same keyboard behaviour as the strip — only the container and the navigate hooks
// differ"), and is equally unreachable otherwise, so it is a member of the same family.
// In page order: the in-flow section lives in the outline, the strips are at the end of the body.
const DOCKED_PANELS = [
  { id: 'zoom-bl',   list: null },
  { id: 'fn-panel',  list: 'fn-list' },
  { id: 'bl-panel',  list: 'bl-list' },
  { id: 'var-panel', list: 'var-panel-list' },
];
const DOCKED_PANEL_IDS = DOCKED_PANELS.map(p => p.id);

// Pure. `openIds` are the docked panels currently open, in page order; `hereId` is the panel that
// holds focus, or '' / null when focus is in the outline. Returns the next stop: '' for the
// outline, a panel id otherwise, and `null` when there is nothing to visit — the ring includes the
// outline as a member, so a step past the last panel is a step home and the key is its own way back.
function panelRingStep(openIds, hereId, back) {
  const list = (openIds || []).filter(Boolean);
  if (!list.length) return null;
  const ring = ['', ...list];
  const at = ring.indexOf(hereId || '');
  const from = at < 0 ? 0 : at;   // focus somewhere else entirely → treat it as the outline
  return ring[(from + (back ? -1 : 1) + ring.length) % ring.length];
}

// The windows: each covers the outline and takes the keyboard. A key is theirs while one is up, and when it was
// pressed in one that has just closed (the path outlives the content).
const WINDOW_LAYERS = ['file-menu', 'io-back', 'graph-back', 'timeline-back'];   // the topmost first: a dialog opens over the graph
function keyIsForWindow(e) {
  return WINDOW_LAYERS.some(id => document.getElementById(id)?.classList.contains('on'))
    || e.composedPath().some(el => WINDOW_LAYERS.includes(el.id));
}
// Focus should be in the window, and is not always: a caret set in a point behind it takes focus along, and a
// click on plain text leaves it nowhere. The next key goes to the window then. Capture: ahead of the point's own.
document.addEventListener('keydown', e => {
  const top = WINDOW_LAYERS.map(id => document.getElementById(id)).find(el => el.classList.contains('on'));
  const behind = !!e.target.closest?.('#outline, #bpop'), nowhere = e.target === document.body;
  if (!top || e.defaultPrevented || e.isComposing) return;
  // A first IME key behind a window must return focus, not type through or cancel the window.
  if (!behind && !(nowhere && !isImeKey(e) && (e.key === 'Tab' || e.key === 'Escape'))) return;
  e.preventDefault(); e.stopPropagation();
  const pane = top.querySelector('.builder-pane');   // All commands: its pane knows an open form from the window
  if (e.key === 'Escape' && !isImeKey(e)) { (pane || top.querySelector('[aria-modal]') || top).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); return; }
  const stops = [...top.querySelectorAll(FOCUSABLE_SEL)].filter(el => el.getClientRects().length);
  (stops.find(el => pane?.contains(el) && el.matches('input, textarea')) || stops.find(el => el.matches('.guide-search')) || stops.find(el => !el.closest('.io-head')) || stops[0])?.focus();
}, true);

// Which point a panel is ABOUT — where "back to the outline" lands when there is no armed caret
// (the panel was entered by mouse). The variables panel is about the document, not a point.
function panelSubjectId(id) {
  return id === 'bl-panel' ? blNodeId
       : id === 'fn-panel' ? fnNodeId
       : id === 'zoom-bl'  ? zoomRoot.id
       : null;
}
// The strips slide in with `.on`; the in-flow section is simply present or absent.
function dockedPanelOpen(el) {
  return !!el && !el.hidden && (el.classList.contains('on') || el.classList.contains('zoom-bl'));
}
function openDockedPanels() {
  return DOCKED_PANEL_IDS.filter(id => dockedPanelOpen(document.getElementById(id)));
}
function focusedDockedPanel() {
  const a = document.activeElement;
  if (!a) return '';
  return DOCKED_PANEL_IDS.find(id => document.getElementById(id)?.contains(a)) || '';
}
// The row F6 lands on: the first focusable inside the panel's ROW container, so the landing is a
// row and not the header's close button. Falls back to the panel itself when it holds no focusable
// row (the variables panel is read-only text), so focus still lands INSIDE the region and AT reads
// it rather than dropping the user on <body>.
// #1497: ONE list of what counts as focusable, shared by the docked-panel ring and the dialog
// shell. It includes the form controls because a dialog's first focusable is nearly always an
// input, and a second copy of this list is how the two drift.
const FOCUSABLE_SEL = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"]),[contenteditable="true"]';
function panelEntryEl(panelEl) {
  if (!panelEl) return null;
  const listId = DOCKED_PANELS.find(p => p.id === panelEl.id)?.list;
  const scope = (listId && document.getElementById(listId)) || panelEl;
  const first = scope.querySelector(FOCUSABLE_SEL);
  if (first) return first;
  panelEl.setAttribute('tabindex', '-1');
  return panelEl;
}

// Back out of a docked panel to the outline: the caret exactly where it stood — the same restore
// the search field and the file menu do (§3 Esc) — or, failing that, the point the panel is about.
function leaveDockedPanel(fromId) {
  if (restoreChromeReturn()) return true;
  const sid = panelSubjectId(fromId);
  if (sid == null) return false;
  const el = document.querySelector(`.node-content[data-id="${CSS.escape(String(sid))}"]`);
  if (el) { ensureRowVisible(sid); el.focus(); return true; }
  // Zoomed, the subject of the in-flow section is the note itself, whose editor is the title.
  const title = sid === zoomRoot.id ? document.querySelector('.zoom-title') : null;
  if (!title) return false;
  title.focus();
  return true;
}

function stepDockedPanels(back) {
  const from = focusedDockedPanel();
  const next = panelRingStep(openDockedPanels(), from, back);
  if (next == null) return false;              // nothing open — leave the browser's own F6 alone
  if (next === '') return leaveDockedPanel(from);
  if (!from) armChromeReturn();                // leaving the outline: remember the caret to come back to
  const panel = document.getElementById(next);
  const el = panelEntryEl(panel);
  if (!el) return false;
  el.focus();
  // The variables panel is the one whose name carries no count of its own — same argument as
  // announcePanelOpen's caller, so the arrival and the appearance say the same words.
  const n = next === 'var-panel' ? document.querySelectorAll('#var-panel-list .vp-row').length : undefined;
  announce(panelOpenSay(panelAccName(panel), n));
  return true;
}

function showFnPanel(nodeId) {
  const node = nodeById(nodeId);
  if (!node) return hideFnPanel();
  const refs = getFnRefs(node.text);
  if (!refs.length) return hideFnPanel();
  syncFnEntries(node);
  fnNodeId = nodeId;
  renderFnPanel(node, refs);
  document.getElementById('fn-panel').classList.add('on');
  announcePanelOpen(document.getElementById('fn-panel'));   // #1473: the header already counts
  syncFnPanelBottom(); // lift above the mobile keyboard if it's open
  syncBodyPadBottom();
  syncBlPanelBottom(); // re-stack bl-panel above fn-panel if both are open
}

function hideFnPanel() {
  clearTimeout(fnHideTimer);
  fnLocked = false;
  fnNodeId = null;
  document.getElementById('fn-panel').classList.remove('on');
  forgetPanelSaid('fn-panel');   // #1473: the next appearance is news again
  syncFnPanelBottom(); // reset bottom so the hidden panel can't peek above the keyboard
  syncBlPanelBottom(); // re-stack bl-panel if it's open
  syncBodyPadBottom();
}

// UXP-55: reveal + lock the footnote panel and highlight the matching entry, scrolling it into
// view: the click/tap/keyboard twin of the fn-ref hover reveal.
function activateFnRef(key, nodeId) {
  fnLocked = true;
  showFnPanel(nodeId);
  requestAnimationFrame(() => {
    document.querySelectorAll('.fn-ref.hi, #fn-list .fn-key.hi').forEach(el => el.classList.remove('hi'));
    document.querySelectorAll(`.node[data-id="${nodeId}"] .fn-ref[data-key="${CSS.escape(key)}"]`).forEach(el => el.classList.add('hi'));
    const item = document.querySelector(`#fn-list .fn-item[data-key="${CSS.escape(key)}"]`);
    item?.querySelector('.fn-key')?.classList.add('hi');
    item?.scrollIntoView({ block: 'nearest' });
    // Land the caret in the footnote body: the marker's accessible name promises "Click to write
    // it." Nothing is stolen by this: the mousedown is already preventDefault'd, and focus would
    // otherwise land on <body> (#1398).
    item?.querySelector('.fn-content')?.focus();
  });
  announce(`Footnote ${footnoteOrder().get(key) ?? key}`);   // Phase A: announce the document-order number, not the raw id
}
