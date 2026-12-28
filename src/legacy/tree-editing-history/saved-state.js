function markClean() {
  documentEdits.saved();
  updateDirtyDot();
  updateSaveStatus();   // #1268: a save-to-file clears the unsaved-to-disk chip too
}
// Pure: what a write that just landed may claim. It serialized document `doc0` at edit generation
// `gen0`. If another document is open now it says nothing about that one ('swapped'); if an edit
// landed during the await the file lacks it ('edited': stay dirty, so the debounce that edit
// scheduled writes again); only otherwise is the document clean.
function writeOutcome(gen0, gen1, doc0, doc1) {
  if (doc0 !== doc1) return 'swapped';
  return gen0 === gen1 ? 'clean' : 'edited';
}
// Pure: the user-facing name for a stored filename , drop the .opml extension and
// show the placeholder for the unsaved sentinel. The extension is an implementation
// detail (the app owns its files); users see/edit the bare name. Node-testable.
function displayName(name) {
  if (!name || name === 'unsaved') return 'Untitled';
  return name.replace(/\.opml$/i, '');
}
// Pure: turn a user-typed/bare name back into a storage filename (sanitize + ensure
// .opml). Empty/whitespace falls back to 'outline'. Mirrors workspaceFileName's intent
// for the single-file path. Node-testable.
function toFileName(name) {
  const stem = String(name || '').trim().replace(/\.opml$/i, '').replace(/[\/\\:*?"<>|]/g, '-').slice(0, 120).trim();
  return (stem || 'outline') + '.opml';
}
function updateTitle() {
  document.title = docLocation.name === 'unsaved' ? 'Pointliner' : `${displayName(docLocation.name)} · Pointliner`;
}
// Refresh the menu-header filename display (bare name, no extension).
function renderFileName() {
  const el = document.getElementById('file-name');
  if (el) el.textContent = displayName(docLocation.name);
}
