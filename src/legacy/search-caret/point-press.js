// Resolve selection before blurring: the editor may repaint the row on commit.
function selectPointOnPress(e, nodeId) {
  const select = e.shiftKey ? (pointSelection.anchor ? rangeSelectTo : null)
    : (e.metaKey || e.ctrlKey) ? toggleSelect : null;
  if (!select) return false;
  e.preventDefault();
  e.stopPropagation();
  if (activeContentId) {
    const el = document.querySelector(`.node-content[data-id="${activeContentId}"][data-editing]`);
    if (el) el.blur();
  }
  select(nodeId);
  return true;
}

function handlePointPress(e, content, node) {
  // Context menus must not activate the control under the pointer.
  if (e.button !== 0) return;
  // A click while editing (re)places the caret without firing an input event, so any
  // open caret picker would survive at stale offsets and keep owning Enter/Tab — close
  // them here (the menus live outside the content, so their own mousedown never routes
  // through this handler). Cheap no-ops when nothing is open.
  if (content.dataset.editing) hideInlineMenus();
  // task-list checkbox: toggle the source line without entering raw-edit mode
  // (.md-task-pad is the checkbox's touch hit extender — same data-task, same toggle)
  if (!content.dataset.editing && e.target.classList &&
      (e.target.classList.contains('md-task-check') || e.target.classList.contains('md-task-pad'))) {
    e.preventDefault(); e.stopPropagation();
    // Bulk: if this OPENING checkbox is on a point that's in a multi-point selection,
    // the toggle propagates to every other task-first selected point (check one → check
    // the rest; a mixed selection resolves to all matching the clicked box). The undo
    // snapshot lives inside toggleTaskInNode (every tick is undoable, not just a bulk
    // one); it is taken before the toggle and so still precedes the propagation below,
    // keeping the whole bulk change one undo unit.
    const bulk = +e.target.dataset.task === 0 && pointSelection.size >= 2 && pointSelection.has(node.id) && isTaskFirst(node.text);
    toggleTaskInNode(node, +e.target.dataset.task);
    if (bulk && propagateCheckboxToSelection(node.id)) { markDirty(); render(); }
    return;
  }
  // todo state badge: click opens the state/priority picker (display mode only)
  const badge = e.target.closest?.('.todo-state, .todo-prio');
  if (!content.dataset.editing && badge) {
    e.preventDefault(); e.stopPropagation();
    showTodoPicker(node.id, badge);
    return;
  }
  // node link (including mirrors): click zooms to the target. Runs before the pill
  // checks so clicking a pill embedded in a mirror zooms rather than rolls it.
  // Display mode only; in edit mode links are plain editable text.
  const lnk = e.target.closest?.('.node-link');
  if (lnk && !content.dataset.editing) {
    e.preventDefault(); e.stopPropagation();
    followNodeLink(lnk);                                       // zoom / switch+zoom, or flash if broken (P4)
    return;
  }
  // autolinked bare URL (a plain <a>, not a .node-link pill): in display mode open it.
  // preventDefault is required — clicking would otherwise focus the contenteditable, and
  // the focus listener enters edit mode (swallowing the navigation). So we suppress that
  // and open the URL ourselves (same target=_blank/noopener the anchor carries).
  const aLink = e.target.closest?.('a[href]');
  if (aLink && !aLink.classList.contains('node-link') && !content.dataset.editing && e.button === 0) {
    e.preventDefault(); e.stopPropagation();
    window.open(aLink.href, '_blank', 'noopener');
    return;
  }
  // footnote ref (UXP-55): click/tap reveals + highlights its footnote (display mode only;
  // in edit mode the ref is plain [^key] text). The keyboard twin is in onKeyDown.
  const fnref = e.target.closest?.('.fn-ref');
  if (fnref && !content.dataset.editing) {
    e.preventDefault(); e.stopPropagation();
    activateFnRef(fnref.dataset.key, node.id);
    return;
  }
  // static table "Convert to base" (§6 promote). Display mode only; the node-link
  // check above already swallows clicks inside mirrors (whose tables belong to the
  // mirrored node, not this one).
  const promo = e.target.closest?.('.mt-promote');
  if (promo && !content.dataset.editing) {
    e.preventDefault(); e.stopPropagation();
    const st = promo.closest('.md-table-static');
    if (st) promoteStaticTable(node, +st.dataset.l0, +st.dataset.l1);
    return;
  }
  // Generative re-rollable pills (dice / estimate / markov / grammar): four structurally
  // identical branches (#450). Each = pencil opens the editor, body re-rolls in place; in edit
  // mode the re-roll goes through rerollInEdit (repaint + caret restore), in display mode it acts
  // live and stays rendered. Only the selector, bad-class, edit-sub-selector, and the two
  // fns vary — data-drive them. (var/seq pills differ in shape and stay their own branches below.)
  for (const p of REROLL_PILLS) {
    const el = e.target.closest?.(p.sel);
    if (el && !el.classList.contains(p.bad)) {
      e.preventDefault(); e.stopPropagation();
      const key = el.dataset.key, onEdit = e.target.closest(p.editSel);
      if (content.dataset.editing) {
        if (onEdit) { exitEdit(content, node); p.edit(node, key); }
        else rerollInEdit(content, node, () => p.reroll(node, key));
      } else {
        if (onEdit) p.edit(node, key); else p.reroll(node, key);
      }
      return;
    }
  }
  // #1325: a blocked web-image placeholder opens the per-document consent prompt (display mode only —
  // in edit mode the raw ![](url) markdown shows instead, so there is no placeholder to click).
  const wib = e.target.closest?.('.web-img-blocked');
  if (wib) { e.preventDefault(); e.stopPropagation(); openWebImageConsent(wib.dataset.webimg); return; }
  // math pill: click anywhere opens the editor (no re-roll — result is deterministic)
  const mp = e.target.closest?.('.math-roll');
  if (mp && !mp.classList.contains('math-bad')) {
    e.preventDefault(); e.stopPropagation();
    // #1321: the magnifier opens the number's breakdown instead of the format editor (checked before
    // editMath because it also carries .math-edit for its styling/keyboard).
    if (e.target.closest('.math-explain')) { openPillAudit(node, mp.dataset.key); return; }
    // a generative math pill ({= 1d6+2}) re-rolls on a body click, edits on the pencil — the dice /
    // pick-var gesture. A plain formula pill keeps click-anywhere = edit.
    const mRec = node.math?.find(x => x.key === mp.dataset.key);
    if (mRec?.gen && !e.target.closest('.math-edit')) {
      if (content.dataset.editing) rerollInEdit(content, node, () => rerollMath(node, mp.dataset.key, { repaintAll: false }));
      else rerollMath(node, mp.dataset.key);
      return;
    }
    if (content.dataset.editing) exitEdit(content, node); // commit any in-progress edit first
    editMath(node, mp.dataset.key); // opens a dialog; stays in display mode
    return;
  }
  // var pill: a random-pick DECLARATION is a generative pill — body re-rolls,
  // pencil edits (the dice/grammar gesture). Formula vars and display-only
  // references keep click-anywhere = edit.
  const vp2 = e.target.closest?.('.var-pill');
  if (vp2 && !vp2.classList.contains('var-bad')) {
    e.preventDefault(); e.stopPropagation();
    const vRec = node.vars?.find(x => x.key === vp2.dataset.key);
    // #952: a distribution declaration is generative too — body re-seeds, pencil edits.
    const genReroll = vRec?.kind === 'pick' ? rerollPickVar : vRec?.kind === 'dist' ? rerollDistVar : null;
    if (genReroll && !e.target.closest('.var-edit')) {
      if (content.dataset.editing) {
        // mirror the dice edit-mode reroll: swap the buffer in place, keep the caret (#450)
        rerollInEdit(content, node, () => genReroll(node, vp2.dataset.key, { repaintAll: false }));
      } else {
        genReroll(node, vp2.dataset.key); // re-renders: every {name} reference updates
      }
      return;
    }
    if (content.dataset.editing) exitEdit(content, node); // commit any in-progress edit first
    editVar(node, vp2.dataset.key); // opens a dialog; stays in display mode
    return;
  }
  // sequence pill: click anywhere opens the editor (parallels the var pill)
  const sq2 = e.target.closest?.('.seq-pill');
  if (sq2 && !sq2.classList.contains('seq-bad')) {
    e.preventDefault(); e.stopPropagation();
    if (content.dataset.editing) exitEdit(content, node);
    editSeq(node, sq2.dataset.key);
    return;
  }
  // query pill: a result link already navigated above (.node-link handler); clicking
  // anywhere ELSE on the pill (the head, the pencil, the empty state) opens the editor.
  const qp2 = e.target.closest?.('.query-pill');
  if (qp2 && !qp2.classList.contains('query-bad')) {
    e.preventDefault(); e.stopPropagation();
    if (content.dataset.editing) exitEdit(content, node);
    editQuery(node, qp2.dataset.key);
    return;
  }
  if (!content.dataset.editing && selectPointOnPress(e, node.id)) return;
  if (content.dataset.editing) { selectPressedWord(content, e); return; }
  // A click on ANY interactive pill / link / token is that element's to handle and must NEVER fall through
  // to entering edit. The
  // per-element branches above already return; this is the belt-and-braces backstop at the edit sink, so a
  // pill type whose branch does not catch an edge target still can't drop you into raw-text edit.
  if (e.target.closest?.('.dice-roll,.mk-roll,.gr-roll,.math-roll,.var-pill,.est-pill,.seq-pill,.query-pill,.act-pill,.node-link,.hashtag,.fn-ref,.web-img-blocked,.md-task-check,.todo-state,.note-ind,.md-spoiler,a')) return;
  e.preventDefault();
  openAtPress(content, e, () => enterEdit(content, node));
}
