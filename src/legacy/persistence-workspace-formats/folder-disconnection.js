
// Tear down all workspace state and stop auto-writing. Does NOT delete any file or
// folder, and keeps fileBinding.handle so manual Save still works. Shared by disconnect and
// by Save As (which detaches the current doc into a standalone file). Callers flash
// their own message.
async function teardownWorkspace() {
  if (fileBinding.folderHandle) {
    standaloneVersions.set(fileBinding.folderHandle, { modified: _wsKnownModified, size: _wsKnownSize });
  }
  workspaceDir = null; pendingDir = null;
  fileBinding.leaveFolder(); _wsWarned = false;
  folderId = folderKey = null;
  if (_warnAction === 'reconnect') { hideStorageWarn(); _warnAction = 'save'; }   // no folder left to reconnect
  stopWorkspaceWatch();                     // sync-safety: stop watching, drop the anchor
  workspaceIndex = null;                    // CF-1: no workspace -> no cross-doc index
  openTabs = [];
  try { await idbDel(WORKSPACE_KEY); } catch (_) {}
  try { await idbDel(OPEN_TABS_KEY); } catch (_) {}
  renderWorkspaceAffordance(); renderDocTabs();
}

// Disconnect: forget the connection and stop auto-writing. Does not delete the file or folder.
async function disconnectWorkspace() {
  await teardownWorkspace();
  flashHint('Folder disconnected. Auto-save is off; use Save to keep a copy.');
}

// Single degrade point: clear the folder-backed file, flip the affordance to Reconnect,
// and warn once. Called from both the auto-write path and the manual Save path so they
// behave identically on access loss.
function degradeWorkspace(msg) {
  if (fileBinding.folderHandle) _wsLostAnchor = { name: fileName, docId: root && root.docId, mod: _wsKnownModified };   // #1786: stopWorkspaceWatch zeroes it; reconnect needs it
  if (fileBinding.handle === fileBinding.folderHandle) fileBinding.release();   // Save must not retry an unreadable folder target as an unchecked standalone write.
  else fileBinding.leaveFolder();
  workspaceIndex = null;   // CF-1: lost folder access -> drop the cross-doc index
  stopWorkspaceWatch();                          // sync-safety: nothing to watch once degraded
  if (workspaceDir) { pendingDir = workspaceDir; workspaceDir = null; renderWorkspaceAffordance(); }
  showWorkspaceWarn(msg || 'Lost access to the folder. Reconnect, or use Save as to keep your work.');
}
