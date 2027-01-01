
function updateSelToolbar() {
  requestAnimationFrame(() => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) { hideSelTb(); return; }
    const range = sel.getRangeAt(0);
    const anchor = range.commonAncestorContainer;
    const anchorEl = anchor.nodeType===1 ? anchor : anchor.parentElement;
    const cnt = anchorEl?.closest?.('.node-content');
    // base cell: show for intentional selections in the focused (raw text) cell,
    // but not for the full-cell selection placed by Tab/Enter/arrow navigation
    const cell = anchorEl?.closest?.('.mt-cell');
    const cellOk = cell && document.activeElement === cell && mtNavSel !== cell;
    if (!cellOk && (!cnt || !cnt.dataset.editing || cnt.dataset.wordDrag)) { hideSelTb(); return; }
    const rect = range.getBoundingClientRect();
    if (!rect.width) { hideSelTb(); return; }
    selTb.classList.toggle('cell-sel', !!cellOk);
    selTb.classList.add('on');
    // #657: #sel-tb is transform:translateX(-50%) so `left` is its CENTER. Anchored on the
    // selection center with no clamp, a selection near the right (or left) edge would push half the
    // toolbar off-screen. Clamp the center so the whole toolbar stays within an 8px viewport margin
    // (its width is known now that .on is set). If it is wider than the viewport, center it.
    const half = selTb.offsetWidth / 2, m = 8;
    const wantX = rect.left + rect.width / 2;
    const minX = half + m, maxX = window.innerWidth - half - m;
    selTb.style.left = (minX > maxX ? window.innerWidth / 2 : Math.min(maxX, Math.max(minX, wantX))) + 'px';
    // #sel-tb is position:fixed, so use viewport-relative coords (no scrollY).
    // Flip below the selection when it would collide with the fixed top bar.
    const tbH = document.getElementById('toolbar').offsetHeight;
    const above = rect.top - 46;
    selTb.style.top = (above < tbH + 4 ? Math.min(rect.bottom + 8, usableBottom() - tbH) : above) + 'px';
  });
}
function hideSelTb() { endSelTbKbd(); selTb.classList.remove('on'); }
document.addEventListener('selectionchange', updateSelToolbar);
document.addEventListener('mousedown', e => {
  if (!e.target.closest('#sel-tb')) hideSelTb();
  if (pointSelection.size > 0 && !e.target.closest('.sel-check') && !e.target.closest('#node-sel-bar') && !e.target.closest('#bpop') && !e.target.closest('.bullet'))
    e.target.closest('#outline') ? dropSelection(pointSelection.cursor || pointSelection.anchor) : clearSelection();   // in the outline, the press says where focus goes
});
// #1210: on bare canvas, focus the nearest point so the next keystroke isn't lost to <body>.
// Run after the point's own mousedown handler; clicks on controls must never reposition the caret.
document.addEventListener('mousedown', e => {
  if (e.button !== 0) return;                                            // primary click only
  if (searchQuery) return;                                              // search rows are read-only; a click there is navigation, not edit
  if (document.body.classList.contains('base-zoom')) return;            // a zoomed base owns its own cell focus
  if (['io-back', 'graph-back', 'timeline-back'].some(id => document.getElementById(id)?.classList.contains('on'))) return;  // a menu/dialog/overlay is up
  // Match controls by role and editability, including bare editable divs but not inert pill spans.
  // A backdrop dismisses on mousedown, so its overlay is already closed when the event reaches us.
  // The path, not the target: opening a point replaces the words that were clicked, and a detached one is in nothing.
  if (e.composedPath().some(el => el.matches?.('.node-content, .prop-chip, .bullet, #bpop, #toolbar, .io-card, #io-card, #io-back, [role="button"], [role="menu"], [role="menuitem"], [role="listbox"], [role="option"], [role="dialog"], [contenteditable]:not([contenteditable="false"]), button, input, textarea, select, a, .zoom-title'))) return;
  const rows = [...document.querySelectorAll('.node-content')].map(el => {
    const r = el.getBoundingClientRect();
    return { id: el.dataset.id, top: r.top, bottom: r.bottom };
  });
  const id = nearestPointToClick(e.clientY, rows);
  if (!id) return;
  e.preventDefault();                                                   // keep focus off <body>
  focusNode(id);                                                        // enters edit + plants the caret (caret at end for a below-all click)
});

