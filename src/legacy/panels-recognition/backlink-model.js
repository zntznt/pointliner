
// ─── backlinks panel ─────────────────────────────────────────────────────────
let blNodeId = null, blHideTimer = null;

function scheduleBlHide() {
  clearTimeout(blHideTimer);
  blHideTimer = setTimeout(() => {
    // UXP-54: focus moved into a docked panel (ANY docked panel, not just this one) keeps this one
    // open. The strips are two views of the same point, so stepping into the other one with F6 must
    // not collapse this one out from under the ring mid-cycle (#1465 C2).
    if (focusedDockedPanel()) return;
    // keep open while an editable point header holds focus: outline rows (.node-content)
    // or the zoomed-in title (.zoom-title), which is a separate hand-rolled editor.
    const ae = document.activeElement;
    if (ae?.classList.contains('node-content') || ae?.classList.contains('zoom-title')) return;
    // The title's refs live in flow under the note, so focus leaving a child has nothing to revert
    // to: the strip's only job under a zoom is a child's own refs, and losing focus ends that. Routed
    // through updateBlPanel so the one visibility decision stays in one place (#953).
    if (zoomRoot.id != null) { updateBlPanel(zoomRoot.id); return; }
    hideBlPanel();
  }, 150);
}

// Adjust outline padding-bottom so the open footer panels push the outline upward
// (mirrors the toolbar ResizeObserver's syncBodyPad pattern at the top).
function syncBodyPadBottom() {
  const on = id => document.getElementById(id)?.classList.contains('on')
    ? document.getElementById(id).offsetHeight : 0;
  const fnH = on('fn-panel'), blH = on('bl-panel'), varH = on('var-panel');
  const qbH = quickBarHeight();
  // var-panel (z-52) overlays fn+bl when open — take the max
  const total = varH > 0 ? (varH + qbH + 8) : (fnH + qbH + blH + (fnH + blH > 0 ? 8 : 0));
  const outline = document.getElementById('outline');
  if (!outline) return;
  // Guard: panels never consume more than (viewport - toolbar - 120px) so the
  // outline keeps a minimum usable height.
  const toolbarH = document.getElementById('toolbar')?.offsetHeight || 44;
  const maxPad = Math.max(0, window.innerHeight - toolbarH - Math.max(120, window.innerHeight * 0.22));
  outline.style.paddingBottom = total ? Math.min(total, maxPad) + 'px' : '';
}
function syncBlPanelBottom() {
  const bl = document.getElementById('bl-panel');
  if (!bl) return;
  const fn = document.getElementById('fn-panel');
  const fnH = (fn?.classList.contains('on')) ? fn.offsetHeight : 0;
  const open = bl.classList.contains('on');
  const base = fnH + (open ? currentBottomPanelFloorPx() : 0);
  bl.style.bottom = (open ? base : 0) + 'px';
}

// Gather a point's inbound references: same-doc backlinks + unlinked mentions, plus the cross-doc
// twins when a workspace is connected. `has` is the show/hide signal used by updateBlPanel.
function blGather(nodeId) {
  const idx = collectLinks();
  const sources = (idx.backlinks[nodeId] || []).map(sid => nodeById(sid)).filter(Boolean);
  // CF-4: inbound links from OTHER workspace docs (same-doc sources come from collectLinks).
  const cross = (docLocation.directory && workspaceIndex) ? workspaceBacklinks(root.docId, nodeId, workspaceIndex) : [];
  // A walk of every point in the document, testing each one's RENDERED text. O(N), ~230ms at 50k
  // points on a cold generation — the reason the in-flow section never calls this from render().
  const unlinked = collectUnlinkedRefs(nodeId);
  // backlog #3: unlinked mentions of this point in OTHER folder docs (view-only, no auto-link).
  const crossUnlinked = (docLocation.directory && workspaceIndex) ? collectCrossUnlinkedRefs(nodeById(nodeId), root.docId, workspaceIndex) : [];
  return { sources, unlinked, cross, crossUnlinked, has: (sources.length + unlinked.length + cross.length + crossUnlinked.length) > 0 };
}

