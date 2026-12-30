let revisionWriter = null, revisionBackupFailed = false;
let pendingRevision = null;
let activeRecoveryDoc = null, resumedRevision = null;

// Shared across writing tabs; only explicit removal asks for exclusive access.
function pinRecoveryDocument(id) {
  if (activeRecoveryDoc?.id === id || !navigator.locks?.request) return;
  activeRecoveryDoc?.release();
  const pin = { id };
  const held = new Promise(resolve => { pin.release = resolve; });
  activeRecoveryDoc = pin;
  navigator.locks.request('pointliner-open:' + id, { mode: 'shared' }, () => held)
    .catch(() => { if (activeRecoveryDoc === pin) activeRecoveryDoc = null; });
}

// The publication lock may outlive this page. Give the shipped reader an
// independent record, not a pointer to an unfinished write.
function bufferClosingRevision() {
  const pending = pendingRevision;
  if (!pending || pending.key || pending.owner !== restoreOwner || loadedFromEmbed) return;
  try {
    const revisionId = newRecoveryId(), key = RECOVERY_PREFIX + revisionId;
    if (localStorage.getItem(key) !== null) return;
    const raw = JSON.stringify({ version: 2, revisionId, lineageId: newRecoveryId(), parentRevisionId: null,
      kind: 'live', docId: pending.docId, bufferFor: pending.revisionId, payload: pending.payload });
    localStorage.setItem(key, raw);
    if (localStorage.getItem(key) === raw) Object.assign(pending, { key, raw });
  } catch { /* quota or blocked: never report success; keep the unload guard */ }
}

function createRevisionWriter() {
  return { owner: restoreOwner, id: root.docId,
    enqueue: documentRevisionQueue(root.docId, publishRecoveryRevision, newRecoveryId, retireSupersededRevision, resumedRevision) };
}

async function writeDocumentRevision(payload) {
  const pending = pendingRevision = { owner: restoreOwner, docId: root.docId, payload };
  try {
    if (!revisionWriter || revisionWriter.owner !== restoreOwner || revisionWriter.id !== root.docId) {
      revisionWriter = createRevisionWriter();
    }
    pinRecoveryDocument(root.docId);
    const writer = revisionWriter;
    pending.revisionId = newRecoveryId();
    const ack = await writer.enqueue(payload, pending.revisionId);
    if (!ack.ok) pending.reason = ack.reason;
    if (ack.ok) {
      if (ack.earlier) writer.earlier = ack.earlier;
      if (pendingRevision === pending) pendingRevision = null;
      try {
        if (pending.key && localStorage.getItem(pending.key) === pending.raw) localStorage.removeItem(pending.key);
      } catch { /* retaining an identical copy is safe */ }
    }
    return ack.ok && ack.latest;
  } catch { return false; }
}

