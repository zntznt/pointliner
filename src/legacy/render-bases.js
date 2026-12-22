

// ══════════════════════════ DOMAIN: Render & bases ══════════════════════════
// ─── render ──────────────────────────────────────────────────────────────────

// The viewport render() last drew. Ten places assign `focusedId`, and render() is the one door
// they all pass through, so the minted-point cleanup lives there (#1573).
let _lastViewport = null;
function render() {
  // #1573: the viewport changed since the last draw, so the point render() minted for the OLD one
  // has served its purpose. Before that view is gone is the only moment we still know which point
  // it was. A snapshot restore (undo) re-points focusedId at a tree where that node no longer
  // exists, and nodeById then returns nothing, so the guard inside handles it.
  if (focusedId !== _lastViewport) { dropProvisionalChild(_lastViewport); _lastViewport = focusedId; }
  // Self-protect (the single guard for the whole "navigate/restructure while
  // editing" bug class): a full render destroys the live editing element below
  // (container.innerHTML=''; a fresh vlist). Unless the trigger re-enters edit
  // (focusNode), the node would re-render in DISPLAY mode with its unfolded {…}
  // artifact shorthand still sitting in node.text — stranding it as raw text
  // (and losing any uncommitted text). Committing here refolds + flushes first;
  // triggers that keep editing (move/indent/collapse-self) re-enter afterward.
  // Safe: exitEdit for normal nodes does not call render() (no re-entrancy).
  if (activeContentId != null) commitActiveEdit();
  // #488: a full render wipes #outline (below), which collapses the document height and lets the
  // browser clamp scrollY to 0 — so a collapse/expand or a whole-tree pill promotion silently
  // jumps you to the top. Capture the scroll here and restore it after the vlist is rebuilt,
  // UNLESS this render intends to move scroll (a zoom in/out changed focusedId, or a focusNode
  // will run below for the empty-doc case). Those legitimate moves keep their behavior.
  const _preScrollY = window.scrollY;
  const _focusChanged = focusedId !== _lastRenderFocusedId;
  renderBreadcrumb();
  const container = document.getElementById('outline');
  container.innerHTML = '';
  const vp = focusedId ? nodeById(focusedId) : root;
  if (!vp) { focusedId = null; render(); return; }

  // zoomed INTO a base → the base is the whole view and renders full-width (see CSS)
  document.body.classList.toggle('base-zoom', !!(focusedId && vp.type === 'base'));
  // UXP-108: mark zoom mode so descendant headings step down under the .zoom-title masthead
  // (a `# child` must never out-size/out-grade the title of the page it lives on, DL §2).
  document.body.classList.toggle('zoomed', !!focusedId);

  if (focusedId) {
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

    let zpPrevText = '', zpUndoDepth = 0;
    const enterZoomEdit = () => {
      if (te.dataset.editing) return;
      te.dataset.editing = '1';
      zpPrevText = vp.text;
      te.textContent = vp.text;
      pushUndo();
      zpUndoDepth = undoStack.length;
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
      if (vp.text === zpPrevText && undoStack.length === zpUndoDepth) undoStack.pop();
      fnLocked = false;
      scheduleFnHide();
    };

    te.addEventListener('mousedown', e => {
      if (te.dataset.editing) return;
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
      enterZoomEdit();
      te.focus();
      const r = caretFromPoint(e.clientX, e.clientY, te);
      if (r) { const s = window.getSelection(); s.removeAllRanges(); s.addRange(r); }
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
  const corkOn = focusedId != null && !!vp.cards && vp.type !== 'base' && !searchQuery;
  if (focusedId != null && vp.type !== 'base') container.appendChild(buildCorkToggle(vp, !!searchQuery));
  if (corkOn) {
    container.appendChild(buildCorkboard(vp));
    flatRows = []; flatIndex = new Map();
    vlist = null; vTop = null; vBot = null;
    const seEl0 = document.createElement('div'); seEl0.id = 'search-empty'; seEl0.hidden = true;
    container.appendChild(seEl0);
    container.appendChild(buildZoomBacklinks(vp.id));
    syncBlankInvite();
    _lastRenderFocusedId = focusedId;
    if (_focusChanged && !focusedId) { hideBlPanel(); hideFnPanel(); }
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
  if (focusedId != null && vp.type !== 'base') container.appendChild(buildZoomBacklinks(vp.id));

  // UXP-59: empty-state banner when a search yields no matches
  const seEl = document.createElement('div');
  seEl.id = 'search-empty';
  const seShow = !!(searchQuery && flatRows.length === 0);
  // A zoomed empty state names the matches the zoom is hiding (#1509). Counted only when this
  // banner is actually about to show AND the view is zoomed,
  // so the walk never runs on the common path.
  const seDoc = (seShow && focusedId != null) ? searchMatchCounts(vp).inDoc : 0;
  seEl.textContent = searchEmptySay(searchQuery, seDoc, focusedId != null, !!workspaceDir);
  seEl.hidden = !seShow;
  // ...and the way out. The count alone still leaves the reader to work out that zooming out is the
  // move; this is the same "here is the door" the cross-document list ships (WS-2).
  if (seShow && seDoc > 0) {
    const out = document.createElement('button');
    out.type = 'button'; out.className = 'se-zoomout';
    out.textContent = 'Show all ' + seDoc + ' in this document';
    out.setAttribute('aria-label', 'Zoom out and show all ' + seDoc + ' matching point'
      + (seDoc === 1 ? '' : 's') + ' in this document');
    // mousedown + keydown, never click: the caret invariant (P3-3), and the pair this file uses
    // everywhere else. One closure, so the two gestures cannot drift into doing different things.
    const act = () => { focusedId = null; render(); announce('Zoomed out. ' + searchScopeSay(seDoc, seDoc, false)); };
    out.addEventListener('mousedown', e => { e.preventDefault(); act(); });
    out.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); act(); } });
    seEl.appendChild(document.createElement('br'));
    seEl.appendChild(out);
  }
  container.appendChild(seEl);

  measureTops();
  winStart = 0; winEnd = -1;
  renderWindow(true);

  // #488: put scroll back where it was. Skip when the render intends to move it — a zoom
  // (focusedId changed) reframes to the top by design, and an empty-doc focusNode runs next.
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
  _lastRenderFocusedId = focusedId;

  if (typeof syncChronicleButton === 'function') syncChronicleButton();   // #652: show the Chronicle button only when an in-world log is bound

  if (firstChildId) focusNode(firstChildId);
  // Zooming IN raises no strip for the zoom root: buildZoomBacklinks drew that point's refs in flow
  // above, and a docked copy would sit on top of the note (#953). Zooming OUT tears both panels down.
  if (_focusChanged && !focusedId) { hideBlPanel(); hideFnPanel(); }
  syncBlankInvite();   // the blank-canvas door tracks every repaint: shows when the doc goes blank, gone the moment it isn't
}
let _lastRenderFocusedId = null; // #488: detect a zoom (focusedId change) to skip scroll-restore

// ─── virtual list ──────────────────────────────────────────────────────────────

// pos/size are the node's 1-based position among its VISIBLE siblings and that
// sibling count — fed to aria-posinset/aria-setsize (UXP-19), computed over the
// same visibility predicate that decides which rows exist.
function pushRows(node, depth, parent, pos, size) {
  if (!isVisible(node)) return;
  flatRows.push({ node, depth, parent, pos, size });
  if (!node.collapsed) {
    const vis = node.children.filter(isVisible);
    vis.forEach((c, i) => pushRows(c, depth + 1, node, i + 1, vis.length));
  }
}
// `anc`/`states`/`needTags` are threaded exactly as computeMatchSet threads them, and for the same
// reason (#1443): termMatchesNode takes `ancTagText = ancestorTagText(ancestorsOf(node), …)` as a
// DEFAULT PARAMETER, so omitting it makes every row re-walk its own ancestor chain. computeMatchSet
// passes '' deliberately to keep that default out of the hot path.
// Profiled at 25k: stripStateTags 27% + tagScanText 21% of search self-time, 453,275 calls each.
// Passing '' unconditionally would be WRONG, not merely blunt: `self` decides whether a row renders
// as a real match or as context, so a node matching only by an INHERITED tag would be demoted to
// context. The value has to be right, not absent — hence the same threading, not a blanket ''.
function pushSearchRows(node, depth, parent, pos, size, anc = '', states = knownStates(),
                        needTags = searchTerms.some(t => t.kind === 'tag')) {
  if (!searchMatchSet.has(node.id)) return;
  const self = nodeMatchesSearch(node, anc);
  flatRows.push({ node, depth, parent, pos, size, searchCtx: !self, highlight: self });
  const kids = needTags ? extendAncTagText(anc, node.text, states) : '';
  const vis = node.children.filter(c => searchMatchSet.has(c.id));
  vis.forEach((c, i) => pushSearchRows(c, depth + 1, node, i + 1, vis.length, kids, states, needTags)); // search always expands
}
function flatten(vp) {
  flatRows = []; flatIndex = new Map();
  if (searchQuery) {
    searchMatchSet = new Set();
    // Seed from the viewport root's OWN ancestors: while zoomed, tags above the zoom root are still
    // in effect, and a point must not answer differently zoomed in than zoomed out. vp === root
    // gives [] (ancestorsOf stops at root), i.e. the unzoomed case is unchanged.
    const vpAnc = ancestorTagText(ancestorsOf(vp), knownStates()) + ' ' + stripStateTags(tagScanText(vp.text), knownStates());
    vp.children.forEach(c => computeMatchSet(c, searchMatchSet, vpAnc));
    const vis = vp.children.filter(c => searchMatchSet.has(c.id));
    vis.forEach((c, i) => pushSearchRows(c, 0, vp, i + 1, vis.length, vpAnc));   // #1443: seed the chain, don't re-walk it per row
  } else {
    const vis = vp.children.filter(isVisible);
    vis.forEach((c, i) => pushRows(c, 0, vp, i + 1, vis.length));
  }
  for (let i = 0; i < flatRows.length; i++) flatIndex.set(flatRows[i].node.id, i);
}

function measureTops() {
  rowTops = new Array(flatRows.length + 1);
  let y = 0;
  for (let i = 0; i < flatRows.length; i++) {
    rowTops[i] = y;
    y += heightCache.get(flatRows[i].node.id) || EST_ROW;
  }
  rowTops[flatRows.length] = y;
  totalHeight = y;
}

// largest index i with rowTops[i] <= y (clamped to valid range)
function rowAtOffset(y) {
  let lo = 0, hi = flatRows.length - 1, ans = 0;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (rowTops[m] <= y) { ans = m; lo = m + 1; } else hi = m - 1; }
  return ans;
}

function computeWindow() {
  if (flatRows.length === 0) return [0, -1];
  if (printing) return [0, flatRows.length - 1];
  const rect = vlist.getBoundingClientRect();
  const listTopDoc = rect.top + window.scrollY;
  const viewTop = Math.max(0, window.scrollY - listTopDoc);
  const viewBot = viewTop + window.innerHeight;
  let start = rowAtOffset(viewTop) - OVERSCAN;
  let end   = rowAtOffset(viewBot) + OVERSCAN;
  if (start < 0) start = 0;
  if (end > flatRows.length - 1) end = flatRows.length - 1;
  return [start, end];
}

function renderWindow(force) {
  if (!vlist) return;
  let [s, e] = computeWindow();
  // The edited row must never leave the DOM (removing it fires blur, which exitEdits and kills the
  // caret, see the note below). WIDENING the window to span it mounts everything in between: measured
  // at 1200 points with the caret at row 2 and the view at the end, 926 rows and 232ms per scroll
  // frame, against 28 rows and 3.6ms with nothing edited.
  // So keep the row, but as ONE parked element positioned at its true offset (below), never by
  // dragging the window across everything in between. `keepIdx` is null when it already falls inside.
  const keepId = activeContentId ?? forceIncludeId;
  const keepFi = keepId != null ? flatIndex.get(keepId) : null;
  const keepIdx = (keepFi != null && (keepFi < s || keepFi > e)) ? keepFi : null;
  if (!force && s === winStart && e === winEnd && keepIdx === _vlParkedIdx) return;

  // preserve the live editing element across the rebuild (keeps caret + edit state).
  // covers a .node-content editor (activeContentId) AND a focused table cell
  // (forceIncludeId), so scroll/resize re-renders don't destroy the caret.
  const liveId = activeContentId ?? forceIncludeId;
  const activeEl = liveId != null ? vlist.querySelector(`.node[data-id="${liveId}"]`) : null;
  // Removing a row that HOLDS focus fires blur synchronously, and the blur handler
  // exitEdits: the "preserved" element came back as a dead display row and the caret died
  // with it (any mid-edit rebuild; the quick bar's fresh-point flow trips it reliably).
  // For a focused .node-content: hold the blur handlers off for the rebuild's duration,
  // then restore focus + caret to the re-appended element. Table cells keep their own
  // commit-on-blur semantics untouched.
  const _ae = document.activeElement;
  const focusedInner = activeEl && activeEl.contains(_ae) && _ae.classList?.contains('node-content') ? _ae : null;
  const caretOff = focusedInner?.dataset.editing ? getCaretOffset(focusedInner) : null;
  if (focusedInner) _vlPreservingFocus = true;
  if (activeEl) activeEl.remove();

  vlist.innerHTML = '';
  vlist.appendChild(vTop);
  // The parked row: out of the window, so it goes back absolutely positioned at its real offset
  // (#vlist is position:relative, and rowTops already holds every offset). It stays in the DOM and
  // focusable — which is all the force-include ever needed — without the spacers or the rows in
  // between knowing it exists. Off-screen by construction, since the window is what is on screen.
  if (keepIdx != null && activeEl) {
    // Parking keeps the row connected, so the blur teardown that closes the caret-anchored pickers
    // never fires and a slash/brace/tag menu would hang at stale coordinates over
    // rows it has nothing to do with. Close them on the transition INTO parked (not on every
    // re-window while parked, which would be pointless work) (#736).
    if (_vlParkedIdx == null) hideInlineMenus();
    activeEl.classList.add('vl-parked');
    activeEl.style.top = rowTops[keepIdx] + 'px';
    vlist.appendChild(activeEl);
  } else if (activeEl) {
    activeEl.classList.remove('vl-parked');   // back inside the window: rejoin the flow
    activeEl.style.top = '';
  }
  _vlParkedIdx = keepIdx;
  for (let i = s; i <= e; i++) {
    const r = flatRows[i];
    let el;
    if (keepIdx != null && r.node.id === liveId) continue;   // already parked above; never mount twice
    if (activeEl && r.node.id === liveId) {
      el = activeEl; el.style.paddingLeft = (r.depth * IND) + 'px'; el.style.setProperty('--depth-w', (r.depth * IND) + 'px');
      // keep the reused row's tree position attributes fresh (UXP-19)
      el.setAttribute('aria-level', String(r.depth + 1));
      if (r.pos) { el.setAttribute('aria-posinset', String(r.pos)); el.setAttribute('aria-setsize', String(r.size)); }
    }
    else el = renderRow(r);
    vlist.appendChild(el);
  }
  vlist.appendChild(vBot);
  winStart = s; winEnd = e;
  if (focusedInner) {
    if (focusedInner.isConnected) {
      // preventScroll is the whole reason the outline could not be scrolled while editing. focus()
      // scrolls its target into view by default, and this call runs on EVERY re-window — including
      // the one the user's own scroll just triggered. So: scroll → rAF → renderWindow → focus() →
      // the browser scrolls back → another scroll event → repeat, and the viewport is arrested.
      // Scoped deliberately to THIS call: focusNode and the menus are navigation, and navigation
      // should still bring its target into view. Here we are restoring focus to a row the user has
      // chosen to look away from, which is the one case where following it is wrong.
      focusedInner.focus({ preventScroll: true });
      if (caretOff != null) setCaretByOffset(focusedInner, caretOff);
    } else {
      // The edited row scrolled OUT of the window and was not re-appended: focus is gone
      // and the guarded blur above skipped exitEdit's teardown, so any open caret picker
      // would float orphaned over unrelated rows, holding a detached content element and
      // still owning Enter/Tab (#736). Close them here.
      hideInlineMenus();
    }
    _vlPreservingFocus = false;   // cleared unconditionally: the guard must never outlive the rebuild
  }

  vTop.style.height = (e >= s ? rowTops[s] : 0) + 'px';
  vBot.style.height = (e >= 0 ? totalHeight - rowTops[e + 1] : 0) + 'px';
  // DIAL: Standard + Lean strip the pill "Click to re-roll/edit" tooltips (teaching text off once you know
  // the pills; ux.md dial table, Pill tooltips → minimal). Scoped to the PILL classes only — a link's title
  // (cross-doc = the target doc name; an external link = the URL) is FUNCTIONAL, not a helper, so
  // it's left. Each pill keeps its aria-label twin, so nothing accessible is lost — only the redundant native
  // hover-tooltip goes. One central post-render sweep (title lives in the HTML string; no single chokepoint).
  applyPillTitlePolicy(vlist);
  // MOBILE-2: keep the "N done hidden" count current — but only on a real re-render (force),
  // not on scroll-driven window shifts (#451 item 3). The count changes only when a to-do
  // toggles done-ness or Show-done flips, both of which go through render() → force=true;
  // syncDoneBadge whole-tree-walks countHiddenDone, so running it per scroll frame is pure
  // waste on a large doc.
  if (force) syncDoneBadge();
  reconcileHeights();
}

// measure rendered rows; if real heights differ from estimates, fix offsets/spacers
function reconcileHeights() {
  if (!vlist) return;
  let changed = false;
  for (const el of vlist.children) {
    const id = el.dataset && el.dataset.id;
    if (!id) continue; // spacer
    const h = el.getBoundingClientRect().height;   // fractional: rounding drifted a pixel per row
    if (h && heightCache.get(id) !== h) { heightCache.set(id, h); changed = true; }
  }
  if (changed) {
    measureTops();
    vTop.style.height = (winEnd >= winStart ? rowTops[winStart] : 0) + 'px';
    vBot.style.height = (winEnd >= 0 ? totalHeight - rowTops[winEnd + 1] : 0) + 'px';
  }
}

let reconcileRaf = null;
function scheduleReconcile() {
  if (reconcileRaf) return;
  reconcileRaf = requestAnimationFrame(() => { reconcileRaf = null; reconcileHeights(); });
}

// scroll the page so a given row sits comfortably in view, then re-window
let forceIncludeId = null;
// true only WHILE renderWindow rebuilds around a focused editor: the removal-blur must not
// exitEdit (renderWindow restores the focus + caret right after the re-append)
let _vlPreservingFocus = false;
function ensureRowVisible(id) {
  const i = flatIndex.get(id);
  if (i == null || !vlist) return false;
  const rect = vlist.getBoundingClientRect();
  const listTopDoc = rect.top + window.scrollY;
  const rowTopDoc = listTopDoc + rowTops[i];
  const rowBotDoc = listTopDoc + rowTops[i + 1];
  const margin = 60;
  if (rowTopDoc < window.scrollY + margin) window.scrollTo(0, Math.max(0, rowTopDoc - margin));
  else if (rowBotDoc > window.scrollY + window.innerHeight - margin) window.scrollTo(0, rowBotDoc - window.innerHeight + margin);
  forceIncludeId = id;
  renderWindow(true);
  forceIncludeId = null;
  return true;
}

let winRaf = null;
window.addEventListener('scroll', () => {
  if (winRaf) return;
  winRaf = requestAnimationFrame(() => { winRaf = null; renderWindow(false); });
}, { passive: true });
window.addEventListener('resize', () => {
  if (!vlist) return;
  IND = computeIndent();     // indent step tightens/loosens at the phone breakpoint
  heightCache.clear();       // wrapping changes with width — discard stale measurements
  measureTops();
  winStart = 0; winEnd = -1;
  renderWindow(true);
  const zt = document.querySelector('.zoom-title');   // width change re-wraps the title
  if (zt) fitZoomTitle(zt);
});

function appendGhostRow(parent, container) {
  const ghost = document.createElement('div');
  ghost.className = 'ghost-row';
  const plus = document.createElement('span');
  plus.className = 'ghost-plus';
  plus.textContent = '+';
  const label = document.createElement('span');
  label.className = 'ghost-label';
  label.textContent = 'New point';
  ghost.append(plus, label);
  ghost.setAttribute('role', 'button');
  ghost.setAttribute('tabindex', '0');
  ghost.setAttribute('aria-label', 'New point');
  ghost.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); ghost.click(); }
  });
  ghost.addEventListener('click', () => {
    const kids = parent.children;
    if (kids.length) insertSiblingAfter(kids[kids.length - 1].id);
    else { pushUndo(); const n = createChildModel(parent); render(); focusNode(n.id); }
  });
  container.appendChild(ghost);
}

function isVisible(node) {
  return showDone || node.type !== 'todo' || !node.checked;
}

// Pure (MOBILE-2): count the checked to-dos anywhere in `tree` that
// are being HIDDEN right now — i.e. done points that `isVisible` filters out while show-done
// is off. `shown` is passed in (not read from the module global) so the count is a pure
// function of its inputs and testable; the caller passes `showDone`. Returns 0 when show-done
// is on (nothing is hidden) or there are no done points. This is what the Done-button badge
// shows, so "checked = deleted?" has a standing on-screen answer instead of a 1400ms toast.
function countHiddenDone(tree, shown) {
  if (shown) return 0;
  let n = 0;
  const walk = node => {
    if (node.type === 'todo' && node.checked) n++;
    for (const ch of node.children || []) walk(ch);
  };
  for (const ch of (tree.children || [])) walk(ch);
  return n;
}

// A checked to-do is filtered out of the outline while show-done is off, so the row
// just disappears — which reads like a delete (P4 silent-ish failure). Any check
// action calls this AFTER recomputing node.checked: if the point just became done
// AND is now hidden, flash a cue naming what happened and how to see it again.
function flashHiddenIfDone(node, wasDone) {
  if (!wasDone && node && node.checked && !isVisible(node)) {
    flashHint('Done, now hidden. Turn on Show done to view it.');
  }
}

// A repeat phrase with no date to anchor it is INERT (#1504).
// An UNPARSEABLE phrase returns false here on purpose: that case already has its own flag and its
// own words (prop-repeat-bad, #1389), and two cues on one chip would say two different things.
// A START date anchors a repeat just as a due date does, so a start-only repeat is not inert
// (measured: it advances normally) -- this asks for either.
// The three surfaces share ONE predicate, so the chip, the Schedule dialog and the completion
// path cannot disagree about what "no date to advance from" means. The dialog asks it of two
// live field values (nothing is saved yet); the chip asks it of a node.
function repeatIsDateless(startVal, dueVal) {
  const dated = (v) => parseDueDate(String(v ?? '').trim()) !== null;
  return !dated(startVal) && !dated(dueVal);
}
function repeatNeedsDate(node) {
  const phrase = repeatOf(node);
  if (!phrase || !parseRepeat(phrase)) return false;
  const pv = (k) => (node?.props || []).find(x => (x.key || '').trim().toLowerCase() === k)?.val;
  return repeatIsDateless(pv('start'), pv('due'));
}
// Recurring tasks (#462): when a dated to-do carrying a `repeat` property flips to done,
// roll its schedule forward to the next occurrence and re-open it, so the same point keeps
// recurring rather than piling up copies. Anchored off the OLD due date (fixed cadence).
// The start→due span is preserved (both shift by the same delta). VISIBLE + ANNOUNCED
// (P1/P4): never a silent render-time flip. Returns true if it rescheduled. Called at the
// done-transition chokepoints AFTER node.checked flips true.
// commitTodoDone is the ONE writer for a to-do's done-state after its text has changed: every
// completion door (edit, state-badge picker, bulk cycle chord, row-cursor state command) goes through
// it, so a door that skipped rollForwardRepeat would silently end the recurrence (#1502).
// Returns true when the point was rescheduled, so a caller can skip a "now hidden" cue: a
// rescheduled task is not hidden, it is open again.
// #1584: `say` is how the roll speaks (every door passes flashHint), so this stays DOM-free and a
// test can hear exactly what a completion says instead of a stub swallowing it.
function commitTodoDone(node, wasDone, say) {
  if (!node) return false;
  node.checked = todoDoneFromText(node.text);
  if (node.checked && rollForwardRepeat(node, wasDone, say)) {
    node.checked = todoDoneFromText(node.text);   // re-derive: rollForwardRepeat re-opened it
    return true;
  }
  return false;
}
function rollForwardRepeat(node, wasDone, say) {
  if (wasDone || !node || !node.checked) return false;      // only on a fresh not-done → done flip
  const tell = typeof say === 'function' ? say : () => {};  // #1584: the caller's voice (flashHint)
  const phrase = repeatOf(node);
  if (!phrase) return false;
  const desc = parseRepeat(phrase);
  if (!desc) return false;                                   // an unrecognized phrase just completes normally
  const dueVal = (node.props || []).find(p => p.key.toLowerCase() === 'due');
  const startVal = (node.props || []).find(p => p.key.toLowerCase() === 'start');
  const dueEp = dueVal ? parseDueDate(dueVal.val) : null;
  const startEp = startVal ? parseDueDate(startVal.val) : null;
  const base = dueEp != null ? dueEp : startEp;              // schedule anchors on due, else start
  if (base == null) {
    // It can't advance, so say the RECURRENCE ends, once, here where it happens (#1504). flashHint
    // also reaches #a11y-live (P3/P4).
    tell('Completed. This repeat has no date to advance from, so it does not come back. Add a due or start date to make it recur.');
    return false;
  }
  const nextDue = nextOccurrence(desc, base);
  if (nextDue == null) return false;
  const delta = nextDue - base;
  if (dueEp != null)   setDateProp(node, 'due',   formatEpochDays(dueEp + delta));
  if (startEp != null) setDateProp(node, 'start', formatEpochDays(startEp + delta));
  reopenTaskText(node);                                      // clear the done marker in node.text
  node.checked = todoDoneFromText(node.text);               // re-derive (now false)
  const when = formatDateConcrete(dueEp != null ? dueEp + delta : startEp + delta);
  tell('⟳ Rescheduled to ' + when + '.');                   // flashHint also reaches #a11y-live (P3/P4)
  return true;
}

// Flip a task's done marker back to open in node.text: uncheck every `[x]` task box and
// turn a done keyword back to its sequence's first active state (#DONE → #TODO). Mirrors
// the task/keyword grammar used by todoDoneFromText. Mutates node.text.
function reopenTaskText(node) {
  let text = node.text;
  // task checkboxes: [x] / [X] → [ ]
  text = text.replace(TASK_LINE_RE, (m, pre, state, tail) =>
    state.toLowerCase() === 'x' ? `${pre}[ ]${tail || ''}` : m);
  // done keyword → the owning sequence's first active state (built-in: #DONE → #TODO)
  text = reopenDoneKeyword(text);
  node.text = text;
}

// If the first line leads with a DONE keyword, rewrite it to its sequence's first active
// state (#DONE → #TODO), preserving any [#priority] and the rest of the line. Mirrors
// continuationPrefix's reopen rule. Returns the text unchanged if no done keyword leads.
function reopenDoneKeyword(text) {
  const seqs = allSequences();
  const km = String(text).match(LEAD_WORD_RE);
  if (!km) return text;
  const sq = sequenceForKeyword(km[1], seqs);
  if (!sq || !keywordIsDone(km[1], seqs)) return text;
  // replace just the leading "#KEYWORD" with "#FIRSTSTATE" (LEAD_WORD_RE is anchored at start)
  return text.replace(km[0], km[0].replace('#' + km[1], '#' + sq.states[0]));
}

function createChildModel(parent) {
  const n = mkNode();
  parent.children.push(n);
  nodeMap.set(n.id, n); parentMap.set(n.id, parent);
  markDirty();
  return n;
}

// Returns the ol number for this node within parent
function olNum(node, parent) {
  if (!parent) return 1;
  let n = 0;
  for (const c of parent.children) {
    if (c === node) break;
    if (c.type === 'ol') n++;
  }
  return n + 1;
}

// ─── interactive table widget ────────────────────────────────────────────────
let mtSel = null;   // rectangular cell selection { nodeId, r0,c0, r1,c1 }
let mtDrag = null;  // in-flight range-select gesture
let mtReorder = null; // { kind:'col'|'row', from }
let mtColResize = null; // in-flight column-resize gesture { nodeId, c, startX, startW }
let mtGlobalInit = false;
let mtNavSel = null;        // cell whose full selection came from navigation (suppresses the selection toolbar)
let mtPointerFocus = false; // next cell focusin came from a pointer press (keep the click caret, no select-all)

// Column width is a base view-property (node.colW: [px|null]) — markdown pipe-tables
// have no width syntax, so it rides the node like the artifact sidecars, NOT node.text.
// null/undefined = auto-size (the default). Pure so the bounds can be pinned in tests.
const MIN_COL_W = 56, MAX_COL_W = 900;
function clampColW(w) {
  w = Math.round(+w);
  if (!Number.isFinite(w)) return null;
  return Math.max(MIN_COL_W, Math.min(MAX_COL_W, w));
}