// #953: the inbound-refs answer is now drawn in TWO places — the bottom strip (caret-driven, the
// outline view) and an in-flow section at the foot of a zoomed note. This is the one model both
// render from, so the headings, the counts and the empty copy cannot drift apart. Pure: it takes
// blGather's output and returns a render script, no DOM, no globals.
//
// The rules it carries:
//   * "Linked from" counts SAME-DOC + CROSS-DOC sources together (CF-4), and is always present,
//     title-only at zero (925a) — never a hidden section, never an empty box.
//   * "Unlinked references" is likewise always present, but its divider is suppressed when there
//     is nothing above it to divide from (a lone rule reads as broken UI).
//   * The cross-doc unlinked section appears only when it has rows (it is folder-only, so an
//     always-on heading would advertise a feature most documents cannot use).
// `inflow` adds one thing the strip never needed: a sentence when the whole section is empty. A
// docked strip can say nothing and just be short; a section sitting in the page cannot (P4).
function blSectionModel(d, opts) {
  const inflow = !!(opts && opts.inflow);
  // `pending` is the in-flow section's first paint, before the O(N) mentions walk has run. The
  // mention sections are OMITTED rather than shown as zero: "Unlinked references" with no count
  // is the honest zero state, and printing it before anything has been counted would be a claim
  // the app has not checked (P4). Same reason the empty line waits.
  const pending = !!(opts && opts.pending);
  const sources = (d && d.sources) || [], cross = (d && d.cross) || [];
  const unlinked = (d && d.unlinked) || [], crossUnlinked = (d && d.crossUnlinked) || [];
  const linked = sources.length + cross.length;
  const sections = [{ kind:'linked', heading:null, count:linked, rows:linked }];
  if (!pending) sections.push({ kind:'unlinked',
    heading:'Unlinked references' + (unlinked.length ? ` · ${unlinked.length}` : ''),
    divider: linked > 0, rows:unlinked.length });
  if (!pending && crossUnlinked.length) sections.push({
    kind:'crossUnlinked', heading:`Unlinked references in other documents · ${crossUnlinked.length}`,
    divider:true, rows:crossUnlinked.length });
  return {
    header: linked ? `Linked from · ${linked}` : 'Linked from',
    linked, sections,
    // Nothing inbound AND nothing to link: every section above would render zero rows.
    pending,
    empty: !!inflow && !pending && linked + unlinked.length + crossUnlinked.length === 0,
  };
}

// #953: blGather is not cheap — it walks the whole tree in collectUnlinkedRefs and every folder
// document in the two cross-doc collectors. As a caret-driven strip it ran only when the focused
// point CHANGED; in flow it would run on every render.
//
// What this memo is actually for, after measuring: NOT the render path (nothing expensive runs
// there any more — buildZoomBacklinks defers everything on a cold generation, and defeating this
// memo moves the benchmark by ~0.2ms). It is the "can I paint now?" signal. A hit means the answer
// is already known, so the section draws complete and instantly; a miss means deferring, which
// costs a visible blank-then-fill. Without it EVERY render would defer, including the ones that
// changed nothing (a collapse, a view toggle). It also collapses repeat fills within a generation.
//
// The key is (_varsVer, workspaceIndex.gen, nodeId), not _varsVer alone: `cross` and `crossUnlinked` come
// from workspaceIndex, and a folder rescan bumps the workspace generation WITHOUT touching
// _varsVer, so a _varsVer-only memo would serve stale cross-doc rows. That is also why this cannot
// go through makeDocCache, which keys on _varsVer only.
let _zblVer = -1, _zblGen = -1, _zblId = null, _zblData = null;   // doc-cache: zoomBacklinks (see DOC_CACHES)
regDocCache('zoomBacklinks', {
  read: () => blGatherCached(zoomRoot.id),
  reset: () => { _zblVer = -1; _zblGen = -1; _zblId = null; _zblData = null; },
});
// A memo READ that never computes: the in-flow section uses it to decide whether the full gather
// is already available (paint it all at once) or has to be filled in off the render path.
function blGatherWarm(nodeId) {
  const gen = workspaceIndex ? (workspaceIndex.gen || 0) : 0;
  return (_zblVer === _varsVer && _zblGen === gen && _zblId === nodeId && _zblData) ? _zblData : null;
}
function blGatherCached(nodeId) {
  const gen = workspaceIndex ? (workspaceIndex.gen || 0) : 0;
  if (_zblVer === _varsVer && _zblGen === gen && _zblId === nodeId && _zblData) return _zblData;
  // No subject (not zoomed, or the point is gone) still fills the slot with a FRESH empty gather
  // rather than a shared constant: the registry's derived test reads every cache through `read`
  // and requires identity within a generation and a new object after a bump. A shared frozen
  // blank would pass the first half and fail the second, and would be a lie besides.
  const node = nodeId ? nodeById(nodeId) : null;
  _zblData = node ? blGather(nodeId) : { sources: [], unlinked: [], cross: [], crossUnlinked: [], has: false };
  _zblVer = _varsVer; _zblGen = gen; _zblId = nodeId;
  return _zblData;
}
