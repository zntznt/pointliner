// Most browsers cap localStorage near 5MB. Warn before we hit the wall so the
// user can save to a real file rather than discovering a silent autosave loss.
const STORAGE_SOFT_LIMIT = 4_200_000; // chars — proactive warning threshold
// The working assumption the code plans around: most browsers cap localStorage near 5M
// UTF-16 units per origin. The prev-version stash budgets itself against the headroom
// REMAINING under the live payload (LS_TOTAL_BUDGET - payload.length), so prev snapshots
// can never crowd the live autosave into a QuotaExceededError (live 2M + prev 3M fails where
// live 2M alone fits, #733). The 400k margin
// under 5M covers the small preference/tab keys sharing the origin.
const LS_TOTAL_BUDGET = 4_600_000;
let storageWarnState = null;          // null | 'soft' | 'hard' — avoid re-nagging

const storageWarn     = document.getElementById('storage-warn');
const storageWarnMsg  = document.getElementById('storage-warn-msg');
const storageWarnBtn  = document.getElementById('storage-warn-save');
// The action button is mode-aware: normally "Save to file", the reconnect banner (folder needs a
// fresh permission gesture after a relaunch) repurposes it to "Reconnect", and the shared-snapshot
// banner (UXP-102) repurposes it to "Export a copy".
let _warnAction = 'save';
storageWarnBtn.addEventListener('click', () => {
  if (_warnAction === 'export') { exportSelfContainedHtml(); return; }  // keep the banner up: the doc is still an unsaved snapshot
  hideStorageWarn();
  if (_warnAction === 'reconnect') reconnectWorkspace();
  else if (_warnAction === 'reopenfile') reopenPendingFile();   // UXP-127
  else if (_warnAction === 'startblank') { _blankInviteDismissed = true; startBlankOutline(); }   // UXP-126; an explicit blank choice also waives the blank-canvas invite
  else if (_warnAction === 'blankexamples') openStarterGallery();   // the blank-canvas door: the templates gallery, not the tour
  else saveFile();
});
document.getElementById('storage-warn-close').addEventListener('click', hideStorageWarn);
// A second action shown ONLY on the first-run examples banner, beside "Start a blank document". (#565)
// It has its own handler (not routed through _warnAction) and is hidden by default + on every other
// banner state, so it never leaks into the save/reconnect/snapshot banners that share this element.
const storageWarnExamples = document.getElementById('storage-warn-examples');
storageWarnExamples.addEventListener('click', () => { hideExamplesBanner(); hideBlankInviteBanner(); openStarterGallery(); });

// A folder was connected in a previous session and its handle is still stored, but the
// browser dropped the permission on relaunch (File System Access re-gates persisted
// handles to 'prompt' across sessions — the folder was NOT moved or renamed). This is
// recoverable with one click, so surface a soft, non-alarming banner with a Reconnect
// button rather than leaving the app looking silently disconnected. pendingDir is already
// set by the boot reopen path; reconnectWorkspace() re-requests permission on the click.
function showReconnectBanner() {
  if (!docLocation.pending) return;
  storageWarnExamples.style.display = 'none';   // #565: examples-only door
  _warnAction = 'reconnect';
  storageWarnBtn.textContent = 'Reconnect';
  storageWarnMsg.textContent = 'Reconnect “' + (docLocation.pending.name || 'your folder') + '” to keep auto-saving to it. It was not moved, the browser just needs permission again.';
  storageWarn.classList.add('soft');
  storageWarn.classList.add('on');
}