// LEAN FLOOR phase 3: the keyed column-resize step — the keyboard twin of the fine resize DRAG (the
// coarse Narrow/Medium/Wide/Fit already have a Width menu). Given a base width (the pinned colW, or the
// measured rendered width when the column is auto/unpinned) and a direction, step by COL_W_STEP and
// clamp to [MIN_COL_W, MAX_COL_W]. Returns null (no change) when a step would leave it unchanged at an
// edge, so the caller can flash. Pure, Node-testable.
const COL_W_STEP = 24;
function stepColW(base, dir) {
  const b = Math.round(+base);
  if (!Number.isFinite(b)) return null;
  const next = clampColW(b + dir * COL_W_STEP);
  return next === Math.max(MIN_COL_W, Math.min(MAX_COL_W, b)) ? null : next;   // already at the edge → no change
}

function mtHost(id) { return document.querySelector(`.md-table-host[data-id="${id}"]`); }
// Render one cell's raw text through mdInline, inside mtInline's render context.
// The #ERR guard is downstream (mdInline handles it via escHtml).
function mtInlineRaw(raw) {
  if (/^#ERR\b/.test(String(raw || '').trim())) return escHtml(raw);
  return mdInline(raw || '');
}
// One cell render. #1832: through withRenderContext, so a cell puts back the scope of any render it
// runs inside (and the document map outside one), and its pills get the point's per-pill maps.
function mtInline(node, raw) {
  const suppress = _mirrorBlockSuppress;
  _mirrorBlockSuppress = true;          // #917: a solo-mirror CELL keeps the single-line form (no block in a grid cell)
  try {
    return withRenderContext(node, { docVars: collectVars(), rules: collectRules(), vars: varMapAt(node), posVars: renderPosVarMaps(node) },
      () => mtInlineRaw(raw));
  } finally { _mirrorBlockSuppress = suppress; }
}
// Select a cell's whole contents (type-to-overwrite) and remember the cell so the
// selection toolbar knows this selection was navigation-placed, not intentional.
function mtSelectCellContents(cell) {
  const range = document.createRange();
  range.selectNodeContents(cell);
  const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(range);
  mtNavSel = cell;
}
// Replace the [start,end) span of one cell's raw text, then repaint that cell.
function mtSpliceCell(nodeId, r, c, start, end, str) {
  const node = nodeById(nodeId); if (!node) return;
  const m = mtModel(node);
  if (!m.rows[r] || c >= m.aligns.length) return; // row/col gone (deleted mid-dialog)
  const cur = m.rows[r][c] ?? '';
  const a = Math.min(Math.max(Math.min(start, end), 0), cur.length);
  const b = Math.min(Math.max(Math.max(start, end), 0), cur.length);
  m.rows[r][c] = cur.slice(0, a) + str + cur.slice(b);
  mtCommit(node, m);
  const cell = mtHost(nodeId)?.querySelector(`.mt-cell[data-r="${r}"][data-c="${c}"]`);
  if (cell && cell !== document.activeElement) cell.innerHTML = mtCellHtml(node, m.rows[r][c], c, null, r);
  if (mtRecompute(node)) mtPatchCells(node);
  scheduleReconcile();
}
function mtMoveItem(arr, from, to) { const x = arr.splice(from, 1)[0]; arr.splice(to, 0, x); }

// #955: the two shared cores behind card reordering. Both surfaces that reorder cards — the gallery
// (rows of a base) and the corkboard (child points) — need the same two answers, and neither answer
// has anything to do with what the cards represent, so both are pure and Node-tested.

// Which side of a card the pointer is on. A grid reads left to right, so the horizontal midline is
// the insertion axis; the vertical one only decides when the pointer is below the card entirely
// (dragging into the gap under the last row of a grid).
function cardDropAfter(rect, x, y) {
  if (y > rect.bottom) return true;
  if (y < rect.top) return false;
  return x > rect.left + rect.width / 2;
}

// Where an item lands when dropped on a target. The subtlety this exists to get right: removing the
// item before re-inserting it shifts every index above it down by one, so dropping "after" a target
// that sits BELOW the source lands on the target's index, not one past it. Off-by-one here means a
// card that refuses to move to the very end, which is the case a manual test always misses.
function reorderIndex(from, target, after) {
  if (!Number.isFinite(from) || !Number.isFinite(target)) return from;
  const to = after ? target + 1 : target;
  return to > from ? to - 1 : to;
}
// Parse a base's stored text into its {aligns, rows} grid model (sans the #+TBLFM
// recipe). Split text-pure (mtModelText) so the portable-copy serializers stay
// DOM-free and unit-testable; mtModel is the node-taking convenience wrapper.
// mtCellHtml(node, raw, c) — the role-aware data-cell paint (FR-1, field roles).
// A column role is a DISPLAY hint over the untouched cell string (base-views-vision
// §3a: the text is the truth; the role only shapes the paint). Editing always shows
// the raw string; a value that does not conform to its role falls through to the
// plain render, never an error:
//   status -> a known state keyword renders as its colored chip (sequence-aware,
//             done-side states get the muted done styling — the future kanban lanes)
//   date   -> a date-shaped value renders as the agenda's urgency chip
//   number -> a numeric value renders through the math formatter
// B4: a QUERY base's column roles are INFERRED from its projection,
// not set by hand: read-only headers never render the Column menu, so `colRole`
// is unreachable there. The projection
// already knows: a `due`/`start` field is a date column, a `= expr` field is a
// number column; `title` and other property keys carry no role. Filtered + aligned
// exactly like queryTableRows' colList so roles line up with the rendered columns.
// (No status inference: a point's state keyword lives in its text, which a query
// column can't project, so Board correctly stays gated on query bases.) Pure.
function qbaseColRoles(cols) {
  return qbaseColList(cols).map(c => {
    const f = c.field.trim().toLowerCase();
    if (f[0] === '=') return 'number';
    if (DATE_KEYS.has(f)) return 'date';
    return null;
  });
}

// #922: infer a display role for each column of an AUTHORED base from its data, so Board
// and Calendar light up without the manual Column-menu trip a database user expects to skip.
// A column is 'status' when EVERY non-empty data cell is a recognized sequence keyword, and
// 'date' when every one parses as a date; a mixed or free-text column stays null. Number is
// deliberately NOT inferred (an id/year column shouldn't silently reformat) — it stays an
// explicit choice. Strict "all non-empty cells match" keeps the false-positive rate near zero.
// Pure: the state set + calendar are passed in (states = an iterable of keyword strings).
function inferColRolesFromModel(model, hasFooter, states, cal) {
  if (!model || !model.rows || model.rows.length < 2) return [];
  const ncol = model.aligns ? model.aligns.length : (model.rows[0] || []).length;
  const last = hasFooter ? model.rows.length - 2 : model.rows.length - 1;   // inclusive last data-row index
  const lc = new Set([...(states || [])].map(normStateKey));   // #1114: fold case AND space/underscore
  const out = [];
  for (let c = 0; c < ncol; c++) {
    let seen = 0, allState = true, allDate = true;
    for (let r = 1; r <= last; r++) {
      const cell = String((model.rows[r] || [])[c] ?? '').trim();
      if (!cell) continue;
      seen++;
      if (allState && !lc.has(normStateKey(cell))) allState = false;
      if (allDate && parseDueDate(cell, cal) === null) allDate = false;
      if (!allState && !allDate) break;
    }
    out[c] = seen === 0 ? null : allState ? 'status' : allDate ? 'date' : null;
  }
  return out;
}
// Memoized wrapper over the live node (authored bases only). Keyed like mtModelRead — a
// per-node cache, ver-guarded with a text check on top — so the O(rows·cols) scan runs once
// per (generation, text), not per cell paint (mtColRoles is read for every cell). Self-invalidated
// by the _varsVer bump, like mtModelRead (no explicit clear needed in resetDocCaches).
let _mtInferRoleCacheVer = -1, _mtInferRoleCache = new Map(); // doc-cache: inferredColRoles (per-node; see DOC_CACHES)
regDocCache('inferredColRoles', {});
function inferredColRoles(node) {
  if (!node || node.qbase || node.id == null) return [];
  if (_mtInferRoleCacheVer !== _varsVer) { _mtInferRoleCache = new Map(); _mtInferRoleCacheVer = _varsVer; }
  const hit = _mtInferRoleCache.get(node.id);
  if (hit && hit.text === node.text) return hit.roles;
  const roles = inferColRolesFromModel(mtModelRead(node), mtHasFooter(extractTblfm(node.text)), knownStates(), activeCalendar());
  _mtInferRoleCache.set(node.id, { text: node.text, roles });
  return roles;
}

// The one accessor every colRole READ site consults: authored bases keep the hand-set
// node.colRole and fall back to inference (#922) only while the user has set NO roles yet;
// query bases derive from the projection. Write sites (mtSetColRole, the cycleColRole
// keyboard chord) stay authored-only — a query base's roles are a consequence of its columns,
// not a stored hint. Once the user sets any role, mtSetColRole seeds the array FROM the current
// inference (so nothing visually shifts on first touch) and the base is in explicit mode from
// then on: node.colRole present → returned verbatim, absent → inferred.
function mtColRoles(node) {
  if (node.qbase) return qbaseColRoles(node.qbase.cols);
  return (node.colRole && node.colRole.length) ? node.colRole : inferredColRoles(node);
}

// A past date is only LATE where the column is a deadline and the row is still open. Elsewhere it is
// history, and reads "13d ago" the way a finished point's own chip does. `header` names the column,
// `status` is the row's status cell, or null when the base has no status column. Pure.
function cellDateLate(header, status) {
  if (status && keywordIsDone(status)) return false;
  const h = String(header || '');
  return /\b(due|deadline)\b/i.test(h) || (status !== null && !/\b(start|began|begin|creat|added|done|finish|clos)/i.test(h));
}
function mtCellHtml(node, raw, c, _colRoles = null, r = null) {
  const roles = _colRoles || mtColRoles(node);
  const role = roles && roles[c];
  const s = String(raw || '').trim();
  if (role && s) {
    if (role === 'status') {
      const kw = [...knownStates()].find(k => k.toLowerCase() === s.toLowerCase());
      if (kw) {
        const doneCls = keywordIsDone(kw) ? ' todo-state-isdone' : '';
        const heldCls = !doneCls && keywordIsHeld(kw) ? ' todo-state-isheld' : '';   // UXP-161
        return `<span class="todo-state todo-state-${escQ(kw.toLowerCase())}${doneCls}${heldCls}">${escHtml(kw)}</span>`;
      }
    } else if (role === 'date') {
      const d = parseDueDate(s);
      if (d !== null) {
        const f = formatDueDate(d);
        if (f.state === 'overdue' && r !== null) {
          const m = mtModelRead(node), sc = roles.indexOf('status');
          const kw = sc < 0 ? null : String(m.rows[r]?.[sc] || '').trim();
          const point = nodeById(m.qids?.[r]);   // a query base's row IS a point, so the point knows
          if (!cellDateLate(m.rows[0]?.[c], kw) || (point && todoDoneFromText(point.text))) { f.state = 'none'; f.label = f.label.replace(/(\d+)d overdue/, '$1d ago'); }
        }
        return `<span class="ag-chip ${escQ(f.state)}" title="${escQ(formatEpochDays(d))}">${escHtml(f.label)}</span>`;
      }
    } else if (role === 'number') {
      const n = Number(s);
      if (Number.isFinite(n)) return escHtml(formatNumDisplay(n, node.colFmt?.[c]));   // #946: group thousands; ε: per-column money/measure/percent format (display only; cell text unchanged)
    }
  }
  return mtInline(node, raw);
}

function mtModelText(text) { return parseTable(stripTblfm(text)) || parseTable(starterTableText()); }

// ── variable base (rows project as document variables) ───────────────────────
// A base carrying node.varbase = { name?: string } projects each DATA row as dotted
// document variables: row "Orc" + column "HP" → `orc.hp` (with a base name "Monsters"
// → `monsters.orc.hp`). Column 0 projects under its own header too (`orc.name` = "Orc",
// the display string), so {Orc.Name} renders the name and {Orc.Name.s} pluralizes.
// The defs merge into the variable system at the base's document position (the two
// gather hooks in collectVars/collectNodeDecls), so nearest-above/last-wins positional
// semantics hold like any declaration site. Query bases never project (rows from a live
// search would make variables appear/disappear as the document changes).

// Pure: one addressable name segment from user cell/header text. Lowercase, runs of
// non-identifier chars collapse to single underscores, edge underscores stripped; must
// land on VAR_NAME_RE (so a digit-leading or empty segment returns null → skipped).
// "Hill Giant" → hill_giant · "HP (max)" → hp_max · "3rd Level" → null.
function varBaseName(seg) {
  const s = String(seg || '').trim().toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '');
  return VAR_NAME_RE.test(s) ? s : null;
}

// Pure over the node: project a variable base's rows into variable defs.
// Returns [{ name, expr, pick }]: `pick` undefined = a formula def (resolved through
// evalMath, so chains work); `pick` set = a frozen TEXT literal (returned verbatim by
// resolveVarDefs' pick channel, never rolled — a `2d6` cell is text in v1).
// Cell classification is deliberately NOT varDeclIsPick (which reads a single bare word
// as a formula/alias — wrong for data like Type=undead). The cell rule, spreadsheet-
// familiar and consistent with the app's own {= } sigil:
//   leading `=`  → formula (the rest of the cell; `= orc.ac - 1` chains),
//   bare number  → number (a formula def of the literal),
//   anything else → text, verbatim.
// Skips: the header row; the footer total row; a row whose col-0 doesn't sanitize; an
// empty cell; a computed `#ERR` cell; a cell carrying an [[type:key]] artifact token.
// Duplicate names: last wins (the variable system's universal rule).
// The "projecting variable base" predicate, extracted from its seven inline twins:
// an authored base opted into row projection. Query bases never project (rows from a
// live search would make variables appear/disappear as the document changes).
function isVarBase(node) {
  return !!(node && node.type === 'base' && node.varbase && !node.qbase);
}

