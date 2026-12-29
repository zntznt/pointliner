
// The File menu's status line. Pure: it reads the save ROUTE (#1583), so what it promises is what
// saveFile will do rather than what the API's presence suggests.
function fmStatusLine({ fileName, route, folder, dirty, saveKey } = {}) {
  if (fileName === 'unsaved') return 'Autosaved in this browser, not saved to a file';
  // "Named but unbound": a reopened session restored the filename but not the write
  // handle (single-file tier), so we can't save back to disk yet. Don't claim "saved"; point at
  // the Reopen path. Folder-backed docs always have a live handle, so this only hits detached files.
  // Only where the picker opens: after a refusal "Reopen" would send the user back through it. (UXP-127, #1583)
  if (route === 'pick' && !folder) return 'Autosaved in this browser. Reopen “' + displayName(fileName) + '” to save back to it';
  // Where Save downloads a fresh copy (dlOpml) it does not save back to an opened file, so
  // the status must not claim "saves to file". A bound file does save back in place. (UXP-152)
  if (dirty) return 'Unsaved changes. ' + saveKey + (route === 'download' ? ' downloads a copy' : ' saves to file');
  return 'All changes saved';
}