// A stored standalone handle may need permission again after reload.
let pendingFile = null;
let reopenGeneration = 0;
// Open, New and Save As retire both the visible prompt and any outstanding permission answer.
function retireFileReopen() {
  reopenGeneration++;
  pendingFile = null;
  if (_warnAction === 'reopenfile') {
    hideStorageWarn();
    _warnAction = 'save';
  }
}
function showReopenFileBanner(name) {
  storageWarnExamples.style.display = 'none';   // #565: examples-only door
  _warnAction = 'reopenfile';
  storageWarnBtn.textContent = 'Reopen';
  storageWarnMsg.textContent = 'Reopen “' + displayName(name) + '” to save back to it. It was not moved, the browser just needs permission again.';
  storageWarn.classList.add('soft');
  storageWarn.classList.add('on');
}
// UXP-126: the first-run Examples banner. Reuses the soft #storage-warn surface with a "Start a
// blank outline" button; dismissing keeps the examples visible to read.
function showExamplesBanner() {
  _warnAction = 'startblank';
  storageWarnBtn.textContent = 'Start a blank document';   // V-1: "document", not "outline" (UXP-185)
  storageWarnMsg.textContent = `Live examples: ${IS_TOUCH ? 'tap' : 'click'} any pill, or start your own document.`;
  // the invite variant, not the warn caution lane (issue #404): a greeting is not a warning,
  // and it announces politely (role=status), not assertively (role=alert)
  storageWarn.classList.remove('soft');
  storageWarn.classList.add('invite');
  storageWarn.setAttribute('role', 'status');
  storageWarnExamples.style.display = '';   // #565: the second door, examples-banner only
  storageWarn.classList.add('on');
}
function hideExamplesBanner() {
  if (_warnAction === 'startblank') hideStorageWarn();
}
// The blank-canvas door: past first-run, an empty document would be a dead end,
// the only path back to the tour or examples being the File menu. When the CURRENT doc is blank,
// offer both doors on the same invite surface as the
// first-run banner. Session-dismissible; never in Lean (the expert opt-in keeps its clean canvas,
// LF-2); never over a real warn/save banner; never during the pristine first-run tour; and never
// after the user explicitly chose "Start a blank document" (that click waives it).
let _blankInviteDismissed = false;
var _blankInviteReady;   // var (hoisted): set true only after _showingExamples exists, so early renders no-op
// Pure show-decision (DOM-free, pinned): every gate in one testable place.
function blankInviteDecision(blank, tier, bannerBusy, firstRun, dismissed) {
  return !!blank && tier !== 'lean' && !bannerBusy && !firstRun && !dismissed;
}
function showBlankInviteBanner() {
  _warnAction = 'blankexamples';
  // The primary door is the Templates & examples gallery, the same one the
  // File menu and the first-run chooser open. The tour lives on inside the chooser ("Poke a live
  // example"), so this banner does not name it as its own door.
  storageWarnBtn.textContent = 'Templates & examples';
  storageWarnMsg.textContent = 'Starting fresh? Drop in a live example.';
  // the invite greeting lane, polite announce (#404), same as the first-run banner
  storageWarn.classList.remove('soft');
  storageWarn.classList.add('invite');
  storageWarn.setAttribute('role', 'status');
  storageWarnExamples.style.display = 'none';   // one door now: the primary button is the gallery
  storageWarn.classList.add('on');
}
function hideBlankInviteBanner() {
  if (_warnAction === 'blankexamples') hideStorageWarn();
}
// Re-evaluated on every render (the single repaint point), so the banner appears when a doc goes
// blank and vanishes the moment it isn't. _blankInviteReady is a hoisted var set only after ALL the
// state this reads exists (past _showingExamples), so a boot-path render can never hit a TDZ.
function syncBlankInvite() {
  if (!_blankInviteReady) return;
  const ours = storageWarn.classList.contains('on') && _warnAction === 'blankexamples';
  const busy = storageWarn.classList.contains('on') && !ours;
  // The Welcome chooser counts as "first run" for this decision too (#1192), or the blank-canvas
  // invite paints on the surface behind the modal that is already offering those same two doors.
  const show = blankInviteDecision(docIsBlank(root), verbosity, busy, _showingExamples || _welcomeOpen, _blankInviteDismissed);
  if (show && !ours) showBlankInviteBanner();
  else if (!show && ours) hideBlankInviteBanner();
}
// Dismissing the blank-canvas invite with the banner's own close button waives it for the session.
document.getElementById('storage-warn-close').addEventListener('click', () => {
  if (_warnAction === 'blankexamples') _blankInviteDismissed = true;
});
// A browser restore is clean relative to the browser, not necessarily to the file.
async function bindReopenedFile(handle, current) {
  let differs, text;
  try {
    const file = await handle.getFile();
    text = await file.text();
    if (!current()) return false;
    const local = withFoldedActive(() => toOpml(root));
    const disk = sameSavedOpml(local, text) ? null : fromOpml(text);
    differs = disk && !sameSavedOpml(local, toOpml(disk));
    // A newer timestamp is a reason to stop, never proof that a file is ours.
    if (differs && (disk.docId !== root.docId || file.lastModified > lastAutosaveSavedAt())) {
      retireFileReopen();
      flashError('The file may have changed elsewhere. Use Save As to keep your copy.');
      return false;
    }
  } catch (_) {
    if (current()) flashError('Could not read the file. Use Save As to keep your work.');
    return false;
  }
  fileVersions.recordText(handle, text);
  fileBinding.standalone(handle);
  if (differs) documentEdits.missingFromFile();   // not a new edit; never clear edits made during the read
  updateDirtyDot();
  updateFmStatus();
  return true;
}
async function reopenPendingFile() {
  const handle = pendingFile, doc = root;
  if (!handle || fileBinding.handle || fileBinding.folderHandle) return;
  try {
    const perm = await handle.requestPermission({ mode: 'readwrite' });
    const current = () => pendingFile === handle && root === doc && !fileBinding.handle && !fileBinding.folderHandle;
    if (!current()) return;
    if (perm !== 'granted') { flashHint('Permission needed to reopen the file'); return; }
    if (!await bindReopenedFile(handle, current) || root !== doc || fileBinding.handle !== handle) return;
    retireFileReopen();
    flashHint('Reopened “' + displayName(docLocation.name) + '”. Saves now write to the file.');
  } catch (_) { flashError('Could not reopen the file'); }
}