function varBaseDefs(node) {
  if (!isVarBase(node)) return [];
  const m = mtModelText(node.text);            // never mtModel — no qbase recursion
  if (!m || !m.rows.length) return [];
  const prefix = varBaseName(node.varbase.name || '');
  const header = m.rows[0].map(h => varBaseName(h));
  const last = mtHasFooter(extractTblfm(node.text)) ? m.rows.length - 2 : m.rows.length - 1;
  const out = [];
  for (let r = 1; r <= last; r++) {
    const row = m.rows[r] || [];
    const rowName = varBaseName(row[0]);
    if (!rowName) continue;                    // unaddressable row → skipped whole
    for (let c = 0; c < row.length; c++) {     // c=0 included: col 0 under its own header
      const col = header[c];
      if (!col) continue;
      const cell = String(row[c] ?? '').trim();
      if (!cell || /^#ERR\b/.test(cell)) continue;
      const name = (prefix ? prefix + '.' : '') + rowName + '.' + col;
      // A cell that IS a single dice/grammar pill projects its FROZEN roll — the pill is the
      // store (its record holds the frozen total/result, re-rolls on click, rides _dice/_grammar
      // through OPML). A numeric roll flows through the pick channel and coerces to a number, so
      // {= Orc.HP + 5} and sum(base.col) read it. Any other token type, a token mixed with text,
      // or a stale token with no record → skipped, as before.
      const one = cell.match(/^\[\[(dice|grammar):([a-z0-9]+)\]\]$/i);
      if (one) {
        const t = one[1].toLowerCase();
        if (t === 'dice') {
          const rec = node.dice?.find(d => d.key === one[2]);
          if (rec && rec.total !== undefined) out.push({ name, expr: rec.expr, pick: String(rec.total), roll: true });
        } else {
          const rec = node.grammar?.find(g => g.key === one[2]);
          if (rec && rec.result !== undefined) out.push({ name, expr: rec.def || '', pick: String(rec.result), roll: true });
        }
        continue;
      }
      if (/\[\[[a-z]+:[a-z0-9]+\]\]/i.test(cell)) continue;   // other/mixed token cells never project
      if (cell[0] === '=') {
        const expr = cell.slice(1).trim();
        if (expr) out.push({ name, expr, pick: undefined });
      } else if (cell !== '' && Number.isFinite(Number(cell))) {
        out.push({ name, expr: cell, pick: undefined });
      } else {
        out.push({ name, expr: cell, pick: cell });
      }
    }
  }
  return out;
}
// Memo: the parse + classify pass must not run once per varMapAt call (collectVars
// rebuilds every markDirty). Ver-guarded per-node Map, the _posVarMapCache precedent —
// NOT a tenth collector (self-invalidating; see the resetDocCaches doc-comment).
let _varBaseDefsCacheVer = -1, _varBaseDefsCache = new Map(); // doc-cache: varBaseDefs (per-node; see DOC_CACHES)
regDocCache('varBaseDefs', {});
function varBaseDefsMemo(node) {
  if (_varBaseDefsCacheVer !== _varsVer) { _varBaseDefsCache = new Map(); _varBaseDefsCacheVer = _varsVer; }
  if (node.id != null && _varBaseDefsCache.has(node.id)) return _varBaseDefsCache.get(node.id);
  const defs = varBaseDefs(node);
  if (node.id != null) _varBaseDefsCache.set(node.id, defs);
  return defs;
}

// Pure: what WOULD this base project under a candidate name? The dialog's live preview
// (P4: the addressable names, each kind and resolved value, plus every warning) so nothing
// is silently unreachable or mysteriously renamed. `docVars` is the surrounding document's
// resolved map (values seeded through the pick channel so intra-base chains AND references
// to outside variables both resolve). Node-testable.
// Returns { names: [{ name, kind: 'formula'|'number'|'text', ok, val }], warnings: [string] }.
function varBasePreview(node, name, docVars = {}) {
  const trial = { id: node.id, type: 'base', text: node.text, qbase: node.qbase, dice: node.dice, grammar: node.grammar, varbase: { name } };
  const projected = varBaseDefs(trial);
  const warnings = [];
  const m = mtModelText(node.text);
  const header = (m?.rows[0] || []).map(h => varBaseName(h));
  // resolution context: the doc's resolved values as frozen picks, then the trial's defs on top
  const defs = Object.create(null), picks = Object.create(null), order = [];
  for (const k of Object.keys(docVars)) { defs[k] = String(docVars[k]); picks[k] = String(docVars[k]); order.push(k); }
  for (const d of projected) {
    if (!(d.name in defs)) order.push(d.name);
    defs[d.name] = d.expr;
    if (d.pick !== undefined) picks[d.name] = d.pick; else delete picks[d.name];
  }
  const { resolved } = resolveVarDefs(defs, picks, order);
  const seen = new Set();
  const names = projected.map(d => {
    const kind = d.roll ? 'roll' : d.pick !== undefined ? 'text' : (/^-?\d/.test(d.expr.trim()) && Number.isFinite(Number(d.expr)) ? 'number' : 'formula');
    const ok = d.name in resolved;
    if (seen.has(d.name)) warnings.push(`"${d.name}" appears more than once; the last row wins.`);
    seen.add(d.name);
    return { name: d.name, kind, ok, val: resolved[d.name] };
  });
  // rows whose name segment can't be used
  if (m) {
    const last = mtHasFooter(extractTblfm(node.text)) ? m.rows.length - 2 : m.rows.length - 1;
    for (let r = 1; r <= last; r++) {
      const raw = String((m.rows[r] || [])[0] ?? '').trim();
      if (raw && !varBaseName(raw)) warnings.push(`Row "${raw}" has no usable name, so it is skipped.`);
    }
    // columns whose header can't be used, or shadows a text modifier
    (m.rows[0] || []).forEach((h, c) => {
      const raw = String(h ?? '').trim();
      const col = header[c];
      if (raw && !col) warnings.push(`Column "${raw}" has no usable name, so it is skipped.`);
      else if (col && col in MODIFIERS) warnings.push(`Column "${raw}" matches the .${col} text modifier, so {Row.${col}} changes text instead of reading the cell. Read it in math ({= row.${col}}) or rename the column.`);
    });
  }
  for (const n of names) if (n.kind === 'formula' && !n.ok) warnings.push(`"${n.name}" can't compute yet (check the cells or variables it references).`);
  return { names, warnings };
}
// ── query base (QP-2 Phase A) ───────────────────────────────────────────────
// A base carrying node.qbase = { expr, cols:[{name, field}] } sources its rows from
// a live search instead of node.text. Read-only in v1 (bases-direction §4): the
// query + column projections are the config, the rows recompute from the document.
// The synthesized model is memoized per generation + config, so an unchanged query
// base does ZERO tree work on a plain re-render (base-views-vision §0.3 — this is
// what keeps the no-eager-reactive-query-layer property performance.md relies on).
const _qbaseCache = new Map(); // doc-cache: qbaseCache — nodeId -> {ver, cfg, model}; cleared on doc swap (see DOC_CACHES)
regDocCache('qbaseCache', { reset: () => _qbaseCache.clear() });
// Query-PILL row cache (#451 item 4): renderQueryPill runs a full-document queryRows on
// EVERY render of a node containing a [[query:]] token — re-searching the whole tree each
// frame. Results depend on (expr, hostId, whole-doc state); _varsVer tracks doc state, so
// key on `expr\0hostId` + a _varsVer guard, mirroring _qbaseCache. Cleared in resetDocCaches.
const _queryPillCache = new Map(); // doc-cache: queryPillCache — `expr\0hostId` -> {ver, result:{rows,total,truncated}} (see DOC_CACHES)
regDocCache('queryPillCache', { reset: () => _queryPillCache.clear() });
function queryRowsMemo(expr, hostId) {
  const k = (expr || '') + '\0' + (hostId || '');
  const hit = _queryPillCache.get(k);
  if (hit && hit.ver === _varsVer) return hit.result;
  const result = queryRows(expr, root, hostId);
  _queryPillCache.set(k, { ver: _varsVer, result });
  return result;
}
const QBASE_ROW_CAP = 100;
// SV-2: parse the query editor's sort field against the column list. Blank -> null
// (document order). Otherwise a column (its label or field, case-insensitive) plus an
// optional direction word: "Due desc", "cost", "Left asc". Unknown column -> undefined
// (invalid, the dialog preview explains). Pure.
function parseQBaseSort(text, cols) {
  const t = String(text || '').trim();
  if (!t) return null;
  const m = t.match(/^(.*?)(?:\s+(asc|desc))?$/i);
  const name = (m[1] || '').trim().toLowerCase();
  if (!name) return null;
  const list = qbaseColList(cols);
  const idx = list.findIndex(cd => (cd.name || cd.field).trim().toLowerCase() === name || cd.field.trim().toLowerCase() === name);
  if (idx < 0) return undefined;
  return { col: idx, dir: (m[2] || 'asc').toLowerCase() };
}
// table-view-proposal.md slice 2: a press on a query base's column header is a second door onto
// the SAME qbase.sort the editor's Sort rows field writes. It cycles ascending, descending, then
// document order (null); a press on another column starts that column at ascending. Pure.
function qbaseNextSort(sort, col) {
  if (!sort || sort.col !== col) return { col, dir: 'asc' };
  return sort.dir === 'desc' ? null : { col, dir: 'desc' };
}
// The header's aria-sort for column `col`: only the sorted column carries one (WAI-ARIA asks for
// aria-sort on one header at a time), so every other header returns null. Pure.
function qbaseAriaSort(sort, col) {
  if (!sort || sort.col !== col) return null;
  return sort.dir === 'desc' ? 'descending' : 'ascending';
}
function isQueryBase(node) { return node?.type === 'base' && !!node.qbase; }
// The strip's words for where a query base's rows come from: its search, or for a list's table view
// (scope 'siblings') the list it reads, so the door's base never shows an empty search box. Pure.
function qbaseSourceText(qbase, listTitle) {
  const expr = String(qbase?.expr || '').trim();
  if (qbase?.scope !== 'siblings') return expr;
  const where = String(listTitle || '').trim() || 'this list';
  return expr ? expr + ', in ' + where : 'Points in ' + where;
}
// The rendered-column list: entries with a usable field, exactly as queryTableRows
// projects them — the ONE filter every index-aligned consumer shares (roles, the
// role/edit paint, the write-through wiring). Pure.
function qbaseColList(cols) {
  return (cols || []).filter(c => c && typeof c.field === 'string' && c.field.trim());
}
// Phase C: a column WRITES THROUGH when it projects a plain property key — the exact
// complement of queryTableRows' special forms ('title' is a link, a '=' projection is
// computed per row; both stay read-only). Pure.
// Slice 4: a LIST-SCOPED base's rows are its list's points, so the title column renames them.
function qbaseFieldWritable(field, scope) {
  const f = String(field || '').trim();
  return !!f && (f === 'title' ? scope === 'siblings' : f[0] !== '=');
}
// Slice 4: a list-scoped base's rows can be added, moved and renamed; a search base has no list. Pure.
function qbaseListScoped(qbase) { return qbase?.scope === 'siblings'; }
// Why a list table's rows cannot move, or null. Reorder means document order, so a sorted table
// refuses and says how to get back to it. Pure.
function qbaseMoveBlock(qbase) {
  const s = qbase?.sort;
  if (!s || !Number.isInteger(s.col)) return null;
  const cd = qbaseColList(qbase.cols)[s.col];
  const name = cd ? (cd.name || cd.field).trim() : 'a column';
  return `This table is sorted by ${name}. Clear the sort in Edit query to move points.`;
}
// Where a moved row lands in its list: {from, to} indices into the list's children for moving `nid`
// to `targetNid`'s place, or null. A row steps past its neighbour IN THE TABLE, so a filtered table
// skips the points it does not show and the outline changes exactly as the grid does. Pure.
function listMoveIndices(kidIds, nid, targetNid) {
  const from = kidIds.indexOf(nid), to = kidIds.indexOf(targetNid);
  return from < 0 || to < 0 || from === to ? null : { from, to };
}
// Focus after a list table deletes `nid`: the next row as shown, else the previous, else null. Pure.
function qbaseRowAfterDelete(rowIds, nid) {
  const i = rowIds.indexOf(nid);
  return i < 0 ? null : rowIds[i + 1] ?? rowIds[i - 1] ?? null;
}
// The part of a point's text its Name cell renames: after the block prefix, checkbox and leading
// state word (head), up to the first pill token, #tag or line break (tail, kept verbatim). Pure.
function pointTitleParts(text, states) {
  const t = String(text ?? '');
  let head = textBlockPrefix(t);
  head += (t.slice(head.length).match(/^\s*(?:[-*+] )?\[[ xX/\-]\]\s*/) || [''])[0];
  const st = rowLeadState(t.slice(head.length), states);
  if (st) head += t.slice(head.length).match(/^\s*#[A-Z][A-Z0-9_-]*\s*/)[0];
  const body = t.slice(head.length);
  const m = /\[\[|(?<![a-zA-Z0-9\[])#[\w-]|\n/.exec(body);
  const cut = m ? m.index : body.length;
  return { head, title: body.slice(0, cut).trim(), tail: body.slice(cut) };
}
// The text with its title part replaced; pills, tags, the prefix and later lines stay as they were. Pure.
function retitleText(text, title, states) {
  const { head, tail } = pointTitleParts(text, states);
  const t = String(title ?? '').replace(/\s+/g, ' ').trim();
  return head + t + (t && tail && tail[0] !== '\n' ? ' ' : '') + tail;
}
function qbaseModel(node) {
  const cfg = JSON.stringify(node.qbase);
  const hit = _qbaseCache.get(node.id);
  if (hit && hit.ver === _varsVer && hit.cfg === cfg) return hit.model;
  // Phase B: the default cap keeps a broad query from painting thousands of rows; an
  // explicit, persisted opt-out (qbase.showAll, riding the _qbase JSON) lifts it — the
  // user's deliberate choice, priced honestly in guidance/performance.md §Bases.
  const cap = node.qbase.showAll ? Infinity : QBASE_ROW_CAP;
  const q = queryTableRows(node.qbase.expr, node.qbase.cols, root, node.id, cap, node.qbase.scope);
  let rows = [q.header, ...q.rows.map(r => r.cells)];
  let qids = [null, ...q.rows.map(r => r.id)];
  // SV-2: the configured sort orders the RENDERING (nothing hidden, no data moved) —
  // role-aware via the shared order core, formula columns included; applied once per
  // generation inside this memo, so a plain re-render does zero sort work.
  const srt = node.qbase.sort;
  if (srt && Number.isInteger(srt.col) && srt.col >= 0 && srt.col < rows[0].length) {
    const role = qbaseColRoles(node.qbase.cols)[srt.col];
    const order = mtSortOrder(rows, srt.col, srt.dir === 'desc' ? 'desc' : 'asc', role, allSequences(), rows.length - 1);
    rows = [rows[0], ...order.map(i => rows[i])];
    qids = [null, ...order.map(i => qids[i])];
  }
  const model = { aligns: q.header.map(() => null),
                  rows,
                  // row identity (Phase B): the matched node id per data row, header slot null —
                  // index-aligned with rows so the widget can stamp each <tr> with its source.
                  qids,
                  qmeta: { total: q.total, shown: q.rows.length, truncated: q.truncated } };
  _qbaseCache.set(node.id, { ver: _varsVer, cfg, model });
  return model;
}
function mtModel(node) { return node.qbase ? qbaseModel(node) : mtModelText(node.text); }
// Read-only twin of mtModel for PAINT paths (widget build, cell patch, focusin): they
// re-parse the SAME committed text several times per render pass. Self-invalidating
// per-node Map in the varMapAt/varBaseDefsMemo family (ver-guarded, per-node, NOT a
// collector — the collector-identity test does not cover it), with a text check on top
// so even a bump-free mutation can never serve a stale grid. The returned model is
// SHARED and must be treated as immutable — every path that mutates rows then
// mtCommit()s stays on mtModel() (a fresh parse, safe to mutate).
let _mtModelReadCacheVer = -1, _mtModelReadCache = new Map(); // doc-cache: mtModelRead (per-node; see DOC_CACHES)
regDocCache('mtModelRead', {});
let _mtEditSession = null;   // {id, model, text} — the cell input handler's last-commit parse (self-invalidating via the text key)
let _mtCellEditStart = null; // #1387: {id, text} — the base's text when the current cell edit began
function mtModelRead(node) {
  if (node.qbase) return qbaseModel(node);   // already generation+config memoized
  if (node.id == null) return mtModelText(node.text);
  if (_mtModelReadCacheVer !== _varsVer) { _mtModelReadCache = new Map(); _mtModelReadCacheVer = _varsVer; }
  const hit = _mtModelReadCache.get(node.id);
  if (hit && hit.text === node.text) return hit.model;
  const model = mtModelText(node.text);
  _mtModelReadCache.set(node.id, { text: node.text, model });
  return model;
}
// Serialize the grid back to node.text, preserving the trailing #+TBLFM: recipe (Org
// keeps formulas beside the table; cells hold the literal/computed values). Without
// this, any cell edit would drop the formula line.
function mtCommit(node, model) {
  const tblfm = extractTblfm(node.text);
  node.text = serializeTable(model) + (tblfm ? '\n#+TBLFM: ' + tblfm : '');
  markDirty();
}
// Re-run the table's formulas, baking computed display values into the target cells of
// node.text ('#ERR' on cycle/invalid). No-op (returns false) when there is no recipe.
function mtRecompute(node) {
  if (node.qbase) return false;   // a query base's model is computed, never written to text
  const tblfm = extractTblfm(node.text);
  if (!tblfm) return false;
  const model = mtModel(node);
  node.text = serializeTable({ aligns: model.aligns, rows: computeTable(model, tblfm, collectVars()) })
    + '\n#+TBLFM: ' + tblfm;
  markDirty();
  return true;
}
// Repaint every computed (non-focused) cell from the current model without rebuilding
// the widget — keeps DOM identity so cell-to-cell focus survives a recompute.
// The shared tail of BOTH base commit chokepoints — the cell focusout and exitEdit's
// markdown branch (extracted from their near-twin sequences): shed sidecar records
// whose token left the table, re-bump the generation (a cell promotion's brace
// classification reads collectVars, which may have cached varBaseDefsMemo from
// pre-promotion text — without a fresh bump a projecting base serves that stale
// projection until the next edit), then re-run the recipe. Returns true when sibling
// cells are due a repaint (a recipe recomputed, or a projecting variable base whose
// values feed in-base total pills).
function mtCommitEpilogue(node) {
  pruneArtifacts(node);
  markDirty();
  const recomputed = mtRecompute(node);
  // 'full' — a recipe recomputed, target cells changed; 'tokens' — a projecting varbase
  // whose values feed in-base pill cells only; false — nothing to repaint.
  return recomputed ? 'full' : (isVarBase(node) ? 'tokens' : false);
}

function mtPatchCells(node, exceptCell, onlyTokenCells = false) {
  const host = mtHost(node.id); if (!host) return;
  const m = mtModelRead(node);
  host.querySelectorAll('.mt-cell').forEach(cell => {
    if (cell === exceptCell) return;
    if (cell === document.activeElement && !cell.classList.contains('mt-computed')) return;
    const raw = m.rows[+cell.dataset.r]?.[+cell.dataset.c] || '';
    // Token scope (measured): on a projecting varbase with NO recipe, the only
    // sibling cells a value edit can change are the ones holding pill tokens (an in-base
    // {= sum(...)} total); a plain cell's paint depends on its own string alone. Patching
    // all N×C cells cost ~870ms at 5k rows — token cells only is O(pills).
    if (onlyTokenCells && !raw.includes('[[')) return;
    cell.innerHTML = mtCellHtml(node, raw, +cell.dataset.c, null, +cell.dataset.r);
  });
}

// Put focus back on the SAME control after a base rebuild (#1383). refreshTable replaces the whole
// widget, so every focused element inside it is destroyed, and focus would drop to <body>.
//
// Pure + Node-testable: takes a descriptor of what had focus, returns the selector that finds its twin
// in the rebuilt widget, or null when it has no stable identity (no restore). The
// arms are ordered so the row-link case stays first and unchanged. Every interpolated value is from a
// fixed set or a non-negative integer, so this can never assemble a selector out of arbitrary text;
// `nid` is the one caller-supplied value and arrives ALREADY ESCAPED, because CSS.escape is a DOM API
// and does not belong in a pure core.
const BASE_VIEW_KINDS = ['table', 'board', 'cards', 'calendar'];
const BASE_CHROME_CLASSES = ['mt-base-collapse', 'mt-base-rows', 'mt-base-more', 'mt-qbase-head'];   // #1705: the query strip's editor door
const BASE_CARD_CLASSES = ['bv-card', 'gv-card'];
function baseRefocusSelector(d) {
  if (!d) return null;
  const int = v => Number.isInteger(v) && v >= 0;
  // slice 4: a list table's cells (its Name cell has no link) come back to the same column of the same point
  if (d.nid) return int(d.qc) ? `tr[data-nid="${d.nid}"] .mt-cell[data-c="${d.qc}"]` : `tr[data-nid="${d.nid}"] .node-link`;
  if (BASE_VIEW_KINDS.includes(d.view)) return `.mt-view-btn[data-view="${d.view}"]`;
  if (BASE_CHROME_CLASSES.includes(d.chrome)) return `.${d.chrome}`;
  if (int(d.r) && int(d.c)) return `.mt-cell[data-r="${d.r}"][data-c="${d.c}"]`;
  if (int(d.r) && BASE_CARD_CLASSES.includes(d.card)) return `.${d.card}[data-r="${d.r}"]`;
  return null;
}
// The DOM half: read the descriptor off the element that has focus. Escapes `nid` here so the core
// above stays DOM-free. ANY element inside a stamped row counts.
function baseFocusDescriptor(el) {
  if (!el || !el.closest) return null;
  const row = el.closest('tr[data-nid]');
  if (row && row.dataset.nid) {
    const qc = !el.closest('.node-link') && el.closest('td.mt-cell[data-c]');
    return qc ? { nid: CSS.escape(row.dataset.nid), qc: +qc.dataset.c } : { nid: CSS.escape(row.dataset.nid) };
  }
  const vb = el.closest('.mt-view-btn');
  if (vb && vb.dataset.view) return { view: vb.dataset.view };
  for (const c of BASE_CHROME_CLASSES) if (el.closest('.' + c)) return { chrome: c };
  const cell = el.closest('.mt-cell[data-r][data-c]');
  if (cell) return { r: +cell.dataset.r, c: +cell.dataset.c };
  for (const c of BASE_CARD_CLASSES) {
    const card = el.closest('.' + c + '[data-r]');
    if (card) return { r: +card.dataset.r, card: c };
  }
  return null;
}

function refreshTable(node) {
  mtRecompute(node); // computed cells reflect the latest source values
  const host = mtHost(node.id);
  if (!host) { render(); return; }
  // Phase B row identity: if focus is inside this widget on a row stamped with its
  // source node id (a query base's link), restore it to the SAME source row after the
  // rebuild: result order may have shifted, so re-find by id, not by index. The same
  // holds for every control the widget stamps with a stable key (#1383).
  const sel = host.contains(document.activeElement)
    ? baseRefocusSelector(baseFocusDescriptor(document.activeElement)) : null;
  const fresh = buildTableWidget(node, isQueryBase(node));
  host.replaceWith(fresh); sayLongDecimalShown();
  if (sel) fresh.querySelector(sel)?.focus();
  scheduleReconcile();
}

// Repaint a node's display after an artifact record changed. Base nodes hold a
// widget, not renderContentHTML output, so they rebuild the grid instead.
function repaintNodeContent(node) {
  const el = document.querySelector(`.node-content[data-id="${node.id}"]`);
  if (!el || el.dataset.editing) return null;
  if (node.type === 'base') { refreshTable(node); return el; }
  el.innerHTML = renderContentHTML(node); applyPillTitlePolicy(el);
  return el;
}

// Display-mode pill click inside a base cell: pencil opens the editor, body
// re-rolls in place (same semantics as pills in regular node content).
function handleCellPill(node, pill, target) {
  const key = pill.dataset.key;
  if (pill.classList.contains('dice-roll') && !pill.classList.contains('dice-bad')) {
    if (target.closest('.dice-edit')) editDice(node, key); else rerollDice(node, key);
  } else if (pill.classList.contains('mk-roll') && !pill.classList.contains('mk-bad')) {
    if (target.closest('.mk-edit')) editMarkov(node, key); else rerollMarkov(node, key);
  } else if (pill.classList.contains('gr-roll') && !pill.classList.contains('gr-bad')) {
    if (target.closest('.gr-edit')) editGrammar(node, key); else rerollGrammar(node, key);
  } else if (pill.classList.contains('math-roll') && !pill.classList.contains('math-bad')) {
    if (target.closest('.math-explain')) openPillAudit(node, key); else editMath(node, key);   // #1321: magnifier → breakdown
  } else if (pill.classList.contains('est-pill') && !pill.classList.contains('est-bad')) {
    if (target.closest('.est-edit')) editEst(node, key); else rerollEst(node, key);
  } else if (pill.classList.contains('var-pill') && !pill.classList.contains('var-bad')) {
    const vRec = node.vars?.find(x => x.key === key);
    if (vRec?.kind === 'pick' && !target.closest('.var-edit')) rerollPickVar(node, key);
    else if (vRec?.kind === 'dist' && !target.closest('.var-edit')) rerollDistVar(node, key);   // #952
    else editVar(node, key);
  }
}

// ── column aggregate helpers (pure, testable) ─────────────────────────────
// Build (or patch) the TBLFM formula for one column's footer aggregate. fn ∈
// 'sum'|'avg'|'count'|'min'|'max'|'none'. Replaces any existing @>$col1= for
// that column; preserves all other parts; returns the full updated string.
// ── single-assignment TBLFM editing (UXP-3 Part B) ───────────────────────────
// Both operate on the canonical lhs string ('$3' column · '@2$3' field), exact
// match after trim — the forms parseTblfm accepts are already canonical (no
// spaces, no negatives in targets), so string equality is the identity.
function tblfmGetAssign(tblfm, lhs) {
  for (const part of (tblfm || '').split('::')) {
    const s = part.trim();
    const eq = s.indexOf('=');
    if (eq < 0) continue;
    if (s.slice(0, eq).trim() === lhs) return s.slice(eq + 1).trim();
  }
  return null;
}
// Set/replace the assignment for lhs; an empty expr removes it. Returns the new
// TBLFM string ('' when no assignments remain). Other assignments are preserved
// in order; a replaced lhs keeps formulas' relative position stable by being
// re-appended at the end (matching mtBuildAggFormula's remove-then-push shape).
function tblfmSetAssign(tblfm, lhs, expr) {
  const parts = (tblfm || '').split('::').map(s => s.trim()).filter(s => {
    if (!s) return false;
    const eq = s.indexOf('=');
    return eq < 0 || s.slice(0, eq).trim() !== lhs;
  });
  if ((expr || '').trim()) parts.push(lhs + '=' + expr.trim());
  return parts.join(' :: ');
}

function mtBuildAggFormula(tblfm, col1, fn) {
  const FN_MAP = { sum:'vsum', avg:'vmean', count:'vcount', min:'vmin', max:'vmax' };
  const parts = (tblfm || '').split('::').map(s => s.trim()).filter(s => {
    if (!s) return false;
    const m = s.match(/^@>\$(\d+)=/);
    return !(m && +m[1] === col1);
  });
  if (fn !== 'none' && FN_MAP[fn])
    parts.push('@>$' + col1 + '=' + FN_MAP[fn] + '(@2$' + col1 + '..@-1$' + col1 + ')');
  return parts.join(' :: ');
}
// True when the TBLFM contains at least one @>$N= footer-row formula.
function mtHasFooter(tblfm) {
  return (tblfm || '').split('::').some(s => /^@>\$[\d<>]+=/.test(s.trim()));
}
// Return the current aggregate kind ('sum'|'avg'|'count'|'min'|'max'|'none')
// for a 1-based column, or 'none' if no formula targets it.
function mtColAggKind(tblfm, col1) {
  const REV = { vsum:'sum', vmean:'avg', vcount:'count', vmin:'min', vmax:'max' };
  for (const part of (tblfm || '').split('::')) {
    const m = part.trim().match(new RegExp('^@>\\$' + col1 + '=(vsum|vmean|vcount|vmin|vmax)\\b'));
    if (m) return REV[m[1]] || 'none';
  }
  return 'none';
}
// Display label for an aggregate kind — what the Calculate footer shows beside the
// value instead of a generic Σ (vsum→"Sum", vmean→"Average", …). Pure; '' for none.
function aggKindLabel(kind) {
  return { sum:'Sum', avg:'Average', count:'Count', min:'Min', max:'Max' }[kind] || '';
}

// Pure (#1584): the text a base holds once colIdx (0-based) totals with `fn`. Adds/removes the
// footer row as needed and rewrites the #+TBLFM line; node is only read. mtApplyAggregate is its
// DOM door (undo, recompute, repaint, focus, the sentence), so the test of this is the test of
// what Calculate writes.
function mtAggregateText(node, colIdx, fn) {
  const col1 = colIdx + 1;
  const tblfm = extractTblfm(node.text);
  const newTblfm = mtBuildAggFormula(tblfm, col1, fn);
  const model = mtModel(node);
  if (!mtHasFooter(tblfm) && mtHasFooter(newTblfm)) {
    model.rows.push(Array(model.aligns.length).fill(''));
  } else if (mtHasFooter(tblfm) && !mtHasFooter(newTblfm) && model.rows.length > 2) {
    model.rows.pop();
  } else if (fn === 'none' && mtHasFooter(tblfm) && mtHasFooter(newTblfm)) {
    // Footer row stays (other columns still have aggregates) — blank the cleared
    // column's total cell so no stale computed value lingers as a literal.
    model.rows[model.rows.length - 1][colIdx] = '';
  }
  return serializeTable(model) + (newTblfm ? '\n#+TBLFM: ' + newTblfm : '');
}
// Apply an aggregate function to colIdx (0-based); calls mtRecompute + refreshTable to show
// computed values.
function mtApplyAggregate(node, colIdx, fn) {
  pushUndo();   // #1387: a base reshape is one undo step
  const label = mtColLabel(mtModel(node), colIdx);   // the header row, which a total never moves
  node.text = mtAggregateText(node, colIdx, fn);
  markDirty();
  mtRecompute(node);
  refreshTable(node);
  mtFocusCell(node, 0, colIdx);   // #1400: stay on the column you totalled
  flashHint(baseStructMessage('col-agg', { label, n: colIdx + 1,
    agg: fn === 'none' ? '' : fn[0].toUpperCase() + fn.slice(1) }));
}

// Set (or clear, when expr is empty) one TBLFM assignment and recompute (UXP-3
// Part B apply path). lhs is the canonical Org target ('$3' column, '@2$3' cell).
// Footer-row management stays with Calculate — this path never adds/removes rows.
function mtSetFormula(node, lhs, expr) {
  pushUndo();   // #1387: a base reshape is one undo step
  const tblfm = extractTblfm(node.text);
  const newTblfm = tblfmSetAssign(tblfm, lhs, expr);
  const model = mtModel(node);
  node.text = serializeTable(model) + (newTblfm ? '\n#+TBLFM: ' + newTblfm : '');
  markDirty();
  mtRecompute(node);
  refreshTable(node);
  flashHint((expr || '').trim() ? `Formula set: ${lhs} = ${expr.trim()}` : `Formula cleared (${lhs})`);
}

// The formula dialog (UXP-3 Part B): authors one column/cell formula with the
// reference picker as chips — each column by NAME inserts its `$N`, plus the
// relative forms — and a live computed preview of the target cell. The raw
// `#+TBLFM:` line (markdown edit) stays the power path. disp = {r, c} model
// coordinates of the cell whose computed value the preview shows.
function openFormulaDialog(node, lhs, kindLabel, disp) {
  const cur = tblfmGetAssign(extractTblfm(node.text), lhs);
  const model = mtModel(node);
  const colChips = model.rows[0].map((nm, i) => ({
    label: (nm || '').trim() ? `${(nm || '').trim()} $${i + 1}` : `$${i + 1}`,
    insert: `$${i + 1}`,
  }));
  const col1 = disp.c + 1;
  openInsertDialog({
    icon: { fa: 'fa-solid fa-calculator', fb: '=' },
    guideId: 'math',   // #466
    title: `${kindLabel} formula for ${lhs}`,
    submitLabel: cur != null ? 'Save' : 'Set formula',
    fields: [{
      key: 'expr',
      label: 'Expression',
      placeholder: 'e.g. $1*$2, vsum(@2$' + col1 + '..@-1$' + col1 + '), $2+tax',
      value: cur || '',
      chips: [...colChips,
        { label: 'cell above @-1', insert: `@-1$${col1}` },
        { label: 'row № @#', insert: '@#' },
      ],
      hint: 'A column or row formula for this table. References like $N and @R$C are in the concept guide. Leave empty to clear the formula.',
      preview: src => {
        src = (src || '').trim();
        if (!src) return cur != null ? '<span class="io-preview-bad">Empty. Saving clears this formula</span>' : '';
        const probe = tblfmSetAssign(extractTblfm(node.text), lhs, src);
        const rows = computeTable(model, probe, collectVars());
        const val = rows[disp.r] ? rows[disp.r][disp.c] : '';
        const bad = /^#ERR/.test(val);
        return `<span class="${bad ? 'io-preview-bad' : ''}">${escHtml(lhs)} = ${escHtml(val)}</span>`;
      },
    }],
    onSubmit: v => mtSetFormula(node, lhs, v.expr),
  });
}

// ── column model ops (reuse the same model logic the header gestures used; now
// exposed as explicit, keyboard-reachable panel actions) ───────────────────
// The alignment a base cell ACTUALLY gets (#1475). The model has THREE states, not two: an explicit
// left/center/right, or unset -- and unset is not "left", because a column shown as Number renders
// right, and so does a column that simply holds numbers. ONE home, so the menu can only ever name what
// the grid is doing, and the header, the cells and the total can only ever agree.
function effectiveAlign(align, role, numeric = false) {
  return (align === 'left' || align === 'center' || align === 'right') ? align
       : role === 'number' || (!role && numeric) ? 'right' : 'left';
}
// True when every filled data cell of column `c` reads as a number. Pure.
function colIsNumeric(rows, c, last) {
  let seen = false;
  for (let r = 1; r <= last; r++) {
    const s = String(rows[r]?.[c] ?? '').trim();
    if (!s) continue;
    if (readNumber(s) === null) return false;
    seen = true;
  }
  return seen;
}

function mtSetAlign(node, colIdx, align) {
  const m = mtModel(node);
  pushUndo();   // #1387: a base reshape is one undo step
  m.aligns[colIdx] = align;            // 'left' is stored explicitly (:--- round-trips)
  mtCommit(node, m); refreshTable(node);
  mtFocusCell(node, 0, colIdx);   // #1400: stay on the column you formatted (it did not move)
  flashHint(baseStructMessage('col-align', { label: mtColLabel(m, colIdx), n: colIdx + 1, align }));
}
// What a structural base op says when it lands (#1400). Pure, so the sentences are pinned as data.
// The undo promise is honest: every one of these ops pushes undo (#1387).
function baseStructMessage(op, opts = {}) {
  const of = opts.label ? `\u201c${opts.label}\u201d` : `column ${opts.n}`;   // left of "Owner" / left of column 3
  const subj = opts.label ? `\u201c${opts.label}\u201d` : String(opts.n);      // Column "Owner"  / Column 3
  const held = opts.values ? `, with ${opts.values} value${opts.values === 1 ? '' : 's'}` : '';
  switch (op) {
    case 'col-insert': return `Column inserted to the ${opts.side} of ${of}. Undo removes it.`;
    case 'col-move':   return `Column ${subj} moved ${opts.dir < 0 ? 'left' : 'right'}. Undo restores the order.`;
    case 'col-delete': return `Column ${subj} deleted${held}. Undo restores it.`;
    case 'row-insert': return `Row inserted ${opts.side} row ${opts.n}. Undo removes it.`;
    case 'row-move':   return `Row ${opts.n} moved ${opts.dir < 0 ? 'up' : 'down'}. Undo restores the order.`;
    case 'row-delete': return `Row ${opts.n} deleted${held}. Undo restores it.`;
    // The formatting half of the same menu (#1415). The undo promise is per-op: align and totals
    // claim it, width does not.
    case 'col-align': return opts.align
      ? `Column ${subj} aligned ${opts.align}. Undo restores it.`
      : `Column ${subj} aligned automatically. Undo restores it.`;   // #1475
    case 'col-width': return `Column ${subj} ${opts.width == null ? 'fits its content' : 'set to ' + opts.width}.`;
    case 'col-agg':   return opts.agg
      ? `Column ${subj} totals with ${opts.agg}. Undo restores it.`
      : `Column ${subj} stops totalling. Undo restores it.`;
  }
  return '';
}

// #1415: the width presets, ONE home. The Column menu builds its rows from this and the message
// names the preset from it, so a new preset cannot appear in the menu under a name the flash does
// not know. A width that matches no preset (a drag, a keyboard step) reports its pixels.
const COL_W_PRESETS = [['Narrow', 96], ['Medium', 160], ['Wide', 260]];
function colWidthLabel(w) {
  if (w == null) return null;                       // 'fits its content' is the caller's phrasing
  const hit = COL_W_PRESETS.find(([, px]) => px === w);
  return hit ? hit[0] : w + 'px';
}

// #1400: the header name a message should use for a column, or '' when it has none.
function mtColLabel(model, colIdx) { return String(model.rows?.[0]?.[colIdx] ?? '').trim(); }
// How many non-empty DATA cells a column or row carries -- said out loud before a delete, so a
// destructive edit reports its size instead of happening in silence.
function mtColValueCount(model, colIdx, lastRow) {
  let k = 0;
  for (let r = 1; r <= lastRow; r++) if (String(model.rows[r]?.[colIdx] ?? '').trim()) k++;
  return k;
}
function mtRowValueCount(model, rowIdx) {
  return (model.rows[rowIdx] || []).filter(v => String(v ?? '').trim()).length;
}

function mtInsertCol(node, colIdx, side) {
  const m = mtModel(node);
  const at = side === 'left' ? colIdx : colIdx + 1;
  pushUndo();   // #1387: a base reshape is one undo step
  m.aligns.splice(at, 0, null);
  m.rows.forEach(r => r.splice(at, 0, ''));
  if (node.colW) node.colW.splice(at, 0, null); // keep widths aligned to columns
  if (node.colRole) node.colRole.splice(at, 0, null); // roles stay aligned too (FR-1)
  if (node.colFmt) node.colFmt.splice(at, 0, null); // number formats stay aligned too (ε)
  remapNodeColumns(node, { kind: 'insert', at }); // view.groupBy/dateBy + #+TBLFM refs follow the shift
  mtCommit(node, m); refreshTable(node);
  // #1400: land on the NEW column's name cell, so the next keystroke names it, and say what happened.
  mtFocusCell(node, 0, at);
  flashHint(baseStructMessage('col-insert', { side, label: mtColLabel(m, side === 'left' ? at + 1 : at - 1), n: colIdx + 1 }));
}
// Set/clear a column's display role (FR-1). Lazily sized like colW; an all-null
// array drops back to undefined so untouched bases serialize clean.
// LEAN FLOOR phase 3: the column-role cycle order — the same set + order as the "Show as" menu
// (Plain → Status → Date → Number → Plain). null is Plain. Pure, Node-testable. `dir` +1 forward,
// -1 back; wraps. Used by the keyboard role-cycle so a column can be marked Status/Date (which gates
// Board / Calendar entry) without the column menu.
const COL_ROLE_CYCLE = [null, 'status', 'date', 'number'];
function cycleColRole(current, dir = 1) {
  const i = COL_ROLE_CYCLE.indexOf(current || null);
  const at = i < 0 ? 0 : i;
  return COL_ROLE_CYCLE[(at + dir + COL_ROLE_CYCLE.length) % COL_ROLE_CYCLE.length];
}

// Pure (#1584): write one column's role into node.colRole, and nothing else. mtSetColRole is
// its DOM door (dirty, repaint, the sentence).
function mtWriteColRole(node, colIdx, role) {
  const nc = mtModel(node).aligns.length;
  // #922: the first explicit set SEEDS the array from the current inference, so promoting one
  // column to explicit mode doesn't drop the other columns' auto-detected roles (nothing shifts
  // visually on first touch). Once node.colRole exists, mtColRoles returns it verbatim (explicit
  // mode); an inferred base has node.colRole absent.
  const arr = node.colRole || inferredColRoles(node).slice();
  while (arr.length < nc) arr.push(null);
  arr[colIdx] = role;
  node.colRole = arr.every(x => x == null) ? undefined : arr;
}
function mtSetColRole(node, colIdx, role) {
  mtWriteColRole(node, colIdx, role);
  markDirty(); refreshTable(node);
  // P4 on BOTH doors, for every role: the confirmation lives here, not on the keyboard door (#1401).
  // When the column is marked Status but holds values no sequence declares, say THAT instead, or
  // Board opens with every card in one "No state" lane and no explanation.
  const rows = mtModelRead(node).rows || [];
  const w = role === 'status'
    ? statusColWarning(String(rows[0]?.[colIdx] ?? '').trim() || 'This column',
        rows.slice(1).map(r => (r || [])[colIdx]), knownStates(), allSequences(), { marked: true })
    : null;
  flashHint(w ? w.msg : 'Column shown as: ' + (role ? role[0].toUpperCase() + role.slice(1) : 'Plain text'));
}

function mtMoveCol(node, colIdx, dir, focusRow = 0) {
  const m = mtModel(node);
  const to = colIdx + dir;
  if (to < 0 || to >= m.aligns.length) return;
  pushUndo();   // #1387: a base reshape is one undo step
  mtMoveItem(m.aligns, colIdx, to);
  m.rows.forEach(r => mtMoveItem(r, colIdx, to));
  if (node.colW) mtMoveItem(node.colW, colIdx, to);
  if (node.colRole) mtMoveItem(node.colRole, colIdx, to);
  if (node.colFmt) mtMoveItem(node.colFmt, colIdx, to); // number formats follow the move (ε)
  remapNodeColumns(node, { kind: 'move', from: colIdx, to }); // view + #+TBLFM refs follow the move
  mtCommit(node, m); refreshTable(node);
  // #1400: follow the column you moved rather than staying on its old index, where a different
  // column now sits. Focus that lands by index looks stable and points at the wrong data.
  mtFocusCell(node, focusRow, to);
  flashHint(baseStructMessage('col-move', { dir, label: mtColLabel(m, to), n: to + 1 }));
}
function mtDeleteCol(node, colIdx) {
  const m = mtModel(node);
  if (m.aligns.length <= 1) return;
  // #1400: read the name and the size BEFORE the splice removes them.
  const msg = baseStructMessage('col-delete', { label: mtColLabel(m, colIdx), n: colIdx + 1,
    values: mtColValueCount(m, colIdx, mtLastDataRow(node, m)) });
  pushUndo();   // #1387: a base reshape is one undo step
  m.aligns.splice(colIdx, 1);
  m.rows.forEach(r => r.splice(colIdx, 1));
  if (node.colW) node.colW.splice(colIdx, 1);
  if (node.colRole) { node.colRole.splice(colIdx, 1); if (node.colRole.every(x => x == null)) node.colRole = undefined; }
  if (node.colFmt) { node.colFmt.splice(colIdx, 1); if (node.colFmt.every(x => x == null)) node.colFmt = undefined; } // number formats follow delete (ε)
  remapNodeColumns(node, { kind: 'delete', at: colIdx }); // drop view/#+TBLFM refs to the removed column
  mtCommit(node, m); mtClearSelection(); refreshTable(node);
  mtFocusCell(node, 0, Math.min(colIdx, m.aligns.length - 1));   // #1400: the surviving neighbour
  flashHint(msg);
}
// Set (or clear, with w=null) a column's pinned width and re-render the grid.
function mtSetColWidth(node, colIdx, w) {
  const cw = (w == null) ? null : clampColW(w);
  if (!node.colW) { if (cw == null) return; node.colW = []; }
  // A width is a document reshape, so it records an undo of its own (#1420), AFTER the refusal
  // guard above like every #1387 site: a no-op must not consume an undo slot. A drag commits once
  // on mouse-up, so it is one entry per completed drag; the Alt+,/. step is one per keystroke.
  pushUndo();
  node.colW[colIdx] = cw;
  if (node.colW.every(x => x == null)) node.colW = undefined; // all auto → drop it
  markDirty(); refreshTable(node);
  // NO landing and NO sentence here (#1415): one of this op's five callers is the mouse resize
  // DRAG, and a landing on mouse-up would yank the caret out of the cell being edited (the caret
  // invariant). The three DELIBERATE doors (menu, Alt+,/., double-click auto-fit) land and speak
  // for themselves; a drag stays quiet.
}
// Set (or clear, with f=null) a column's number format (ε). A parseNumFmt record
// {decimals?,prefix?,suffix?} formats a Number column's cells (and its footer total)
// as money/measure/percent — the same format the {= } math pill offers. Lazily sized
// like colW/colRole; an all-null array drops back to undefined so untouched bases
// serialize clean. Display-only: the cell TEXT is never rewritten (the §3a text-is-truth
// law), so a non-number cell falls through to its plain render untouched.
// Pure (#1584): the write alone. False when there was nothing to change (clearing a format that
// was never set), so the door below can skip the repaint, as it always did.
function mtWriteColFmt(node, colIdx, f) {
  if (node.qbase) {   // #1707: a query column keeps its format on itself, so it rides the _qbase JSON
    const cd = qbaseColList(node.qbase.cols)[colIdx];
    if (!cd || (f == null && cd.fmt == null)) return false;
    if (f) cd.fmt = f; else delete cd.fmt;
    return true;
  }
  if (!node.colFmt) { if (f == null) return false; node.colFmt = []; }
  node.colFmt[colIdx] = f || null;
  if (node.colFmt.every(x => x == null)) node.colFmt = undefined; // all default → drop it
  return true;
}
function mtSetColFmt(node, colIdx, f) {
  if (!mtWriteColFmt(node, colIdx, f)) return;
  markDirty(); refreshTable(node);
}
// Live width during a drag: paint every cell in the column without a rebuild
// (commit to node.colW + refresh happens on mouseup).
function mtApplyColWidthLive(host, c, w) {
  // width lives on the table cells (data <td>s + the header <th>) — not the name-pill
  // span (which is a `.mt-cell` for nav but doesn't bear the column width).
  host.querySelectorAll(`td[data-c="${c}"], th[data-c="${c}"]`).forEach(cell => {
    cell.style.boxSizing = 'border-box';
    cell.style.width = cell.style.minWidth = cell.style.maxWidth = w + 'px';
  });
}

// ── row model ops (mirror the column ops; surfaced in the Row menu) ──────────
// All are footer-aware: the Calculate footer (when present) is the data-only last row,
// so data rows never move into / past it, inserts land above it, and it's never deleted.
function mtLastDataRow(node, m) {
  return mtHasFooter(extractTblfm(node.text)) ? m.rows.length - 2 : m.rows.length - 1;
}
function mtMoveRow(node, rowIdx, dir, focusCol = 0) {
  const m = mtModel(node);
  const to = rowIdx + dir;
  if (to < 1 || to > mtLastDataRow(node, m)) return; // row 0 is the header; the footer stays pinned last
  pushUndo();   // #1387: a base reshape is one undo step
  mtMoveItem(m.rows, rowIdx, to);
  mtCommit(node, m); mtClearSelection(); refreshTable(node);
  mtFocusCell(node, to, focusCol);   // #1400: follow the row you moved
  flashHint(baseStructMessage('row-move', { dir, n: to }));
}
function mtInsertRow(node, rowIdx, side, focusCol = 0) {
  const m = mtModel(node);
  // clamp 'below' so a new row never lands after the footer (rowIdx is always a data row)
  const at = side === 'above' ? rowIdx : Math.min(rowIdx + 1, mtLastDataRow(node, m) + 1);
  pushUndo();   // #1387: a base reshape is one undo step
  m.rows.splice(at, 0, Array(m.aligns.length).fill(''));
  mtCommit(node, m); refreshTable(node);
  mtFocusCell(node, at, focusCol);   // #1400: the new row's own cell, ready to type
  flashHint(baseStructMessage('row-insert', { side, n: rowIdx }));
}
function mtDeleteRow(node, rowIdx, focusCol = 0) {
  const m = mtModel(node);
  const minRows = mtHasFooter(extractTblfm(node.text)) ? 3 : 2; // keep header + ≥1 data (+ footer)
  if (m.rows.length <= minRows || rowIdx < 1) return;
  pushUndo();   // #1387: a base reshape is one undo step
  const msg = baseStructMessage('row-delete', { n: rowIdx, values: mtRowValueCount(m, rowIdx) });   // before the splice (#1400)
  m.rows.splice(rowIdx, 1);
  mtCommit(node, m); mtClearSelection(); refreshTable(node);
  mtFocusCell(node, Math.min(rowIdx, mtLastDataRow(node, m)), focusCol);   // #1400: the surviving neighbour
  flashHint(msg);
}

let mtPanelReturn = null, mtPanelReturnSel = null;
function hideColPanel() {
  const p = document.getElementById('mt-colpanel');
  if (p) p.classList.remove('on');
  const ret = mtPanelReturn, sel = mtPanelReturnSel;
  mtPanelReturn = null; mtPanelReturnSel = null;
  // #1383: a menu item runs `onApply(); hideColPanel()`, and an apply that rebuilds the base (the
  // rows cap, a column op) DETACHES the opener in between, so re-find the twin by the same key
  // refreshTable restores with.
  // #1400: an apply that DELIBERATELY relocated focus (a structural op landing on the column it just
  // moved, or on the survivor of a delete) must not have it yanked back to a stale opener. The
  // restore below only has a target on the KEYBOARD path: on the mouse path nothing in the base
  // held focus when the menu opened.
  const ae = document.activeElement;
  if (ae && ae !== document.body && ae.closest && ae.closest('.md-table-host')) return;
  const live = ret && ret.isConnected ? ret : (sel ? document.querySelector(sel) : null);
  if (live) try { live.focus(); } catch (_) {}
}
// One-shot dismissal guard (#811). Menus opened from a MOUSEDOWN-activated control
// (a bullet-menu row via mkCmdItem, the chrome Rows button, a Column-options list
// row) get the SAME gesture's trailing click delivered AFTER the panel is open —
// and it lands outside the panel, so the document-level outside-click closed the
// menu in the same breath it opened (the header/row-handle openers never hit this:
// they open on CLICK and stop propagation). The opener arms the guard; the next
// click inside the window is that tail and is swallowed once. An unconsumed guard
// (keyboard activation has no click tail) expires harmlessly.
let _mtPanelOpenGuard = 0;
function mtGuardPanelDismiss() { _mtPanelOpenGuard = Date.now() + 350; }

// Shared builders for the column/row dropdown menus (§7.1 menu pattern: role=menu/
// menuitem, arrow/Enter/Esc nav, reduced-motion). Both reuse the one #mt-colpanel
// element (only one menu is open at a time).
function mtMenuBuilder(panel) {
  const addSection = (label, sep) => {
    const s = document.createElement('div');
    s.className = 'mt-col-section' + (sep ? ' mt-col-sep' : '');
    s.textContent = label;
    panel.appendChild(s);
  };
  const addItem = (label, { active = false, disabled = false, danger = false, title = '', onApply } = {}) => {
    const item = document.createElement('div');
    item.className = 'mt-col-item' + (active ? ' on' : '') + (disabled ? ' mt-col-disabled' : '') + (danger ? ' mt-col-danger' : '');
    item.setAttribute('role', 'menuitem');
    item.setAttribute('tabindex', '-1');
    if (disabled) item.setAttribute('aria-disabled', 'true');
    // #1469: an optional DESCRIPTION, never the name — the visible label is still the accessible
    // name (P3-1 forbids `title` alone). For the two items whose meaning depends on the data
    // ("Ascending" of what?), this is what says which reading is about to be applied.
    if (title) { item.title = title; item.setAttribute('aria-description', title); }
    // Escape at the sink: `label` reaches here unescaped from attacker-controlled sidecar
    // data (showCardMenu passes raw seq.states keywords from a malicious _seq). This is the
    // twin of renderCmd's cmd-info sink, which already escapes the same source; every caller
    // passes a plain string, so escaping here is idempotent and the correct single escape point.
    item.innerHTML = '<span class="mt-col-item-label">' + escHtml(label) + '</span>' +
                     '<span class="mt-col-item-check" aria-hidden="true">✓</span>';
    if (!disabled) item.addEventListener('mousedown', e => { e.preventDefault(); onApply(); hideColPanel(); });
    panel.appendChild(item);
  };
  return { addSection, addItem };
}
function mtOpenMenu(panel, anchorEl) {
  mtPanelReturn = document.activeElement;
  // #1383: remember WHAT it was, not only WHICH node, so a rebuild between open and close is survivable.
  mtPanelReturnSel = baseRefocusSelector(baseFocusDescriptor(mtPanelReturn));
  const rect = anchorEl.getBoundingClientRect();
  panel.style.maxHeight = '';   // reset a previous open's clamp so the CSS 72vh default applies first
  panel.style.left = rect.left + 'px';
  panel.style.top  = (rect.bottom + 2) + 'px';
  panel.classList.add('on');
  requestAnimationFrame(() => {
    const pr = panel.getBoundingClientRect();
    if (pr.right  > window.innerWidth  - 8) panel.style.left = (window.innerWidth  - pr.width  - 8) + 'px';
    if (pr.bottom > usableBottom()) {
      // The panel overflows below. Flip to whichever side has more room and CLAMP it on-screen,
      // handing the overflow to the panel's own scrollbar. Without the top clamp a tall menu from a
      // mid-screen anchor renders its head at negative y, out of reach (#415).
      const spaceAbove = rect.top - 10;                              // 8px viewport margin + 2px gap
      const spaceBelow = usableBottom() - rect.bottom - 2;   // UXP-236: the bar's strip is not room
      if (spaceAbove > spaceBelow) {
        const h = Math.min(pr.height, spaceAbove);
        panel.style.maxHeight = h + 'px';
        panel.style.top = (rect.top - h - 2) + 'px';                 // bottom edge stays at the anchor
      } else {
        panel.style.maxHeight = spaceBelow + 'px';                   // stay below, clamped to the room
      }
    }
    (panel.querySelector('.mt-col-item.on:not(.mt-col-disabled)') || panel.querySelector('.mt-col-item:not(.mt-col-disabled)'))?.focus();
  });
}

// The consolidated Row menu: Insert · Move · Delete — the lean replacement for the
// per-row drag/delete gutter. Opened by clicking the row's hover handle (drag still
// reorders); Alt+↑/↓ on a focused cell is the keyboard twin for Move.
function showRowPanel(node, rowIdx, anchorEl) {
  const panel = document.getElementById('mt-colpanel');
  panel.innerHTML = '';
  const model = mtModel(node);
  const lastDataRow = mtLastDataRow(node, model);
  const minRows = mtHasFooter(extractTblfm(node.text)) ? 3 : 2;
  const { addSection, addItem } = mtMenuBuilder(panel);

  addSection('Insert row');
  addItem('Insert above', { onApply: () => mtInsertRow(node, rowIdx, 'above') });
  addItem('Insert below', { onApply: () => mtInsertRow(node, rowIdx, 'below') });

  addSection('Move row', true);
  addItem('Move up',   { disabled: rowIdx <= 1,           onApply: () => mtMoveRow(node, rowIdx, -1) });
  addItem('Move down', { disabled: rowIdx >= lastDataRow, onApply: () => mtMoveRow(node, rowIdx,  1) });

  addSection('Delete', true);
  addItem('Delete row', { danger: true, disabled: model.rows.length <= minRows, onApply: () => mtDeleteRow(node, rowIdx) });

  mtOpenMenu(panel, anchorEl);
}

// The consolidated Column panel: Calculate · Alignment · Width · Insert · Move · Delete.
// One panel, growing by section. Every column op lives here so the header stays clean
// and nothing is drag/double-click-only.
function showColPanel(node, colIdx, anchorEl, rowIdx = null) {
  const panel = document.getElementById('mt-colpanel');
  panel.innerHTML = '';
  const col1 = colIdx + 1;
  const model = mtModel(node);
  const ncols = model.aligns.length;
  const tblfm = extractTblfm(node.text);
  const curAgg = mtColAggKind(tblfm, col1);
  const curAlign = model.aligns[colIdx] || null;   // #1475: unset is its own state, not 'left'
  const { addSection, addItem } = mtMenuBuilder(panel);

  // Row-section eligibility, also used by the Formula section (cell formulas
  // target data rows only — Calculate owns the footer, headers hold names).
  const lastDataRow = mtLastDataRow(node, model);
  const rowOps = rowIdx != null && rowIdx >= 1 && rowIdx <= lastDataRow;

  // Cell pills: a focused cell shows its RAW token, so the rendered
  // pill's click target does not exist while navigating by keyboard — surface the same
  // re-roll/edit/freeze actions here, in the cell's own context menu (Shift+F10), with
  // the same labels as the bullet menu's Pills section (P1).
  const cellRaw = rowOps ? String(model.rows[rowIdx]?.[colIdx] ?? '') : '';
  const pillRows = cellRaw.includes('[[') ? collectPillActions(node, cellRaw) : [];
  if (pillRows.length) {
    addSection('Cell pills');
    for (const pr of pillRows) addItem(pr.label, { onApply: pr.fn });
  }

  addSection('Calculate', pillRows.length > 0);
  [['sum','Sum'],['avg','Average'],['count','Count'],['min','Min'],['max','Max'],['none','None']]
    .forEach(([fn, label]) => addItem(label, { active: fn === curAgg, onApply: () => mtApplyAggregate(node, colIdx, fn) }));

  // Formula (UXP-3 Part B): the dialog front door for arbitrary #+TBLFM
  // assignments. Opened a frame late so hideColPanel's focus-restore runs first —
  // the dialog then captures the CELL as its return-focus target, not the
  // about-to-vanish menu item.
  addSection('Formula', true);
  const colLhs = '$' + col1;
  addItem('Column formula…', { active: tblfmGetAssign(tblfm, colLhs) != null,
    onApply: () => requestAnimationFrame(() => openFormulaDialog(node, colLhs, 'Column', { r: 1, c: colIdx })) });
  if (rowOps) {
    const cellLhs = '@' + (rowIdx + 1) + '$' + col1;
    addItem('Cell formula…', { active: tblfmGetAssign(tblfm, cellLhs) != null,
      onApply: () => requestAnimationFrame(() => openFormulaDialog(node, cellLhs, 'Cell', { r: rowIdx, c: colIdx })) });
  }

  // FR-1 per-role editors, the keyboard doors: a Status cell lists its sequence's
  // states to set directly; a Date cell opens the calendar (focused into the grid).
  // The popover itself is the pointer path; these menu rows are its Shift+F10 twin.
  const cellRole = (mtColRoles(node) || [])[colIdx];
  if (rowOps && cellRole === 'status') {
    const mr = mtModelRead(node);
    const { seq } = boardLanes(mr, colIdx, allSequences(), mtLastDataRow(node, mr));
    const curVal = String(mr.rows[rowIdx]?.[colIdx] || '').trim().toUpperCase();
    addSection('Set to', true);
    seq.states.forEach(kw => addItem(kw, { active: kw === curVal, onApply: () => mtSetCellValue(node, rowIdx, colIdx, kw) }));
    addItem('Clear', { active: curVal === '', onApply: () => mtSetCellValue(node, rowIdx, colIdx, '') });
  }
  if (rowOps && cellRole === 'date') {
    addSection('Date', true);
    addItem('Pick a date (calendar)…', { onApply: () => requestAnimationFrame(() => {
      // the panel's close restored focus to the cell; re-open its popover and enter the grid
      // `.mt-cell[data-r][data-c]`, not `td[...]`: a card's field is a div (#955).
      const cellEl = mtHost(node.id)?.querySelector(`.mt-cell[data-r="${rowIdx}"][data-c="${colIdx}"]`);
      if (!cellEl) return;
      cellEl.focus();
      showCellEditorPop(node, cellEl);
      _cellPopEl?._focusGrid?.();
    }) });
  }

  addSection('Show as', true);
  const curRole = (mtColRoles(node) || [])[colIdx] || null;   // #922: reflect the EFFECTIVE role (inferred or hand-set)
  [[null, 'Plain text'], ['status', 'Status'], ['date', 'Date'], ['number', 'Number']]
    .forEach(([role, label]) => addItem(label, { active: curRole === role, onApply: () => mtSetColRole(node, colIdx, role) }));
  // ε: a Number column can format as money/measure/percent (the {= } pill's format, per column).
  // Shown under Number since that role is what makes the format render. Opened a frame late like
  // Column formula… so hideColPanel's focus-restore runs first and the dialog captures the cell.
  if (curRole === 'number')
    addItem('Number format…', { active: node.colFmt?.[colIdx] != null,
      onApply: () => requestAnimationFrame(() => openColFmtDialog(node, colIdx)) });

  // SV-1: the one-shot sort (a data operation — writes the order, undoable). Role-aware:
  // the Show as section above it decides how this column compares.
  // #1469: name the READING, before the pick and after it. "Ascending" alone says nothing about
  // whether 100 lands above or below 3, so the section says how this column is being read and each
  // item says what it will do with it. Same record the confirmation flash reuses, so they cannot
  // drift apart.
  const sortCopy = sortReadingCopy(sortReading(model.rows, colIdx, curRole, lastDataRow));
  addSection(`Sort rows (${sortCopy.as})`, true);
  addItem('Ascending',  { title: capFirst(sortCopy.asc),  onApply: () => mtSortBase(node, colIdx, 'asc') });
  addItem('Descending', { title: capFirst(sortCopy.desc), onApply: () => mtSortBase(node, colIdx, 'desc') });

  addSection('Alignment', true);
  // #1475: the unset state is selectable and says what it resolves to, so the tick can never sit on
  // a row the cells disagree with, and there is a route back after you pick an explicit alignment.
  // Same shape as the Width section below, which has always offered its own auto state first.
  addItem(`Automatic (${effectiveAlign(null, curRole, colIsNumeric(model.rows, colIdx, lastDataRow))})`,
    { active: curAlign == null, onApply: () => mtSetAlign(node, colIdx, null) });
  [['left','Left'],['center','Center'],['right','Right']]
    .forEach(([al, label]) => addItem(label, { active: al === curAlign, onApply: () => mtSetAlign(node, colIdx, al) }));

  addSection('Width', true);
  const curW = node.colW && node.colW[colIdx];
  // #1415: the deliberate doors land + say it; mtSetColWidth itself stays quiet because a mouse
  // resize drag also calls it. COL_W_PRESETS is the one home for the preset names.
  const setW = (w) => { mtSetColWidth(node, colIdx, w); mtFocusCell(node, 0, colIdx);
    flashHint(baseStructMessage('col-width', { label: mtColLabel(model, colIdx), n: colIdx + 1, width: colWidthLabel(w) })); };
  addItem('Fit to content', { active: curW == null, onApply: () => setW(null) });
  COL_W_PRESETS.forEach(([label, w]) => addItem(label, { active: curW === w, onApply: () => setW(w) }));

  addSection('Insert column', true);
  addItem('Insert left',  { onApply: () => mtInsertCol(node, colIdx, 'left') });
  addItem('Insert right', { onApply: () => mtInsertCol(node, colIdx, 'right') });

  addSection('Move column', true);
  addItem('Move left',  { disabled: colIdx === 0,         onApply: () => mtMoveCol(node, colIdx, -1) });
  addItem('Move right', { disabled: colIdx === ncols - 1, onApply: () => mtMoveCol(node, colIdx,  1) });

  // Row sections — added when opened from a data cell (the Shift+F10 keyboard door),
  // so the cell's context menu covers its row too; the row handle's click menu
  // (showRowPanel) stays the pointer path. Header (r=0) and footer rows get none.
  if (rowOps) {
    const minRows = mtHasFooter(tblfm) ? 3 : 2;
    addSection('Insert row', true);
    addItem('Insert above', { onApply: () => mtInsertRow(node, rowIdx, 'above', colIdx) });
    addItem('Insert below', { onApply: () => mtInsertRow(node, rowIdx, 'below', colIdx) });
    addSection('Move row', true);
    addItem('Move up',   { disabled: rowIdx <= 1,           onApply: () => mtMoveRow(node, rowIdx, -1, colIdx) });
    addItem('Move down', { disabled: rowIdx >= lastDataRow, onApply: () => mtMoveRow(node, rowIdx,  1, colIdx) });
    addSection('Delete', true);
    addItem('Delete column', { danger: true, disabled: ncols <= 1, onApply: () => mtDeleteCol(node, colIdx) });
    addItem('Delete row',    { danger: true, disabled: model.rows.length <= minRows, onApply: () => mtDeleteRow(node, rowIdx, colIdx) });   // #1400: land in the column this menu was opened from
  } else {
    addSection('Delete', true);
    addItem('Delete column', { danger: true, disabled: ncols <= 1, onApply: () => mtDeleteCol(node, colIdx) });
  }

  mtOpenMenu(panel, anchorEl);
}

// Touch door to the Column menu (#811): PRESS AND HOLD a column header. The mouse
// path (click the header around the name pill) has no finger-sized target — the
// pill fills the header, so a tap lands in name edit. Mirrors the bullet's
// attachBulletTouchGestures: a 450ms hold opens the menu, movement past slop
// hands the gesture back to the native pan/scroll, and a fired hold swallows its
// own tap tail (touchend preventDefault) so the name pill under the finger never
// enters edit and the trailing click can't dismiss the just-opened panel. No
// touch-action change: a stationary hold needs none, and the grid's pan must stay
// native (see the base touch-action note in the hover:none CSS). A focused pill
// (name edit in progress) keeps its native selection behavior. Attached only on
// touch devices (IS_TOUCH), only on editable grids (read-only bases render
// .mt-headcell, never .mt-colhead, so the selector cannot match there).
function attachBaseHeaderTouchMenu(host, node) {
  let timer = null, sx = 0, sy = 0, fired = false;
  const cancel = () => { if (timer) { clearTimeout(timer); timer = null; } };
  host.addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse') return;   // a real mouse has the click zone + hover cues
    const colhead = e.target.closest('.mt-colhead');
    if (!colhead || e.target.closest('.mt-col-resize')) return;
    const pill = e.target.closest('.mt-name-pill');
    if (pill && pill === document.activeElement) return;   // mid name-edit: native selection wins
    sx = e.clientX; sy = e.clientY; fired = false;
    cancel();
    timer = setTimeout(() => {
      timer = null; fired = true;
      if (navigator.vibrate) try { navigator.vibrate(8); } catch (_) {}
      showColPanel(node, +colhead.dataset.c, colhead);
    }, 450);
  });
  host.addEventListener('pointermove', e => {
    if (timer && Math.hypot(e.clientX - sx, e.clientY - sy) > 10) cancel();   // a pan/scroll, not a hold
  });
  host.addEventListener('pointerup', cancel);
  host.addEventListener('pointercancel', () => { cancel(); fired = false; });
  // A fired hold must swallow its own tap tail: without this the synthesized click
  // focuses the contenteditable name pill (name edit) under the open menu, and the
  // document-level outside-click handler closes the panel the hold just opened.
  host.addEventListener('touchend', e => {
    if (!fired) return;
    fired = false;
    if (e.cancelable) e.preventDefault();
  }, { passive: false });
  // Chromium fires contextmenu at its own long-press threshold; the Column menu is
  // already open by then — suppress the competing native callout for the fired hold.
  host.addEventListener('contextmenu', e => { if (fired) e.preventDefault(); });
}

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

// ── base view system (BV-1) ─────────────────────────────────────────────────
// node.view = { kind: 'board', groupBy: colIdx } (absent = table view;
// _view OPML). The switcher lives in the reserved .mt-base-views strip,
// the zone bases-direction §5 held for exactly this. Text-only buttons (no new
// icons; a glyph missing from the FA subset paints blank).
function mtViewSwitcherHtml(node) {
  const kind = node.view?.kind || 'table';
  // UXP-169: Board needs a Status column, Calendar a Date column (mtSetView flashHints the catch).
  // Dim + aria-disabled the button until an eligible column exists, so the control stops advertising
  // a view it will punt. The click still works (it fires the explaining flashHint). On an authored
  // base a role is a hint the user can override, not a schema (vision §3) — but #922 auto-detects
  // Status/Date columns from the data so the views light up without a manual trip; on a query base
  // roles are inferred from the projection (B4); its Column menu (#1707) has no Show as.
  const roles = mtColRoles(node) || [];
  const ready = { board: roles.includes('status'), calendar: roles.includes('date') };
  const btn = (k, label) => {
    const dimmed = (k === 'board' || k === 'calendar') && !ready[k];
    // #1114: the tooltip names its own door, like the flash on click: the dimmed button is the
    // thing a user reads FIRST, and often the only thing they read.
    const need = viewNeedHint(k, node.qbase);
    return `<button type="button" class="mt-view-btn${kind === k ? ' on' : ''}${dimmed ? ' mt-view-btn-dim' : ''}"`
      + ` data-view="${k}" aria-pressed="${kind === k}"${dimmed ? ` aria-disabled="true" title="${need}"` : ''}>${label}</button>`;
  };
  return `<div class="mt-base-views" role="group" aria-label="Base view">${btn('table', 'Table')}${btn('board', 'Board')}${btn('cards', 'Cards')}${btn('calendar', 'Calendar')}</div>`;
}

// #1707: what a dimmed Board/Calendar button needs, naming a door this base HAS. A query base's
// roles come from its projection, so its door is Edit query, never the authored Show as menu; and
// it can never offer a Status column (a point's state lives in its text, not a property). Pure.
function viewNeedHint(kind, qbase) {
  if (!qbase) return kind === 'board' ? 'Mark a column as Status to use Board (Column menu, Show as)'
                                      : 'Mark a column as Date to use Calendar (Column menu, Show as)';
  if (kind === 'board') return 'Board needs a Status column, and a query base shows properties, not states. Use Table or Cards here.';
  return `Show a date column like due to use Calendar (Edit query, ${qbaseListScoped(qbase) ? 'Show as columns' : 'Columns'})`;
}

// Wire the view-switcher buttons (mousedown + preventDefault per the caret invariant, Enter/Space
// for keyboard). Extracted so the initial chrome build AND the #939 in-place refresh share it.
function wireViewButtons(host, node) {
  host.querySelectorAll('.mt-view-btn').forEach(b => {
    b.addEventListener('mousedown', e => { e.preventDefault(); e.stopPropagation(); mtSetView(node, b.dataset.view); });
    b.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); mtSetView(node, b.dataset.view); }
    });
  });
}

