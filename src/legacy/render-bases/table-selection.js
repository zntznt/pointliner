
// ── whole-base operations (surfaced on the base bullet's menu) ────────────────

// Portable copy serializers (pure, text-in/text-out → unit-testable). "Frozen" bakes
// the CURRENT computed values into the cells and DROPS the recipe — a static snapshot
// that renders read-only via PR 1's static path. "Recipe" keeps the raw cell literals
// AND the #+TBLFM line, so a paste recomputes through that same static render.
function baseFrozenMarkdown(text) {
  const model = mtModelText(text);
  const tblfm = extractTblfm(text);
  const rows  = tblfm ? computeTable(model, tblfm, collectVars()) : model.rows;
  return serializeTable({ aligns: model.aligns, rows });
}
function baseRecipeMarkdown(text) {
  const model = mtModelText(text);
  const tblfm = extractTblfm(text);
  return serializeTable(model) + (tblfm ? '\n#+TBLFM: ' + tblfm : '');
}

// Generic clipboard write + its report (#1585): the hint only when the write landed, the door's
// own failure sentence through the error channel otherwise. Resolves to whether it landed.
function copyTextToClipboard(text, hint, fail) {
  return writeClipboard(text).then(ok => {
    if (ok) flashHint(hint);
    else flashError(fail || clipboardFailMessage());
    return ok;
  });
}

function mtClearSelection() {
  document.querySelectorAll('.mt-cell.mt-selected').forEach(c => c.classList.remove('mt-selected'));
  mtSel = null;
}
function mtSelRect() {
  return { r0:Math.min(mtSel.r0,mtSel.r1), r1:Math.max(mtSel.r0,mtSel.r1),
           c0:Math.min(mtSel.c0,mtSel.c1), c1:Math.max(mtSel.c0,mtSel.c1) };
}
function mtApplySelection() {
  const host = mtHost(mtSel?.nodeId); if (!host) return;
  host.querySelectorAll('.mt-cell.mt-selected').forEach(c => c.classList.remove('mt-selected'));
  if (!mtSel) return;
  const b = mtSelRect();
  host.querySelectorAll('.mt-cell').forEach(cell => {
    const r = +cell.dataset.r, c = +cell.dataset.c;
    if (r>=b.r0 && r<=b.r1 && c>=b.c0 && c<=b.c1) cell.classList.add('mt-selected');
  });
}

// Keyboard cell navigation (UXP-2). Focus a cell by logical (r,c) and select its
// whole contents (type-to-overwrite). Re-queries the host so it works after a
// formula recompute / rebuild; focusin (on the landed cell) commits the prior cell,
// shows raw text, and collapses any drag-range selection to this single cell.
function mtFocusCell(node, r, c) {
  const host = mtHost(node.id); if (!host) return false;
  const target = host.querySelector(`.mt-cell[data-r="${r}"][data-c="${c}"]`);
  if (!target) return false;
  mtSetRovingCell(host, target);   // the remembered tab stop follows focus (#443)
  target.focus();
  mtSelectCellContents(target); // marks the selection navigation-placed (no toolbar)
  // #1468: RE-ASSERT on the next frame. Moving focus here fires the old cell's focusout, which
  // commits and can rebuild the whole widget -- and a rebuild replaces the element we just focused,
  // so focus falls to <body> with no ring and nothing announced, and everything typed next is
  // swallowed. This is the one choke point every cell navigation goes through, so re-finding the
  // cell by its coordinates here covers arrows, Tab and Enter alike.
  requestAnimationFrame(() => {
    if (document.activeElement && document.activeElement.closest?.('.mt-cell')) return;   // still in a cell
    const h2 = mtHost(node.id); if (!h2) return;
    const again = h2.querySelector(`.mt-cell[data-r="${r}"][data-c="${c}"]`);
    if (!again || again === document.activeElement) return;
    mtSetRovingCell(h2, again);
    again.focus();
    mtSelectCellContents(again);
  });
  return true;
}

// Roving tabindex for the base grid (#443, the ARIA grid pattern the calendar already
// uses): exactly ONE cell is the grid's tab stop (tabindex 0), every other cell is
// tabindex -1 (still programmatically focusable, so arrow-nav is unaffected). Called on
// render to seed the stop and by mtFocusCell as focus moves — so Tab enters the grid at
// one predictable cell and Tab-out-then-back returns to where you were.
function mtSetRovingCell(host, cell) {
  if (!host) return;
  host.querySelectorAll('.mt-cell').forEach(c => c.setAttribute('tabindex', '-1'));
  if (cell) cell.setAttribute('tabindex', '0');
}
