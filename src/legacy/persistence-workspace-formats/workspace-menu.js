
// Reflect the current workspace state into the File-menu rows: a connect/reconnect/
// save-to-workspace action row, a "Switch document…" row, and a disconnect row (each
// keyboard-operable, no nested interactives). The detached state (folder connected but
// the current doc isn't in it — Finding 8) is honest about it and offers "Save to
// workspace" instead of a misleading "Save writes here". Called on every menu open and
// after any state change.
// Mode-aware File-menu copy. The same verbs mean different things by mode, so the
// labels say which: in a connected folder, New ADDS a document (non-destructive) and
// Save is continuous auto-save (so the row reads as a "✓ Saved" status, not an action
// the user must perform). ⌘S still force-flushes. Single-file mode keeps the originals.
function applyFileModeLabels(folderBacked) {
  const newLabel = document.getElementById('new-label');
  const newDesc = document.getElementById('new-desc');
  const saveLabel = document.getElementById('save-label');
  const saveDesc = document.getElementById('save-desc');
  const saveIcon = document.getElementById('save-icon');
  const saveRow = document.getElementById('btn-save');
  if (folderBacked) {
    if (newLabel) newLabel.textContent = 'New document';
    if (newDesc) newDesc.textContent = 'Add a new document to the folder';
    if (saveLabel) saveLabel.textContent = 'Saved';
    if (saveDesc) saveDesc.textContent = 'Auto-saving to the folder';
    if (saveIcon) setIcon(saveIcon, { fa: 'fa-solid fa-circle-check', fb: '✓' });
    if (saveRow) saveRow.classList.add('is-status');   // dim, reads as status not action (⌘S still flushes)
  } else {
    if (newLabel) newLabel.textContent = 'New';
    if (newDesc) newDesc.textContent = 'Start a fresh document';
    if (saveLabel) saveLabel.textContent = 'Save';
    if (saveDesc) saveDesc.textContent = 'Save to this file';
    if (saveIcon) setIcon(saveIcon, { fa: 'fa-solid fa-floppy-disk', fb: '↓' });
    if (saveRow) saveRow.classList.remove('is-status');
  }
}

function renderWorkspaceAffordance() {
  const connect = document.getElementById('btn-workspace');
  const disconnect = document.getElementById('btn-workspace-disconnect');
  const switchBtn = document.getElementById('btn-workspace-switch');
  const invite = document.getElementById('workspace-invite');
  const workspaceIcon = document.getElementById('workspace-icon');
  if (!connect || !disconnect || !switchBtn) return;
  updateDirtyDot();   // where the document is saved may have changed
  // The single chokepoint for the doc-tab strip: whenever workspace state is reflected,
  // ensure the current doc is a tab and (re)render the strip. Covers every path that
  // establishes a connected doc — connect, switch, save-to-workspace — so none can forget
  // to surface the strip. (Gated on workspaceDir, like the strip itself; a real filename,
  // backed or not, so a detached current doc still seeds a tab. tabAdd dedupes. The async
  // reconnect/startup paths additionally call restoreOpenTabs to rehydrate the saved list.)
  if (docLocation.directory && docLocation.name && docLocation.name !== 'unsaved') {
    const before = openTabs.length;
    openTabs = tabAdd(openTabs, docLocation.name);
    if (openTabs.length !== before) persistOpenTabs();
  }
  renderDocTabs();
  const state = workspaceAffordance({ hasWorkspace, connected: !!docLocation.directory, pending: !!docLocation.pending, backed: !!fileBinding.folderHandle });
  const name = docLocation.directory?.name || 'folder';
  const label = document.getElementById('workspace-label');
  const desc = document.getElementById('workspace-desc');
  applyFileModeLabels(state === 'connected');   // mode-aware New + Save copy
  // The “Switch document…” door is available whenever a folder is connected (either state).
  switchBtn.style.display = (state === 'connected' || state === 'connected-detached') ? '' : 'none';
  if (invite) invite.style.display = 'none';

  if (state === 'connected') {
    connect.style.display = 'none';
    disconnect.style.display = '';
    document.getElementById('workspace-dc-desc').textContent = 'Stop auto-saving. Your documents stay on disk';
    disconnect.setAttribute('aria-label', 'Disconnect folder ' + name);
    return;
  }
  if (state === 'connected-detached') {
    connect.style.display = '';
    disconnect.style.display = '';
    label.textContent = 'Add to folder';
    desc.textContent = 'This document isn’t in the folder yet. Add it to auto-save here';
    connect.setAttribute('aria-label', 'Add this document to the folder ' + name);
    connect.dataset.wsAction = 'save-to-workspace';
    if (workspaceIcon) setIcon(workspaceIcon, { fa: 'fa-solid fa-folder-plus', fb: '▣' });
    document.getElementById('workspace-dc-desc').textContent = 'Stop auto-saving. Your documents stay on disk';
    disconnect.setAttribute('aria-label', 'Disconnect folder ' + name);
    return;
  }
  disconnect.style.display = 'none';
  if (state === 'invite') {
    connect.style.display = 'none';
    if (invite) invite.style.display = '';
    return;
  }
  connect.style.display = '';
  if (state === 'reconnect') {
    label.textContent = 'Reconnect folder';
    desc.textContent = 'Grant access to “' + (docLocation.pending?.name || 'your folder') + '” again';
    connect.setAttribute('aria-label', 'Reconnect folder ' + (docLocation.pending?.name || ''));
    connect.dataset.wsAction = 'reconnect';
    if (workspaceIcon) setIcon(workspaceIcon, { fa: 'fa-solid fa-folder-plus', fb: '▣' });
  } else {
    label.textContent = 'Connect a folder…';
    desc.textContent = 'Auto-save every document, switch between them, reopen later';
    connect.setAttribute('aria-label', 'Connect a folder');
    connect.dataset.wsAction = 'connect';
    if (workspaceIcon) setIcon(workspaceIcon, { fa: 'fa-solid fa-folder-plus', fb: '▣' });
  }
}
