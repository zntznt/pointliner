
// #953: the note's own inbound refs, in flow under its children. Same rows, same model, same
// keyboard behaviour as the strip — only the container and the navigate hooks differ.
function buildZoomBacklinks(nodeId) {
  const sec = document.createElement('section');
  sec.className = 'zoom-bl';
  sec.id = 'zoom-bl';        // #1465 C2: so the F6 ring can address it like the docked strips
  sec.setAttribute('role', 'region');
  const hd = document.createElement('div');
  hd.className = 'zoom-bl-hd';
  hd.id = 'zoom-bl-hd';
  sec.setAttribute('aria-labelledby', 'zoom-bl-hd');
  const inner = document.createElement('div');
  sec.append(hd, inner);
  // Two-stage, because this runs on EVERY render while zoomed and BOTH halves are O(document) on a
  // cold generation. Measured at 50k points, per edit: the mentions walk 256ms, and even the cheap
  // links half still cost 116ms — not in the gather (9ms) but in drawing the rows, because each
  // source title goes through displayText -> varMapAt, and the first such call after an edit
  // rebuilds the positional variable map for the whole document.
  //
  // So on a cold generation nothing is drawn here: the heading goes up and the rows arrive from an
  // idle callback, by which time varMapAt is warm anyway. A warm memo (any render that did not
  // change the document: a collapse, a view toggle, a scroll-driven rebuild) paints in full, so
  // the deferred path is only ever taken right after an edit.
  const warm = blGatherWarm(nodeId);
  renderBlRows(inner, hd, nodeId, warm || { sources: [], unlinked: [], cross: [], crossUnlinked: [] },
    { inflow: true, pending: !warm });
  if (!warm) scheduleZoomBlFill(nodeId, sec, inner, hd);
  // beforeNavigate is a no-op (nothing is docked to dismiss) and afterLink likewise: doLink already
  // calls render(), which rebuilds this section from scratch.
  return sec;
}

// Stage 2. Cancels any in-flight fill (a second render supersedes the first), and re-checks
// everything on arrival: still zoomed on the same point, and the element still in the document.
// It patches the section in place rather than calling render(), so it can never loop.
let _zblFill = null;
let _zblFull = null;   // the zoomed point last found to have something linking to it
function scheduleZoomBlFill(nodeId, sec, inner, hd) {
  if (_zblFill) (window.cancelIdleCallback || clearTimeout)(_zblFill);
  const run = () => {
    _zblFill = null;
    if (zoomRoot.id !== nodeId || !sec.isConnected) return;   // superseded: zoomed away, or re-rendered
    renderBlRows(inner, hd, nodeId, blGatherCached(nodeId), { inflow: true });
  };
  _zblFill = window.requestIdleCallback ? requestIdleCallback(run, { timeout: 400 }) : setTimeout(run, 0);
}

function blShowWith(nodeId, d) {
  blNodeId = nodeId;
  renderBlPanel(d.sources, d.unlinked, d.cross, d.crossUnlinked);
  document.getElementById('bl-panel').classList.add('on');
  // #1473: the header carries "Linked from · N" and is the panel's name, so it already says the
  // count a person cannot see when the strip slides up behind their caret.
  announcePanelOpen(document.getElementById('bl-panel'));
  syncBlPanelBottom();
  syncBodyPadBottom();
}
function showBlPanel(nodeId) {
  // #1399: the same guard showFnPanel has. A gathered
  // answer about a point that is not there is not an empty panel, it is a walk of the document
  // dereferencing null. Dismiss instead, exactly as the footnote panel does.
  if (!nodeById(nodeId)) { hideBlPanel(); return false; }
  const d = blGather(nodeId);
  blShowWith(nodeId, d);
  return d.has;
}

function hideBlPanel() {
  clearTimeout(blHideTimer);
  blNodeId = null;
  document.getElementById('bl-panel').classList.remove('on');
  forgetPanelSaid('bl-panel');   // #1473
  syncBlPanelBottom();
  syncBodyPadBottom();
}

