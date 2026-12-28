

// global gesture + keyboard handlers for table cell selection (attached once)
function mtInitGlobal() {
  if (mtGlobalInit) return; mtGlobalInit = true;
  document.addEventListener('mousemove', e => {
    if (mtColResize) {
      const host = mtHost(mtColResize.nodeId); if (!host) return;
      if (Math.abs(e.clientX - mtColResize.startX) > 1) mtColResize.moved = true;
      const w = clampColW(mtColResize.startW + (e.clientX - mtColResize.startX));
      mtApplyColWidthLive(host, mtColResize.c, w);
      e.preventDefault();
      return;
    }
    if (!mtDrag) return;
    const cell = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('.mt-cell');
    if (!cell || cell.closest('.md-table-host')?.dataset.id !== mtDrag.nodeId) return;
    const r = +cell.dataset.r, c = +cell.dataset.c;
    if (!mtDrag.started) {
      if (r === mtDrag.r0 && c === mtDrag.c0) return; // same cell: let it be edited
      mtDrag.started = true;
      if (document.activeElement?.classList?.contains('mt-cell')) document.activeElement.blur();
      window.getSelection()?.removeAllRanges();
    }
    mtSel = { nodeId:mtDrag.nodeId, r0:mtDrag.r0, c0:mtDrag.c0, r1:r, c1:c };
    mtApplySelection();
    e.preventDefault();
  });
  document.addEventListener('mouseup', e => {
    if (mtColResize) {
      const { nodeId, c, startX, startW, moved } = mtColResize;
      mtColResize = null;
      document.body.classList.remove('mt-resizing');
      // Only commit (and rebuild) on an actual drag. A no-move press is a click —
      // leaving the DOM intact lets a double-click (auto-fit) land on the same element.
      if (moved) { const node = nodeById(nodeId); if (node) mtSetColWidth(node, c, clampColW(startW + (e.clientX - startX))); }
    }
    mtDrag = null;
  });
  // clear selection when clicking outside any table
  document.addEventListener('mousedown', e => {
    if (mtSel && !e.target.closest('.md-table-host')) mtClearSelection();
  });
  // delete / copy / escape on the active cell selection
  document.addEventListener('keydown', e => {
    if (!mtSel || keyIsForWindow(e)) return;
    if (document.activeElement?.classList?.contains('mt-cell')) return; // editing a cell
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      const node = nodeById(mtSel.nodeId); if (!node) return;
      const m = mtModel(node), b = mtSelRect();
      for (let r=b.r0;r<=b.r1;r++) for (let c=b.c0;c<=b.c1;c++) m.rows[r][c] = '';
      mtCommit(node,m); refreshTable(node); mtSel = null;
    } else if ((e.ctrlKey||e.metaKey) && e.key === 'c') {
      const node = nodeById(mtSel.nodeId); if (!node) return;
      const m = mtModel(node), b = mtSelRect(), out = [];
      for (let r=b.r0;r<=b.r1;r++) { const row=[]; for (let c=b.c0;c<=b.c1;c++) row.push(m.rows[r][c]||''); out.push(row.join('\t')); }
      // #1585: this copy owns the key (no native copy racing it afterwards), and says what landed.
      e.preventDefault();
      const cells = (b.r1 - b.r0 + 1) * (b.c1 - b.c0 + 1);
      copyTextToClipboard(out.join('\n'), `Copied ${cells === 1 ? '1 cell' : cells + ' cells'}`, clipboardFailMessage('cells'));
    } else if (e.key === 'Escape') {
      mtClearSelection();
    }
  });
}