function applyInlineFormat(fmt) {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return;
  const range = sel.getRangeAt(0);
  const selected = range.toString();
  if (!selected) return;
  const anchorEl = range.commonAncestorContainer.nodeType === 1
    ? range.commonAncestorContainer : range.commonAncestorContainer.parentElement;
  // Data-loss guard: a selection that CROSSES an atomic pill (a contenteditable=false
  // [data-token] span — named grammar/markov/seq/query/declaring-var) would be deleted whole by
  // execCommand/applyInlineReplace, dropping the token from node.text; the orphaned sidecar is then
  // pruned on blur, cascade-breaking every OTHER point that referenced that doc-wide artifact.
  // Silent (the user meant to format text). No-op with a hint instead. Inline-able pills (dice/math/
  // anon grammar) unfold to editable {…} and are safe. The host is the content or the base cell.
  const host = anchorEl?.closest?.('.node-content, .mt-cell');
  if (host) {
    for (const tok of host.querySelectorAll('[data-token]')) {
      if (range.intersectsNode(tok)) { flashHint('Select text on one side of a pill to format it'); hideSelTb(); return; }
    }
  }
  const cell = anchorEl?.closest?.('.mt-cell');
  const cnt = anchorEl?.closest?.('.node-content');
  const nd = !cell && cnt ? nodeById(cnt.dataset.id) : null;
  // Link needs a URL — collect it in the dialog rather than wrapping inline.
  if (fmt === 'link') {
    if (cell) {
      // cell selection: splice into the cell's raw text via the base model
      const nodeId = cell.closest('.md-table-host')?.dataset.id; if (!nodeId) return;
      const r = +cell.dataset.r, c = +cell.dataset.c;
      const start = rangeOffset(cell, range.startContainer, range.startOffset);
      const end   = rangeOffset(cell, range.endContainer, range.endOffset);
      hideSelTb();
      openInsertDialog({
        icon: { fa:'fa-solid fa-link', fb:'⌘' },
        title: 'Insert link',
        submitLabel: 'Insert link',
        fields: [
          { key:'url',  label:'URL',  placeholder:'https://example.com', required:true },
          { key:'text', label:'Text to show', placeholder:'Link text', value:selected },
        ],
        onSubmit: v => mtSpliceCell(nodeId, r, c, start, end, `[${v.text || v.url}](${v.url})`),
      });
      return;
    }
    if (!cnt) return;
    const nodeId = cnt.dataset.id;
    const start = rangeOffset(cnt, range.startContainer, range.startOffset);
    const end   = rangeOffset(cnt, range.endContainer, range.endOffset);
    const backward = sel.focusNode === range.startContainer && sel.focusOffset === range.startOffset;
    hideSelTb();
    openInsertDialog({
      place: { node: nd, nodeId, offset: backward ? start : end },   // the caret is the selection's moving end
      icon: { fa:'fa-solid fa-link', fb:'⌘' },
      title: 'Insert link',
      submitLabel: 'Insert link',
      fields: [
        { key:'url',  label:'URL',  placeholder:'https://example.com', required:true },
        { key:'text', label:'Text to show', placeholder:'Link text', value:selected },
      ],
      onSubmit: v => applyInlineReplace(nodeId, start, end, `[${v.text || v.url}](${v.url})`),
    });
    return;
  }
  const map = { bold:`**${selected}**`, italic:`*${selected}*`, uline:`++${selected}++`, inlcode:`\`${selected}\``, strike:`~~${selected}~~`, mark:`==${selected}==` };
  const wrapped = map[fmt];
  if (!wrapped) return;
  document.execCommand('insertText', false, wrapped);
  // Cell selections need no manual sync — the insertText fires 'input' on the cell
  // and the base host's input handler commits the model.
  if (nd) { nd.text = editableText(cnt); markDirty(); }
  hideSelTb();
}
