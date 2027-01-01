

import { rangeKeyAction } from '../../core/range-keys.mjs';
function mtInitGlobal() {
  if (mtGlobalInit) return; mtGlobalInit = true;
  // A replaced widget must not keep its document alive or lend its range to a reused ID.
  const owners = new WeakMap();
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
    const host = cell?.closest('.md-table-host');
    if (!host || host.dataset.id !== mtDrag.node.id) return;
    const r = Math.max(1, +cell.dataset.r), c = +cell.dataset.c;
    if (!mtDrag.started) {
      if (r === mtDrag.r0 && c === mtDrag.c0) return; // same cell: let it be edited
      mtDrag.started = true;
      if (document.activeElement?.classList?.contains('mt-cell')) document.activeElement.blur();
      window.getSelection()?.removeAllRanges();
    }
    const { node, recordEdit, r0, c0 } = mtDrag;
    mtSel = { nodeId:node.id, r0, c0, r1:r, c1:c, handleKey, dismiss: mtClearSelection };
    owners.set(host, { node, text:node.text, recordEdit, range:mtSel });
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
  document.addEventListener('mousedown', e => {
    if (mtSel && owners.get(e.target.closest('.md-table-host'))?.range !== mtSel) mtClearSelection();
  }, true);
  document.addEventListener('focusin', e => {
    if (mtSel && e.target !== document.body && e.target.id !== 'vlist') mtClearSelection();
  });

  function handleKey(e, nativeOwner) {
    const host = mtHost(mtSel.nodeId);
    const owner = owners.get(host);
    const current = owner?.range === mtSel && nodeById(mtSel.nodeId) === owner.node &&
      owner.node.text === owner.text && !!host.querySelector('.mt-selected');
    const action = rangeKeyAction(e, current, nativeOwner);
    if (!current) mtClearSelection();
    if (!action) return;
    e.preventDefault();
    const { node, text, recordEdit } = owner;
    const m = mtModel(node), b = mtSelRect();
    if (b.r0 < 1 || b.r1 >= m.rows.length || b.c0 < 0 || b.c1 >= m.aligns.length) {
      mtClearSelection();
      return;
    }
    if (action === 'clear') {
      for (let r=b.r0;r<=b.r1;r++) for (let c=b.c0;c<=b.c1;c++) m.rows[r][c] = '';
      mtClearSelection();
      mtCommit(node, m);
      refreshTable(node);
      recordEdit(text);
    } else if (action === 'copy') {
      const out = m.rows.slice(b.r0, b.r1 + 1).map(row => row.slice(b.c0, b.c1 + 1).join('\t'));
      const cells = (b.r1 - b.r0 + 1) * (b.c1 - b.c0 + 1);
      copyTextToClipboard(out.join('\n'), `Copied ${cells === 1 ? '1 cell' : cells + ' cells'}`, clipboardFailMessage('cells'));
    }
  }
}
