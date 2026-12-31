
// ─── link graph (#516: the browsable recognition surface) ─────────────────────
// A full-viewport overlay drawing the document's internal links as a node-link web,
// so a long campaign / large note set is recallable by LOOKING, not only searching.
// SVG (not the app's usual divs) because edges are lines — the one place SVG earns
// its keep over positioned divs; it stays self-contained (no library, CSP-clean).
// The layout is the pure graphModel/graphLayout cores; this function is only paint +
// interaction. Click or Enter/Space a node to zoom the outline to that point.
const SVG_NS = 'http://www.w3.org/2000/svg';
let graphOpen = false, graphReturnFocus = null;
let graphScope = 'doc';   // 4b/#898: 'doc' | 'folder' | 'nearby' — session-only; the panel opens on the document view
let graphShowUnlinked = true;   // session-only; unlinked (textual-match) edges default ON
// Cap on how many unlinked edges the graph draws per open — see the GRAPH_UNLINKED_CAP comment
// at its declaration for the measured cost this bounds. Recomputed fresh on every openGraph() (the
// "only when summoned" contract); toggling graphShowUnlinked mid-open reuses this cached result
// (a cheap re-render), so it must be reset to null on close/reopen, never on a scope toggle.
let _graphUnlinkedCache = null;
// #898: the point the Nearby scope is rooted at, and the adjacency map it walks. The anchor is
// captured on the toolbar button's MOUSEDOWN, not here: by the time openGraph runs the button has
// taken focus and exitEdit has already cleared pointEdit.id, so reading the caret at open time
// finds nothing. Both are per-open, like _graphUnlinkedCache — the adjacency is O(all links) to
// build, so a scope toggle mid-open must reuse it rather than rebuild.
let graphAnchorId = null;
let _graphNearbyAdj = null;
// Resolve the point a Nearby graph should centre on. captureCurrentPointId is the established
// precedence (live edit → keyboard cursor → selection anchor); the zoom is the sensible last
// resort, since being zoomed into a point is also "where you are".
function graphAnchorNow() {
  const id = captureCurrentPointId() || zoomRoot.id || null;
  return id && nodeById(id) ? id : null;
}
let panelReturnCaret = null;   // where the caret stood in the point the graph or the timeline was opened from
function panelGiveFocusBack(el, btn) {
  if (!el || !el.isConnected) { btn.focus(); return; }
  focusReturnTarget(el);
  if (panelReturnCaret != null && el.dataset.editing) try { setCaretByOffset(el, panelReturnCaret); } catch (_) {}
}
function openGraph() {
  const back = document.getElementById('graph-back');
  const panel = document.getElementById('graph-panel');
  graphReturnFocus = document.activeElement; panelReturnCaret = caretOffsetIfEditing(pointEdit.id);
  graphOpen = true;
  _graphUnlinkedCache = null;
  _graphNearbyAdj = null;
  // The mousedown capture is the reliable one; this is the fallback for the paths that never see a
  // mousedown at all (a keyboard activation of the toolbar button, or a future command-menu door).
  if (!graphAnchorId) graphAnchorId = graphAnchorNow();
  back.classList.add('on');
  const btn = document.getElementById('btn-graph');
  btn.classList.add('active'); btn.setAttribute('aria-pressed', 'true');
  renderGraph(panel);
  // focus moves into the panel, so Escape and Tab are trapped here (P3)
  requestAnimationFrame(() => panel.querySelector('.graph-close')?.focus());
}
function closeGraph() {
  graphOpen = false;
  graphFit.disconnect();
  graphAnchorId = null;
  document.getElementById('graph-back').classList.remove('on');
  setTimeout(replayTip, 300);
  const btn = document.getElementById('btn-graph');
  btn.classList.remove('active'); btn.setAttribute('aria-pressed', 'false');
  const rf = graphReturnFocus; graphReturnFocus = null;
  panelGiveFocusBack(rf, btn);
}
function toggleGraph() { if (graphOpen) closeGraph(); else openGraph(); }

