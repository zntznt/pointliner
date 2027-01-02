

// ══════════════════════════ DOMAIN: Render & bases ══════════════════════════
// ─── render ──────────────────────────────────────────────────────────────────

// The viewport render() last drew. render() is the one door every zoom
// passes through, so the minted-point cleanup lives there (#1573).
let _lastViewport = null;
function render() {
  // #1573: the viewport changed since the last draw, so the point render() minted for the OLD one
  // has served its purpose. Before that view is gone is the only moment we still know which point
  // it was. A snapshot restore (undo) re-points the zoom at a tree where that node no longer
  // exists, and nodeById then returns nothing, so the guard inside handles it.
  if (zoomRoot.id !== _lastViewport) { dropProvisionalChild(_lastViewport); _lastViewport = zoomRoot.id; }
  // Self-protect (the single guard for the whole "navigate/restructure while
  // editing" bug class): a full render destroys the live editing element below
  // (container.innerHTML=''; a fresh vlist). Unless the trigger re-enters edit
  // (focusNode), the node would re-render in DISPLAY mode with its unfolded {…}
  // artifact shorthand still sitting in node.text — stranding it as raw text
  // (and losing any uncommitted text). Committing here refolds + flushes first;
  // triggers that keep editing (move/indent/collapse-self) re-enter afterward.
  // Safe: exitEdit for normal nodes does not call render() (no re-entrancy).
  if (pointEdit.id != null) commitActiveEdit();
  // #488: a full render wipes #outline (below), which collapses the document height and lets the
  // browser clamp scrollY to 0 — so a collapse/expand or a whole-tree pill promotion silently
  // jumps you to the top. Capture the scroll here and restore it after the vlist is rebuilt,
  // UNLESS this render intends to move scroll (a zoom in or out, or a focusNode
  // will run below for the empty-doc case). Those legitimate moves keep their behavior.
  const _preScrollY = window.scrollY;
  const _focusChanged = zoomRoot.id !== _lastRenderFocusedId;
  renderBreadcrumb();
  const container = document.getElementById('outline');
  container.innerHTML = '';
  const vp = zoomRoot.id ? nodeById(zoomRoot.id) : root;
  if (!vp) { zoomRoot.home(); render(); return; }

  // zoomed INTO a base → the base is the whole view and renders full-width (see CSS)
  document.body.classList.toggle('base-zoom', !!(zoomRoot.id && vp.type === 'base'));
  // UXP-108: mark zoom mode so descendant headings step down under the .zoom-title masthead
  // (a `# child` must never out-size/out-grade the title of the page it lives on, DL §2).
  document.body.classList.toggle('zoomed', !!zoomRoot.id);

  if (zoomRoot.id) {
    if (vp.type === 'base') {
      const wrap = document.createElement('div');
      wrap.className = 'zoom-title zoom-title-base';
      wrap.appendChild(buildTableWidget(vp, false)); sayLongDecimalShown();
      container.appendChild(wrap);
    } else {
    const te = document.createElement('div');
    te.className = 'zoom-title';
    te.contentEditable = 'true';
    te.dataset.id = vp.id;
    te.setAttribute('role', 'textbox');            // #1823: the zoomed point's editor, as in the outline
    te.setAttribute('aria-multiline', 'true');
    te.setAttribute('aria-label', 'Zoomed point');
    te.innerHTML = renderContentHTML(vp); applyPillTitlePolicy(te);   // display mode: rendered HTML

    let zpPrevText = '', zpEntry = null;
    const historyTop = () => undoStack.at(-1);
    const enterZoomEdit = () => {
      if (te.dataset.editing) return;
      te.dataset.editing = '1';
      zpPrevText = vp.text;
      te.textContent = vp.text;
      zpEntry = null;
      clearTimeout(fnHideTimer);
      const refs = getFnRefs(vp.text);
      if (refs.length) { fnLocked = true; showFnPanel(vp.id); } else hideFnPanel();
    };
    const exitZoomEdit = () => {
      vp.text = editableText(te);
      rederiveFromText(vp);   // type AND checked, or a done toggle in the zoom title leaves checked stale
      delete te.dataset.editing;
      te.innerHTML = renderContentHTML(vp); applyPillTitlePolicy(te);
      if (!showNotes && vp.note && noteEditId !== vp.id) appendNoteIndicator(te, vp);
      markDirty();
      renderBreadcrumb();
      if (zpEntry && vp.text === zpPrevText && historyTop() === zpEntry) undoStack.pop();
      fnLocked = false;
      scheduleFnHide();
    };

    te.addEventListener('mousedown', e => {
      if (te.dataset.editing) { selectPressedWord(te, e); return; }
      // display mode: a node-link in the title navigates rather than entering edit
      // mode (mirrors the outline handler). Without this the title's
      // catch-all enterZoomEdit swallows the click. Same-doc zooms; cross-doc
      // switches doc then zooms (CF-2).
      const lnk = e.target.closest?.('.node-link');
      if (lnk) {
        e.preventDefault();
        followNodeLink(lnk);                                     // zoom / switch+zoom, or flash if broken (P4)
        return;
      }
      e.preventDefault();
      openAtPress(te, e, enterZoomEdit);
    });
    te.addEventListener('focus', () => {
      if (!te.dataset.editing) enterZoomEdit();
      updateBlPanel(vp.id);   // "Linked from" / unlinked-refs footer, same as outline rows
    });
    te.addEventListener('blur',  () => {
      if (te.dataset.editing) exitZoomEdit();
      scheduleBlHide();
    });
    te.addEventListener('input', () => {
      if (!te.dataset.editing) return;
      if (!zpEntry || historyTop() !== zpEntry) {
        zpPrevText = vp.text;
        pushUndo();
        zpEntry = historyTop();
      }
      vp.text = editableText(te); markDirty(); renderBreadcrumb();
      updateFnPanel(vp);
      fitZoomTitle(te);   // re-fit as the title text changes
    });
    te.addEventListener('keydown', e => {
      // display mode: Enter/Space on a focused node-link follows it (the keyboard twin
      // of the mousedown above, same dispatch pattern as the outline rows, UXP-53).
      if (!te.dataset.editing && (e.key === 'Enter' || e.key === ' ')) {
        const lnk = e.target.closest?.('.node-link');
        if (lnk) { e.preventDefault(); lnk.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); return; }
      }
      if (e.key === 'Enter') { e.preventDefault(); if (vp.children.length) focusNode(vp.children[0].id); }
      if (e.key === 'Escape') { e.preventDefault(); zoomOut(); }
    });
    // #1617: the title is the zoomed point's own text, so the points Ctrl+C or Ctrl+X put on the
    // clipboard paste here as points too, opening the page's list right under the title. Any other
    // text is the title's own.
    te.addEventListener('paste', e => {
      if (!isHeldClipboardText(e.clipboardData ? e.clipboardData.getData('text/plain') : '', nodeClipboard)) return;
      e.preventDefault();
      te.blur();   // exitZoomEdit commits the title first
      pasteFromNodeClipboard(vp.id, 'title');
    });
    te.addEventListener('mousemove', e => {
      if (!te.dataset.editing || fnNodeId !== vp.id) return;
      hiFnItem(getFnKeyAtPoint(e.clientX, e.clientY));
    });
    te.addEventListener('mouseleave', () => {
      if (te.dataset.editing) hiFnItem(null);
    });
    container.appendChild(te);
    requestAnimationFrame(() => fitZoomTitle(te));   // shrink-to-fit once laid out
    // the zoomed point's note renders under its title (same editor contract as
    // the outline rows; an empty editor appears when just opened via the menu).
    // With notes toggled off, the same .note-ind mark appears inside the title.
    if ((showNotes && vp.note) || noteEditId === vp.id) {
      // same gutter mark as outline note rows; the row starts at the container's
      // left edge so the mark aligns with the title's divider rule above it
      const znRow = document.createElement('div');
      znRow.className = 'zoom-note-row';
      const mark = document.createElement('span');
      mark.className = 'note-mark';
      mark.setAttribute('aria-hidden', 'true');
      setIcon(mark, NOTE_ICON);
      const zn = buildNoteEl(vp);
      zn.classList.add('zoom-note');
      znRow.append(mark, zn);
      container.appendChild(znRow);
    } else if (vp.note) {
      appendNoteIndicator(te, vp);
    }
    if (hasVisibleProps(vp)) { // #494: timestamp-only props would emit an empty zoom-props-row
      const zpRow = document.createElement('div');
      zpRow.className = 'zoom-props-row';
      const zmark = document.createElement('span');
      zmark.className = 'note-mark';
      zmark.setAttribute('aria-hidden', 'true');
      setIcon(zmark, PROPS_ICON);
      zpRow.append(zmark, buildPropsArea(vp));
      container.appendChild(zpRow);
    }
    // #467: a muted created/edited line — the timestamps are surfaced here (not as always-on
    // chips), so they're visible metadata without cluttering every point in the outline.
    const tsLine = buildTimestampLine(vp);
    if (tsLine) container.appendChild(tsLine);
    } // end non-table branch
  }

  // #955 the corkboard. It REPLACES the row list rather than sitting beside it, which is what
  // makes it affordable: the children are not in flatRows, so there is exactly one
  // `.node-content[data-id]` per point in the document and the existing point editor can own the
  // card body outright. (Two would be quietly fatal — the whole "flush the edit before X" family
  // finds the editor by `querySelector` on that id and takes the first match.)
  //
  // A SEARCH always shows the outline: pushSearchRows ignores `collapsed` by design ("search always
  // expands"), and a filtered board is a worse answer than a filtered list.
  const corkOn = zoomRoot.id != null && !!vp.cards && vp.type !== 'base' && !searchQuery;
  if (zoomRoot.id != null && vp.type !== 'base' && (vp.cards || vp.children.length > 1)) container.appendChild(buildCorkToggle(vp, !!searchQuery));
  if (corkOn) {
    container.appendChild(buildCorkboard(vp));
    flatRows = []; flatIndex = new Map();
    vlist = null; vTop = null; vBot = null;
    const seEl0 = document.createElement('div'); seEl0.id = 'search-empty'; seEl0.hidden = true;
    container.appendChild(seEl0);
    container.appendChild(buildZoomBacklinks(vp.id));
    syncBlankInvite();
    _lastRenderFocusedId = zoomRoot.id;
    if (_focusChanged && !zoomRoot.id) { hideBlPanel(); hideFnPanel(); }
    return;
  }

  flatten(vp);

  // create a first child when the viewport is empty (never while searching)
  let firstChildId = null;
  if (flatRows.length === 0 && !searchQuery) {
    const n = createChildModel(vp);
    // Mark it as OURS (#1573): the mark is what separates a point render minted from one
    // the reader made with Enter (which pushes undo), so the cleanup can never eat a real one. It
    // is deliberately NOT serialized: toOpml writes a fixed attribute whitelist, so a provisional
    // point that somehow survives to a save lands as an ordinary empty point rather than a ghost.
    n._provisional = true;
    firstChildId = n.id;
    flatten(vp);
  }

  // virtual-list scaffold: a relative container with two spacers framing the window.
  // UXP-19: the outline is a flat ARIA tree — rows are role="treeitem" direct children
  // of the tree, with the hierarchy conveyed by aria-level/posinset/setsize (the
  // virtualized-tree pattern: setsize/posinset report true positions even though only
  // a window of rows is in the DOM). Spacers are presentational.
  vlist = document.createElement('div'); vlist.id = 'vlist';
  vlist.setAttribute('role', 'tree');
  vlist.setAttribute('aria-label', 'Outline');
  vlist.setAttribute('aria-multiselectable', 'true');
  vlist.tabIndex = -1;   // #1824: the row cursor's focus home (moveRowCursor), never a Tab stop
  vTop = document.createElement('div'); vTop.className = 'vspacer';
  vBot = document.createElement('div'); vBot.className = 'vspacer';
  vTop.setAttribute('role', 'presentation');
  vBot.setAttribute('role', 'presentation');
  vlist.append(vTop, vBot);
  container.appendChild(vlist);
  // Hide the "+ New point" affordance when the viewport is empty: the auto-created first
  // point already shows "Start writing…", so the ghost would just stack a second, nearly
  // identical invitation right under it. (firstChildId is set only in that empty case.)
  if (!firstChildId) appendGhostRow(vp, container);

  // #1240 phase 4: the view parent's own doors. Its row is not in this view (it is the masthead,
  // or it is the document itself), so without this the "+ Add"/"+ Total" it earns simply vanish
  // the moment you zoom into the list you meant to work on. Placed at the end of the rows it acts
  // on, which is where "add another" belongs.
  renderViewDoors(vp, container, { corkOn, searchQuery });

  // #953: a zoomed note carries its own inbound references in flow, under its children. The
  // bottom strip stays for the outline's caret case; here the answer belongs WITH the note (the
  // strip is docked to the window edge). Bases are skipped: a zoomed
  // base is a table widget, and updateBlPanel already excludes them.
  if (zoomRoot.id != null && vp.type !== 'base') container.appendChild(buildZoomBacklinks(vp.id));

  // UXP-59: empty-state banner when a search yields no matches
  const seEl = document.createElement('div');
  seEl.id = 'search-empty';
  const seShow = !!(searchQuery && flatRows.length === 0);
  // A zoomed empty state names the matches the zoom is hiding (#1509). Counted only when this
  // banner is actually about to show AND the view is zoomed,
  // so the walk never runs on the common path.
  const seDoc = (seShow && zoomRoot.id != null) ? searchMatchCounts(vp).inDoc : 0;
  seEl.textContent = searchEmptySay(searchQuery, seDoc, zoomRoot.id != null, !!docLocation.directory, IS_TOUCH);
  seEl.hidden = !seShow;
  // ...and the way out: the count alone leaves the reader to work out that zooming out is the move.
  if (seShow && seDoc > 0) {
    const out = document.createElement('button');
    out.type = 'button'; out.className = 'se-zoomout';
    out.textContent = 'Show all ' + seDoc + ' in this document';
    out.setAttribute('aria-label', 'Zoom out and show all ' + seDoc + ' matching point'
      + (seDoc === 1 ? '' : 's') + ' in this document');
    // mousedown + keydown, never click: the caret invariant (P3-3), and the pair this file uses
    // everywhere else. One closure, so the two gestures cannot drift into doing different things.
    const act = () => { zoomRoot.home(); render(); announce('Zoomed out. ' + searchScopeSay(seDoc, seDoc, false)); };
    out.addEventListener('mousedown', e => { e.preventDefault(); act(); });
    out.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); act(); } });
    seEl.appendChild(document.createElement('br'));
    seEl.appendChild(out);
  }
  container.appendChild(seEl);
  // Touch has no Esc, and a phone's collapsed search box hides its ✕.
  if (seShow && IS_TOUCH) {
    const clear = document.createElement('button');
    clear.type = 'button'; clear.className = 'se-clear';
    clear.textContent = 'Clear search';
    clear.addEventListener('mousedown', e => e.preventDefault());
    clear.addEventListener('click', () => { leaveSearch(); announce('Search cleared'); });
    if (!seDoc) seEl.appendChild(document.createElement('br'));
    seEl.appendChild(clear);
    container.querySelector(':scope > .ghost-row')?.before(seEl);
  }

  measureTops();
  winStart = 0; winEnd = -1;
  renderWindow(true);

  // #488: put scroll back where it was. Skip when the render intends to move it — a zoom
  // reframes to the top by design, and an empty-doc focusNode runs next.
  // Clamp to the new document height (a collapse shortens the doc, so the old offset may exceed
  // the new maximum). Restoring scrollY re-windows correctly since computeWindow reads scrollY.
  if (!_focusChanged && !firstChildId) {
    const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    const target = Math.min(_preScrollY, maxScroll);
    if (_preScrollY > 0 && target !== window.scrollY) {
      window.scrollTo(0, target);
      renderWindow(false); // re-window for the restored offset NOW, so the correct rows are mounted (no flash)
    }
  }
  _lastRenderFocusedId = zoomRoot.id;

  if (typeof syncChronicleButton === 'function') syncChronicleButton();   // #652: show the Chronicle button only when an in-world log is bound

  if (firstChildId) focusNode(firstChildId);
  // Zooming IN raises no strip for the zoom root: buildZoomBacklinks drew that point's refs in flow
  // above, and a docked copy would sit on top of the note (#953). Zooming OUT tears both panels down.
  if (_focusChanged && !zoomRoot.id) { hideBlPanel(); hideFnPanel(); }
  syncBlankInvite();   // the blank-canvas door tracks every repaint: shows when the doc goes blank, gone the moment it isn't
}
let _lastRenderFocusedId = null; // #488: detect a zoom to skip scroll-restore
