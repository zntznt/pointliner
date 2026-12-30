
// ─── dirty ────────────────────────────────────────────────────────────────────

// A document swap invalidates cached calculations like an edit, but doesn't advance the edit
// generation. It also clears caches that hold references to the outgoing tree.
//
// THE REGISTRY IS DOC_CACHES (declared at the top of the script), not a list in this comment.
// The hand-kept eleven-called-nine list that used to live here is exactly what drifted: every new
// cache needed three unconnected manual edits (marker, this list, the test), and by cache 11 all
// three disagreed. Now `regDocCache` at the cache site is the one edit; the marker-parity test
// holds `// doc-cache: <name>` markers and registrations in set-equality, and the derived protocol
// test in tests/test.mjs exercises every entry that carries a `read`. New whole-tree caches go
// through makeDocCache (collectPropKeys is the living example) and are auto-covered the day they
// land.
//
// Call beside every buildIndex(root, null) that swaps the tree (UXP-32).
function resetDocCaches() { _varsVer++; for (const e of DOC_CACHES) if (e.reset) e.reset(); }
let _seenToday = null;   // #1866: the day syncDayRollover last saw
// #1866: a new day is an invalidation with no edit. evalMath reads `today` per call, but collectVars,
// queryRowsMemo (due:overdue) and every makeDocCache key on _varsVer, so a planner left open overnight
// showed yesterday's variables and agenda beside a current {= today} pill. Checked on the refocus
// hooks and the 30s poll; true when the day moved and the caches were dropped. Mid-edit it waits for
// the next tick: a full render commits the edit, and each keystroke already bumps _varsVer.
function syncDayRollover(today = dueDateToday()) {
  if (_seenToday === null) _seenToday = today;
  if (today === _seenToday || pointEdit.id != null) return false;
  _seenToday = today;
  resetDocCaches(); render(); scheduleVarPanelUpdate(); scheduleAgendaRender();
  return true;
}

// UXP-103: the persistence signals must all mean the SAME thing — "unsaved to a named disk
// target," not "there is any unpersisted keystroke." In default (no-handle) mode autosave keeps
// the work safe in OPFS/localStorage, so a dirty dot and a "discard permanently" prompt there are
// lies that train the user to click Discard reflexively. Two shared predicates keep the dot, the
// beforeunload guard, and the New/Open confirms in agreement (P1).
//   diskTargetOpen()  — a file handle or a folder-backed doc is the write destination
//   unsavedToDisk()   — dirty AND there is a target we haven't written to (or one that vanished:
//                       a shared snapshot has no target, and autosaveDisabled+no-OPFS means the
//                       browser backup itself failed, so those are genuine loss risks too).
function diskTargetOpen() { return !!(fileBinding.handle || fileBinding.folderHandle); }
function unsavedToDisk() {
  if (!documentEdits.dirty) return false;
  if (diskTargetOpen()) return true;                        // a named target with unwritten edits
  if (revisionBackupFailed) return true;
  if (loadedFromEmbed) return true;                         // a shared snapshot: reload discards edits (UXP-102)
  if (autosaveDisabled && !opfsOk) return true;             // #1113: capability, not presence -- browser auto-backup failed, only memory holds it
  return false;                                             // pure default mode: autosave has it, not a loss risk
}
function updateDirtyDot() {
  // The dot tracks unsavedToDisk(), not the raw dirty flag, so it stops sitting permanently
  // "on" for an auto-saving default-mode doc.
  const show = unsavedToDisk();
  document.getElementById('toolbar-row').classList.toggle('dirty', show);
  document.getElementById('fm-dirty-dot').style.display = show ? 'block' : 'none';
  updateSaveStatus();   // #1268: the same save truth drives the toolbar chip
}
function refreshEditIndicators() {
  // The first edit makes Examples the user's document. Lift its autosave block before scheduling.
  if (typeof _showingExamples !== 'undefined' && _showingExamples) { _showingExamples = false; hideExamplesBanner(); }
  // Typing can dismiss the blank-canvas invite without a full render.
  if (_blankInviteReady && _warnAction === 'blankexamples') syncBlankInvite();
  updateDirtyDot();
}
function markDirty() {
  documentEdits.edit();
  refreshEditIndicators();
  scheduleAutosave();
  scheduleVarPanelUpdate();
  scheduleAgendaRender();
}
// markDirty fires per keystroke (prose and base cells alike); rebuilding the whole
// variables panel synchronously on every one is work the user can't perceive — and a
// projecting variable base multiplies the panel's row count. One trailing rebuild after
// a quiet beat instead. openVarPanel still updates synchronously, so opening is instant.
let _varPanelTimer = null;
function scheduleVarPanelUpdate() {
  if (!document.getElementById('var-panel')?.classList.contains('on')) return;
  if (_varPanelTimer) return;
  _varPanelTimer = setTimeout(() => {
    _varPanelTimer = null;
    if (document.getElementById('var-panel')?.classList.contains('on')) updateVarPanelContent();
  }, 150);
}
// The open agenda strip, likewise: renderAgenda gathers every dated point (~100 ms at 10k points),
// so a keystroke schedules one trailing rebuild. Callers that must see the strip now call
// renderAgenda() directly, which cancels the pending one.
let _agendaTimer = null;
function scheduleAgendaRender() {
  if (!agendaOpen || _agendaTimer) return;
  _agendaTimer = setTimeout(() => {
    _agendaTimer = null;
    if (agendaOpen) renderAgenda();
  }, 150);
}