// The bottom strip: a thin wrapper over the shared renderer.
function renderBlPanel(sources, unlinked, cross, crossUnlinked) {
  // #1399: capture the subject, do NOT close over the global. hideBlPanel nulls blNodeId, so a
  // callback that read it at fire time would be asking a dismissed panel who it was about. The rows
  // are already built for one subjectId; every callback on them must agree with that one.
  const subjectId = blNodeId;
  renderBlRows(document.getElementById('bl-list'), document.getElementById('bl-panel-hd'), subjectId,
    { sources, unlinked, cross, crossUnlinked },
    { beforeNavigate: hideBlPanel, afterLink: () => showBlPanel(subjectId) });
}

// #953: the shared row renderer, with three things parameterised so a second surface reuses it
// verbatim instead of forking it: WHERE the rows go (inner/hd), WHICH point they are about
// (subjectId), and what happens around
// navigation. The strip dismisses itself before navigating and re-shows itself after a Link; the
// in-flow section has nothing to dismiss and is rebuilt by the render() that Link already triggers.
function renderBlRows(inner, hd, subjectId, d, opts) {
  if (!inner) return;
  opts = opts || {};
  const before = opts.beforeNavigate || (() => {});
  const afterLink = opts.afterLink || (() => {});
  const sources = d.sources || [];
  const unlinked = d.unlinked || [];
  const cross = d.cross || [];
  const crossUnlinked = d.crossUnlinked || [];
  const model = blSectionModel({ sources, unlinked, cross, crossUnlinked }, opts);
  if (hd) { hd.style.display = ''; hd.textContent = model.header; }
  inner.innerHTML = '';
  sources.forEach(src => {
    const item = document.createElement('div');
    item.className = 'bl-item';
    item.dataset.blSrc = src.id;   // #1399: so a Link that promotes a mention can land on the row it became
    const t = stripCaptionTags(displayText(src)) || '(untitled)';   // #943: keep the row title tag-free
    item.textContent = t;
    item.title = 'Open this point';
    item.setAttribute('role', 'link');           // UXP-54: keyboard/AT-operable backlink rows
    item.setAttribute('tabindex', '0');
    // 4d: context preview — the source line around the link, so a row answers "what does it
    // say about this?" without a visit. Skipped when it would just repeat the title.
    const snip = stripCaptionTags(backlinkSnippet(src.text, subjectId));   // #943: tag-free context line
    item.setAttribute('aria-label', `Linked from "${t}"${snip && snip !== t ? ': ' + snip : ''}. Open`);
    if (snip && snip !== t) {
      const sn = document.createElement('div'); sn.className = 'bl-snippet'; sn.textContent = snip;
      item.appendChild(sn);
    }
    const go = () => { before(); zoomInto(src.id); };
    item.addEventListener('click', go);
    item.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
    inner.appendChild(item);
  });
  // CF-4: cross-doc inbound links — same "Linked from" list, each marked with its source doc
  // and a click that switches there (dirty-guarded) then zooms. Click is correct here (the
  // panel isn't a caret surface), matching the same-doc bl-item interaction model.
  cross.forEach(({ docId, nodeId, title, docName }) => {
    const item = document.createElement('div');
    item.className = 'bl-item bl-cross';
    const t = stripCaptionTags(linkText(title, 0, undefined, docId)) || '(untitled)';   // #943: tag-free (index title may hold link tokens — render legibly); #1528: anchored on the source doc
    item.textContent = t;
    const hint = document.createElement('span');
    hint.className = 'bl-doc-hint';
    hint.textContent = ` · ${displayName(docName || 'another document')}`;
    item.appendChild(hint);
    item.title = 'Open this document';
    item.setAttribute('role', 'link');           // UXP-54: keyboard/AT-operable cross-doc backlink rows
    item.setAttribute('tabindex', '0');
    // 4d: same context preview as the same-doc rows, read from the index's retained tree.
    const srcNode = findNodeInRoot(wsDocRoot(docId), nodeId);
    const snip = srcNode ? stripCaptionTags(backlinkSnippet(srcNode.text, subjectId)) : '';   // #943: tag-free context line
    item.setAttribute('aria-label', `Linked from "${t}" in ${displayName(docName || 'another document')}${snip && snip !== t ? ': ' + snip : ''}. Open`);
    if (snip && snip !== t) {
      const sn = document.createElement('div'); sn.className = 'bl-snippet'; sn.textContent = snip;
      item.appendChild(sn);
    }
    const go = () => {
      before();
      followLinkTarget(docId, nodeId);                          // open source note, or flash if it's gone (P4)
    };
    item.addEventListener('click', go);
    item.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
    inner.appendChild(item);
  });
  // 925a: the "Unlinked references" strip always shows its title (title-only when there are 0
  // matches, no empty content below), so the section is a permanent, discoverable affordance.
  // The separator above it only makes sense when there are linked references above to separate
  // from; when there are none, a lone divider reads as a broken UI.
  // In flow, a point nothing links to has no section. While the walk is pending the section shows only
  // if it last had rows, so neither an edit nor a first visit blinks it.
  if (opts.inflow) {
    if (!opts.pending) _zblFull = model.empty ? null : subjectId;
    inner.parentElement.hidden = _zblFull !== subjectId;
    if (model.empty) return;
  }
  const unlinkedSec = model.sections.find(x => x.kind === 'unlinked');
  if (!unlinkedSec) return;                      // pending: the mentions walk has not run yet
  const subhd = document.createElement('div');
  subhd.className = 'bl-subhd';
  subhd.textContent = unlinkedSec.heading;
  if (!unlinkedSec.divider) { subhd.style.borderTop = 'none'; subhd.style.marginTop = '2px'; subhd.style.paddingTop = '2px'; }
  inner.appendChild(subhd);
  const focusedTitle = textForDisplay(nodeById(subjectId)) || '';
  unlinked.forEach(({ id, title }) => {
    const row = document.createElement('div');
    row.className = 'bl-item bl-unlinked';
    const label = document.createElement('span');
    label.className = 'bl-unlinked-label';
    label.textContent = title;
    label.title = 'Open this point';
    label.setAttribute('role', 'link');          // UXP-54: the unlinked-ref title is keyboard-operable too
    label.setAttribute('tabindex', '0');
    label.setAttribute('aria-label', `Open "${title}"`);
    const goLabel = () => { before(); zoomInto(id); };
    label.addEventListener('click', goLabel);
    label.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); goLabel(); } });
    const btn = document.createElement('span');
    btn.className = 'bl-link-btn';
    btn.textContent = 'Link';
    btn.setAttribute('role', 'button');
    btn.setAttribute('tabindex', '0');
    btn.setAttribute('aria-label', `Link this mention to "${focusedTitle}"`);
    const doLink = () => {
      const mentionNode = nodeById(id); if (!mentionNode) return;
      const hadFocus = document.activeElement === btn;   // #1399: keyboard path only, see below
      // #1406: and on the MOUSE path, where the caret was in a point and the render() below discards
      // it. Putting it back is what makes a run of mentions linkable one after another: the strip only
      // stays up while a .node-content holds focus (scheduleBlHide).
      const caretEl = document.activeElement?.closest?.('.node-content[data-id]');
      const caretId = caretEl ? caretEl.dataset.id : null;
      const caretOff = caretId ? caretOffsetIfEditing(caretId) : null;
      // The matched name may be an alias, not the title (§8): try each name the
      // focus point answers to and link whichever actually appears in this text.
      const target = nodeById(subjectId);
      const names = target ? nodeNames(target) : [focusedTitle];
      let next = null;
      for (const name of names) {
        next = linkifyMention(mentionNode.text, name, subjectId);
        if (next != null) break;
      }
      if (next == null) return;
      pushUndo();
      mentionNode.text = next; markDirty(); render();
      // #1399: say it BEFORE repainting. The refresh rebuilds this whole surface, so anything that
      // throws in it would swallow the one response the user gets for an edit that already
      // happened (P4).
      announce('Linked mention');
      afterLink();
      // #1399: the Link button destroys itself -- its row is rebuilt as a "Linked from" row. Land
      // on that row, so a keyboard user stays where they were working and the move IS the
      // confirmation. Gated on hadFocus rather than on "is activeElement <body>": the two surfaces
      // repaint differently (the strip re-renders inside afterLink, the in-flow section is rebuilt
      // by the render() above, which drops focus onto the outline CONTAINER, not <body>), and a
      // vacuum test that only knows about <body> misses that. hadFocus is also what keeps the mouse
      // path untouched -- the mousedown is preventDefault'd, so it is false there by construction.
      // Deferred a frame so the repaint has happened whichever path ran.
      // The retry is not belt-and-braces: MEASURED, the strip has its new row on the first frame
      // and the in-flow section on the second, because that one is filled by scheduleZoomBlFill's
      // idle callback. It gives up after 12 frames (~200ms) and after the user starts typing, so
      // the worst case is today's behaviour rather than a focus grab arriving late.
      if (hadFocus) {
        let tries = 12;
        const land = () => {
          const ae = document.activeElement;
          if (ae && (ae.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(ae.tagName))) return;
          const fresh = document.querySelector(`.bl-item[data-bl-src="${CSS.escape(String(id))}"]`);
          if (fresh && fresh.isConnected) { try { fresh.focus(); } catch (_) {} return; }
          if (--tries > 0) requestAnimationFrame(land);
        };
        requestAnimationFrame(land);
      } else if (caretId && nodeById(caretId)) {
        // #1406: the caret goes back where it was, or to the end of the line if the offset no longer fits.
        resumeAtOffset(caretId, caretOff);
      }
    };
    btn.addEventListener('mousedown', e => { e.preventDefault(); doLink(); });
    btn.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); doLink(); } });
    row.appendChild(label);
    row.appendChild(btn);
    inner.appendChild(row);
  });

  // backlog #3: unlinked mentions of this point in OTHER folder documents. View-only — a row
  // navigates (followLinkTarget switches the doc), with NO "Link" button, since linking would write
  // into an unopened file (the risky path the backlog fenced off). Marked with its source doc, like
  // the cross-doc backlink rows above.
  const xSec = model.sections.find(x => x.kind === 'crossUnlinked');
  if (!xSec) return;
  const xsub = document.createElement('div');
  xsub.className = 'bl-subhd';
  xsub.textContent = xSec.heading;
  inner.appendChild(xsub);
  crossUnlinked.forEach(({ docId, docName, nodeId, title }) => {
    const row = document.createElement('div');
    row.className = 'bl-item bl-unlinked bl-cross';
    const label = document.createElement('span');
    label.className = 'bl-unlinked-label';
    label.textContent = title;
    const hint = document.createElement('span');
    hint.className = 'bl-doc-hint';
    hint.textContent = ` · ${displayName(docName || 'another document')}`;
    label.appendChild(hint);
    label.setAttribute('role', 'link');
    label.setAttribute('tabindex', '0');
    label.setAttribute('aria-label', `Open "${title}" in ${displayName(docName || 'another document')}`);
    const go = () => { before(); followLinkTarget(docId, nodeId); };
    label.addEventListener('click', go);
    label.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
    row.appendChild(label);
    inner.appendChild(row);
  });
}

function updateBlPanel(nodeId) {
  // Visibility model (owner-directed): on the OUTLINE (not zoomed) the Linked/Unlinked footer shows
  // ONLY when the interacted point has inbound refs — no empty footer clutter on the plain view.
  //
  // Zoomed, the point's own refs are drawn IN FLOW under its
  // children, so the strip must NOT also answer for it: two copies of the same list, one of them
  // docked over the content, is worse than either alone. The strip's remaining job under a zoom is
  // the one thing the in-flow section cannot cover: a CHILD row that has inbound refs of its own (#953).
  const zoomed = zoomRoot.id != null;
  if (zoomed && nodeId === zoomRoot.id) { hideBlPanel(); return; }         // the note's own refs are in flow
  const d = blGather(nodeId);
  if (d.has) { blShowWith(nodeId, d); return; }                          // this point has inbound refs → show them
  hideBlPanel();                                                         // nothing inbound → hide (no empty footer)
}