// #939: repaint the view-switcher strip IN PLACE so Board/Calendar enable/disable follows the
// auto-inferred column roles (#922) after a cell edit. The cell focusout runs mtPatchCells (cell
// innerHTML only) and never rebuilds the chrome, so without this the switcher's dimmed state goes
// stale.
// Authored, inference-mode bases only (`!node.colRole`): an explicit role can't change on a cell
// edit, and a query base's switcher is projection-driven (rebuilt via refreshTable). The strip is
// separate from the cells, so replacing it never disturbs cell focus during cell-to-cell nav.
function mtRefreshViewSwitcher(node) {
  if (node.qbase || node.colRole) return;
  const host = mtHost(node.id); if (!host) return;
  const strip = host.querySelector('.mt-base-views'); if (!strip) return;
  const tmp = document.createElement('div'); tmp.innerHTML = mtViewSwitcherHtml(node);
  const fresh = tmp.firstElementChild; if (!fresh) return;
  strip.replaceWith(fresh);
  wireViewButtons(host, node);
}

// The unknown-values diagnostic for a Status column, shared by BOTH doors (#1401): Board's refusal
// (boardBlockReason, which says WHICH half is missing, #1114) and marking the column by hand.
// A column NAME is inert (the role inference reads data rows only).
// `seqs` is the DECLARED sequences (allSequences()); with it the message can name the vocabulary the
// author already has instead of inventing an example they must translate (#1148).
// `marked` picks the tail: telling someone who has just marked the column to "mark the column" is
// an instruction they believe they have already followed (#1114).
// Returns null when every value IS a state: it is a predicate as well as a message. Pure; no DOM.
function statusColWarning(headerName, cells, states, seqs = [], { marked = false } = {}) {
  const vals = [...new Set((cells || []).map(v => String(v ?? '').trim()).filter(Boolean))];
  const known = new Set([...(states || [])].map(normStateKey));
  const unknown = vals.filter(v => !known.has(normStateKey(v)));
  if (!unknown.length) return null;
  // #1148: THE SEQUENCE IS THE VOCABULARY. One unknown value collapses the whole column to no
  // role, so the chip picker that would show the vocabulary never appears.
  //
  // So name the sequence the author is evidently using: the declared one covering the most of the known
  // values (a measure, not a guess; ties fall to the first declared). Only then does the generic
  // "declare one" example make sense, and only when nothing is declared at all.
  //
  // This OFFERS and never constrains, which is what keeps it inside the base-views-vision §0.5
  // fence: that defers a role which "offers its known values AND constrains the editor", needing
  // "a knownStates-style collected cache". No editor is constrained, nothing is rejected, and no
  // cache is invented -- knownStates and collectSequences already exist and already feed the
  // inference. Freeform still wins: every value keeps landing, exactly as it does today.
  const declared = (seqs || []).filter(s => s && s.key !== 'default' && (s.states || []).length);
  const best = declared
    .map(s => ({ s, hits: vals.filter(v => (s.states || []).some(st => normStateKey(st) === normStateKey(v))).length }))
    .sort((a, b) => b.hits - a.hits)[0];
  const how = best && best.s
    ? `${best.s.name} offers ${best.s.states.join(', ')}. Use one of those, or add ${unknown.length === 1 ? 'it' : 'them'} to that sequence.`
    : marked
      ? `Declare them once, like {seq Flow: TODO IN_PROGRESS | DONE}, and Board groups by them.`
      : `Declare them once, like {seq Flow: TODO IN_PROGRESS | DONE}, then mark the column (Column menu, Show as).`;
  return { reason: 'unknown-values', samples: unknown.slice(0, 3), seqNamed: best ? best.s.name : null,
    msg: `\u201c${headerName}\u201d holds values that are not states yet: ${unknown.slice(0, 3).map(v => `\u201c${v}\u201d`).join(', ')}. ${how}` };
}

