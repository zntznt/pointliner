// Which storage warning applies, and is there a durable copy at all. Pure + DOM-free. (#1113)
//
// The two-tier fallback works: localStorage blocked alone survives (OPFS covers it); OPFS blocked
// alone survives (localStorage covers it). Work is lost only when BOTH fail, which is the
// private-window / restricted-profile case.
//
// In that state the message must not blame SIZE ("This document is too large") when the real
// cause is storage being blocked, and unsavedToDisk() must not trust `hasOPFS`, which is a PRESENCE
// check (`navigator.storage && navigator.storage.getDirectory`) -- true in a private window and on
// file://, where getDirectory() throws.
//
// `quota` distinguishes a real QuotaExceededError from any other throw (SecurityError, a blocked
// profile). Returns null when nothing is wrong.
function storageAdvice({ lsFailed = false, quota = false, opfsOk = false, workspaceFile: backed = false, oversize = false } = {}) {
  if (backed) return null;                       // the folder file is the durable copy
  if (lsFailed && !opfsOk) {
    return quota
      ? { level: 'hard', durable: false, why: 'quota',
          message: 'This document is too large for browser auto-backup. Your work is safe in memory, but save to a file to keep it. (Auto-backup paused.)' }
      : { level: 'hard', durable: false, why: 'blocked',
          message: 'This browser is blocking storage, so your work is only in memory and will be lost if you reload. Save to a file to keep it. (Private browsing and blocked-cookie settings do this.)' };
  }
  if (lsFailed) return null;                            // OPFS is covering it; no loss risk
  if (oversize && !opfsOk) {
    return { level: 'soft', durable: true, why: 'nearing-quota',
             message: 'This document is getting large; auto-backup may stop soon. Save it to a file to be safe.' };
  }
  return null;
}

// Two same-origin tabs in browser mode share ONE autosave slot, so the last writer wins and the
// other tab's document would silently vanish on reload (presence only notices the SAME document).
// Pure: is the slot's current value a DIFFERENT document another tab wrote while this page was open?
// `mine` is the payload this tab last wrote (an unchanged slot is ours, whatever doc it holds), and
// `since` is when this page loaded (a previous session's copy predates it and was restored, not lost).
function isForeignAutosave(cur, mine, docId, since) {
  if (!cur || cur === mine || !docId) return false;
  try { const d = JSON.parse(cur); return !!(d && d.root && d.root.docId && d.root.docId !== docId && d.savedAt > since); }
  catch (_) { return false; }
}
let _lastSlotWrite = null, _foreignSlotNoticed = false;
// An Open can replace the document with a copy carrying the same id. A rolling
// snapshot is local to this document only if the previous slot was ours too.
let _ownSlot = false;
// The store is shared across tabs. A matching document id alone cannot authorize
// a write: another tab may have opened a copy. Unknown owners require Save As.
let restoreOwner = uid();
function resetRestoreOwner() {
  restoreOwner = uid();
  _ownSlot = false;
}
// Before overwriting another tab's document, keep it as this document's restore point (the
// adoptDocWithRestorePoint precedent: rekeyed, so File > Restore earlier version finds it). Both
// sinks call this: the slot, and OPFS, which is the only durable copy past the slot's ceiling (#1840).
// shortcut: fire-and-forget like the rolling snapshot; a closing tab may outrun the stash.
// #1843: this replaces THIS document's own restore point. Deliberate while restore points are one per
// document and reachable only from the document on screen: filed under its own docId, or skipped while
// its tab is open, the other document is lost once that tab closes clean. Per-document slots lift it.
function keepForeignAutosave(cur) {
  stashPayloadAsPrev(rekeyPayloadDocId(cur, root.docId), root.docId).then(ok => {
    if (ok && _foreignSlotNoticed) return;
    _foreignSlotNoticed = true;
    flashHint(ok ? 'Another tab is saving a different document in this browser. Its latest copy is kept: File menu, Restore earlier version.'
      : 'Another tab is saving a different document in this browser, and its copy could not be kept; storage may be full. Save one of them to a file.');
  });
}