function scheduleAutosave() {
  // The revision writer retries after failures. Legacy requires at least one viable sink.
  if (!USE_DOCUMENT_REVISIONS && autosaveDisabled && !opfsOk && !fileBinding.folderHandle) return;   // #1113: capability, not presence
  if (_showingExamples) return;   // UXP-126: the pristine first-run Examples doc never persists as the user's doc
  if (_welcomeOpen) return;       // #1192: nor does the blank document sitting under the Welcome chooser, until a pick
  // Boot race guard: until the OPFS boot reconcile has run, do NOT autosave at all — a
  // fresh-boot empty doc would clobber the durable OPFS copy before we can restore it.
  // A real user keypress in that tiny window sets _userEdited, so we don't lose it: the
  // pending flag re-fires the autosave the moment reconcile completes.
  if (!_opfsReconciled) { _autosaveDeferred = true; return; }
  cancelPendingAutosave();
  // #1888: the write serializes the whole document (~118 ms at 50k points), so after the pause it
  // waits for idle time, at most a second, instead of blocking the next keystroke.
  autosaveTimer = setTimeout(() => { _autosaveIdleCancel = whenIdle(writeAutosavePayloadNow, 1000, window); }, 800);
  _savePending = true; updateSaveStatus();   // #1268: the chip reads "Saving…" until the debounced write lands
}
let _persistAsked = false;   // navigator.storage.persist() is requested once, on the first autosave write
// #1888: run fn once the main thread is idle, at most `timeout` ms late; returns its cancel. `env` is
// the window (passed, so this stays testable); without requestIdleCallback (Safari) a 0 ms timeout.
function whenIdle(fn, timeout, env) {
  if (typeof env.requestIdleCallback === 'function') { const id = env.requestIdleCallback(() => fn(), { timeout }); return () => env.cancelIdleCallback(id); }
  const id = env.setTimeout(fn, 0);
  return () => env.clearTimeout(id);
}
// A new schedule or a document swap also retires any in-flight acknowledgement.
let _autosaveEpoch = 0;
function cancelPendingAutosave() {
  _autosaveEpoch++;
  clearTimeout(autosaveTimer); autosaveTimer = null;
  if (_autosaveIdleCancel) { _autosaveIdleCancel(); _autosaveIdleCancel = null; }
  _savePending = false;   // the next document must not inherit a cancelled write
}
// The debounce body, extracted so the pagehide flush below can run it synchronously.
function writeAutosavePayloadNow() {
  cancelPendingAutosave();   // a flush writes now, so the queued idle-time copy must not write again
  const payload = recoveryPayload(root, 'live');
  // A shared snapshot never writes the browser slot: the embed wins every reload, so it could never
  // read the write back, and the slot belongs to the user's OWN document on this origin.
  let browserWrite;
  if (!loadedFromEmbed) {
    if (USE_DOCUMENT_REVISIONS) browserWrite = writeDocumentRevision(payload);
    else if (hasOPFS) browserWrite = writeOpfsAutosave(payload);
    if (!USE_DOCUMENT_REVISIONS && !autosaveDisabled) writeLocalAutosave(payload);
    // Ask once that the browser not evict this origin's storage under pressure. Best-effort: the
    // browser may say no, and there is nothing to do differently either way.
    if (!_persistAsked && navigator.storage && navigator.storage.persist) { _persistAsked = true; try { navigator.storage.persist().catch(() => {}); } catch (_) {} }
  }
  // View-only ticks persist filters but must not touch disk mtime, wake sync clients
  // or invalidate the file staleness check. Only document edits flush the folder.
  if (fileBinding.folderHandle && documentEdits.dirty) flushWorkspaceFile();    // continuous folder write (brief #4) — coalesced, not awaited
  maybeBackupNudge(payload.length);                    // UXP-119: gentle backup reminder on the weakest durability tier
  if (!loadedFromEmbed && (USE_DOCUMENT_REVISIONS || autosaveDisabled)) {
    // No synchronous copy landed. Enqueueing a write is not an acknowledgement.
    if (!browserWrite) { updateDirtyDot(); return; }
    const epoch = _autosaveEpoch;
    _savePending = true; updateSaveStatus();
    browserWrite.then(ok => {
      if (epoch !== _autosaveEpoch) return;
      if (USE_DOCUMENT_REVISIONS) {
        const retry = revisionBackupFailed;
        revisionBackupFailed = !ok;
        if (!ok && !fileBinding.folderHandle) {
          const reason = pendingRevision?.reason;
          const message = reason === 'QuotaExceededError' || reason === 'live save reserve'
            ? 'Not enough browser storage for this backup. Save to a file before leaving this page.'
            : reason === 'SecurityError'
            ? 'This browser is blocking storage. Save to a file before leaving this page.'
            : 'Browser backup failed. Save to a file before leaving this page.';
          showStorageWarn('hard', message);
        } else if (ok && retry && storageWarnState === 'hard' && _warnAction === 'save') {
          hideStorageWarn(); storageWarnState = null;
        }
      }
      if (ok) _lastSavedAt = Date.now();
      _savePending = false;
      updateDirtyDot();
    });
    return;
  }
  _lastSavedAt = Date.now(); _savePending = false; updateSaveStatus();
}
// Text typed in the debounce window must survive a tab close: flush the PENDING autosave
// synchronously on pagehide/hidden (the localStorage write is sync; OPFS/folder writes are fired
// best-effort). Beforeunload also guards an unconfirmed OPFS-only write.
function flushPendingAutosave() {
  // An edit while boot waits for the import lock has no debounce timer yet.
  if (USE_DOCUMENT_REVISIONS && _autosaveDeferred && documentEdits.dirty &&
      !_welcomeOpen && !_showingExamples && !loadedFromEmbed && !diskTargetOpen()) {
    _autosaveDeferred = false;
    writeAutosavePayloadNow();
  }
  if (autosaveTimer) writeAutosavePayloadNow();
  if (USE_DOCUMENT_REVISIONS) bufferClosingRevision();
}
window.addEventListener('pagehide', flushPendingAutosave);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushPendingAutosave(); });
// UXP-119: on the weakest durability tier (no working File System Access, so no folder auto-write and
// "Save" is a plain download), the notes live in this browser only and vanish on clear-site-data.
// Nudge once per session, after the doc has real content, to download a backup — reusing the soft
// #storage-warn banner (its "Save to file" button already triggers the download). Session-scoped
// (not persisted), so it re-reminds on a later session but never nags twice in one sitting; skipped
// entirely when a file/folder target exists (the work already lands on disk) or the size warning
// is already showing.
let _backupNudged = false;
const BACKUP_NUDGE_MIN = 4000; // chars — a doc with a paragraph or two of real work, not an empty shell
function maybeBackupNudge(size) {
  // "Save is a plain download" by capability, not hasFSA: a profile that refused the picker is
  // exactly the one whose browser storage is likeliest to be wiped. (#1583)
  if (_backupNudged || currentSaveRoute() !== 'download' || fileBinding.folderHandle || storageWarnState) return;
  if (size < BACKUP_NUDGE_MIN) return;
  _backupNudged = true;
  showStorageWarn('soft', 'Your document lives in this browser only. Save to a file to keep a backup you can reopen.');
}

