
// sync-safety: detect an external change to the OPEN file and reconcile BEFORE the next
// autosave can clobber it. Two detectors feed the same handleExternalChange:
//  (1) FileSystemObserver (Chrome 129+) — push, fires the instant the file changes on
//      disk, even while the tab is focused and idle. Best-effort: wrapped in try/catch,
//      directory-recursive observing has rough edges; if it throws or is absent we rely on
//  (2) refocus reload — on tab focus / visibilitychange, compare disk lastModified vs the
//      anchor. Universal fallback; runs on every Chromium. Neither REPLACES the pre-write
//      staleness check in flushWorkspaceFile — that is the guaranteed last line of defense.
let _wsObserver = null;
async function checkExternalChange() {
  if (!fileBinding.folderHandle || _wsSelfWriting || _wsReconciling || _wsWriting) return;
  const wf = fileBinding.folderHandle, doc = root;
  let disk;
  try { const handle = await docLocation.directory.getFileHandle(docLocation.name); disk = await handle.getFile(); } catch (_) { return; }
  if (fileBinding.folderHandle !== wf || root !== doc || _wsWriting || _wsReconciling || _wsSelfWriting) return;
  const action = reconcileAction({ diskModified: disk.lastModified, knownModified: fileVersions.folder.modified,
    diskSize: disk.size, knownSize: fileVersions.folder.size, dirty: documentEdits.dirty });
  if (action === 'reload') await handleExternalChange(true);
  else if (action === 'prompt') await handleExternalChange(false);
}
function startWorkspaceWatch() {
  // (1) FileSystemObserver — best-effort fast path
  try {
    if (_wsObserver) { try { _wsObserver.disconnect(); } catch (_) {} _wsObserver = null; }
    if (typeof FileSystemObserver !== 'undefined' && fileBinding.folderHandle) {
      _wsObserver = new FileSystemObserver(() => { checkExternalChange(); });
      _wsObserver.observe(fileBinding.folderHandle).catch(() => { _wsObserver = null; });   // observe the single open file
    }
  } catch (_) { _wsObserver = null; }
}
function stopWorkspaceWatch() {
  if (_wsObserver) { try { _wsObserver.disconnect(); } catch (_) {} _wsObserver = null; }
  fileVersions.clearFolder();
}
// (2) refocus reload — universal fallback, registered once
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { syncDayRollover(); checkExternalChange(); } });
window.addEventListener('focus', () => { syncDayRollover(); checkExternalChange(); });
// (3) low-frequency poll — #749. The FileSystemObserver observes a SINGLE handle and can go
// silent when a sync tool replaces the file via unlink+create (rename), and the refocus/
// visibility pull never fires while the tab stays focused and idle. A 30s poll closes that gap:
// checkExternalChange re-resolves the handle by name and reconciles, so an external change is
// still caught after the observer detaches. It no-ops when there is no workspace file, and its
// own guards skip a poll that would race an in-flight write or an open reconcile prompt.
setInterval(() => { syncDayRollover(); checkExternalChange(); }, 30000);