// A rotated phone gets a new layout once its canvas stops changing size.
let graphDrawnSize = '', graphFitTimer = 0;
const graphCanvasSize = canvas => canvas.clientWidth + 'x' + canvas.clientHeight;
const graphFit = new ResizeObserver(() => { clearTimeout(graphFitTimer); graphFitTimer = setTimeout(refitGraph, 100); });
function refitGraph() {
  const panel = document.getElementById('graph-panel');
  if (!graphOpen || graphCanvasSize(panel.querySelector('.graph-canvas')) === graphDrawnSize) return;
  const stops = () => [...panel.querySelectorAll('button,.graph-node')], isTab = n => n.matches('.graph-node[tabindex="0"]');
  const was = stops(), focused = was.indexOf(document.activeElement), tab = was.findIndex(isTab);
  renderGraph(panel);
  const now = stops();
  if (now[tab]) { now.find(isTab)?.setAttribute('tabindex', '-1'); now[tab].setAttribute('tabindex', '0'); }
  now[focused]?.focus();
}

function renderGraph(panel) {
  panel.innerHTML = '';
  // 4b: the Folder scope is offered only when the folder actually has 2+ indexed docs —
  // a single-file session gets no toggle (it would be noise).
  const folderable = (workspaceIndex?.nameByDocId?.size || 0) > 1;
  // #898: a scope is offered only when it can actually answer — Folder needs 2+ indexed documents,
  // Nearby needs a point to centre on. A scope that cannot answer falls back to the document view
  // rather than rendering an empty panel.
  const nearbyable = !!(graphAnchorId && nodeById(graphAnchorId));
  if ((graphScope === 'folder' && !folderable) || (graphScope === 'nearby' && !nearbyable)) graphScope = 'doc';
  const folder = graphScope === 'folder';
  const nearby = graphScope === 'nearby';
  // header: title, scope toggle, live count, close
  const head = document.createElement('div'); head.className = 'graph-head';
  const ttl = document.createElement('div'); ttl.className = 'graph-title'; ttl.textContent = 'Link graph';
  head.appendChild(ttl);
  if (folderable || nearbyable) {
    const scope = document.createElement('div'); scope.className = 'graph-scope scroll-strip';
    scope.setAttribute('role', 'group'); scope.setAttribute('aria-label', 'Graph scope');
    const scopes = [['doc', 'This document']];
    if (folderable) scopes.push(['folder', 'Folder']);
    if (nearbyable) scopes.push(['nearby', 'Nearby']);
    for (const [key, lbl] of scopes) {
      const b = document.createElement('button'); b.type = 'button';
      b.className = 'ag-toggle ag-view' + (graphScope === key ? ' on' : '');
      b.textContent = lbl;
      b.setAttribute('aria-pressed', graphScope === key ? 'true' : 'false');
      b.setAttribute('aria-label',
        key === 'doc' ? 'Show links within this document'
        : key === 'folder' ? 'Show links between the folder’s documents'
        : 'Show what links to the point you are on, within ' + GRAPH_NEARBY_HOPS + ' steps');
      b.addEventListener('click', () => { if (graphScope !== key) { graphScope = key; renderGraph(panel); panel.querySelector('.graph-scope .on')?.focus(); announceOverlayCount(panel); } });
      scope.appendChild(b);
    }
    head.appendChild(scope);
    wireScrollStrip(scope);   // the fade cue + focus-reveal, so a chip scrolled out is still reachable
  }
  // #1110: the resolver a caption-less `[[#id]]` reads through. It calls graphNodeLabel WITHOUT
  // a resolver, so resolution is exactly one level deep and an A<->B link cycle terminates.
  const own = root.docId || '';
  const linkTitleOf = (id, docId) => {
    if (!docId || docId === own) { const tn = nodeById(id); return tn ? graphNodeLabel((tn.text || '').split('\n')[0]) : ''; }
    const t = workspaceIndex?.titles?.get(docId)?.get(id);
    return t === undefined ? '' : graphNodeLabel(String(t).split('\n')[0]);
  };
  // #1140: artifact tokens resolve to the value the pill shows. varMapAt is the POSITIONAL map the
  // render itself uses (#767), so a label agrees with the point beside it; #953 measured warming it
  // across a whole document, which is why it is called per LABELLED node (a few dozen) and never
  // over the tree.
  const artifactsOf = (node) => (text) => flattenArtifacts(text, node, varMapAt(node));
  const titleOf = id => {
    const n = nodeById(id);
    return n ? (graphNodeLabel((n.text || '').split('\n')[0], linkTitleOf, artifactsOf(n)) || '(untitled)') : null;
  };
  // #898: the same lookup over a QUALIFIED id. The open document reads LIVE (nodeById); other
  // documents read the index's title map, which already holds every point — no wsDocRoot walk.
  // null means "no such point anywhere", which is what makes a node broken (the red dot).
  const nearbyTitleOf = q => {
    const [d, n] = unqid(q);
    if (d === own) return titleOf(n);
    const t = workspaceIndex?.titles?.get(d)?.get(n);
    // #1110: a foreign point's own links resolve too, and a bare `[[#id]]` inside one is
    // same-document to THAT document, so the resolver is anchored on its docId, not on ours.
    return t === undefined ? null
      : (graphNodeLabel(String(t).split('\n')[0], (id, dd) => linkTitleOf(id, dd || d)) || '(untitled)');
  };
  const linked = (folder || nearby) ? null : collectLinks();
  let model;
  if (folder) {
    model = docGraphModel(workspaceIndex.outgoing, id => workspaceIndex.nameByDocId.get(id), own);
  } else if (nearby) {
    if (!_graphNearbyAdj) _graphNearbyAdj = nearbyAdjacency({
      links: collectLinks(), wsOutgoing: workspaceIndex?.outgoing || [], ownDocId: own });
    model = nearbyGraphModel(qid(own, graphAnchorId), _graphNearbyAdj, { titleOf: nearbyTitleOf });
  } else {
    model = graphModel(linked, titleOf);
  }
  const realLinkCount = model.edges.length;
  // Same-doc scope only (v1 scope guard — folder-scope unlinked-matching is a deliberately
  // deferred follow-up, see cross-document-direction.md). Cached per-open (not per-render) so
  // toggling graphShowUnlinked is a cheap re-render, not a recompute.
  let unlinkedInfo = null;
  if (!folder && !nearby) {
    if (!_graphUnlinkedCache) _graphUnlinkedCache = graphUnlinkedEdges(root, linked, GRAPH_UNLINKED_CAP);
    unlinkedInfo = _graphUnlinkedCache;
    if (graphShowUnlinked && unlinkedInfo.edges.length) model = mergeUnlinkedEdges(model, unlinkedInfo.edges, titleOf);
  }
  if (!folder && !nearby && unlinkedInfo && unlinkedInfo.total) {
    const ut = document.createElement('button'); ut.type = 'button';
    ut.className = 'ag-toggle ag-view graph-unlinked-toggle' + (graphShowUnlinked ? ' on' : '');
    ut.textContent = 'Unlinked';
    ut.setAttribute('aria-pressed', graphShowUnlinked ? 'true' : 'false');
    ut.setAttribute('aria-label', graphShowUnlinked ? 'Hide unlinked references' : 'Show unlinked references');
    ut.addEventListener('click', () => { graphShowUnlinked = !graphShowUnlinked; renderGraph(panel); panel.querySelector('.graph-unlinked-toggle')?.focus(); announceOverlayCount(panel); });
    head.appendChild(ut);
  }
  const cnt = document.createElement('div'); cnt.className = 'graph-count';
  // #898: Nearby names its bound in the count line rather than hiding it. The hop distance is
  // fixed, so it has to be SAID or the view silently looks like the whole web; and when the cap
  // bites, "N of T" is the same honest form the unlinked cap already uses (P4, no silent
  // truncation). Cross-doc reach is counted too, so a folder user can tell the walk left the file.
  const nearbyDocs = nearby ? new Set(model.nodes.map(n => unqid(n.id)[0])).size : 0;
  // A Nearby model always contains at least the point you are on, so it never reaches the no-nodes
  // branch below — but one ringed dot with nothing around it answers nothing, so it takes the empty
  // state instead. The count line blanks with it, or it would read "1 points, 0 links" UNDER the
  // sentence saying nothing links here, and announceOverlayCount (which prefers .graph-count) would
  // read that instead of the sentence.
  const nearbyAlone = nearby && model.nodes.length === 1 && !model.edges.length;
  cnt.textContent = (!model.nodes.length || nearbyAlone) ? ''
    : folder ? `${model.nodes.length} documents, ${model.edges.length} connections`
    : nearby ? `${model.capped ? `${model.nodes.length} of ${model.total}` : model.nodes.length} point${model.nodes.length === 1 ? '' : 's'}`
      + (nearbyDocs > 1 ? ` across ${nearbyDocs} documents` : '')
      + `, ${model.edges.length} link${model.edges.length === 1 ? '' : 's'}, within ${model.hops} hops`
    : `${model.nodes.length} points, ${realLinkCount} links` + (unlinkedInfo && unlinkedInfo.total
      ? `, ${unlinkedInfo.capped ? `${unlinkedInfo.edges.length} of ${unlinkedInfo.total}` : unlinkedInfo.total} unlinked references`
      : '');
  const close = document.createElement('button'); close.type = 'button'; close.className = 'graph-close close-btn';
  close.setAttribute('aria-label', 'Close link graph'); setIcon(close, { fa: 'fa-solid fa-xmark', fb: '×' });
  close.addEventListener('click', closeGraph);
  head.append(cnt, close);
  panel.appendChild(head);

  const canvas = document.createElement('div'); canvas.className = 'graph-canvas';
  panel.appendChild(canvas);
  graphFit.disconnect();

  if (!model.nodes.length || nearbyAlone) {
    const empty = document.createElement('div'); empty.className = 'graph-empty';
    const et = document.createElement('div'); et.className = 'graph-empty-title';
    et.textContent = nearbyAlone ? 'Nothing links to this point yet'
      : folder ? 'No links between documents yet' : 'No links yet';
    const eh = document.createElement('div'); eh.className = 'graph-empty-hint';
    eh.textContent = nearbyAlone
      ? `Nearby shows the point you are on and everything within ${model.hops} steps of it, across your documents. Type [[ inside another point to link it here, or switch to This document to see the whole web.`
      : folder
      ? 'Link a point in one document to a point in another and the documents appear here as a web. Type [[ inside a point; the picker searches the whole folder.'
      : 'Link points together and they appear here as a web you can browse. Type [[ inside a point to link it to another, then reopen the graph. Points that mention each other by name, even without a link, also show up here as a dashed connection.';
    empty.append(et, eh); canvas.appendChild(empty);
    return;
  }

  // The real box, so one SVG unit is one pixel. Not getBoundingClientRect: the panel is still scaling in.
  const W = canvas.clientWidth || 320, H = canvas.clientHeight || 240;
  graphDrawnSize = graphCanvasSize(canvas); graphFit.observe(canvas);
  const pos = graphLayout(model, { width: W, height: H, margin: 40, iterations: 320 });

  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
  svg.setAttribute('role', 'group');
  svg.setAttribute('aria-label', `Link graph: ${model.nodes.length} points`);

  // edges first (under the nodes). Folder edges carry a weight (cross-doc link count):
  // stroke width scales gently with it, and a hover <title> names the exact count.
  for (const e of model.edges) {
    const pa = pos.get(e.a), pb = pos.get(e.b);
    if (!pa || !pb) continue;
    const ln = document.createElementNS(SVG_NS, 'line');
    ln.setAttribute('x1', pa.x); ln.setAttribute('y1', pa.y);
    ln.setAttribute('x2', pb.x); ln.setAttribute('y2', pb.y);
    const na = model.nodes.find(n => n.id === e.a), nb = model.nodes.find(n => n.id === e.b);
    ln.setAttribute('class', 'graph-edge' + ((na?.broken || nb?.broken) ? ' graph-edge-broken' : '') + (e.kind === 'unlinked' ? ' graph-edge-unlinked' : ''));
    if (folder && e.weight > 1) ln.setAttribute('stroke-width', Math.min(4, 1.2 + Math.log2(e.weight)));
    if (folder) {
      const tip = document.createElementNS(SVG_NS, 'title');
      tip.textContent = `${e.weight} link${e.weight === 1 ? '' : 's'} between ${na?.title || e.a} and ${nb?.title || e.b}`;
      ln.appendChild(tip);
    }
    svg.appendChild(ln);
  }

  // nodes: radius scales gently with degree; label truncated to keep the web legible.
  // Folder mode: a node is a DOCUMENT — activating it opens that document (dirty-guarded
  // switch); the current document wears an accent ring so "you are here" is visible.
  const maxDeg = Math.max(...model.nodes.map(n => n.deg), 1);
  const near = nearestDistances(pos);   // UXP-243: how far each node's tap area may grow
  const wordings = graphLabelTexts(model.nodes), labels = [];
  let nodeIdx = 0;   // UXP-240: roving tab stop, seeded over model.nodes = <g> document order
  // #898: a Nearby node is a qualified id, so ONE call routes it — followLinkTarget already handles
  // same-doc zoom, cross-doc switch-then-zoom, and both missing cases with their own P4 messages.
  const go = folder
    ? (id) => { const name = workspaceIndex?.nameByDocId?.get(id); if (!name) return; closeGraph(); switchWorkspaceDoc(name); }
    : nearby
    ? (id) => { const [d, n] = unqid(id); closeGraph(); followLinkTarget(d, n); }
    : (id) => { closeGraph(); zoomInto(id); };
  // The document a Nearby node lives in rides its accessible name and its tooltip, not the visible
  // label: labels are truncated at 28 characters, and in this scope the POINT is the node (in the
  // folder scope a document IS the node, which is why that one shows names on the canvas).
  const nearbyDocOf = (id) => {
    if (!nearby) return '';
    const d = unqid(id)[0];
    if (d === own) return '';
    const nm = workspaceIndex?.nameByDocId?.get(d);
    return nm ? displayName(nm) : '';
  };
  for (const n of model.nodes) {
    const p = pos.get(n.id); if (!p) continue;
    const g = document.createElementNS(SVG_NS, 'g');
    g.setAttribute('class', 'graph-node' + (n.broken ? ' graph-node-broken' : '') + (n.current ? ' graph-node-current' : ''));
    g.setAttribute('transform', `translate(${p.x},${p.y})`);
    // One tab stop for the whole group; #graph-back's keydown walks document order, broken nodes too.
    g.setAttribute('tabindex', nodeIdx === 0 ? '0' : '-1');
    nodeIdx++;
    g.setAttribute('role', 'button');
    const texts = wordings.get(n.id), label = texts[0];
    const docHint = nearbyDocOf(n.id);
    // The ellipsis is a CANVAS constraint: the tooltip and the accessible name carry the whole title.
    if (docHint) { const tt = document.createElementNS(SVG_NS, 'title'); tt.textContent = n.title + ' · ' + docHint; g.appendChild(tt); }
    else if (n.title !== label) { const tt = document.createElementNS(SVG_NS, 'title'); tt.textContent = n.title; g.appendChild(tt); }
    g.setAttribute('aria-label',
      (n.broken ? (folder ? 'Missing document' : 'Broken link target') : n.title)
      + (docHint ? ' in ' + docHint : '')
      + (n.current ? (nearby ? ' (the point you are on)' : ' (current document)') : '')
      + `, ${n.deg} link${n.deg === 1 ? '' : 's'}.`
      + (n.unlinkedDeg ? ` ${n.unlinkedDeg} unlinked reference${n.unlinkedDeg === 1 ? '' : 's'}.` : '')
      // UXP-242: a broken node DOES something, so its name says what.
      + (n.broken ? ' Activate to see what links here.' : folder ? ' Activate to open the document.'
         : docHint ? ' Activate to open it in that document.' : ' Activate to open.'));
    const r = 4 + Math.round((n.deg / maxDeg) * 7);
    // An invisible tap target, FIRST so the visible dot keeps its own hover/focus paint. Sized to the
    // real gap, so a dot in a crowded pair cannot swallow its neighbour's tap.
    const hit = document.createElementNS(SVG_NS, 'circle');
    hit.setAttribute('class', 'graph-hit');
    hit.setAttribute('r', tapRadius(r, near.get(n.id) ?? Infinity));
    g.appendChild(hit);
    const c = document.createElementNS(SVG_NS, 'circle');
    c.setAttribute('r', r);
    g.appendChild(c);
    const t = document.createElementNS(SVG_NS, 'text');
    g.appendChild(t);
    labels.push({ id: n.id, x: p.x, y: p.y, r, g, t, title: n.title, texts, widths: [], held: new Set() });
    // mousedown+preventDefault keeps the caret invariant; the click twin fires navigation
    g.addEventListener('mousedown', ev => ev.preventDefault());
    if (!n.broken) {
      g.addEventListener('click', () => go(n.id));
      g.addEventListener('keydown', ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); go(n.id); } });
    } else {
      // A broken node names the missing target and where it is linked from. Computed on activation.
      g.style.cursor = 'default';
      const say = () => {
        let label = '', sources = [];
        if (folder) {
          // folder scope: the missing thing is a DOCUMENT, and its neighbours in the model are the
          // documents that link to it. It has no author-written caption, so there is no label.
          sources = model.edges
            .filter(e => e.a === n.id || e.b === n.id)
            .map(e => workspaceIndex?.nameByDocId?.get(e.a === n.id ? e.b : e.a))
            .filter(Boolean)
            .map(displayName);
        } else {
          const rows = collectBrokenLinks(linked, titleOf, null, root.docId).filter(r => r.target === n.id);
          label = rows.find(r => r.label)?.label || '';
          sources = rows.map(r => r.srcTitle);
        }
        flashHint(brokenNodeMessage(label, sources, folder ? 'document' : 'target'));
      };
      g.addEventListener('click', say);
      g.addEventListener('keydown', ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); say(); } });
    }
    svg.appendChild(g);
  }
  canvas.appendChild(svg);
  // Labels are placed once the text is in the page and can be measured, one wording at a time across
  // the whole web so each round costs a single reflow.
  for (let i = 0; labels.some(l => i < l.texts.length); i++) {
    const round = labels.filter(l => i < l.texts.length);
    for (const l of round) l.t.textContent = l.texts[i];
    for (const l of round) l.widths.push(l.t.getComputedTextLength());
  }
  const lines = model.edges.map(e => ({ a: pos.get(e.a), b: pos.get(e.b) })).filter(e => e.a && e.b)
    .map(({ a, b }) => ({ x1: a.x, y1: a.y, x2: b.x, y2: b.y }));
  const slots = placeGraphLabels(labels, lines, W, H);
  const paint = (l, at) => {
    l.t.setAttribute('text-anchor', at.anchor); l.t.setAttribute('x', at.x); l.t.setAttribute('y', at.y);
    if (at.lines.length === 1) { l.t.textContent = at.lines[0]; return; }
    l.t.replaceChildren(...at.lines.map((line, i) => {
      const row = document.createElementNS(SVG_NS, 'tspan');
      row.setAttribute('x', at.x); row.setAttribute('dy', i ? 14 : 0); row.textContent = line;
      return row;
    }));
  };
  // A hovered or focused dot shows its whole title, and any label that would sit under it steps aside.
  const refresh = () => {
    for (const l of labels) {
      l.t.style.visibility = '';
      const measure = s => { l.t.textContent = s; return l.t.getComputedTextLength(); };
      const at = l.held.size ? (l.open ||= openGraphLabel(l, l.rest, l.title, measure, W, H)) : l.rest;
      if (at !== l.shown) paint(l, l.shown = at);
    }
    for (const l of labels.filter(l => l.held.size)) {
      const a = l.t.getBoundingClientRect();
      for (const o of labels) {
        const b = o.t.getBoundingClientRect();
        if (!o.held.size && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) o.t.style.visibility = 'hidden';
      }
    }
  };
  for (const l of labels) {
    const s = slots.get(l.id);
    if (!s) l.t.setAttribute('class', 'graph-label-crowded');
    const at = s || (l.x > W / 2 ? { anchor: 'end', x: -l.r - 6, y: 0 } : { anchor: 'start', x: l.r + 6, y: 0 });
    l.rest = { ...at, lines: [l.texts[s ? s.text : 0]] };
    // Not for touch: a label that changes under a tap can cost iOS the click.
    l.g.addEventListener('pointerenter', ev => { if (ev.pointerType !== 'touch') { l.held.add('pointer'); refresh(); } });
    l.g.addEventListener('pointerleave', () => { if (l.held.delete('pointer')) refresh(); });
    l.g.addEventListener('focus', () => { l.held.add('focus'); refresh(); });
    l.g.addEventListener('blur', () => { if (l.held.delete('focus')) refresh(); });
  }
  refresh();
}