function boardBlockReason(headerRow, statusIdx, cells, states, seqs = []) {
  if (statusIdx >= 0) return null;
  const named = (headerRow || []).findIndex(h => /^(status|state)$/i.test(String(h ?? '').trim()));
  if (named >= 0) {
    // Named and filled, but every value is outside every sequence. Name
    // the values and the in-fence fix - declaring a sequence makes them first-class, and the
    // matcher folds case and spacing, so `in progress` answers to IN_PROGRESS.
    const w = statusColWarning(headerRow[named], cells, states, seqs);
    if (w) return w;
    return { reason: 'named-not-marked',
      msg: `“${headerRow[named]}” is not marked as a Status column yet. Column menu, Show as, Status - or Alt+R on a cell.` };
  }
  return { reason: 'none',
    msg: 'Mark a column as Status first (Column menu, Show as); its states become the lanes.' };
}

function mtSetView(node, kind) {
  if (kind === 'board') {
    const gi = (mtColRoles(node) || []).findIndex(r => r === 'status');
    if (gi < 0 && node.qbase) { flashHint(viewNeedHint('board', node.qbase)); return; }
    if (gi < 0) {
      // #1114: say which half is missing rather than repeating an instruction the user believes
      // they followed. The reason is decided by a pure core so it can be pinned per situation.
      const m = mtModelRead(node), rows = m.rows || [], hdr = rows[0] || [];
      const nm = hdr.findIndex(h => /^(status|state)$/i.test(String(h ?? '').trim()));
      const cells = nm >= 0 ? rows.slice(1).map(r => (r || [])[nm]) : [];
      // #1148: pass the declared sequences too, so the refusal names the vocabulary this document
      // already has rather than a generic example the reader has to translate.
      flashHint(boardBlockReason(hdr, gi, cells, knownStates(), allSequences()).msg);
      return;
    }
    node.view = { kind: 'board', groupBy: gi };
  } else if (kind === 'cards') {
    node.view = { kind: 'cards' };
  } else if (kind === 'calendar') {
    const di = (mtColRoles(node) || []).findIndex(r => r === 'date');
    if (di < 0) { flashHint(node.qbase ? viewNeedHint('calendar', node.qbase) : 'Mark a column as Date first (Column menu, Show as); its dates place the rows on the calendar.'); return; }
    node.view = { kind: 'calendar', dateBy: di };
  } else node.view = undefined;   // absent = table, so untouched bases serialize clean
  markDirty();
  // #1383: land on the button for the view just chosen. A switch legitimately destroys whatever was
  // focused (a cell has no twin in a board), so the generic restore in refreshTable cannot help here
  // and the control the user just acted on is the right place to be. Same move the collapse chevron
  // already makes for the same reason, three lines of chrome away.
  //
  // Gated on focus having been INSIDE this base: the pointer path is mousedown+preventDefault, which
  // deliberately leaves the caret wherever it was, and pulling it into the strip would break the caret
  // invariant for someone who clicked a view button while editing a point elsewhere.
  //
  // This is also the P4 half, with no new string: the fresh button carries aria-pressed="true", so
  // focus landing on it is what tells a screen reader the switch happened.
  const inside = mtHost(node.id)?.contains(document.activeElement);
  refreshTable(node);
  if (inside) mtHost(node.id)?.querySelector(`.mt-view-btn[data-view="${kind}"]`)?.focus();
}

// The strip(s) above a base's grid or board: the query strip (query bases) and the
// view switcher. Shared by both widgets so the chrome is identical across views.
function mtBaseChromeHtml(node, model, readOnly) {
  let h = '';
  if (node.qbase) {
    // Query base (QP-2 Phase A): the strip is the read-only grid's one affordance.
    // It names the query, shows the live count, and opens the edit dialog (mousedown
    // + preventDefault per the caret invariant, plus Enter/Space for keyboard).
    const qm = model.qmeta || { total: 0, shown: 0, truncated: false };
    const count = qm.truncated ? `${qm.shown} of ${qm.total}` : String(qm.total);
    // Phase B: when the default cap bites (or has been lifted), a real sibling button
    // toggles it — a sibling, not a child, because the head is itself role=button (the
    // editor door) and interactive-inside-interactive is an a11y fault.
    const capBtn = qm.truncated
      ? `<button type="button" class="mt-qbase-cap" aria-label="Show all ${escQ(String(qm.total))} matching points (currently capped at ${QBASE_ROW_CAP})">Show all ${escHtml(String(qm.total))}</button>`
      : (node.qbase.showAll && qm.total > QBASE_ROW_CAP
        ? `<button type="button" class="mt-qbase-cap" aria-label="Cap the list at ${QBASE_ROW_CAP} rows (currently showing all ${escQ(String(qm.total))})">Cap at ${QBASE_ROW_CAP}</button>`
        : '');
    const list = node.qbase.scope === 'siblings' ? parentOf(node.id) : null;
    const src = qbaseCaption(node);
    h += `<div class="mt-qbase-strip"><div class="mt-qbase-head" role="button" tabindex="0"`
      + ` aria-label="${list ? 'Table view' : 'Query base'}: ${escQ(src)}. ${escQ(count)} matching point${qm.total === 1 ? '' : 's'}. Press Enter to edit the query and columns."`
      + ` title="Edit query and columns">`
      + `<span class="mt-qbase-ico"><i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i></span>`
      + `<span class="mt-qbase-expr">${escHtml(src)}</span>`
      + (qm.total === 0 ? `<span class="mt-qbase-empty">no matches</span>` : '')
      + (node.qbase.sort && qbaseColList(node.qbase.cols)[node.qbase.sort.col]
        ? `<span class="mt-qbase-sort">by ${escHtml((qbaseColList(node.qbase.cols)[node.qbase.sort.col].name || qbaseColList(node.qbase.cols)[node.qbase.sort.col].field).trim())} ${node.qbase.sort.dir === 'desc' ? '↓' : '↑'}</span>`
        : '')
      + `<span class="mt-qbase-count">${escHtml(count)}</span></div>${capBtn}</div>`;
  }
  // Left controls (outline view only, not when this base is the zoomed item): a collapse
  // chevron and a rows-cap control. A collapsed base renders just this strip; a capped one
  // shows the cap. Both are session/persisted view state, never touch node.text.
  const zoomed = focusedId === node.id;
  let left = '';
  if (!zoomed) {
    const collapsed = !!node.collapsed;
    left += `<button type="button" class="mt-base-collapse" data-act="collapse" aria-expanded="${!collapsed}"`
      + ` aria-label="${collapsed ? 'Expand this base' : 'Collapse this base'}" title="${collapsed ? 'Expand' : 'Collapse'}">`
      + `<span class="col-chevron mt-base-chev${collapsed ? '' : ' mt-base-chev-open'}" aria-hidden="true">▶</span></button>`;
    if (!collapsed) {
      const capLabel = (Number.isFinite(node.baseRows) && node.baseRows > 0) ? `Rows: ${node.baseRows}` : 'Rows: all';
      left += `<button type="button" class="mt-base-rows" data-act="rows"`
        + ` aria-label="Set how many rows to show in the document (currently ${escQ(capLabel.slice(6))})" title="Rows shown in the document">${escHtml(capLabel)}</button>`;
    }
  }
  // Variable-base cue (bases-direction §7b): a small `$` badge whenever rows project as
  // variables. A real button (opens the naming dialog), always visible (never hover-gated,
  // so touch sees it), zoomed or not.
  if (isVarBase(node)) {
    const ns = node.varbase.name ? `under "${node.varbase.name}"` : 'like Orc.HP';
    left += `<button type="button" class="mt-varbase-badge"`
      + ` aria-label="Rows declare variables ${escQ(ns)}. Press Enter to edit the base name."`
      + ` title="Rows declare variables ${escQ(ns)}. Click to edit">`
      + `<i class="fa-solid fa-dollar-sign" aria-hidden="true"></i>${node.varbase.name ? ' ' + escHtml(node.varbase.name) : ''}</button>`;
  }
  const showSwitcher = (!readOnly || node.qbase) && !(node.collapsed && !zoomed);
  if (left || showSwitcher)
    h += `<div class="mt-baseheader"><div class="mt-base-left">${left}</div>${showSwitcher ? mtViewSwitcherHtml(node) : ''}</div>`;
  return h;
}

// #1469: which reading a Sort will apply to one column — the user's role when they set one,
// otherwise inferred from the data the way Calculate reads it. inferColRolesFromModel refuses
// to infer `number` on purpose (an id or year column must not silently reformat), and that
// refusal is right for DISPLAY and wrong for COMPARISON: a plain numbers column must not sort
// 10, 100, 3, 99 as text. This decides comparison only; no cell changes how it renders. ONE home,
// because the menu names the reading before you pick it and the confirmation names it after.
function sortReading(rows, col, role, lastDataRow) {
  if (role === 'number' || role === 'date' || role === 'status') return role;
  return colIsNumeric(rows, col, lastDataRow) ? 'number' : 'text';
}
// What that reading is CALLED, in the user's words. `as` names it in the menu section; `asc`/
// `desc` say what each item will do, mid-sentence so the confirmation can reuse them verbatim
// (the menu capitalizes the first letter, which leaves "A to Z" alone).
const SORT_READING_COPY = {
  number: { as: 'as numbers',  asc: 'smallest number first', desc: 'largest number first' },
  date:   { as: 'as dates',    asc: 'oldest date first',     desc: 'newest date first' },
  status: { as: 'by workflow', asc: 'in workflow order',     desc: 'in reverse workflow order' },
  text:   { as: 'as text',     asc: 'A to Z',                desc: 'Z to A' },
};
function sortReadingCopy(reading) { return SORT_READING_COPY[reading] || SORT_READING_COPY.text; }
function capFirst(s) { const t = String(s || ''); return t.charAt(0).toUpperCase() + t.slice(1); }

// SV-1: sort a base's data rows by one column, role-aware — numeric compare for a
// number column, epoch-day for a date, the OWNING SEQUENCE's declared state order for
// a status (the boardLanes vocabulary: a sort by the user's own workflow), locale
// strings otherwise. Blanks and non-conforming values sink to the bottom in BOTH
// directions (missing data is not a small value); ties keep document order (stable).
// Pure: returns a NEW rows array (header + sorted data + pinned tail), never mutates.
// The order core, shared by SV-1 (authored one-shot sort) and SV-2 (query-base config
// sort): returns the DATA-row indices (1..lastDataRow) in sorted order, so callers with
// parallel arrays (a query base's rows + qids) reorder everything consistently.
function mtSortOrder(rows, col, dir, role, seqs, lastDataRow) {
  let seqOrder = null;
  if (role === 'status') {
    const { seq } = boardLanes({ aligns: [], rows }, col, seqs, lastDataRow);
    seqOrder = new Map(); seq.states.forEach((kw, i) => seqOrder.set(kw.toUpperCase(), i));
  }
  const numericCol = !role && sortReading(rows, col, role, lastDataRow) === 'number';   // #1469
  const keyOf = raw => {
    const v = String(raw ?? '').trim();
    if (!v) return null;
    // #1733: a `number` role and an inferred numeric column key cells with the one reader Calculate
    // totals with, so "$5" sorts as 5 and 1:30 as 1.5 hours (#1706). The display keeps the text.
    if (role === 'number' || numericCol) return readNumber(v);
    if (role === 'date') return parseDueDate(v);
    if (role === 'status') { const i = seqOrder.get(v.toUpperCase()); return i === undefined ? null : i; }
    return v.toLowerCase();
  };
  const mul = dir === 'desc' ? -1 : 1;
  const dec = [];
  for (let i = 1; i <= lastDataRow; i++) dec.push({ i, k: keyOf(rows[i]?.[col]) });
  dec.sort((a, b) => {
    if (a.k === null && b.k === null) return a.i - b.i;
    if (a.k === null) return 1;
    if (b.k === null) return -1;
    const c = (typeof a.k === 'number' && typeof b.k === 'number') ? a.k - b.k : String(a.k).localeCompare(String(b.k));
    return c !== 0 ? mul * c : a.i - b.i;
  });
  return dec.map(d => d.i);
}
function mtSortRows(rows, col, dir, role, seqs, lastDataRow) {
  const order = mtSortOrder(rows, col, dir, role, seqs, lastDataRow);
  return [...rows.slice(0, 1), ...order.map(i => rows[i]), ...rows.slice(lastDataRow + 1)];
}
// The one-shot sort door (saved-views-proposal SV-1): a DATA operation — the new order
// is committed to the text (text stays truth, nothing persisted, idempotent), one undo
// restores. Header and Calculate footer stay pinned; a query base never sorts here (its
// rows are a rendering — SV-2 orders those in qbase config).
function mtSortBase(node, colIdx, dir) {
  if (node.qbase) return;
  const m = mtModel(node);
  const lastDataRow = mtLastDataRow(node, m);
  pushUndo();
  m.rows = mtSortRows(m.rows, colIdx, dir, (mtColRoles(node) || [])[colIdx] || null, allSequences(), lastDataRow);
  mtCommit(node, m);
  mtCommitEpilogue(node);   // recompute the recipe over the new order; projections re-bump
  refreshTable(node);
  const colName = String(m.rows[0]?.[colIdx] || 'column ' + (colIdx + 1)).trim() || 'column ' + (colIdx + 1);
  mtFocusCell(node, 0, colIdx);   // #1400: keep focus on the sorted column
  // #1469: name the reading that was actually applied, not just the direction: the menu promises
  // a reading and this confirms it.
  const sc = sortReadingCopy(sortReading(m.rows, colIdx, (mtColRoles(node) || [])[colIdx] || null, lastDataRow));
  flashHint(`Sorted rows by ${colName}, ${dir === 'desc' ? sc.desc : sc.asc}. Undo restores the old order.`);
}

// QP-2 Phase C: write-through cells. A query base's plain-property cells edit the SOURCE
// point's property — resolved id -> node -> field, never node.text (a point owns its own
// text; title and '=' columns stay read-only). The §0.4 footguns are answered head-on:
// never silent (every commit flashes what changed on which point, including when the edit
// makes the row leave the query), and undo-local (one snapshot per commit, so a single
// Ctrl/Cmd+Z restores the foreign point). Commit on blur; Enter/Shift+Enter and
// Tab/Shift+Tab navigate exactly like authored cells (P1).
function mtWireQBaseEdit(host, node) {
  if (!node.qbase) return;
  const SEL = 'td.mt-qcell';
  host.addEventListener('focusin', e => {
    const cell = e.target.closest(SEL); if (!cell) return;
    if (qbaseColList(node.qbase.cols)[+cell.dataset.c]?.field.trim() === 'title') {
      // slice 4: the Name cell edits the title part only; the text it started from is the stale check
      const src = nodeById(cell.closest('tr[data-nid]')?.dataset.nid);
      cell.dataset.srcText = src ? src.text : '';
      cell.textContent = src ? pointTitleParts(src.text, knownStates(root)).title : '';
      cell.dataset.enterVal = cell.textContent;
      return;
    }
    // show the raw value for editing (the display may be a role chip)
    const _qRawTok = mtModelRead(node).rows[+cell.dataset.r]?.[+cell.dataset.c] ?? '';
    cell.dataset.tokenVal = _qRawTok;                       // #1467
    cell.textContent = unfoldTokensIn(_qRawTok, node);      // #1467: show the source, not the token
    cell.dataset.enterVal = cell.textContent;
    showCellEditorPop(node, cell);   // FR-1: inferred Date columns get the calendar too
  });
  host.addEventListener('keydown', e => {
    const cell = e.target.closest(SEL); if (!cell) return;
    // FR-1 keyboard door: the cell context menu is authored-only (its column ops write
    // node.text), so a query date cell enters its calendar grid on the same menu key.
    if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
      if ((mtColRoles(node) || [])[+cell.dataset.c] === 'date') {
        e.preventDefault();
        showCellEditorPop(node, cell);
        _cellPopEl?._focusGrid?.();
        return;
      }
    }
    if (e.key !== 'Tab' && e.key !== 'Enter') return;
    e.preventDefault();   // Tab would insert \t in contenteditable; Enter a newline
    const cells = [...host.querySelectorAll(SEL)];
    let next = null;
    if (e.key === 'Tab') {
      next = cells[cells.indexOf(cell) + (e.shiftKey ? -1 : 1)];
    } else {
      // Enter → down one row, same column; Shift+Enter → up (the authored-cell grammar)
      const col = cells.filter(x => x.dataset.c === cell.dataset.c);
      next = col[col.indexOf(cell) + (e.shiftKey ? -1 : 1)];
    }
    if (next) next.focus();
    else if (e.key === 'Tab' && !e.shiftKey && qbaseListScoped(node.qbase)) qbaseAddRow(node);
    // #1704: past the top, Shift+Tab / Shift+Enter reach the header, as in an authored grid
    else if (e.shiftKey) qbaseFocusAt(host, node, -1, e.key === 'Tab' ? host.querySelectorAll('.mt-qsort').length - 1 : +cell.dataset.c);
    else if (e.key === 'Enter') { cell.blur(); cell.focus(); }   // last row: commit, keep your place (an authored grid stops)
    else navigateToNext(node.id);   // Tab past a search base's last cell leaves it for the next point
  });
  host.addEventListener('focusout', e => {
    const cell = e.target.closest(SEL); if (!cell) return;
    scheduleCellPopHide(cell);   // FR-1: deferred — a move INTO the popover keeps it open
    const raw = cell.textContent.trim();
    const was = (cell.dataset.enterVal ?? '').trim();
    delete cell.dataset.enterVal;
    const _tok = cell.dataset.tokenVal; delete cell.dataset.tokenVal;   // #1467
    const c = +cell.dataset.c;
    const nid = cell.closest('tr[data-nid]')?.dataset.nid;
    const field = qbaseColList(node.qbase.cols)[c]?.field.trim();
    const srcText = cell.dataset.srcText; delete cell.dataset.srcText;
    if (field === 'title') { qbaseRenameCommit(host, node, cell, nid, raw, was, srcText); return; }
    // #1467: repaint from the TOKEN, or the pill would come back as literal `{2d6}` text
    if (raw === was) { cell.innerHTML = mtCellHtml(node, _tok !== undefined ? _tok : was, c, null, +cell.dataset.r); return; }
    const src = nid ? nodeById(nid) : null;
    if (!src || !field || !qbaseFieldWritable(field, node.qbase.scope)) { cell.innerHTML = mtCellHtml(node, was, c, null, +cell.dataset.r); return; }
    // #1123: a reserved date routes through its validated writer, like every other date door, so
    // `friday` is never stored raw and `today+7` is never stored LITERALLY (re-anchoring every day).
    const route = propWriteRoute(field, raw);
    if (route === 'baddate') {
      // Refuse BEFORE pushUndo: nothing is committed, so no undo entry should exist for it.
      // Restore the cell the same way the untouched-value early return above does.
      cell.innerHTML = mtCellHtml(node, was, c, null, +cell.dataset.r);
      flashHint('Not a valid date: ' + raw + '. ' + dateFormsHint());
      return;
    }
    pushUndo();
    if (route === 'date') setDateProp(src, field.trim().toLowerCase(), raw);
    else setProp(src, field, raw);
    markDirty();
    qbaseRepaintSource(src);   // #1704: the outline row too, even while focus stays in the grid
    // Repaint from what was STORED, not what was typed: setDateProp resolves a relative form, so
    // `today+7` must show as the date it landed on rather than leaving the cell disagreeing with
    // the model until the next full render.
    const shown = (src.props || []).find(p => p.key.trim().toLowerCase() === field.trim().toLowerCase())?.val ?? raw;
    cell.innerHTML = mtCellHtml(node, shown, c, null, +cell.dataset.r);   // immediate feedback in place
    const title = (displayText(src) || '(untitled)').slice(0, 40);   // #1526: stripMd only glyphs a pill ("Payroll 🖩"); displayText says what the row shows
    const stillMatches = qbaseModel(node).qids.includes(nid);
    flashHint((raw ? `Updated ${field} on "${title}".` : `Cleared ${field} on "${title}".`)
      + (stillMatches ? '' : ' It no longer matches this query.'));
    // The source point's outline row and this grid's rows both repaint on the deferred,
    // focus-aware render — the same discipline as a varbase cell edit (never a
    // synchronous render inside focusout; it would steal the next-clicked cell's focus).
    scheduleVarBaseRender(host);
  });
  mtWireQBaseArrows(host, node);   // #1704: the grid's arrow grammar (the readOnly build skips mtWireCells)
  if (qbaseListScoped(node.qbase)) mtWireQBaseRows(host, node);
}

// ── table-view-proposal.md slice 4: a list table's rows are its list's points ──────────────────
// Only a LIST-SCOPED base adds, moves, renames and deletes them. Each write is one undo step,
// re-reads the live list, says what it did and keeps the caret. Doors mirror the authored base's.
function qbaseTitleHtml(nid) {
  const src = nid && nodeById(nid);
  return escHtml(src ? stripCaptionTags(displayText(src)) : '');
}
// A list's table view names its list, not an empty search (table-view-proposal.md slice 1).
function qbaseCaption(node) {
  const list = node.qbase.scope === 'siblings' ? parentOf(node.id) : null;
  return qbaseSourceText(node.qbase, list ? (list === root ? 'this document' : displayText(list)) : '');
}
// #1704: a cell commit repaints the point's outline row on the spot, its text AND the chrome outside
// it (the due chip lives in .node-props-row), the way exitEdit does. The deferred full render below
// skips while focus stays in the grid.
// #1778: and its READERS, the way exitEdit does: a total over the column (the list heading's
// `{= sum(hours)}`) and every table caption repeating one. Text only, so focus stays in the cell.
function qbaseRepaintSource(src) {
  repaintNodeContent(src);
  for (const id of affordanceDirtyIds(src, parentOf(src.id) || null)) refreshRowChrome(id);
  repaintComputedDependents(src.id);
  for (const ex of document.querySelectorAll('.md-table-host[data-id] .mt-qbase-expr')) {
    const b = nodeById(ex.closest('.md-table-host').dataset.id);
    const was = ex.textContent, now = b?.qbase ? qbaseCaption(b) : was;
    if (now === was) continue;
    ex.textContent = now;
    const head = ex.closest('.mt-qbase-head');   // its spoken label names the list too
    head?.setAttribute('aria-label', head.getAttribute('aria-label').replace(was, () => now));
  }
}
function qbaseRowLabel(src) { return (src && displayText(src) || '(untitled)').slice(0, 40); }
function qbaseRenameCommit(host, node, cell, nid, raw, was, srcText) {
  const src = nid ? nodeById(nid) : null;
  const repaint = () => { cell.innerHTML = qbaseTitleHtml(nid); };
  if (!src || raw === was) { repaint(); return; }
  if (src.text !== srcText) {   // changed underneath (an undo, a reroll): never write over it
    repaint();
    flashHint(`"${qbaseRowLabel(src)}" changed while you were renaming it, so nothing was written. Try again.`);
    return;
  }
  const old = qbaseRowLabel(src);
  pushUndo();
  src.text = retitleText(src.text, raw, knownStates(root));
  promoteInlineShorthand(src);   // a {...} typed into the name becomes its pill, as in the outline
  markDirty();
  repaint();
  qbaseRepaintSource(src);   // #1704: its outline row now, not when focus next leaves the table
  flashHint(raw ? `Renamed "${old}" to "${qbaseRowLabel(src)}". Undo puts the old name back.`
                : `Cleared the name of "${old}". Undo puts it back.`);
  scheduleVarBaseRender(host);
}
function qbaseFocusRow(node, nid, c) {
  const host = mtHost(node.id);
  const tr = host?.querySelector(`tr[data-nid="${CSS.escape(nid)}"]`);
  (tr?.querySelector(`.mt-cell[data-c="${c}"]`) || tr?.querySelector('.mt-cell'))?.focus();
  return !!tr;
}
// Commit a cell being edited before a row op reshapes the grid under it.
function qbaseCommitOpenCell() { document.activeElement?.closest?.('td.mt-qcell')?.blur(); }
function qbaseMoveRow(node, nid, dir, c = 0, targetNid) {
  const list = parentOf(node.id);
  if (!list || !qbaseListScoped(node.qbase)) return;
  const block = qbaseMoveBlock(node.qbase);
  if (block) { flashHint(block); return; }
  qbaseCommitOpenCell();
  const rowIds = qbaseModel(node).qids.slice(1);   // fresh: the row may have moved or left since
  const i = rowIds.indexOf(nid);
  if (i < 0) { flashHint('That point is no longer in this table.'); return; }
  const mv = listMoveIndices(list.children.map(k => k.id), nid, targetNid ?? rowIds[i + dir]);
  if (!mv) { if (!targetNid) flashHint(dir < 0 ? 'Already the first point in this table.' : 'Already the last point in this table.'); return; }
  pushUndo();
  mtMoveItem(list.children, mv.from, mv.to);
  markDirty(); render();
  qbaseFocusRow(node, nid, c);   // follow the point you moved
  const up = mv.to < mv.from;
  flashHint(`Moved "${qbaseRowLabel(nodeById(nid))}" ${up ? 'up' : 'down'} in ${qbaseRowLabel(list)}. Undo restores the order.`);
}
function qbaseAddRow(node, c = 0) {
  const list = parentOf(node.id);
  if (!list || !qbaseListScoped(node.qbase)) return;
  qbaseCommitOpenCell();
  // the + Add door's own builder: the list's shared tags, to-do box and property keys, values empty
  const n = createPromotedRow(list, buildRow(inferRowShape(list.children, knownStates(root)), {}, ''), false);
  if (!n) return;
  const shown = qbaseFocusRow(node, n.id, c);
  if (!shown) focusNode(n.id);
  flashHint(shown ? `Added a point to ${qbaseRowLabel(list)}. Type its name, then Tab to its values. Undo removes it.`
                  : `Added a point to ${qbaseRowLabel(list)}. This table's search does not show it, so it is in the outline below.`);
}
// Deletes through the outline's path, so a base asks first and children go with their point.
async function qbaseDeleteRow(node, nid, c = 0) {
  const list = parentOf(node.id);
  if (!list || !qbaseListScoped(node.qbase)) return;
  qbaseCommitOpenCell();
  const rowIds = qbaseModel(node).qids.slice(1);   // fresh: the row may have moved or left since
  const src = rowIds.includes(nid) && nodeById(nid);
  if (!src) { flashHint('That point is no longer in this table.'); return; }
  const name = qbaseRowLabel(src), under = countPoints(src) - 1;
  const after = qbaseRowAfterDelete(rowIds, nid);
  if (!await deletePointConfirmed(nid, false)) return;
  if (!after || !qbaseFocusRow(node, after, c)) {
    const host = mtHost(node.id);
    host && qbaseFocusAt(host, node, -1, host.querySelectorAll('.mt-qsort').length - 1);   // its last header: Tab adds
  }
  flashHint(`Deleted "${name}"${under ? ` and the ${ptsLabel(under)} under it` : ''} from ${qbaseRowLabel(list)}. `
    + (after || IS_TOUCH ? '' : 'The table is empty: press Tab to add a point. ') + undoHint(IS_TOUCH, MOD));
}
function showQRowPanel(node, nid, anchorEl, c = 0) {
  const panel = document.getElementById('mt-colpanel');
  panel.innerHTML = '';
  const { addSection, addItem } = mtMenuBuilder(panel);
  const rowIds = qbaseModel(node).qids.slice(1), i = rowIds.indexOf(nid);
  const block = qbaseMoveBlock(node.qbase);
  addSection('Add a point');
  addItem('At the end of the list', { onApply: () => qbaseAddRow(node, c) });
  addSection(block ? 'Move point (sorted)' : 'Move point', true);
  addItem('Move up',   { disabled: !!block || i <= 0, title: block || '', onApply: () => qbaseMoveRow(node, nid, -1, c) });
  addItem('Move down', { disabled: !!block || i < 0 || i >= rowIds.length - 1, title: block || '', onApply: () => qbaseMoveRow(node, nid, 1, c) });
  addSection('Delete', true);
  addItem('Delete point', { danger: true, disabled: i < 0, onApply: () => qbaseDeleteRow(node, nid, c) });
  mtOpenMenu(panel, anchorEl);
}
function mtWireQBaseRows(host, node) {
  host.addEventListener('keydown', e => {
    const cell = e.target.closest('tr[data-nid] td.mt-cell'); if (!cell || e.defaultPrevented) return;
    const nid = cell.closest('tr').dataset.nid, c = +cell.dataset.c;
    if (e.altKey && !e.shiftKey && !e.ctrlKey && !e.metaKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault(); e.stopPropagation();
      qbaseMoveRow(node, nid, e.key === 'ArrowUp' ? -1 : 1, c);
    } else if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
      e.preventDefault(); e.stopPropagation();
      showQRowPanel(node, nid, cell, c);
    }
  });
  const rowOf = el => el.closest('tr[data-nid]')?.dataset.nid;
  host.addEventListener('click', e => {
    const rh = e.target.closest('.mt-rowh[data-r]'); if (!rh) return;
    e.stopPropagation();
    const nid = rowOf(rh); if (nid) showQRowPanel(node, nid, rh);
  });
  let from = null;
  host.addEventListener('dragstart', e => {
    const rh = e.target.closest('.mt-rowh[data-r]'); from = rh ? rowOf(rh) : null;
    if (!from) return;
    if (qbaseMoveBlock(node.qbase)) { e.preventDefault(); flashHint(qbaseMoveBlock(node.qbase)); from = null; return; }
    e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', '');
  });
  host.addEventListener('dragover', e => { if (from && e.target.closest('.mt-rowh[data-r]')) e.preventDefault(); });
  host.addEventListener('drop', e => {
    const to = from && rowOf(e.target.closest('.mt-rowh[data-r]') || host);
    const f = from; from = null;
    if (!to || to === f) return;
    e.preventDefault();
    qbaseMoveRow(node, f, 0, 0, to);
  });
  host.addEventListener('dragend', () => { from = null; });
}

