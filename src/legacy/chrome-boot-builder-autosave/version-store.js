
// ─── autosave ─────────────────────────────────────────────────────────────────

const AUTOSAVE_KEY = 'pointliner_autosave';
// UXP-147: ONE rolling pre-overwrite snapshot, so the in-session "Ctrl+Z to undo" promise survives a
// reload/crash for default-tier users (no file, no folder). Before an autosave overwrites the live
// slot, and at most once per SNAPSHOT_EVERY_MS, the OUTGOING value is copied here — so the snapshot
// always trails the current state by at least that interval (the "a mistake I made a while ago" window).
const AUTOSAVE_PREV_KEY = 'pointliner_autosave_prev';
const SNAPSHOT_EVERY_MS = 5 * 60 * 1000;   // 5 min: old enough to predate an unnoticed edit, fresh enough to matter
import { PREV_KEEP_DOCS, PREV_BYTE_CAP, decodeBootCopy, recoveryTreeIssue, serializeRecovery, recoveryView, decodeRestorePoint, parsePrevStore, rekeyPayloadDocId, evictPrevVersions, isForeignAutosave, inventoryLegacyRecovery, planRecoveryImports } from '../../core/recovery.mjs';
function readPrevVersions() {
  let raw; try { raw = localStorage.getItem(AUTOSAVE_PREV_KEY); } catch (_) { return {}; }
  return parsePrevStore(raw);
}
// (#846) The prev-version store is ONE localStorage JSON map maintained by read-modify-
// write, and two same-origin tabs interleaving that RMW can silently drop a freshly-
// stashed restore point (tab A reads, tab B reads, A writes, B writes without A's
// entry). navigator.locks serializes the RMW across tabs (present on every Chromium the
// workspace targets, plus modern Firefox/Safari; feature-detected). `fn` must do its
// READ inside itself so the read+write both run under the lock. Where locks are
// unavailable, fn runs synchronously: single-tab correct, with only a tiny cross-tab window.
// Returns a Promise: async callers await it (stashPayloadAsPrev), the sync autosave
// path fires-and-forgets it (see writeLocalAutosave).
function withPrevStoreLock(fn) {
  if (typeof navigator !== 'undefined' && 'locks' in navigator && navigator.locks && typeof navigator.locks.request === 'function') {
    return navigator.locks.request('pl-prev-store', async () => { fn(); }).catch(() => { console.warn('Pointliner: could not acquire lock for autosave restore point'); });
  }
  try { fn(); } catch (_) {}
  return Promise.resolve();
}
function recoveryPayload(rootNode, kind) {
  return withFoldedActive(() => serializeRecovery(rootNode, {
    focusedId: zoomRoot.id, fileName: docLocation.name, showDone, showNotes, verbosity,
    forcedTheme, fullWidth, accentId, agendaView, agendaShowRunning, agendaShowDone,
    agendaOverdueOnly, agendaSort, agendaFolderScope, ganttNamesW,
  }, Date.now(), kind === 'live' ? {
    standaloneKey: docLocation.standaloneKey, folderKey: docLocation.folderKey,
    fileModified: fileBinding.folderHandle ? fileVersions.folder.modified : 0,
  } : null));
}
// Capture from memory: first-run edits may not have reached the browser slot yet.
function capturePayloadOf(rootNode) {
  if (!rootNode || !rootNode.docId) return null;
  try { return recoveryPayload(rootNode, 'restore'); }
  catch (_) { return null; }
}
async function stashPayloadAsPrev(prev, docId, sameDocument = false) {
  if (!prev || !docId) return false;
  if (USE_DOCUMENT_REVISIONS) {
    const data = decodeBootCopy(prev);
    if (!data || data.root.docId !== docId || loadedFromEmbed) return false;
    try {
      const result = await publishRecoveryRevision({ version: 2, revisionId: newRecoveryId(), lineageId: newRecoveryId(),
        parentRevisionId: null, docId: data.replacedDocId || docId,
        kind: data.replacedDocId ? 'displaced' : 'earlier', payload: prev });
      return result.ok;
    } catch { return false; }
  }
  const owner = sameDocument ? restoreOwner : null;
  let ok = false;
  await withPrevStoreLock(() => {
    try {
      const store = readPrevVersions();
      store[docId] = { prev, at: Date.now(), owner };
      localStorage.setItem(AUTOSAVE_PREV_KEY, JSON.stringify(evictPrevVersions(store)));
      ok = true;
    } catch (_) {}
  });
  return ok;
}
let _lastSnapshotAt = 0;
let autosaveTimer = null;
let _autosaveIdleCancel = null;   // the idle-time write the debounce queued (#1888)
let autosaveDisabled = false; // set once an outline proves too large for localStorage