// #898: snapshot the point the caret is in BEFORE this mousedown moves focus and ends the edit.
// Added alongside the click handler, never in place of it (P3-3, the caret invariant) — and it
// deliberately does NOT preventDefault, because the button still needs its normal focus behaviour.
document.getElementById('btn-graph').addEventListener('mousedown', () => { if (!graphOpen) graphAnchorId = graphAnchorNow(); });
document.getElementById('btn-graph').addEventListener('click', toggleGraph);
document.getElementById('graph-back').addEventListener('keydown', e => {
  if (e.key === 'Escape') { e.preventDefault(); closeGraph(); return; }
  // trap Tab within the panel (a modal), like the io-card dialogs
  if (e.key !== 'Tab') return;
  const panel = document.getElementById('graph-panel');
  // `:not([tabindex="-1"])`: native Tab skips a roved-out item, so as `last` it would never fire the wrap.
  const focusable = [...panel.querySelectorAll('[tabindex="0"],button:not(:disabled):not([tabindex="-1"])')];
  if (!focusable.length) return;
  const first = focusable[0], last = focusable[focusable.length - 1];
  if (e.shiftKey && (document.activeElement === first || document.activeElement === panel)) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
});
// Arrow navigation WITHIN the node group: all four arrows walk document order. PageUp/PageDown are not
// claimed (the graph has no groups), so they keep scrolling the panel.
document.getElementById('graph-back').addEventListener('keydown', e => {
  if (!['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Home','End'].includes(e.key)) return;
  const panel = document.getElementById('graph-panel');
  const nodes = [...panel.querySelectorAll('.graph-node')];   // read live: a re-render replaces them
  const from = e.target.closest?.('.graph-node') || (nodes.includes(e.target) ? e.target : null);
  const i = from ? nodes.indexOf(from) : -1;
  if (i < 0) return;
  e.preventDefault();
  const to = roveIndex(e.key, i, nodes.length);
  if (to != null) roveTo(from, nodes[to]);
});
// click the scrim (outside the panel) closes, matching the dialog dismissal idiom
document.getElementById('graph-back').addEventListener('mousedown', e => {
  if (e.target.id === 'graph-back') closeGraph(); else keepPageKeys(e, document.getElementById('graph-panel'));
});