// Slice 2: the header sort door. Pointer acts on mousedown + preventDefault (the caret invariant:
// a press never moves focus), Enter/Space alongside it for the keyboard, which keeps focus on the
// same header after the rebuild so the cycle can be pressed through.
function mtWireQBaseSort(host, node) {
  if (!node.qbase) return;
  host.querySelectorAll('.mt-qsort').forEach(b => {
    const c = +b.dataset.c;
    b.addEventListener('mousedown', e => {
      if (e.button !== 0) return;
      e.preventDefault(); e.stopPropagation(); qbaseSortByHeader(node, c, false);
    });
    b.addEventListener('contextmenu', e => { e.preventDefault(); e.stopPropagation(); showQColPanel(node, c, b); });   // #1707
    b.addEventListener('keydown', e => {
      if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) { e.preventDefault(); e.stopPropagation(); showQColPanel(node, c, b); return; }
      if (e.key.startsWith('Arrow')) { qbaseArrowNav(host, node, e, -1, c); return; }   // #1704
      // an empty list table's add door
      if (e.key === 'Tab' && !e.shiftKey && qbaseListScoped(node.qbase) && !host.querySelector('tr[data-nid]')
        && b === [...host.querySelectorAll('.mt-qsort')].at(-1)) { e.preventDefault(); e.stopPropagation(); qbaseAddRow(node); return; }
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault(); e.stopPropagation(); qbaseSortByHeader(node, c, true);
    });
  });
}
// #1704: where an arrow key moves in a query base's grid, the authored grid's grammar (P1). Rows
// are body rows in display order, i === -1 being the sort header. Returns {i, c}, 'prev'/'next'
// (leave the base to the adjacent point, as an authored base does at its edges), or null (stay).
function qbaseArrowTarget(key, i, c, nRows, nCols) {
  if (key === 'ArrowUp')    return i > 0 ? { i: i - 1, c } : i === 0 ? { i: -1, c } : 'prev';
  if (key === 'ArrowDown')  return i < nRows - 1 ? { i: i + 1, c } : 'next';
  if (key === 'ArrowLeft')  return c > 0 ? { i, c: c - 1 } : null;
  if (key === 'ArrowRight') return c < nCols - 1 ? { i, c: c + 1 } : null;
  return null;
}
function qbaseFocusAt(host, node, i, c) {
  if (i < 0) { const h = host.querySelector(`.mt-qsort[data-c="${c}"]`); h?.focus(); return !!h; }
  const tr = host.querySelectorAll('tr[data-r]:not(.mt-headrow)')[i];
  return !!tr && mtFocusCell(node, +tr.dataset.r, c);   // its rAF re-assert covers a rebuild on commit (#1468)
}
function qbaseArrowNav(host, node, e, i, c) {
  if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  const nRows = host.querySelectorAll('tr[data-r]:not(.mt-headrow)').length;
  const t = qbaseArrowTarget(e.key, i, c, nRows, host.querySelectorAll('.mt-qsort').length);
  e.preventDefault(); e.stopPropagation();
  if (t === 'prev') navigateToPrev(node.id);
  else if (t === 'next') navigateToNext(node.id);
  else if (t) qbaseFocusAt(host, node, t.i, t.c);
}
// Arrows from a body cell: the caret moves inside the text first, as in an authored cell.
function mtWireQBaseArrows(host, node) {
  host.addEventListener('keydown', e => {
    if (!e.key.startsWith('Arrow') || e.defaultPrevented) return;
    const cell = e.target.closest('tr[data-r]:not(.mt-headrow) td.mt-cell'); if (!cell) return;
    const sel = window.getSelection();
    const nav = !cell.isContentEditable || (mtNavSel === cell && !sel?.isCollapsed);
    const len = cell.textContent?.length ?? 0;
    const edge = nav || (e.key === 'ArrowUp' ? isAtFirstLine(cell) : e.key === 'ArrowDown' ? isAtLastLine(cell)
      : sel?.isCollapsed && getCaretOffset(cell) === (e.key === 'ArrowLeft' ? 0 : len));
    if (!edge) return;
    const rows = [...host.querySelectorAll('tr[data-r]:not(.mt-headrow)')];
    qbaseArrowNav(host, node, e, rows.indexOf(cell.closest('tr')), +cell.dataset.c);
  });
}
function qbaseSortByHeader(node, col, refocus) {
  const next = qbaseNextSort(node.qbase.sort, col);
  pushUndo();   // #1691: else Ctrl+Z reaches PAST the sort, deleting a just-made table view
  if (next) node.qbase.sort = next; else delete node.qbase.sort;
  markDirty(); refreshTable(node);
  if (refocus) mtHost(node.id)?.querySelector(`.mt-qsort[data-c="${col}"]`)?.focus();
  const m = qbaseModel(node);
  const name = String(m.rows[0]?.[col] || 'column ' + (col + 1)).trim();
  if (!next) { flashHint(`Rows back in document order.`); return; }
  // The SV-1 reading copy, so "smallest number first" means the same thing from either sort door.
  const sc = sortReadingCopy(sortReading(m.rows, col, qbaseColRoles(node.qbase.cols)[col] || null, m.rows.length - 1));
  flashHint(`Sorted by ${name}, ${next.dir === 'desc' ? sc.desc : sc.asc}. Press again to ${next.dir === 'desc' ? 'go back to document order' : 'reverse'}.`);
}

// ── FR-1 per-role cell editors ────────────────────────────────────────────────
// While a Date- or Status-role cell is focused for editing, a popover under the cell
// offers the value: the Schedule dialog's calendar (buildDatePicker) for a date, the
// owning sequence's states for a status. Picks act on mousedown + preventDefault (the
// caret invariant — the cell keeps focus), write into the cell, and fire 'input' so the
// authored per-keystroke commit runs (a query cell commits on blur, the Phase C path).
// Typing stays primary: the popover is an affordance, never a gate — any typed value
// still lands, and a non-conforming one falls through to plain text as always.
let _cellPopEl = null, _cellPopFor = null;
function hideCellPop() { if (_cellPopEl) { _cellPopEl.classList.remove('on'); _cellPopEl.innerHTML = ''; _cellPopFor = null; } }
function showCellEditorPop(node, cell) {
  const role = (mtColRoles(node) || [])[+cell.dataset.c];
  if (role !== 'date' && role !== 'status') { hideCellPop(); return; }
  if (!_cellPopEl) { _cellPopEl = document.createElement('div'); _cellPopEl.id = 'mt-cellpop'; document.body.appendChild(_cellPopEl); }
  const pop = _cellPopEl;
  pop.innerHTML = ''; _cellPopFor = cell; pop._focusGrid = null;
  const write = v => {
    cell.focus();          // focus FIRST: a query cell's focusin re-reads the model, so write after
    cell.textContent = v;
    cell.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }));
  };
  if (role === 'date') {
    const picker = buildDatePicker({
      initialEpoch: parseDueDate(cell.textContent.trim()),
      onPick: ep => write(formatEpochDays(ep)),
      onEscape: () => cell.focus(),
    });
    pop.appendChild(picker.el);
    pop._focusGrid = () => picker.focusGrid();
  } else {
    const m = mtModelRead(node);
    const { seq } = boardLanes(m, +cell.dataset.c, allSequences(), mtLastDataRow(node, m));
    const wrap = document.createElement('div'); wrap.className = 'mt-cellpop-states';
    for (const kw of seq.states) {
      const b = document.createElement('span');
      b.className = 'todo-state todo-state-' + escQ(kw.toLowerCase()) + (keywordIsDone(kw) ? ' todo-state-isdone' : (keywordIsHeld(kw) ? ' todo-state-isheld' : ''));
      b.textContent = kw;
      b.setAttribute('role', 'button');
      b.setAttribute('aria-label', 'Set to ' + kw);
      b.addEventListener('mousedown', e => { e.preventDefault(); write(kw); });
      wrap.appendChild(b);
    }
    const none = document.createElement('span');
    none.className = 'mt-cellpop-none'; none.textContent = 'Clear';
    none.setAttribute('role', 'button'); none.setAttribute('aria-label', 'Clear the state');
    none.addEventListener('mousedown', e => { e.preventDefault(); write(''); });
    wrap.appendChild(none);
    pop.appendChild(wrap);
  }
  const r = cell.getBoundingClientRect();
  pop.style.left = r.left + 'px'; pop.style.top = (r.bottom + 2) + 'px';
  pop.classList.add('on');
  requestAnimationFrame(() => {
    const pr = pop.getBoundingClientRect();
    if (pr.right > window.innerWidth - 8) pop.style.left = (window.innerWidth - pr.width - 8) + 'px';
    if (pr.bottom > usableBottom()) pop.style.top = (r.top - pr.height - 2) + 'px';
  });
}
// The deferred hide shared by both cell focusout paths: only a genuine focus-leave
// closes the popover (moving INTO it — the calendar grid — keeps it open; moving to
// another role cell re-shows it for that cell via its own focusin).
function scheduleCellPopHide(cell) {
  setTimeout(() => {
    const a = document.activeElement;
    if (_cellPopFor === cell && !(_cellPopEl && _cellPopEl.contains(a)) && a !== cell) hideCellPop();
  }, 0);
}
// Write ONE cell's value through the correct commit path — the keyboard door's writer
// (the cell context menu's Set to / Pick a date rows). Authored: model + the shared
// commit epilogue; query: the Phase C write-through (source prop, undo, announce).
function mtSetCellValue(node, r, c, val) {
  if (node.qbase) {
    const q = qbaseModel(node);
    const src = q.qids[r] ? nodeById(q.qids[r]) : null;
    const field = qbaseColList(node.qbase.cols)[c]?.field.trim();
    if (!src || !field || !qbaseFieldWritable(field)) return;
    // #1123: same routing as the focusout commit. This is a SECOND, independent write site (the
    // cell context menu), so fixing one does not fix the other.
    const route = propWriteRoute(field, val);
    if (route === 'baddate') { flashHint('Not a valid date: ' + val + '. ' + dateFormsHint()); return; }
    pushUndo();
    if (route === 'date') setDateProp(src, field.trim().toLowerCase(), val);
    else setProp(src, field, val);
    markDirty();
    const title = (displayText(src) || '(untitled)').slice(0, 40);   // #1526: stripMd only glyphs a pill ("Payroll 🖩"); displayText says what the row shows
    const stillMatches = qbaseModel(node).qids.includes(src.id);
    flashHint((val ? `Updated ${field} on "${title}".` : `Cleared ${field} on "${title}".`)
      + (stillMatches ? '' : ' It no longer matches this query.'));
    refreshTable(node);
  } else {
    const m = mtModel(node);
    if (!m.rows[r]) return;
    m.rows[r][c] = val;
    mtCommit(node, m);
    mtCommitEpilogue(node);
    refreshTable(node);
  }
}

// Wire the shared base chrome (query strip + view switcher + the query base's
// keyboard-reachable links). Runs for read-only widgets too, so it must precede
// buildTableWidget's readOnly early return.
function mtWireBaseChrome(host, node) {
  if (node.qbase) {
    // P3: a query base's links join the Tab order (renderLinkPill emits
    // tabindex="-1" for the outline, where rows carry focus; here the links are
    // the rows' only interactive element). Enter/Space follows, the UXP-53 pattern.
    host.querySelectorAll('td .node-link, .bv-card .node-link, .gv-card .node-link, .cv-chip .node-link').forEach(l => {
      l.tabIndex = 0;
      l.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          l.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
        }
      });
    });
  }
  const qcap = host.querySelector('.mt-qbase-cap');
  if (qcap) {
    const toggle = () => { node.qbase.showAll = !node.qbase.showAll; if (!node.qbase.showAll) delete node.qbase.showAll; markDirty(); refreshTable(node); };
    qcap.addEventListener('mousedown', e => { e.preventDefault(); e.stopPropagation(); toggle(); });
    qcap.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); toggle(); }
    });
  }
  const qh = host.querySelector('.mt-qbase-head');
  if (qh) {
    qh.addEventListener('mousedown', e => { e.preventDefault(); e.stopPropagation(); editQBase(node); });
    qh.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); editQBase(node); }
    });
  }
  wireViewButtons(host, node);
  // variable-base badge: opens the naming dialog (mousedown + preventDefault per the caret
  // invariant, Enter/Space for keyboard — the view-button pattern).
  const vbb = host.querySelector('.mt-varbase-badge');
  if (vbb) {
    vbb.addEventListener('mousedown', e => { e.preventDefault(); e.stopPropagation(); openVarBaseDialog(node); });
    vbb.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); openVarBaseDialog(node); }
    });
  }
  // collapse chevron: toggle node.collapsed (reuses the outline collapse field), refresh.
  const cb = host.querySelector('.mt-base-collapse');
  if (cb) {
    const toggle = () => { node.collapsed = !node.collapsed; markDirty(); refreshTable(node); mtHost(node.id)?.querySelector('.mt-base-collapse')?.focus(); };
    cb.addEventListener('mousedown', e => { e.preventDefault(); e.stopPropagation(); toggle(); });
    cb.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); toggle(); } });
  }
  // rows control: open the small cap menu (All / 5 / 10 / 20).
  const rb = host.querySelector('.mt-base-rows');
  if (rb) {
    const open = () => showBaseRowsMenu(node, rb);
    rb.addEventListener('mousedown', e => { e.preventDefault(); e.stopPropagation(); open(); });
    rb.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); open(); } });
  }
  // "zoom in to see the rest" footer (collapsed or capped): zoom into the base.
  const more = host.querySelector('.mt-base-more');
  if (more) {
    const zoom = () => zoomInto(node.id);
    more.addEventListener('mousedown', e => { e.preventDefault(); e.stopPropagation(); zoom(); });
    more.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); zoom(); } });
  }
}

// The rows-cap section: All / 5 / 10 / 20, applied to node.baseRows (null = all).
// Shared by the chrome rows button's menu and the unified base settings menu.
function mtAddRowsCapSection(node, addSection, addItem, divider = false) {
  const cur = (Number.isFinite(node.baseRows) && node.baseRows > 0) ? node.baseRows : null;
  const apply = v => { node.baseRows = v; markDirty(); refreshTable(node); };
  addSection('Rows in the document', divider);
  addItem('All', { active: cur == null, onApply: () => apply(null) });
  [5, 10, 20].forEach(n => addItem(String(n), { active: cur === n, onApply: () => apply(n) }));
}
// The rows-cap menu (the chrome button's pointer path). Reuses the shared
// mt-colpanel menu chrome so it matches the Column/Row/card menus.
function showBaseRowsMenu(node, anchorEl) {
  mtGuardPanelDismiss();   // opened on mousedown: its own click tail must not dismiss it
  const panel = document.getElementById('mt-colpanel');
  panel.innerHTML = '';
  const { addSection, addItem } = mtMenuBuilder(panel);
  mtAddRowsCapSection(node, addSection, addItem);
  mtOpenMenu(panel, anchorEl);
}
// The unified whole-base settings menu: view + outline rows cap in
// ONE surface, opened from the base bullet menu — so the menu hub lists every
// whole-base setting instead of leaving view/rows as chrome-only buttons. The
// chrome (the view switcher strip, the rows button) stays the on-widget path.
function showBaseSettingsMenu(node, anchorEl) {
  mtGuardPanelDismiss();   // opened from a bullet-menu row (mousedown): guard the click tail
  const panel = document.getElementById('mt-colpanel');
  panel.innerHTML = '';
  const { addSection, addItem } = mtMenuBuilder(panel);
  const kind = node.view?.kind || 'table';
  addSection('View');
  [['table','Table'],['board','Board'],['cards','Cards'],['calendar','Calendar']]
    .forEach(([k, label]) => addItem(label, { active: kind === k, onApply: () => mtSetView(node, k) }));
  mtAddRowsCapSection(node, addSection, addItem, true);
  mtOpenMenu(panel, anchorEl);
}
// Pure: the user-facing label for a base column — the header cell's text with
// markdown stripped, or "Column N" when blank. (Node-testable; the columns door.)
function mtColumnLabel(model, c) {
  const nm = stripMd(String(model.rows?.[0]?.[c] ?? '')).trim();
  return nm || 'Column ' + (c + 1);
}
// #1707: a query base's Column menu. Its header click is the sort door, so this opens on right-click,
// Shift+F10 or the bullet menu's Column options. A formula column gets the pill's number format; every
// column gets the door that changes which columns show (and so their roles: a due column is a date).
function showQColPanel(node, c, anchorEl) {
  const cd = qbaseColList(node.qbase.cols)[c]; if (!cd) return;
  const panel = document.getElementById('mt-colpanel');
  panel.innerHTML = '';
  const { addSection, addItem } = mtMenuBuilder(panel);
  addSection((cd.name || cd.field).trim());
  if (cd.field.trim()[0] === '=')
    addItem('Number format…', { active: cd.fmt != null, onApply: () => requestAnimationFrame(() => openColFmtDialog(node, c)) });
  addItem('Edit columns…', { onApply: () => requestAnimationFrame(() => editQBase(node)) });
  mtOpenMenu(panel, anchorEl);
}
// The bullet-menu door to per-column ops (#811): list the base's columns; picking
// one opens its Column menu (Calculate, Formula, Show as, Sort, Alignment, Width,
// Insert/Move/Delete). The on-widget doors (click around the name pill, the ▾,
// the touch press-and-hold) stay the direct paths; this one rides the bullet menu,
// which every input method can open. The pick defers a frame, like the Column
// panel's Formula item, so hideColPanel's focus-restore runs before the Column
// menu claims focus.
function showBaseColumnsMenu(node, anchorEl) {
  mtGuardPanelDismiss();   // opened from a bullet-menu row (mousedown): guard the click tail
  const panel = document.getElementById('mt-colpanel');
  panel.innerHTML = '';
  const { addSection, addItem } = mtMenuBuilder(panel);
  const model = mtModelRead(node);
  addSection('Column options');
  model.aligns.forEach((_, c) => {
    addItem(mtColumnLabel(model, c), { onApply: () => requestAnimationFrame(() => {
      // The re-open replaces the columns list with the picked column's menu; the pick's
      // own click tail lands outside the re-anchored panel, so guard this hop too.
      mtGuardPanelDismiss();
      const th = mtHost(node.id)?.querySelector(`th[data-c="${c}"]`);
      node.qbase ? showQColPanel(node, c, th || anchorEl) : showColPanel(node, c, th || anchorEl);
    }) });
  });
  mtOpenMenu(panel, anchorEl);
}

// Move one card (data row) to another lane: write the keyword into the groupBy
// cell and recommit — the board is a view; the text stays the truth (§3a).
// If a base is collapsed in the outline view, every view renders just the chrome + a
// collapsed footer (no grid/lanes/cards/month). Returns the host, or null to proceed.
function mtCollapsedHost(node, model, readOnly, className) {
  if (focusedId === node.id || !node.collapsed) return null;
  const total = model.rows ? (model.rows.length - 1) : 0;
  const host = document.createElement('div');
  host.className = 'md-table-host mt-collapsed-host ' + className;
  host.dataset.id = node.id;
  host.innerHTML = mtBaseChromeHtml(node, model, readOnly)
    + `<div class="mt-base-more" role="button" tabindex="0" aria-label="This base is collapsed. Press Enter to zoom in and see it.">`
    + `<i class="fa-solid fa-table-cells" aria-hidden="true"></i> ${total} row${total === 1 ? '' : 's'} (collapsed)</div>`;
  mtWireBaseChrome(host, node);
  return host;
}

function bvMoveCard(node, rowIdx, groupBy, kw) {
  const m = mtModel(node);
  if (!m.rows[rowIdx]) return;
  const title = stripMd(String(m.rows[rowIdx][0] || '')) || 'Card';
  pushUndo();   // #1387: dragging a card to another lane REWRITES its status value, so it gets an undo step
  m.rows[rowIdx][groupBy] = kw;
  mtCommit(node, m);
  refreshTable(node);   // rebuilds the widget, so focus + announce must be restored after
  const card = mtHost(node.id)?.querySelector(`.bv-card[data-r="${rowIdx}"]`);
  if (card) card.focus();
  announce(`${title} moved to ${kw}`);
}

function showCardMenu(node, rowIdx, groupBy, anchorEl) {
  const panel = document.getElementById('mt-colpanel');
  panel.innerHTML = '';
  const { addSection, addItem } = mtMenuBuilder(panel);
  const m = mtModel(node);
  const cur = String(m.rows[rowIdx]?.[groupBy] || '').trim().toUpperCase();
  const { seq } = boardLanes(m, groupBy, allSequences(), mtLastDataRow(node, m));
  addSection('Move to');
  seq.states.forEach(kw => addItem(kw, { active: kw === cur, onApply: () => bvMoveCard(node, rowIdx, groupBy, kw) }));
  mtOpenMenu(panel, anchorEl);
}

// The board view (BV-1): lanes are the owning sequence's states in declared order,
// cards are the data rows. Authored bases move cards (drag on desktop, the card
// menu everywhere); a query base's board is read-only rendering (base-views-vision
// §0.4: drag on a query board needs the parked write-through).
function buildBoardWidget(node, model, readOnly) {
  const collapsed = mtCollapsedHost(node, model, readOnly, 'mt-board-host'); if (collapsed) return collapsed;
  const gb = node.view.groupBy;
  const lastRow = mtLastDataRow(node, model);
  const { lanes } = boardLanes(model, gb, allSequences(), lastRow);
  const host = document.createElement('div');
  host.className = 'md-table-host mt-board-host';
  host.dataset.id = node.id;
  let h = mtBaseChromeHtml(node, model, readOnly);
  h += '<div class="bv-lanes">';
  for (const lane of lanes) {
    const label = lane.kw || 'No state';
    const chip = lane.kw
      ? `<span class="todo-state todo-state-${escQ(lane.kw.toLowerCase())}${lane.done ? ' todo-state-isdone' : (lane.held ? ' todo-state-isheld' : '')}">${escHtml(lane.kw)}</span>`   // UXP-161
      : `<span class="bv-lane-none">No state</span>`;
    h += `<div class="bv-lane${lane.done ? ' bv-lane-done' : (lane.held ? ' bv-lane-held' : '')}" data-kw="${escQ(lane.kw || '')}" role="group"`
      + ` aria-label="${escQ(label)}: ${lane.rows.length} card${lane.rows.length === 1 ? '' : 's'}">`
      + `<div class="bv-lane-head">${chip}<span class="bv-lane-count">${lane.rows.length}</span></div>`;
    for (const r of lane.rows) {
      const titleRaw = String(model.rows[r]?.[0] || '');
      h += `<div class="bv-card" data-r="${r}" tabindex="0" role="button"${(!readOnly && !IS_TOUCH) ? ' draggable="true"' : ''}`
        + ` aria-label="${escQ(stripMd(titleRaw) || 'card')}${readOnly ? '' : '. Press Enter to move it to another lane'}">`
        + `<div class="bv-card-title">${mtCellHtml(node, titleRaw, 0)}</div>`;
      for (let c = 1; c < model.aligns.length; c++) {
        // #1401: the groupBy column is normally redundant with the lane heading -- except in the
        // "No state" lane, where the heading is actively WRONG. The row DOES have a status; it is
        // just not one this document declares. Hiding it there would make the real values invisible
        // on every card.
        if (c === gb && lane.kw !== null) continue;
        const v = model.rows[r]?.[c];
        if (!String(v || '').trim()) continue;
        h += `<div class="bv-field"><span class="bv-k">${escHtml(String(model.rows[0]?.[c] || '').trim())}</span>${mtCellHtml(node, v, c, null, r)}</div>`;
      }
      h += '</div>';
    }
    h += '</div>';
  }
  h += '</div>';
  host.innerHTML = h;
  mtWireBaseChrome(host, node);
  if (readOnly) return host;
  // card moves: the menu is the universal door (click/tap, Enter/Space, Shift+F10);
  // drag between lanes is the desktop enhancement on top of it.
  host.querySelectorAll('.bv-card').forEach(card => {
    const r = +card.dataset.r;
    // Open on CLICK with stopPropagation, matching the header opener's contract with the document-level
    // closer ("a click that reaches document is always outside the panel"). Opening on mousedown would let
    // the same gesture's click bubble to document and close the menu it just opened, leaving TOUCH with
    // no move door at all since drag is off there (#417).
    // mousedown keeps only the caret-invariant preventDefault (focus must not leave an active edit).
    card.addEventListener('mousedown', e => {
      if (e.target.closest('.node-link, a, .dice-roll, .mk-roll, .gr-roll, .math-roll, .var-pill')) return;
      e.preventDefault(); e.stopPropagation();
    });
    card.addEventListener('click', e => {
      if (e.target.closest('.node-link, a, .dice-roll, .mk-roll, .gr-roll, .math-roll, .var-pill')) return;
      e.stopPropagation();
      showCardMenu(node, r, gb, card);
    });
    card.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ' || (e.key === 'F10' && e.shiftKey) || e.key === 'ContextMenu') {
        e.preventDefault(); e.stopPropagation();
        showCardMenu(node, r, gb, card);
        return;
      }
      // LEAN FLOOR phase 3: Alt+Left/Right moves this card to the prev/next lane (the keyboard twin of
      // the card menu's "Move to" / the desktop drag). Same Alt+Arrow=move convention as the base cell
      // column/row move. bvMoveCard writes the target keyword into the groupBy cell + re-focuses the
      // card; nextLaneKw clamps at the first/last lane (no wrap), and an edge move flashes rather than
      // silently doing nothing. Read-only (query) boards have no move — the menu isn't wired there.
      if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        e.preventDefault(); e.stopPropagation();
        const m = mtModel(node);
        const { seq } = boardLanes(m, gb, allSequences(), mtLastDataRow(node, m));
        const next = nextLaneKw(seq.states, m.rows[r]?.[gb], e.key === 'ArrowRight' ? 1 : -1);
        if (next == null) { flashHint(e.key === 'ArrowRight' ? 'Already in the last lane.' : 'Already in the first lane.'); return; }
        bvMoveCard(node, r, gb, next);
      }
    });
    card.addEventListener('dragstart', e => {
      e.dataTransfer.setData('text/plain', String(r));
      e.dataTransfer.effectAllowed = 'move';
      card.classList.add('bv-dragging');
    });
    card.addEventListener('dragend', () => card.classList.remove('bv-dragging'));
  });
  host.querySelectorAll('.bv-lane').forEach(lane => {
    lane.addEventListener('dragover', e => { e.preventDefault(); lane.classList.add('bv-dragover'); });
    lane.addEventListener('dragleave', () => lane.classList.remove('bv-dragover'));
    lane.addEventListener('drop', e => {
      e.preventDefault(); lane.classList.remove('bv-dragover');
      const r = +e.dataTransfer.getData('text/plain');
      const kw = lane.dataset.kw;
      if (Number.isFinite(r) && kw) bvMoveCard(node, r, gb, kw);
    });
  });
  return host;
}

