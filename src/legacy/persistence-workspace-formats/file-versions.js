// Capture both fields from one disk read. Disconnect retains the old pair even
// after the watcher clears it. A successful manual write replaces it with exact text.
const fileVersions = (() => {
  const empty = Object.freeze({ modified: 0, size: 0 });
  let folder = empty, lost = null;
  const manual = new WeakMap();
  return Object.freeze({
    get folder() { return folder; },
    observe(file) { folder = Object.freeze({ modified: file.lastModified || 0, size: file.size || 0 }); },
    clearFolder() { folder = empty; },
    rememberLoss(name, docId) { lost = { name, docId, mod: folder.modified }; },
    takeLoss() { const previous = lost; lost = null; return previous; },
    detach(handle) { manual.set(handle, folder); },
    recordText(handle, text) { manual.set(handle, Object.freeze({ text })); },
    standalone(handle) { return manual.get(handle); },
  });
})();