// Shared-snapshot banner (UXP-102). A self-contained-HTML recipient's edits autosave but are
// discarded on reload (restoreEmbeddedDoc re-hydrates the embedded island), and the file has no
// disk target, so the one-time boot flash is too weak a warning. Show a persistent, dismissible
// soft banner whose action exports a fresh copy — the recovery path. Independent of storageWarnState.
function showSnapshotBanner() {
  storageWarnExamples.style.display = 'none';   // #565: examples-only door, never on this banner
  _warnAction = 'export';
  storageWarnBtn.textContent = 'Export a copy';
  storageWarnMsg.textContent = "You're editing a shared snapshot. Reloading this page loses your changes. Export a copy to keep them.";
  storageWarn.classList.add('soft');
  storageWarn.classList.add('on');
}

function showStorageWarn(kind, msg) {
  if (storageWarnState === kind) return; // already showing this level
  storageWarnState = kind;
  storageWarnExamples.style.display = 'none';   // #565: examples-only door, never on the save/reconnect banners
  _warnAction = 'save'; storageWarnBtn.textContent = 'Save to file';   // not the reconnect banner
  storageWarnMsg.textContent = msg;
  storageWarn.classList.toggle('soft', kind === 'soft');
  storageWarn.classList.add('on');
}
function hideStorageWarn() {
  storageWarnExamples.style.display = 'none';   // #565: never outlives the examples banner
  storageWarn.classList.remove('on');
  storageWarn.classList.remove('invite');           // the invite variant never outlives its banner (#404)
  storageWarn.setAttribute('role', 'alert');        // restore the default for the caution variants
  // keep storageWarnState so a dismissed warning doesn't immediately reappear;
  // it clears only when a save succeeds comfortably under the limit
}

// Lost-workspace-access banner (brief #4). Reuses the dismissible #storage-warn alert
// element (its Save-to-file + ✕ buttons are the right fallback here) but with its own
// one-shot guard so it shows ONCE per lost-access event, never per autosave tick. The
// guard (_wsWarned) resets on reconnect/disconnect/swap so a later loss can warn again.
// Renders error-tier (red, no .soft). Does not touch storageWarnState (independent guard).
function showWorkspaceWarn(msg) {
  if (_wsWarned) return;
  _wsWarned = true;
  _warnAction = 'save'; storageWarnBtn.textContent = 'Save to file';   // error-tier: offer the Save-As fallback
  storageWarnMsg.textContent = msg;
  storageWarn.classList.remove('soft');
  storageWarn.classList.add('on');
}
