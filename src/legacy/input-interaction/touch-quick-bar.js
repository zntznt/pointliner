
// ── touch quick bar (#566): the one-handed play loop ──────────────────────────
// A bottom-anchored bar of display-mode actions on touch: capture, new point, new
// point + the @ insert menu, help. The edit bar and this bar SWAP with edit state
// (updateEditBar calls updateQuickBar), so the bottom edge holds one bar at a time;
// the corner ? FAB is hidden on touch (the bar's ? replaces it). The bar's height is
// published as --qbar-h so the bottom-docked panels (footnotes/variables in CSS,
// backlinks + the toast in their JS stack sums) sit ON the bar instead of under it.
const quickBar = document.getElementById('quick-bar');
// element lookup, not the const: flashBottom/syncBlPanelBottom may run during boot,
// before this block's const initializes (hoisted fn + TDZ would throw there)
function quickBarHeight() { const qb = document.getElementById('quick-bar'); return qb?.classList.contains('on') ? qb.offsetHeight : 0; }
function updateQuickBar() {
  const show = IS_TOUCH && !editBar.classList.contains('on');
  quickBar.classList.toggle('on', show);
  quickBar.setAttribute('aria-hidden', show ? 'false' : 'true');
  document.documentElement.style.setProperty('--qbar-h', quickBarHeight() + 'px');
  if (show) syncScrollCue(document.getElementById('qb-tools'));   // UXP-259: see updateEditBar
  syncFnPanelBottom();
  syncBlPanelBottom();
  syncVarPanelBottom();
  syncBodyPadBottom();
}
// The bar's + is the ghost row's twin ("New point" means the same thing everywhere, P1):
// append a continuation-aware sibling after the view's last point via insertSiblingAfter
// (an empty view gets its first child) — the same call the ghost row makes, which renders
// and focusNode's the fresh point itself. withAt then types '@' at the new caret — the
// eb-insert path (UXP-105), so one tap goes from nothing to the pill palette mid-scene.
// insertText (optional): a string typed into the fresh point once its caret exists — '@' opens
// the insert menu (#566), a '{…}' template comes from the roll menu (#520). Both ride the same
// execCommand path so the text is a normal edit (undoable, promotes on exit like hand-typed).
function quickNewPoint(insertText) {
  let container = (zoomRoot.id && nodeById(zoomRoot.id)) || root;
  if (container.type === 'base') container = root;   // a base's children are its rows, never a free point
  const kids = container.children;
  if (kids.length) insertSiblingAfter(kids[kids.length - 1].id);
  else { pushUndo(); const n = createChildModel(container); render(); focusNode(n.id); }
  if (insertText) requestAnimationFrame(() => requestAnimationFrame(() => {   // after focusNode's frame: the caret exists by now
    if (document.querySelector('.node-content[data-editing]')) document.execCommand('insertText', false, insertText);
  }));
}
// Plain click wiring (no ebBtn caret guard: the bar acts from display mode, there is no
// caret to protect, and focusable buttons keep the keyboard path (P3) for free).
document.getElementById('qb-capture').addEventListener('click', () => toggleCapture());
document.getElementById('qb-new').addEventListener('click', () => quickNewPoint());
document.getElementById('qb-insert').addEventListener('click', () => quickNewPoint('@'));
document.getElementById('qb-undo').addEventListener('click', () => undo());   // ζ: the bar acts from display mode, no caret to protect (like qb-capture/qb-new)
document.getElementById('qb-help').addEventListener('click', e => { e.stopPropagation(); toggleGuide('shortcuts'); });