// The cards view (BV-2): a reading view. Every data row is a card in a responsive
// grid; the first column is the card title, the rest its fields, all painted through
// the role-aware cell renderer so chips, pills, and images compose (a cell holding an
// image paints as the card's cover; a per-cell grammar pill makes a re-rollable deck
// of generative cards). No group field, no editing gesture; links and pills inside
// stay live through the base content handlers. Read-only by construction.
function buildCardsWidget(node, model, readOnly) {
  const collapsed = mtCollapsedHost(node, model, readOnly, 'mt-cards-host'); if (collapsed) return collapsed;
  const lastRow = mtLastDataRow(node, model);
  const host = document.createElement('div');
  host.className = 'md-table-host mt-cards-host';
  host.dataset.id = node.id;
  const roles = mtColRoles(node);
  // #955: a card's title and fields are REAL GRID CELLS — `.mt-cell` with the row/column
  // coordinates the shared handlers read. That is the whole of "the gallery is editable now": the
  // layer is delegated on `host` and addressed by coordinate, so the cells simply exist in a
  // different layout. The column name pill has been proving this since BV-1 (a `.mt-cell` inside
  // a `<th>`, riding every handler unchanged).
  const ro = readOnly ? '' : ' contenteditable="true"';
  const cell = (r, c, raw) =>
    `<div class="mt-cell" data-r="${r}" data-c="${c}"${ro} role="textbox"`
    + ` aria-label="${escQ((String(model.rows[0]?.[c] || '').trim() || 'Field ' + (c + 1)) + ', card ' + r)}"`
    + `>${mtCellHtml(node, raw, c, roles, r)}</div>`;
  let h = mtBaseChromeHtml(node, model, readOnly);
  h += '<div class="gv-grid">';
  for (let r = 1; r <= lastRow; r++) {
    const titleRaw = String(model.rows[r]?.[0] || '');
    h += `<div class="gv-card" data-r="${r}"${readOnly ? '' : ' tabindex="-1"'} role="group" aria-label="${escQ(stripMd(titleRaw) || 'card')}">`
      + (readOnly ? '' : `<button type="button" class="gv-card-menu" tabindex="-1" aria-label="${escQ('Options for ' + (stripMd(titleRaw) || 'this card'))}"><span aria-hidden="true">⋯</span></button>`)
      + `<div class="gv-card-title">${cell(r, 0, titleRaw)}</div>`;
    for (let c = 1; c < model.aligns.length; c++) {
      // Empty fields render too, as a placeholder cell. Skipping them would
      // leave holes in the (r,c) grid, and mtFocusCell resolves by `.mt-cell[data-r][data-c]`
      // selector, so Tab and the arrows would dead-end on the first blank. A dense grid is a
      // requirement of the navigation model, not a cosmetic choice.
      const v = model.rows[r]?.[c];
      const k = String(model.rows[0]?.[c] || '').trim();
      const blank = !String(v || '').trim();
      h += `<div class="bv-field${blank ? ' bv-field-blank' : ''}"><span class="bv-k">${escHtml(k)}</span>${cell(r, c, v)}</div>`;
    }
    h += '</div>';
  }
  if (!readOnly) h += `<button type="button" class="gv-card gv-card-add" aria-label="Add a card">`
    + `<span aria-hidden="true">+</span> New card</button>`;
  h += '</div>';
  host.innerHTML = h;
  mtWireBaseChrome(host, node);
  mtSetRovingCell(host, host.querySelector('.mt-cell[data-r="1"]') || host.querySelector('.mt-cell'));
  if (readOnly) return host;
  mtWireCells(host, node);
  mtWireCardOps(host, node);
  mtInitGlobal();
  return host;
}

// #955: the card-level structure ops for the gallery — reorder, add, delete. Every one is a DOOR
// onto a row op that already exists and is already tested (mtMoveRow / mtInsertRow / mtDeleteRow);
// nothing here computes a new way to change a base. Delegated on `host`, like the cell layer, so a
// refreshTable rebuild does not need re-wiring.
//
// A card is a row, so "move a card" is "move a row" and the two views can never disagree about the
// order — the order is the document's, not the view's.
function mtWireCardOps(host, node) {
  const cardOf = el => el?.closest?.('.gv-card');
  const rowOf = el => { const c = cardOf(el); return c ? +c.dataset.r : NaN; };

  // Drag to reorder. Desktop only, matching the board (touch drags scroll the grid; the card menu
  // is the touch door, as it is on the board).
  if (!IS_TOUCH) {
    host.querySelectorAll('.gv-card').forEach(card => {
      card.draggable = true;
      card.addEventListener('dragstart', e => {
        // A drag starting inside a cell being edited is a text selection, not a card move.
        if (e.target.closest('.mt-cell[contenteditable]') === document.activeElement) { e.preventDefault(); return; }
        e.dataTransfer.setData('text/plain', card.dataset.r);
        e.dataTransfer.effectAllowed = 'move';
        card.classList.add('gv-dragging');
      });
      card.addEventListener('dragend', () => {
        card.classList.remove('gv-dragging');
        host.querySelectorAll('.gv-drop-before,.gv-drop-after').forEach(x => x.classList.remove('gv-drop-before', 'gv-drop-after'));
      });
      card.addEventListener('dragover', e => {
        e.preventDefault();
        const r = card.getBoundingClientRect();
        const after = cardDropAfter(r, e.clientX, e.clientY);
        card.classList.toggle('gv-drop-after', after);
        card.classList.toggle('gv-drop-before', !after);
      });
      card.addEventListener('dragleave', () => card.classList.remove('gv-drop-before', 'gv-drop-after'));
      card.addEventListener('drop', e => {
        e.preventDefault();
        const from = +e.dataTransfer.getData('text/plain');
        const r = card.getBoundingClientRect();
        const to = reorderIndex(from, +card.dataset.r, cardDropAfter(r, e.clientX, e.clientY));
        host.querySelectorAll('.gv-drop-before,.gv-drop-after').forEach(x => x.classList.remove('gv-drop-before', 'gv-drop-after'));
        if (!Number.isFinite(from) || to === from) return;
        mtMoveRowTo(node, from, to);
      });
    });
  }

  // The card menu: the touch door for moving, and where add/delete live.
  host.querySelectorAll('.gv-card-menu').forEach(btn => {
    const open = () => { const r = rowOf(btn); if (Number.isFinite(r)) showGalleryCardMenu(node, r, btn); };
    btn.addEventListener('mousedown', e => { e.preventDefault(); open(); });   // caret invariant
    btn.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
  });

  const add = host.querySelector('.gv-card-add');
  if (add) {
    const go = () => {
      const m = mtModelRead(node);
      const last = mtLastDataRow(node, m);
      mtInsertRow(node, last, 'below');
      // Land the caret in the new card's title, so adding one and naming it is a single motion.
      requestAnimationFrame(() => mtFocusCell(node, last + 1, 0));
    };
    add.addEventListener('mousedown', e => { e.preventDefault(); go(); });
    add.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
  }
}

// The card's own menu: a card is a row, so its menu is the row ops and nothing else (showColPanel,
// handed a rowIdx, would open the COLUMN's menu). Same shape and same builder as the board's
// showCardMenu.
function showGalleryCardMenu(node, rowIdx, anchorEl) {
  const panel = document.getElementById('mt-colpanel');
  panel.innerHTML = '';
  const { addSection, addItem } = mtMenuBuilder(panel);
  const m = mtModelRead(node);
  const lastDataRow = mtLastDataRow(node, m);
  const minRows = mtHasFooter(extractTblfm(node.text)) ? 3 : 2;
  addSection('Add a card');
  addItem('Before this one', { onApply: () => mtInsertRow(node, rowIdx, 'above') });
  addItem('After this one',  { onApply: () => mtInsertRow(node, rowIdx, 'below') });
  addSection('Move', true);
  addItem('Earlier', { disabled: rowIdx <= 1,           onApply: () => mtMoveRow(node, rowIdx, -1) });
  addItem('Later',   { disabled: rowIdx >= lastDataRow, onApply: () => mtMoveRow(node, rowIdx,  1) });
  addSection('Remove', true);
  addItem('Delete this card', { danger: true, disabled: m.rows.length <= minRows,
    onApply: () => mtDeleteRow(node, rowIdx) });
  mtOpenMenu(panel, anchorEl);
}

// Move a row to an absolute index. mtMoveRow only steps by ±1 (it is the menu's Up/Down), and a
// drag lands anywhere, so this is the same commit with an arbitrary destination.
function mtMoveRowTo(node, from, to) {
  const m = mtModel(node);
  const last = mtLastDataRow(node, m);
  if (from < 1 || from > last || to < 1 || to > last || to === from) return;
  pushUndo();   // #1387: a base reshape is one undo step
  mtMoveItem(m.rows, from, to);
  mtCommit(node, m); mtClearSelection(); refreshTable(node);
  requestAnimationFrame(() => {
    const card = mtHost(node.id)?.querySelector(`.gv-card[data-r="${to}"]`);
    if (card) card.focus();
  });
  announce(`Card moved to position ${to}`);
}

// The calendar view (BV-3): the FR-1 date column places each row on a month grid.
// Reuses the agenda's pure cells model (agendaMonthCells over calendarMonthGrid);
// the month anchor is session-only view state (like the agenda's own month). Rows
// without a parseable date are surfaced in a strip, never silently dropped (P4).
const _calMonthByNode = new Map();   // nodeId -> epochDay anchor (session-only)
function buildCalendarWidget(node, model, readOnly) {
  const collapsed = mtCollapsedHost(node, model, readOnly, 'mt-cal-host'); if (collapsed) return collapsed;
  const di = node.view.dateBy;
  const lastRow = mtLastDataRow(node, model);
  const { items, undated } = calBaseItems(model, di, lastRow);
  const anchor = _calMonthByNode.get(node.id) ?? dueDateToday();
  const cells = agendaMonthCells(items, anchor);
  // #527: calMonthTitle speaks the active calendar ("Hammer 1005"), in the same CAL_MONTHS voice
  // as every other month pane, never the LOCALE-dependent toLocaleDateString (P1).
  const monthLabel = calMonthTitle(anchor);
  const host = document.createElement('div');
  host.className = 'md-table-host mt-cal-host';
  host.dataset.id = node.id;
  if (activeCalendar()) {   // fiction grid geometry; absent = the stock 7-column CSS
    host.style.setProperty('--cal-cols', String(calWeekLen()));
    host.classList.toggle('cal-wide', calWeekLen() > 8);
  }
  let h = mtBaseChromeHtml(node, model, readOnly);
  h += `<div class="cv-nav"><button type="button" class="cv-btn" data-nav="-1" aria-label="Previous month">\u2039</button>`
    + `<span class="cv-title" aria-live="polite">${escHtml(monthLabel)}</span>`
    + `<button type="button" class="cv-btn" data-nav="1" aria-label="Next month">\u203A</button>`
    + `<button type="button" class="cv-btn cv-today" data-nav="0" aria-label="Jump to the current month">Today</button></div>`;
  h += '<div class="cv-dow" aria-hidden="true">' + calWeekHeads().map(hd => `<span>${escHtml(hd.short)}</span>`).join('') + '</div>';   // #527: fiction weekday eyebrows
  h += '<div class="cv-grid">';
  for (const cell of cells) {
    h += `<div class="cv-cell${cell.inMonth ? '' : ' cv-out'}${cell.isToday ? ' cv-today-cell' : ''}">`
      + `<span class="cv-dom">${cell.dom}</span>`;
    cell.items.slice(0, 3).forEach(it => {
      h += `<div class="cv-chip">${mtCellHtml(node, String(model.rows[it.r]?.[0] || ''), 0)}</div>`;
    });
    if (cell.items.length > 3) h += `<div class="cv-more">+${cell.items.length - 3}</div>`;
    h += '</div>';
  }
  h += '</div>';
  if (undated.length)
    h += `<div class="cv-undated">${undated.length} row${undated.length === 1 ? '' : 's'} without a date (shown in Table view)</div>`;
  host.innerHTML = h;
  mtWireBaseChrome(host, node);
  host.querySelectorAll('.cv-btn').forEach(b => {
    const go = () => {
      const nav = +b.dataset.nav;
      const cur = _calMonthByNode.get(node.id) ?? dueDateToday();
      _calMonthByNode.set(node.id, nav === 0 ? dueDateToday() : addMonths(cur, nav));
      refreshTable(node);   // rebuilds the widget: restore focus to the same nav control
      mtHost(node.id)?.querySelector(`.cv-btn[data-nav="${nav}"]`)?.focus();
    };
    b.addEventListener('mousedown', e => { e.preventDefault(); e.stopPropagation(); go(); });
    b.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); go(); }
    });
  });
  return host;
}

function buildTableWidget(node, readOnly) {
  _longDecimalShown = null;   // #1584: the caller that puts this widget on screen says it (sayLongDecimalShown)
  const model = mtModelRead(node);   // paint-only — never mutated (views receive it read-only too)
  if (node.view?.kind === 'board') return buildBoardWidget(node, model, readOnly || !!node.qbase);
  if (node.view?.kind === 'cards') return buildCardsWidget(node, model, readOnly || !!node.qbase);
  if (node.view?.kind === 'calendar') return buildCalendarWidget(node, model, readOnly || !!node.qbase);
  const nc = model.aligns.length;
  const aCls = a => a==='center'?' mt-a-center':a==='right'?' mt-a-right':'';
  const ro = readOnly ? '' : ' contenteditable="true"';
  // Pin sized columns: width+min+max all = W overrides the default 64–340 auto range
  // (applied to every cell in the column so the column holds its width in auto layout).
  const colStyle = c => {
    const w = node.colW && node.colW[c];
    // border-box so the pinned px == measured (getBoundingClientRect) width — the
    // drag measures border-box, so set border-box too or presets/drag drift by ~25px.
    return (w > 0) ? ` style="box-sizing:border-box;width:${w}px;min-width:${w}px;max-width:${w}px"` : '';
  };
  const _colRoles = mtColRoles(node) || [];   // B4: inferred on query bases, hand-set on authored
  const lastData = mtLastDataRow(node, model);
  const align = model.aligns.map((a, c) => aCls(effectiveAlign(a, _colRoles[c], colIsNumeric(model.rows, c, lastData))));
  // Pre-compute which cells are formula-driven so they render read-only + Σ-tagged.
  const tblfmStr = readOnly ? '' : extractTblfm(node.text);
  const computedCells = new Set();
  if (tblfmStr) {
    const dims = { nrows: model.rows.length, ncols: nc };
    for (const f of parseTblfm(tblfmStr, dims)) {
      const t = f.target;
      if (t.kind === 'col')   { for (let r=1;r<model.rows.length;r++) computedCells.add(r+','+t.col); }
      else if (t.kind === 'row')   { for (let c=0;c<nc;c++) computedCells.add(t.row+','+c); }
      else if (t.kind === 'field') computedCells.add(t.row+','+t.col);
    }
  }
  // The Calculate "footer" is the last row when a @>$N= aggregate exists (there is no
  // separate footer construct — see mtApplyAggregate). Tag that row + its aggregate
  // cells so they style as a distinct summary footer and label each op by name.
  const totalRowIdx = mtHasFooter(tblfmStr) ? model.rows.length - 1 : -1;
  // Base header bar: the strip(s) atop the base (mtBaseChromeHtml). Whole-base ops live on the
  // base bullet's menu.
  let h = mtBaseChromeHtml(node, model, readOnly);
  // Inline (outline) collapse + row cap. When this base is the zoomed item, everything
  // shows; otherwise a collapsed base renders no grid and a capped one clamps the body.
  const _zoomed = focusedId === node.id;
  const _totalData = model.rows.length - 1 - (mtHasFooter(tblfmStr) ? 1 : 0);
  const _iv = baseInlineView(node.collapsed, node.baseRows, _totalData, _zoomed);
  if (_iv.collapsed) {
    // Collapsed: just the chrome + a summary/expand footer, no table at all.
    h += `<div class="mt-base-more" role="button" tabindex="0" aria-label="This base is collapsed. It has ${_totalData} row${_totalData === 1 ? '' : 's'}. Press Enter to zoom in and see it.">`
      + `<i class="fa-solid fa-table-cells" aria-hidden="true"></i> ${_totalData} row${_totalData === 1 ? '' : 's'} (collapsed)</div>`;
    const cHost = document.createElement('div');
    cHost.className = 'md-table-host mt-collapsed-host';
    cHost.dataset.id = node.id;
    cHost.innerHTML = h;
    mtWireBaseChrome(cHost, node);
    return cHost;
  }
  // One flat <table> (no thead/tbody) so the add-column cell's rowspan can cross
  // the whole grid — a rowspan can't span the thead↔tbody boundary.
  // UXP-19: the interactive base is role="grid" — HTML-AAM then maps its tr/th/td to
  // row/columnheader/gridcell for free, so the role is the only attribute needed for
  // the structure. The read-only render (search context) stays a native static table.
  h += '<div class="mt-scroll"><table class="md-table"' + (readOnly ? '' : ' role="grid" aria-label="Base"') + '>';
  // Header row: the column-control surface ("name-pill" model). The
  // editable name lives in a `.mt-name-pill`, which is ALSO the row-0 grid cell
  // (`.mt-cell` + data-r/data-c), so every cell nav/edit handler applies to it
  // unchanged. The surrounding `.mt-colhead` <th> is the menu+reorder zone — click
  // around the pill opens the Column menu, drag reorders — with the resize grip on its
  // right border. A computed (formula-targeted) header stays a plain read-only cell:
  // it can't be renamed.
  h += '<tr class="mt-headrow" data-r="0">';
  // The row-handle gutter is a pointer-only UI strip (drag/click), not data — hidden
  // from AT (the keyboard door to row ops is the cell context menu, Shift+F10).
  // Slice 4: a list table's rows are points, so it carries the same row handle as an authored base.
  const _qList = !!node.qbase && qbaseListScoped(node.qbase);
  const _rowh = !readOnly || _qList;
  if (_rowh) h += '<th class="mt-rowh mt-rowh-head" aria-hidden="true"></th>';
  const colComputed = c => { for (let r = 1; r <= lastData; r++) if (!computedCells.has(r+','+c)) return false; return lastData > 0; };
  for (let c=0;c<nc;c++) {
    const ch0 = computedCells.has('0,'+c);
    const nm = model.rows[0][c] || '';
    if (node.qbase) {
      // Slice 2: a query base's header is its sort door (mtWireQBaseSort). The state rides on the
      // <th> as aria-sort; the inner control keeps tabindex 0 because it is not a .mt-cell, so
      // the roving reset below never takes it out of the Tab order.
      const as = qbaseAriaSort(node.qbase.sort, c);
      h += `<th class="mt-cell mt-headcell${align[c]}" data-r="0" data-c="${c}"${as ? ` aria-sort="${as}"` : ''}${colStyle(c)}>`
         + `<span class="mt-qsort" data-c="${c}" role="button" tabindex="0" title="Sort by this column: ascending, descending, then document order. Right-click or Shift+F10 for column options">${mtInline(node, nm)}`
         + `<span class="mt-qsort-ind" aria-hidden="true">${as === 'ascending' ? ' ↑' : as === 'descending' ? ' ↓' : ''}</span></span></th>`;
    } else if (readOnly || ch0) {
      const ce = ch0 ? ' contenteditable="false" tabindex="0" aria-readonly="true"' : '';
      h += `<th class="mt-cell mt-headcell${align[c]}${ch0?' mt-computed':''}" data-r="0" data-c="${c}"${colStyle(c)}${ce}>${mtInline(node, nm)}</th>`;
    } else {
      h += `<th class="mt-colhead${align[c]}${colComputed(c) ? ' mt-col-computed' : ''}" data-c="${c}" draggable="true"${colStyle(c)} title="Drag to reorder · click for column options">`
         + `<span class="mt-cell mt-name-pill" data-r="0" data-c="${c}" contenteditable="true" role="textbox" aria-label="Column ${c+1} name" data-ph="Name">${mtInline(node, nm)}</span>`
         + `<span class="mt-col-open" aria-hidden="true" title="Column options">\u25be</span>`
         + `<span class="mt-col-resize" data-c="${c}" title="Drag to resize · double-click to auto-fit"></span>`
         + `</th>`;
    }
  }
  h += '</tr>';
  const _lastShown = _iv.shown;   // number of DATA rows to render inline (header excluded)
  // Phase C: a query base's plain-property columns write THROUGH to the source point, so
  // those cells (and only those) are editable inside the otherwise read-only grid.
  const _qFields = node.qbase ? qbaseColList(node.qbase.cols).map(x => x.field.trim()) : null;
  for (let r=1;r<model.rows.length;r++) {
    const isTotal = r === totalRowIdx;
    // clamp: skip data rows past the inline cap, but always keep the footer total row
    if (!isTotal && !_zoomed && r > _lastShown) continue;
    const nid = model.qids?.[r];
    h += `<tr data-r="${r}"${nid ? ` data-nid="${escQ(nid)}"` : ''}${isTotal ? ' class="mt-total-row"' : ''}>`;
    // The Calculate footer row is data-only (computed) and stays pinned last — no
    // reorder/menu handle; a plain inert stub keeps the column count aligned.
    if (_rowh) h += isTotal
      ? '<th class="mt-rowh mt-rowh-foot" aria-hidden="true"></th>'
      : `<th class="mt-rowh" data-r="${r}" draggable="true" title="Drag to reorder · click for row options" aria-hidden="true"></th>`;
    for (let c=0;c<nc;c++) {
      const cc = computedCells.has(r+','+c);
      // In the total row, an aggregated column's cell shows "<OpName> <value>" (the op
      // name via data-agg/CSS, value bold) instead of Σ; non-aggregated columns stay a
      // normal (blank) cell. Read-only is unchanged (it's still .mt-computed).
      const label = isTotal ? aggKindLabel(mtColAggKind(tblfmStr, c+1)) : '';
      if (label) {
        // ε: a formatted Number column formats its footer total too (money/measure/percent), so the
        // total reads like the cells above it. Display-only — the canonical aggregate lives in the
        // model/recompute and is never re-read from this HTML, so a formatted total is never persisted.
        const totRaw = model.rows[r][c] || '';
        const totFmt = node.colFmt?.[c];
        const totVal = totFmt != null && Number.isFinite(Number(String(totRaw).trim())) && String(totRaw).trim() !== ''
          ? escHtml(formatNumDisplay(Number(totRaw), totFmt)) : mtInline(node, totRaw);
        h += `<td class="mt-cell mt-computed mt-total-cell${align[c]}" data-r="${r}" data-c="${c}"${colStyle(c)} contenteditable="false" tabindex="0" aria-readonly="true" data-agg="${label}">${totVal}</td>`;
      } else if (isTotal) {
        // Footer row, non-aggregated column: data-only, never editable. Read-only like a
        // computed cell (so all the edit guards skip it) but blank and Σ-less.
        h += `<td class="mt-cell mt-computed mt-total-blank${align[c]}" data-r="${r}" data-c="${c}"${colStyle(c)} contenteditable="false" tabindex="0" aria-readonly="true"></td>`;
      } else {
        const qEdit = _qFields && qbaseFieldWritable(_qFields[c], node.qbase.scope);
        const qTitle = qEdit && _qFields[c] === 'title';   // slice 4: the Name cell renames its point
        const qTip = qTitle ? 'Edits rename the point' : `Edits write to the matching point's ${escQ(_qFields?.[c])} property`;
        h += `<td class="mt-cell${align[c]}${cc?' mt-computed' + (colComputed(c) ? '' : ' mt-computed-one'):''}${qEdit?' mt-qcell':''}" data-r="${r}" data-c="${c}"${colStyle(c)}${cc?' contenteditable="false" tabindex="0" aria-readonly="true"':(qEdit?` contenteditable="true" title="${qTip}"`:ro)}>${qTitle ? qbaseTitleHtml(nid) : mtCellHtml(node, model.rows[r][c]||'', c, _colRoles, r)}</td>`;
      }
    }
    h += '</tr>';
  }
  h += '</table></div>';
  if (_iv.clipped)
    h += `<div class="mt-base-more" role="button" tabindex="0" aria-label="${_iv.hidden} more row${_iv.hidden === 1 ? '' : 's'} not shown here. Press Enter to zoom in and see them all.">`
      + `<i class="fa-solid fa-angles-down" aria-hidden="true"></i> Zoom in to see ${_iv.hidden} more row${_iv.hidden === 1 ? '' : 's'}</div>`;

  const host = document.createElement('div');
  host.className = 'md-table-host';
  host.dataset.id = node.id;
  host.innerHTML = h;
  mtWireBaseChrome(host, node);
  mtWireQBaseEdit(host, node);   // Phase C: property cells write through (before the readOnly return)
  mtWireQBaseSort(host, node);   // slice 2: the header sorts (same readOnly-surviving placement)
  // Seed the roving tab stop (#443): exactly one cell carries tabindex 0 so Tab enters the
  // grid at a predictable cell (the first data cell, falling back to any cell — e.g. a
  // read-only query base whose only cells are computed). Applies to readOnly grids too.
  mtSetRovingCell(host, host.querySelector('.mt-cell[data-r="1"]') || host.querySelector('.mt-cell'));
  if (readOnly) return host;
  mtWireCells(host, node);
  mtInitGlobal();
  return host;
}

