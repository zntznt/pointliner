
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