// ── OPFS durable autosave (the working-copy store on non-folder-backed browsers) ──
// The localStorage crash-buffer caps near 5MB and silently disables past it. OPFS
// (Origin Private File System — Baseline since 2023, works in Chrome/Edge/Firefox/
// Safari, desktop + mobile) is real durable browser-managed storage with a multi-GB
// quota, so it replaces localStorage as the primary working-copy store wherever it
// exists. localStorage stays as a synchronous fast-boot read + a fallback for the rare
// browser without OPFS. Folder-backed mode is unaffected (it writes to the user's disk).
// OPFS is async, so it can't feed the synchronous boot restore directly; instead boot
// restores from localStorage instantly, then reconcileOpfsOnBoot() swaps in a newer OPFS
// copy a beat later via adoptDoc. The async main-thread API (createWritable/getFile) is
// used — no Web Worker needed since autosave is debounced, not per-keystroke-sync.
const hasOPFS = !!(navigator.storage && navigator.storage.getDirectory);
// hasOPFS is PRESENCE (#1113). `getDirectory` exists in a private window and on file://,
// where calling it throws, so presence is not capability. opfsOk starts optimistic and is
// cleared the first time a real OPFS call fails; everything that asks "is there a durable
// copy" must read THIS, never hasOPFS.
let opfsOk = hasOPFS;
let _lastLsQuota = false;   // #1113: was the last localStorage failure a quota one, or a block?
const OPFS_AUTOSAVE_NAME = 'autosave.json';
let _opfsWriting = false, _opfsPending = null;   // coalesce: one write in flight, keep only the latest pending payload
let _lastOpfsModified = 0;   // #1840: autosave.json's lastModified after THIS tab's last write (unchanged = ours)
// Gate: until the boot reconcile has read OPFS, autosave is held entirely, or the
// fresh-boot empty doc would clobber a durable OPFS copy before we can restore it (the
// reload race). Set true once reconcileOpfsOnBoot finishes (or when there's no OPFS).
const USE_DOCUMENT_REVISIONS = false;
let _opfsReconciled = !hasOPFS && !USE_DOCUMENT_REVISIONS;

async function opfsHandle(create) {
  const dir = await navigator.storage.getDirectory();
  return dir.getFileHandle(OPFS_AUTOSAVE_NAME, { create: !!create });
}
// Coalesced async write of the autosave payload to OPFS. Never throws to callers.
async function writeOpfsAutosave(payload, epoch = _autosaveEpoch) {
  if (!hasOPFS) return false;
  if (_opfsWriting) {
    // The displaced request will never reach disk. The newest one settles only
    // after its own write, not when it joins the queue.
    if (_opfsPending) _opfsPending.resolve(false);
    return new Promise(resolve => { _opfsPending = { payload, epoch, resolve }; });
  }
  _opfsWriting = true;
  try {
    const fh = await opfsHandle(true);
    // #1840: other tabs share this one file. The slot's foreign-document guard, for OPFS: a copy this
    // tab did not write (it changed since our last write) that holds another document is kept first.
    const f = await fh.getFile();
    if (f.size && f.lastModified !== _lastOpfsModified) {
      const cur = await f.text();
      if (isForeignAutosave(cur, null, root.docId, performance.timeOrigin)) keepForeignAutosave(cur);
    }
    const w = await fh.createWritable();
    await w.write(payload); await w.close();
    _lastOpfsModified = (await fh.getFile()).lastModified;
    return true;
  } catch (_) {
    if (epoch !== _autosaveEpoch) return false;   // a newer edit or another document owns the status
    opfsOk = false;   // #1113: capability learned by experience -- this sink does not work here
    // OPFS is the durable primary (#748), and writeLocalAutosave suppresses its own quota warning
    // whenever hasOPFS (trusting this sink). If OPFS ALSO fails, there is no folder file to land
    // on, AND the localStorage buffer is unavailable, there is NO durable copy left — surface the
    // hard warning instead of failing silently. localStorage runs synchronously earlier in the
    // same autosave tick, so autosaveDisabled already reflects its outcome; showStorageWarn dedups.
    if (autosaveDisabled) {
      const advice = storageAdvice({ lsFailed: true, quota: _lastLsQuota, opfsOk: false, workspaceFile: !!fileBinding.folderHandle });
      if (advice) showStorageWarn(advice.level, advice.message);
    }
    return false;
  }
  finally {
    _opfsWriting = false;
    if (_opfsPending != null) {
      const next = _opfsPending; _opfsPending = null;
      next.resolve(writeOpfsAutosave(next.payload, next.epoch));
    }
  }
}
// Read the OPFS autosave: returns { text, lastModified } or null. Never throws.
async function readOpfsAutosave() {
  if (!hasOPFS) return null;
  try {
    const fh = await opfsHandle(false);
    const f = await fh.getFile();
    return { text: await f.text(), lastModified: f.lastModified || 0 };
  } catch (_) { return null; }   // missing file → null. #1113: deliberately does NOT clear opfsOk --
  // a first boot has no autosave.json yet and getFileHandle throws NotFoundError, which is not a
  // capability failure. Clearing it here raised a false "unsaved" alarm on every fresh start.
  // The WRITE path is the honest capability test, and it is where opfsOk is cleared.
}