function writeLocalAutosave(payload) {
  if (payload == null) payload = withFoldedActive(() => JSON.stringify({ root, focusedId: zoomRoot.id, fileName: docLocation.name, showDone, showNotes, verbosity, forcedTheme, fullWidth, accentId, agendaView, agendaShowRunning, agendaShowDone, agendaOverdueOnly, agendaSort, agendaFolderScope, ganttNamesW, savedAt: Date.now(), standaloneKey: docLocation.standaloneKey, folderKey: docLocation.folderKey, fileModified: (fileBinding.folderHandle ? fileVersions.folder.modified : 0) }));
  try {
    // UXP-147: roll the OUTGOING value into the prev-snapshot slot before overwriting it, throttled
    // so the snapshot trails by ~SNAPSHOT_EVERY_MS. Skipped past the soft limit (two big copies would
    // hasten the localStorage ceiling; the folder tier covers those users), and only when there IS a
    // prior value to preserve. Best-effort: a failure here must never block the live autosave.
    if (payload.length <= STORAGE_SOFT_LIMIT) {
      const now = Date.now();
      if (now - _lastSnapshotAt >= SNAPSHOT_EVERY_MS) {
        const prev = localStorage.getItem(AUTOSAVE_KEY);
        // Stash the outgoing value under ITS OWN docId in the per-doc map, so switching docs never
        // loses this doc's restore point. Key by the outgoing snapshot's docId (not the live root —
        // they match here, but the snapshot is the source of truth for what is being preserved).
        if (prev && prev !== payload) {
          // Throttle on ATTEMPT, not success: when the stash can't complete (a full store, a
          // pre-docId payload), advancing only on success would collapse the 5-minute interval and
          // re-run the multi-MB parse+evict+stringify on EVERY autosave, guaranteed wasted (#733).
          _lastSnapshotAt = now;
          try {
            const outId = JSON.parse(prev)?.root?.docId;
            if (outId) {
              // Budget the prev store STRICTLY against the headroom under the live payload — the
              // live setItem below must never throw because restore points hog the quota (#733).
              const budget = Math.max(0, LS_TOTAL_BUDGET - payload.length);
              // The store is shared by every same-origin tab (#846), so the read-modify-write runs
              // under the cross-tab lock (see withPrevStoreLock). THIS caller is synchronous (the
              // autosave tick and the pagehide flush) and cannot await, so the RMW is queued
              // fire-and-forget with the READ taken INSIDE the lock — it merges over whatever
              // another tab wrote last instead of clobbering it. Best-effort by design: a closing
              // tab may outrun the queued write, and the rolling snapshot is a throttled nicety;
              // the live AUTOSAVE_KEY write below stays synchronous.
              const owner = _ownSlot && prev === _lastSlotWrite && outId === root.docId ? restoreOwner : null;
              withPrevStoreLock(() => {
                const store = readPrevVersions();
                store[outId] = { prev, at: now, owner };
                localStorage.setItem(AUTOSAVE_PREV_KEY, JSON.stringify(evictPrevVersions(store, PREV_KEEP_DOCS, Math.min(PREV_BYTE_CAP, budget), true)));
              });
            }
          } catch (_) {}
        }
      }
    }
    const cur = localStorage.getItem(AUTOSAVE_KEY);
    if (isForeignAutosave(cur, _lastSlotWrite, root.docId, performance.timeOrigin)) keepForeignAutosave(cur);
    localStorage.setItem(AUTOSAVE_KEY, payload);
    _lastSlotWrite = payload;
    _ownSlot = true;
    if (!opfsOk && payload.length > STORAGE_SOFT_LIMIT) {   // #1113: capability, not presence
      showStorageWarn('soft', 'This document is getting large; auto-backup may stop soon. Save it to a file to be safe.');
    } else if (storageWarnState) {
      storageWarnState = null; hideStorageWarn(); // back under the limit (or OPFS covers it)
    }
  } catch(e) {
    autosaveDisabled = true; // this sink is unusable (full, or blocked); stop thrashing it
    // A QuotaExceededError and a SecurityError are different failures with different
    // remedies. Only a real loss risk when no
    // other durable sink exists -- and that question is answered by capability, not presence. (#1113)
    const quota = !!(e && (e.name === 'QuotaExceededError' || e.code === 22 || e.name === 'NS_ERROR_DOM_QUOTA_REACHED'));
    _lastLsQuota = quota;
    const advice = storageAdvice({ lsFailed: true, quota, opfsOk, workspaceFile: !!fileBinding.folderHandle });
    if (advice) showStorageWarn(advice.level, advice.message);
  }
}

// Returns the savedAt epoch-ms from the localStorage autosave, or 0 if absent/unreadable.
// Used by reopenWorkspaceDoc to compare against file.lastModified for the newer-wins rule.
function lastAutosaveSavedAt() {
  try { const d = JSON.parse(localStorage.getItem(AUTOSAVE_KEY) || '{}'); return typeof d.savedAt === 'number' ? d.savedAt : 0; }
  catch (_) { return 0; }
}
// (#746) The workspace file's lastModified as we recorded it (fileVersions.folder.modified) at the moment
// of this autosave — a FILESYSTEM-clock value, comparable like-for-like against the on-disk
// file.lastModified at boot. 0 when the autosave predates this field or the doc had no folder
// file. Distinct from lastAutosaveSavedAt (a wall-clock stamp), which cross-device sync skew
// can make incomparable with a filesystem mtime.
function lastAutosaveFileModified() {
  try { const d = JSON.parse(localStorage.getItem(AUTOSAVE_KEY) || '{}'); return typeof d.fileModified === 'number' ? d.fileModified : 0; }
  catch (_) { return 0; }
}