// #955: the cell edit/nav layer, shared by the table and the NON-TABLE views. It closes over only
// `host` and `node`.
//
// These handlers are not bound to <td> grid geometry: every one is delegated on `host` (a plain
// div) and finds its cell by closest('.mt-cell') with data-r/data-c read as LOGICAL MODEL
// COORDINATES: no rowIndex, no cellIndex, no closest('tr'), no HTMLTable API. The column name
// pill is a <span class="mt-cell" data-r="0"> inside a <th>, and it rides this entire layer with
// no branch anywhere. Interaction is net-new only where a view has no owning editor for its data
// (base-views-vision.md §0.2).
function mtWireCells(host, node) {

  // cell editing: show raw text on focus, render markdown on blur
  host.addEventListener('focusin', e => {
    const cell = e.target.closest('.mt-cell'); if (!cell) return;
    if (cell.classList.contains('mt-computed')) { mtPointerFocus = false; return; }
    mtClearSelection();
    forceIncludeId = node.id;
    const m = mtModelRead(node);
    // #1467: EDIT THE SOURCE, not the token. The model text holds `[[dice:key]]`; a person who
    // clicks in must see the `{2d6}` they typed, the same thing a point shows on enterEdit.
    // The token text is kept so an UNTOUCHED cell can be written back verbatim -- focusout below
    // always commits, and committing the shorthand would re-promote it into a NEW record, quietly
    // re-rolling a frozen roll just because someone clicked through the cell.
    const _cellRawTok = m.rows[+cell.dataset.r]?.[+cell.dataset.c] ?? '';
    cell.dataset.tokenVal = _cellRawTok;
    cell.textContent = unfoldTokensIn(_cellRawTok, node);
    cell.dataset.enterVal = cell.textContent;   // value on entry — for the focusout formula-signpost diff
    // #1387: the base's text as the edit BEGINS. It has to be captured here, not at focusout: the
    // per-keystroke input handler mtCommit()s into node.text on every character, so by focusout the
    // "before" is long gone. One entry per finished cell, not per keystroke — the same granularity
    // as a point's enterEdit/exitEdit pair.
    _mtCellEditStart = { id: node.id, text: node.text };
    // Keyboard-driven focus (Tab into the grid, arrow/Tab/Enter cell nav): select the
    // whole cell for type-to-overwrite. Pointer focus keeps the browser's click caret.
    if (!mtPointerFocus) mtSelectCellContents(cell);
    mtPointerFocus = false;
    showCellEditorPop(node, cell);   // FR-1: a Date/Status cell offers its values in a popover
  });
  host.addEventListener('input', e => {
    const cell = e.target.closest('.mt-cell'); if (!cell) return;
    if (cell.classList.contains('mt-computed')) return;
    mtNavSel = null;
    // Per-keystroke: reuse the parse from this session's LAST commit — mtCommit
    // serialized exactly that model into node.text, so re-parsing it back out on the
    // next keystroke was pure waste. The text check self-invalidates on any foreign
    // mutation between keystrokes (recompute, undo, a slash apply, another commit).
    const m = (_mtEditSession && _mtEditSession.id === node.id && _mtEditSession.text === node.text)
      ? _mtEditSession.model : mtModel(node);
    // A cell can outlive its row: deleting or shrinking the table detaches the focused cell, and
    // its pending input/focusout still runs with the old coordinates. Guarded here, in the one
    // handler both views share (#955).
    if (!m.rows[+cell.dataset.r]) return;
    m.rows[+cell.dataset.r][+cell.dataset.c] = cell.textContent;
    mtCommit(node, m);
    _mtEditSession = { id: node.id, model: m, text: node.text };   // key on the text just committed
    checkCellSlash(cell, node);
  });
  host.addEventListener('focusout', e => {
    const cell = e.target.closest('.mt-cell'); if (!cell) return;
    if (mtNavSel === cell) mtNavSel = null;
    if (slashState?.cell && slashState.content === cell) hideSlashMenu();
    if (cell.classList.contains('mt-computed')) return;
    let raw = cell.textContent;
    const enteredWith = cell.dataset.enterVal ?? '';   // value when the cell was focused
    delete cell.dataset.enterVal;
    // #1467: untouched -> write back the TOKEN we unfolded from, never the shorthand we showed.
    const _tok = cell.dataset.tokenVal; delete cell.dataset.tokenVal;
    if (_tok !== undefined && raw === enteredWith) raw = _tok;
    const m = mtModel(node);
    if (!m.rows[+cell.dataset.r]) return;   // the row went away under the caret (see the input guard)
    m.rows[+cell.dataset.r][+cell.dataset.c] = raw;
    mtCommit(node, m);
    // Promote typed {…} shorthand on exit, per cell — the same promote-on-blur model as
    // prose (and the same result the load path now produces). A typed {2d6}/{= …}/{Orc.HP}
    // becomes its pill; anything unpromotable stays literal text (the escape hatch).
    const promo = promoteCellShorthand(node, raw);
    if (promo.changed) {
      raw = promo.text;
      m.rows[+cell.dataset.r][+cell.dataset.c] = raw;
      mtCommit(node, m);
    }
    cell.innerHTML = mtCellHtml(node, raw, +cell.dataset.c, null, +cell.dataset.r);
    forceIncludeId = null;
    // P4: a spreadsheet-style `=…` formula typed into a cell is dead text here — bases
    // compute via the Column menu's Calculate/Formula (#+TBLFM:), not cell formulas.
    // Signpost it, but only when the value actually CHANGED this edit (the input handler
    // keeps the model synced every keystroke, so diff against the focus-in value, not the
    // model) — so tabbing through a cell that already holds `=…` text doesn't re-nag.
    if (raw !== enteredWith && looksLikeCellFormula(raw)) {
      flashHint('Cells hold values. For a formula, open the column menu and use Calculate or Formula.');
    }
    // B2: the final text is committed — the shared epilogue sheds records whose token
    // left the table (bases never pass through the non-base exitEdit prune), re-bumps
    // the generation past the promotion, and re-runs the recipe. Repaint the sibling
    // cells in place when it says so — rebuilding the widget here would steal focus
    // from the next-clicked cell (mtPatchCells skips the active element, so
    // cell-to-cell nav keeps focus). Never any of this in the per-keystroke handler.
    const repaint = mtCommitEpilogue(node);
    if (repaint) mtPatchCells(node, cell, repaint === 'tokens');
    // #939: a status/date value edit can change the auto-inferred column roles, which decide whether
    // Board/Calendar are enabled — repaint the switcher strip in place (no-op unless the value changed
    // and the base is in inference mode). Cheap; never touches cell focus.
    if (raw !== enteredWith) mtRefreshViewSwitcher(node);
    scheduleCellPopHide(cell);   // FR-1: close the role popover on a genuine focus-leave
    // B1: and referencing points ELSEWHERE repaint via a deferred, focus-aware render —
    // only when the value actually changed on a projecting base.
    // #1778: their pill text now, as exitEdit does; the deferred render skips while focus stays here.
    if (raw !== enteredWith && isVarBase(node)) { repaintComputedDependents(node.id); scheduleVarBaseRender(host); }
    // #1387: the edit is fully settled (commit, promote, epilogue) — record it as ONE text entry.
    if (_mtCellEditStart && _mtCellEditStart.id === node.id) {
      recordTextEdit(node.id, _mtCellEditStart.text, node.text);
      _mtCellEditStart = null;
    }
    scheduleReconcile();
  });

  // column menu toggle; row menu toggle (click the slim handle)
  host.addEventListener('click', e => {
    // click the header cell AROUND the name pill → Column menu.
    // Clicking the pill itself edits the name; the resize grip has its own gesture.
    const colhead = e.target.closest('.mt-colhead');
    if (colhead && !e.target.closest('.mt-name-pill') && !e.target.closest('.mt-col-resize')) {
      e.stopPropagation();
      showColPanel(node, +colhead.dataset.c, colhead);
      return;
    }
    const rh = e.target.closest('.mt-rowh');
    if (rh && rh.dataset.r) {
      e.stopPropagation();
      showRowPanel(node, +rh.dataset.r, rh);
    }
  });
  // #811: the touch door to the same Column menu — press and hold a column header
  // (a finger tap on the header lands on the name pill, which is name edit).
  if (IS_TOUCH) attachBaseHeaderTouchMenu(host, node);
  // column resize: drag the right-edge grip; double-click it to auto-fit (clear width)
  host.addEventListener('mousedown', e => {
    const grip = e.target.closest('.mt-col-resize'); if (!grip) return;
    e.preventDefault(); e.stopPropagation();
    const c = +grip.dataset.c;
    const headCell = host.querySelector(`th[data-c="${c}"]`); // the column header <th> (colhead / computed)
    const startW = Math.round(headCell?.getBoundingClientRect().width || node.colW?.[c] || 120);
    mtColResize = { nodeId: node.id, c, startX: e.clientX, startW };
    document.body.classList.add('mt-resizing');
  });
  host.addEventListener('dblclick', e => {
    const grip = e.target.closest('.mt-col-resize'); if (!grip) return;
    e.preventDefault(); e.stopPropagation();
    const wc = +grip.dataset.c;
    mtSetColWidth(node, wc, null); // auto-fit = clear the pinned width
    flashHint(baseStructMessage('col-width', { label: mtColLabel(mtModelRead(node), wc), n: wc + 1, width: null }));
  });
  // drag-reorder rows / columns via handle drag. The name pill (text edit) and the
  // resize grip are NOT drag handles — dragging the header cell AROUND them reorders.
  host.addEventListener('dragstart', e => {
    if (e.target.closest('.mt-name-pill') || e.target.closest('.mt-col-resize')) { e.preventDefault(); return; }
    const ch = e.target.closest('.mt-colhead'), rh = e.target.closest('.mt-rowh');
    if (ch) mtReorder = { kind:'col', from:+ch.dataset.c };
    else if (rh && rh.dataset.r) mtReorder = { kind:'row', from:+rh.dataset.r };
    else return;
    e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain','');
  });
  host.addEventListener('dragover', e => {
    if (!mtReorder) return;
    const sel = mtReorder.kind==='col' ? '.mt-colhead' : '.mt-rowh';
    const tgt = e.target.closest(sel);
    if (!tgt || (mtReorder.kind==='row' && !tgt.dataset.r)) return;
    e.preventDefault();
    host.querySelectorAll('.mt-dragover').forEach(x => x.classList.remove('mt-dragover'));
    tgt.classList.add('mt-dragover');
  });
  host.addEventListener('drop', e => {
    if (!mtReorder) return;
    e.preventDefault();
    const m = mtModel(node);
    if (mtReorder.kind==='col') {
      const ch = e.target.closest('.mt-colhead');
      if (ch) { const to=+ch.dataset.c, from=mtReorder.from; mtMoveItem(m.aligns, from, to); m.rows.forEach(r => mtMoveItem(r, from, to)); if (node.colW) mtMoveItem(node.colW, from, to); if (node.colRole) mtMoveItem(node.colRole, from, to); if (node.colFmt) mtMoveItem(node.colFmt, from, to); remapNodeColumns(node, { kind:'move', from, to }); mtCommit(node,m); }
    } else {
      const rh = e.target.closest('.mt-rowh');
      if (rh && rh.dataset.r) { mtMoveItem(m.rows, mtReorder.from, +rh.dataset.r); mtCommit(node,m); }
    }
    mtReorder = null; mtClearSelection(); refreshTable(node);
  });
  host.addEventListener('dragend', () => {
    mtReorder = null;
    host.querySelectorAll('.mt-dragover').forEach(x => x.classList.remove('mt-dragover'));
  });
  // begin a rectangular cell selection
  host.addEventListener('mousedown', e => {
    const cell = e.target.closest('.mt-cell'); if (!cell) return;
    mtPointerFocus = true; // the focusin this press causes keeps the click caret
    mtNavSel = null;
    // the header row (the name pills) is the column-control surface, not part of a
    // rectangular data selection — a header drag reorders the column instead.
    if (+cell.dataset.r === 0) return;
    mtDrag = { nodeId:node.id, r0:+cell.dataset.r, c0:+cell.dataset.c, started:false };
  });
  host.addEventListener('mouseup', () => { mtPointerFocus = false; });

  // keyboard cell navigation (UXP-2). Tab/Shift+Tab/Enter move between cells; the
  // focusout/focusin handlers above do the commit + #+TBLFM recompute + repaint (the
  // same path a mouse click between cells already exercises). Pipe-table cells are
  // single-line — serializeTable collapses '\n' to a space — so an in-cell break can't
  // round-trip; Enter = down a row, Shift+Enter = up a row (Excel/Sheets convention),
  // never inserts one. Arrows also navigate: ↑/↓ move a row (exiting the base to the
  // adjacent outline point at the top/bottom edge), ←/→ move a column (stopping at the
  // left/right edge). Like ↑/↓, ←/→ move the caret within the cell text first and only
  // jump cells at the text boundary (Tab/Enter stay inside — they edit; arrows
  // navigate). While the "@" insert menu is open on a cell, keys drive the menu.
  host.addEventListener('keydown', e => {
    mtPointerFocus = false; // typing means any pointer-press gesture is over
    const cell = e.target.closest('.mt-cell'); if (!cell) return;
    // Shift+F10 / the Menu (ContextMenu) key on any focused cell → the cell's context
    // menu: the Column sections plus, on a data row, the Row sections (insert/move/
    // delete row), the keyboard door for BOTH axes (not Cmd+M,
    // which collides with macOS minimize). The base menu is reached from the base's
    // bullet (Shift+F10 there) — a clean split: cell focused → cell context menu,
    // bullet focused → base menu. The row handle's click menu stays the pointer path.
    if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
      e.preventDefault();
      const c = +cell.dataset.c;
      showColPanel(node, c, host.querySelector(`th[data-c="${c}"]`) || cell, +cell.dataset.r);
      return;
    }
    if (slashState?.cell && slashState.content === cell && isSlashMenuOpen()) {
      if (e.key==='ArrowDown') { e.preventDefault(); slashMove(1); return; }
      if (e.key==='ArrowUp')   { e.preventDefault(); slashMove(-1); return; }
      if (e.key==='Enter'||e.key==='Tab') { e.preventDefault(); slashApply(); return; }
      if (e.key==='Escape')    { e.preventDefault(); hideSlashMenu(); return; }
    }
    // intentional selection keys: lift the nav-selection flag so the toolbar may show
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') { mtNavSel = null; return; }
    if (e.shiftKey && !e.altKey && (e.key.startsWith('Arrow') || e.key === 'Home' || e.key === 'End')) { mtNavSel = null; return; }   // Alt+Shift+Arrow is the insert chord (below), not cell-selection
    // LEAN FLOOR phase 3: Alt+Arrow MOVES the focused column (left/right) or row (up/down) — a
    // menu-free keyboard twin of the column-panel's Move. Same
    // Alt+Arrow=move convention as the outline. The mtMove* fns guard bounds + re-render; re-focus the
    // cell at its new position so a chain of moves works. (Header row 0 / the footer are protected.)
    if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.key.startsWith('Arrow')) {
      const r = +cell.dataset.r, c = +cell.dataset.c;
      const m = mtModel(node);
      if (e.key === 'ArrowLeft' && c > 0)                       { e.preventDefault(); mtMoveCol(node, c, -1, r); return; }   // #1400: the op lands + says it
      if (e.key === 'ArrowRight' && c < m.aligns.length - 1)    { e.preventDefault(); mtMoveCol(node, c, 1, r);  return; }
      if (e.key === 'ArrowUp' && r > 1)                         { e.preventDefault(); mtMoveRow(node, r, -1, c); return; }   // #1400: the op lands + says it
      if (e.key === 'ArrowDown' && r > 0 && r < mtLastDataRow(node, m)) { e.preventDefault(); mtMoveRow(node, r, 1, c); return; }
      return;   // an out-of-range Alt+Arrow is a no-op (don't fall through to caret nav)
    }
    // LEAN FLOOR phase 3: Alt+R cycles the focused COLUMN's display role (Plain → Status → Date →
    // Number → …), the menu-free twin of the column panel's "Show as". Status/Date are what gate Board
    // / Calendar entry, so this is the keyboard door into those views. Flash the new role (P4 — no menu
    // to show it) + re-focus the same cell so a chain of Alt+R works. Shift+Alt+R cycles backward.
    if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === 'r' || e.key === 'R')) {
      e.preventDefault();
      const r = +cell.dataset.r, c = +cell.dataset.c;
      const next = cycleColRole((mtColRoles(node) || [])[c] || null, e.shiftKey ? -1 : 1);   // #922: cycle from the EFFECTIVE role
      mtSetColRole(node, c, next);
      mtFocusCell(node, r, c);
      // #1401: mtSetColRole flashes for both doors; a flash here would fire twice and talk over
      // the status warning.
      return;
    }
    // LEAN FLOOR phase 3: Alt+Shift+Arrow INSERTS a column (←/→ = left/right of this cell) or a row
    // (↑/↓ = above/below), the menu-free twin of the column panel's Insert. The arrow
    // gives axis + side. Re-focus so the new empty cell is ready to type; flash to confirm (P4, no menu).
    // A row insert on the header (r===0) is skipped (rows go around DATA rows); mtInsert* are footer-aware.
    if (e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey && e.key.startsWith('Arrow')) {
      e.preventDefault();
      const r = +cell.dataset.r, c = +cell.dataset.c;
      // #1400: the landing and the sentence live IN the ops, so both doors get them and cannot
      // drift apart. The row ops take the column to land in, which is the one this cell is already
      // in -- the keyboard door knows it and the menu doors do not.
      if (e.key === 'ArrowLeft')  { mtInsertCol(node, c, 'left');  return; }
      if (e.key === 'ArrowRight') { mtInsertCol(node, c, 'right'); return; }
      if (r > 0 && e.key === 'ArrowUp')   { mtInsertRow(node, r, 'above', c); return; }
      if (r > 0 && e.key === 'ArrowDown') { mtInsertRow(node, r, 'below', c); return; }
      return;   // header row +Up/Down, or any other case → no-op (don't fall through)
    }
    // LEAN FLOOR phase 3: Alt+, / Alt+. steps the focused COLUMN narrower / wider (the < / > keys) — the
    // keyboard twin of the fine resize DRAG (the coarse Narrow/Medium/Wide/Fit live in the Width menu).
    // Base = the pinned width, or the measured rendered width when the column is auto (so the first press
    // feels natural). stepColW clamps [MIN,MAX] and returns null at an edge → flash. Re-focus the cell.
    if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && (e.key === ',' || e.key === '.' || e.key === '<' || e.key === '>')) {
      e.preventDefault();
      const r = +cell.dataset.r, c = +cell.dataset.c;
      const pinned = node.colW && node.colW[c];
      const base = pinned != null ? pinned : (host.querySelector(`th[data-c="${c}"]`)?.getBoundingClientRect().width || 160);
      const wider = (e.key === '.' || e.key === '>');
      const next = stepColW(base, wider ? 1 : -1);
      if (next == null) { flashHint(wider ? 'Column is at its widest.' : 'Column is at its narrowest.'); return; }
      mtSetColWidth(node, c, next);
      mtFocusCell(node, r, c);   // the keyboard door keeps YOUR cell, not the header
      // #1415: the same sentence the menu uses, so the two doors onto one write share their copy.
      flashHint(baseStructMessage('col-width', { label: mtColLabel(mtModelRead(node), c), n: c + 1, width: colWidthLabel(next) }));
      return;
    }
    if (e.key.startsWith('Arrow') && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
      const r = +cell.dataset.r, c = +cell.dataset.c;
      const m = mtModel(node);
      // a navigation-placed full selection acts like a spreadsheet cursor: arrows move
      // cells directly; computed cells (no caret) always navigate
      const navState = (mtNavSel === cell && !window.getSelection()?.isCollapsed)
        || cell.classList.contains('mt-computed');
      const sel = window.getSelection();
      if (e.key === 'ArrowDown') {
        if (!navState && !isAtLastLine(cell)) return;
        e.preventDefault();
        if (r < m.rows.length - 1) { mtFocusCell(node, r + 1, c); }
        else                        { navigateToNext(node.id); }
      } else if (e.key === 'ArrowUp') {
        if (!navState && !isAtFirstLine(cell)) return;
        e.preventDefault();
        if (r > 0) { mtFocusCell(node, r - 1, c); }
        else       { navigateToPrev(node.id); }
      } else if (e.key === 'ArrowRight') {
        const atEnd = navState || (sel?.isCollapsed && getCaretOffset(cell) >= (cell.textContent?.length ?? 0));
        if (!atEnd) return;           // move the caret within the cell text first
        e.preventDefault();
        if (c < m.aligns.length - 1) mtFocusCell(node, r, c + 1); // else stop at the right edge
      } else if (e.key === 'ArrowLeft') {
        const atStart = navState || (sel?.isCollapsed && getCaretOffset(cell) === 0);
        if (!atStart) return;         // move the caret within the cell text first
        e.preventDefault();
        if (c > 0) mtFocusCell(node, r, c - 1); // else stop at the left edge
      }
      return;
    }
    if (e.key !== 'Tab' && e.key !== 'Enter') return;
    e.preventDefault();
    const m = mtModel(node);
    const lastRow = m.rows.length - 1, lastCol = m.aligns.length - 1;
    // The Calculate footer (when present) is the last row and is data-only: new rows go
    // ABOVE it, and the "add a row" boundary is the last DATA row, not the footer.
    const hasFooter = mtHasFooter(extractTblfm(node.text));
    const dataLastRow = hasFooter ? lastRow - 1 : lastRow;
    const r = +cell.dataset.r, c = +cell.dataset.c;
    if (e.key === 'Tab' && !e.shiftKey) {
      if (r === dataLastRow && c === lastCol) {    // last data row bottom-right → add a row, land in its first cell
        const mm = mtModel(node);
        mm.rows[r][c] = cell.textContent;          // commit the cell we're leaving before rebuild
        const insertAt = hasFooter ? mm.rows.length - 1 : mm.rows.length; // before the footer
        mm.rows.splice(insertAt, 0, Array(mm.aligns.length).fill(''));
        mtCommit(node, mm);
        refreshTable(node);
        mtFocusCell(node, insertAt, 0);
      } else if (c === lastCol) {                  // row end → next row, first cell
        mtFocusCell(node, r + 1, 0);
      } else {                                     // → next cell right
        mtFocusCell(node, r, c + 1);
      }
    } else if (e.key === 'Tab' && e.shiftKey) {
      if (r === 0 && c === 0) return;              // very first cell → stop
      if (c === 0) mtFocusCell(node, r - 1, lastCol); // row start → previous row, last cell
      else mtFocusCell(node, r, c - 1);            // ← previous cell left
    } else if (e.shiftKey) {                       // Shift+Enter → up one row, same column; stop at top row
      if (r > 0) mtFocusCell(node, r - 1, c);
    } else {                                        // Enter → down one row, same column; stop at last DATA row (not the footer)
      if (r < dataLastRow) mtFocusCell(node, r + 1, c);
    }
  });

}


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
    if (!mtSel) return;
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

// Total descendant count for a node's collapse-count badge. Memoized on _varsVer (#451
// item 6): every collapsed visible row calls this per render, and each call is a full
// subtree walk — so on a large doc the render re-walks the same subtrees every frame. The
// count only changes on a structural edit, which bumps _varsVer (markDirty), so a
// generation-guarded per-node Map is safe. The recursion reuses cached children for free.
// Keyed by node OBJECT, so a foreign tree's nodes never collide with the live doc's (#1581).
let _descCache = new Map(), _descCacheVer = -1; // doc-cache: countDescendants (per-node; see DOC_CACHES)
regDocCache('countDescendants', {});
function countDescendants(n) {
  if (_descCacheVer !== _varsVer) { _descCache = new Map(); _descCacheVer = _varsVer; }
  const hit = _descCache.get(n);
  if (hit !== undefined) return hit;
  let c = n.children.length;
  for (const ch of n.children) c += countDescendants(ch);
  _descCache.set(n, c);
  return c;
}

function renderRow(r) {
  const { node, depth, parent } = r;
  const opts = { searchCtx: r.searchCtx, highlight: r.highlight };
  const div = document.createElement('div');
  div.style.paddingLeft = (depth * IND) + 'px';
  div.style.setProperty('--depth-w', (depth * IND) + 'px');
  const visKids = node.children.filter(isVisible);
  div.className = [
    'node',
    `nt-${node.type}`,
    visKids.length ? 'has-children' : '',
    node.collapsed  ? 'collapsed' : '',
    node.folded && node.type === 'para' ? 'folded' : '',   // para collapsed to its first line
    node.noexport   ? 'nt-noexport' : '',                  // #954: a faint cue that this point is left out of prose export
    node.checked    ? 'checked' : '',
    opts.searchCtx  ? 'search-ctx' : '',
    selectedIds.has(node.id) ? 'node-selected' : '',
  ].filter(Boolean).join(' ');
  div.dataset.id = node.id;
  // UXP-19: flat-tree treeitem semantics. Level/position attributes carry the
  // hierarchy the flat virtualized DOM can't; aria-expanded only on parents;
  // aria-selected mirrors multi-select (kept in sync by updateSelVisuals).
  div.setAttribute('role', 'treeitem');
  // #1822: named by its text alone. Unnamed, the name was computed from every descendant, so each
  // row read its controls first ("Collapse Point actions ...") and an add door repeated the text.
  // #1824: the id is what #vlist's aria-activedescendant points at.
  div.id = 'row-' + node.id;
  div.setAttribute('aria-label', rowSpokenName(node));
  div.setAttribute('aria-level', String(depth + 1));
  if (r.pos) {
    div.setAttribute('aria-posinset', String(r.pos));
    div.setAttribute('aria-setsize', String(r.size));
  }
  if (visKids.length) div.setAttribute('aria-expanded', String(!node.collapsed));
  div.setAttribute('aria-selected', selectedIds.has(node.id) ? 'true' : 'false');

  const row = document.createElement('div');
  row.className = 'node-row';

  // collapse btn — single ▶ rotated 90° via CSS when expanded; count badge when collapsed
  const colBtn = document.createElement('span');
  colBtn.className = 'collapse-btn';
  colBtn.title = node.collapsed ? 'Expand' : 'Collapse';
  colBtn.setAttribute('role', 'button');
  colBtn.setAttribute('tabindex', '-1');
  colBtn.setAttribute('aria-label', node.collapsed ? 'Expand' : 'Collapse');
  colBtn.setAttribute('aria-expanded', String(!node.collapsed));
  const chevron = document.createElement('span');
  chevron.className = 'col-chevron';
  chevron.textContent = '▶';
  colBtn.appendChild(chevron);
  if (node.collapsed && visKids.length) {
    const badge = document.createElement('span');
    badge.className = 'collapse-count';
    badge.textContent = countDescendants(node);
    colBtn.appendChild(badge);
  }
  colBtn.addEventListener('click', () => toggleCollapse(node.id));
  colBtn.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleCollapse(node.id); } });

  // bullet area
  const bullet = document.createElement('span');
  bullet.className = 'bullet' + (node.type === 'base' ? ' bullet-base' : '');

  if (node.type === 'base') {
    // A base's bullet is the /base grid icon (signals "this point is a base"). It still
    // behaves like any bullet — click zooms in, hover/long-press opens the base menu.
    // A custom CSS glyph: a single narrow column of stacked cells. It signals "rows of
    // data" (a base) while keeping a dot-like slim footprint, so it sits in the bullet
    // gutter without the weight/width of the 12px Font Awesome grid icon. Three <i> rungs.
    const ic = document.createElement('span');
    ic.className = 'bullet-base-ic';
    ic.setAttribute('aria-hidden', 'true');
    ic.innerHTML = '<i></i><i></i><i></i>';
    bullet.appendChild(ic);
  } else {
    const dot = document.createElement('span');
    dot.className = 'bullet-dot';
    bullet.appendChild(dot);
  }

  // (No rail checkbox — a to-do's checkbox renders from its `- [ ]` markdown in
  // the content, via the same md-task path every task list already uses.)

  if (!opts.searchCtx) {
    // Bullet is a button that opens the point-actions menu (UXP-14). tabindex=-1 keeps
    // it out of the Tab order (it'd flood the virtual list); it's reached by Shift+F10 /
    // the Menu key from the focused point (onKeyDown), then operated from the keyboard.
    bullet.setAttribute('role', 'button');
    bullet.setAttribute('tabindex', '-1');
    bullet.setAttribute('aria-haspopup', 'menu');
    // A paragraph's bullet-click FOLDS it to the first line instead of zooming: zooming into a
    // paragraph (a leaf of prose, rarely a container) is a degenerate view swap, so the gesture
    // is repurposed to the useful action. Its accessible name states that action.
    const isPara = node.type === 'para';
    bullet.setAttribute('aria-label', node.type === 'base' ? 'Base actions'
      : isPara ? (node.folded ? 'Show the full paragraph' : 'Collapse paragraph to its first line')
      : 'Point actions');
    // #1343: click(zoom) / Enter-Space(menu) / 200ms-hover(menu) — extracted so the corkboard cards reuse the
    // identical gestures. Touch long-press + drag are still wired here.
    attachBulletMenuGestures(bullet, node);
    if (IS_TOUCH) attachBulletTouchGestures(bullet, node);
    attachDragHandlers(bullet, row, node);
  }

  // content
  const content = document.createElement('div');
  content.className = 'node-content';
  const isDivider = node.type === 'divider';
  const isTable = node.type === 'base';
  // Tables manage their own cell-level edit; contenteditable is only enabled when
  // the user enters raw-markdown text-edit mode (toggled in enterEdit/exitEdit).
  content.contentEditable = (opts.searchCtx || isTable) ? 'false' : 'true';
  content.spellcheck = !isTable;
  content.dataset.id = node.id;
  // #1823: the surface a user types in is a multi-line text field to AT, not an unnamed generic.
  // A base hosts its own grid, and a search-context row is read-only, so neither is a textbox.
  if (!opts.searchCtx && !isTable) {
    content.setAttribute('role', 'textbox');
    content.setAttribute('aria-multiline', 'true');
    content.setAttribute('aria-label', isDivider ? 'Section label' : 'Point');
  }
  // UXP-104: the empty-point placeholder is the first-open front door to the syntax (P2).
  // A blank canvas must cue that /, @, [[ exist, not just say "Start writing…". Shown at the
  // structural entry points a newcomer lands on (top level + a parent's first child); deeper
  // empties stay unlabeled so an experienced user isn't nagged on every new point.
  const isEntryPoint = depth === 0 || (parent && parent.children[0] === node);
  // The entry-point + para placeholders TEACH the syntax, and how much shows TRACKS THE GUIDANCE
  // DIAL: only Guided teaches, since Standard and Lean are both "past hints" tiers. The
  // 'Section label…' placeholder
  // stays every tier — it NAMES the field (a label), not a helper.
  const paraHint  = isGuided() ? 'Prose block. Enter = line break · ⇧+Enter = new point' : '';
  // Guided names the four moves in one plain line (write, then / @ { for format/insert/compute).
  // Standard/Lean show nothing: a returning user sees a blank canvas,
  // not a whisper.
  const entryHint = isGuided() ? 'Write, format with /, insert with @, or make a live pill with {' : '';
  content.dataset.ph = isDivider ? 'Section label…' : node.type === 'para' ? paraHint : (isEntryPoint ? entryHint : '');
  if (isTable) {
    // The "Edit as markdown" affordance lives in the base menu (the bullet icon).
    content.appendChild(buildTableWidget(node, !!opts.searchCtx || isQueryBase(node))); sayLongDecimalShown();
  } else {
    content.innerHTML = renderContentHTML(node); applyPillTitlePolicy(content);
    // completion cue (#646): if this row's parent owns a COMPUTED clock ([o /M]) and this
    // point's done-ness is what fills it, append a muted ● — "this is the one that finished
    // it." Render-only (a relationship, never in node.text), so it is not exported. Cheap:
    // guarded on the parent text carrying "[o /" before any tally work.
    if (!opts.searchCtx && parent && /\[o \//.test(parent.text || '')) {
      const cued = clockCompletionCue(parent, node);
      if (cued) {
        const cue = document.createElement('span');
        cue.className = 'clock-done-cue';
        cue.textContent = CLOCK_RING[4];
        cue.setAttribute('aria-label', 'Completes the clock');
        content.appendChild(cue);
      }
    }
  }

  if (!opts.searchCtx) attachContentEvents(content, node);

  // Edit-on-click is the CONTENT BOX's job, not the whole row's. `.node-content` is flex:1, so it already
  // fills the column to the right of the bullet gutter — a click anywhere on the point's text box (including
  // the empty space past a short line) lands on it and enters edit via its own handler. A click in the bullet
  // gutter / left margin / inter-row padding never enters edit.

  if (isDivider && !opts.searchCtx) {
    row.addEventListener('mouseenter', () => { if (node.text) div.classList.add('div-reveal'); });
    row.addEventListener('mouseleave', () => { if (!content.dataset.editing) div.classList.remove('div-reveal'); });
  }

  if (opts.highlight) highlightContent(content, searchQuery);

  if (node.type === 'ol') {
    const num = document.createElement('span');
    num.className = 'ol-num';
    num.textContent = olNum(node, parent) + '.';
    row.append(colBtn, bullet, num, content);
  } else {
    row.append(colBtn, bullet, content);
  }
  div.appendChild(row);
  // per-point note: render when present (and globally shown), or when this point's
  // note editor was just opened (noteEditId — also the indicator's reveal path,
  // which is why it overrides a hidden toggle) so an empty editor can appear
  if ((showNotes && node.note) || noteEditId === node.id) {
    div.appendChild(buildNoteRow(node, opts));
  } else if (node.note && !opts.searchCtx) {
    // notes hidden: a whisper-level trailing mark says "this point has a note"
    // (P4 — hiding must not be silent). Display-mode only: enterEdit regenerates
    // the content from node.text, so it can never leak into the edit buffer.
    appendNoteIndicator(content, node);
  }
  if (hasVisibleProps(node)) { // #494: not just props?.length — timestamp-only props render nothing
    div.appendChild(buildPropsRow(node, opts));
  }
  if (!opts.searchCtx) { maybeAddRowAffordance(node, row); maybeAddFieldAffordance(node, row); maybeAddCardAffordance(node, row); }   // #1240/#1334: "+ Add" / "+ property" / "+ Card" doors
  return div;
}

// The hidden-note indicator: a tiny trailing glyph inside the display-mode
// content (contenteditable=false, like pills). Click / Enter / Space reveals
// that one note for viewing/editing while the global toggle stays off.
function appendNoteIndicator(content, node) {
  const ind = document.createElement('span');
  ind.className = 'note-ind';
  ind.contentEditable = 'false';
  ind.setAttribute('role', 'button');
  ind.setAttribute('tabindex', '-1');
  ind.setAttribute('aria-label', 'Show note');
  ind.title = 'Show note';
  ind.dataset.noteId = node.id;
  setIcon(ind, NOTE_ICON);
  // sit inline after the text: append into the last block element when there is one
  const last = content.lastElementChild;
  (last && /^(P|LI|H[1-6]|BLOCKQUOTE)$/.test(last.tagName) ? last : content).appendChild(ind);
}