// #1923 uses one queue per open document, not per possibly duplicated id.
function documentRevisionQueue(docId, publish, allocate, retire = null, resumedFrom = null) {
  const recent = [];
  let pinnedAt = 0, earlier;
  const lineageId = allocate();
  let head = null, generation = 0, tail = Promise.resolve();
  return (payload, revisionId = allocate()) => {
    const snapshot = decodeBootCopy(payload);
    if (!docId || snapshot?.root?.docId !== docId || snapshot.replacedDocId != null) {
      return Promise.resolve({ ok: false, reason: 'wrong document' });
    }
    const ticket = ++generation;
    const result = tail.then(async () => {
      const record = { version: 2, docId, lineageId, revisionId, parentRevisionId: head, kind: 'live', payload };
      // Keep ancestry across compaction gaps and detached restarts.
      if (resumedFrom) record.resumedFrom = resumedFrom;
      if (recent.length >= 2) record.checkpoint = recent[0].record.revisionId;
      let ack;
      try { ack = await publish(record, !!retire); } catch { ack = { ok: false, reason: 'publication failed' }; }
      if (ack.ok) {
        head = revisionId;
        if (retire) {
          // Cache exactly the verified bytes, not another copy of each large payload.
          const { raw, ...receipt } = ack;
          ack = receipt;
          recent.push({ record: { docId, lineageId, revisionId, parentRevisionId: record.parentRevisionId, kind: record.kind },
            store: ack.store, localOnly: ack.localOnly, raw });
          if (recent.length === 2) {
            pinnedAt = Date.now();
            earlier = JSON.parse(recent[0].raw).payload;
          }
          while (recent.length >= 4) {
            // Keep a rolling checkpoint in addition to the last two edits.
            const rotate = Date.now() - pinnedAt >= SNAPSHOT_EVERY_MS;
            const victim = rotate ? 0 : 1;
            let removed = false;
            try { removed = await retire(recent, victim); } catch { /* retry at the next save */ }
            if (removed !== true) {
              // Keep limited proof for transient failures. Never infer ownership
              // of a forgotten record or hold unbounded payloads on a fork.
              if (recent.length > 6) recent.splice(1, recent.length - 3);
              break;
            }
            recent.splice(victim, 1);
            if (rotate) {
              pinnedAt = Date.now();
              earlier = JSON.parse(recent[0].raw).payload;
            }
          }
          if (earlier) ack = { ...ack, earlier };
        }
      }
      return { ...ack, revisionId, latest: ticket === generation };
    });
    tail = result.then(() => {}, () => {});
    return result;
  };
}
