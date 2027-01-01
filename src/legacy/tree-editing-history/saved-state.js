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
import { displayName, toFileName } from '../../core/file-names.mjs';
function updateTitle() {
  document.title = docLocation.name === 'unsaved' ? 'Pointliner' : `${displayName(docLocation.name)} · Pointliner`;
}
// Refresh the menu-header filename display (bare name, no extension).
function renderFileName({ keepEditing = false } = {}) {
  const el = document.getElementById('file-name');
  if (el && !(keepEditing && el.classList.contains('editing'))) el.textContent = displayName(docLocation.name);
}
