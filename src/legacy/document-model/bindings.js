let _savePending = false;   // #1268: a debounced autosave is scheduled but not yet written ("Saving…")
let _lastSavedAt = 0;       // #1268: epoch-ms of the last completed autosave write, for the "Saved <time>" chip
// Rebinding even the same handle retires pending renames.
const fileBinding = (() => {
  let fileHandle = null, workspaceFile = null, revision = 0;
  return Object.freeze({
    get revision() { return revision; },
    get handle() { return fileHandle; },
    get folderHandle() { return workspaceFile; },
    standalone(h) { revision++; fileHandle = h; workspaceFile = null; },
    folder(h) { revision++; fileHandle = workspaceFile = h; },
    release() { revision++; fileHandle = workspaceFile = null; },
    leaveFolder() { revision++; workspaceFile = null; },
  });
})();
// docId travels with the outline. These marks identify the file it came from:
// a copy can have the same name and docId without being safe to overwrite.
const docLocation = (() => {
  let name = 'unsaved', directory = null, pending = null;
  let folderId = null, folderKey = null, standaloneKey = null;
  let folderRevision = 0;
  const folderListeners = new Set();
  function folderChanged() {
    folderRevision++;
    for (const listener of folderListeners) listener();
  }
  const ensureFolderId = () => folderId ||= uid();
  const keyFor = value => ensureFolderId() + '/' + value;
  return Object.freeze({
    get name() { return name; },
    get directory() { return directory; },
    onFolderChange(listener) { folderListeners.add(listener); },
    get folderRevision() { return folderRevision; },
    get pending() { return pending; },
    get standaloneKey() { return standaloneKey; },
    get folderKey() { return folderKey; },
    keyFor, ensureFolderId,
    adopt(value, inFolder) {
      name = value;
      standaloneKey = null;
      folderKey = inFolder ? keyFor(value) : null;
    },
    rename(value) { name = value; },
    folderFile(value) { name = value; folderKey = keyFor(value); },
    restoreKeys(data) {
      standaloneKey = data.standaloneKey || null;
      folderKey = data.folderKey || null;
    },
    clearKeys() { standaloneKey = folderKey = null; },
    markStandalone() { return standaloneKey = uid(); },
    leaveFolderFile() { folderKey = null; },
    connect(dir, id = uid()) { directory = dir; pending = null; folderId = id; folderChanged(); },
    resume(dir) { directory = dir; pending = null; folderChanged(); },
    awaitPermission(dir, id = folderId) { pending = dir; directory = null; folderId = id; folderChanged(); },
    unavailable() { directory = null; folderChanged(); },
    disconnect() { directory = pending = null; folderId = folderKey = null; folderChanged(); },
  });
})();
