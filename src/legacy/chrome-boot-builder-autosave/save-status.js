
import { relTimeShort, saveStatusLabel } from '../../core/save-status.mjs';
const SS_GLYPH = { saved: '✓', saving: '↻', unsaved: '•', memory: '⚠' };
// Lead with the OWNED FILE, not "the browser": "saves to your browser" reads as LESS safe than a
// file. So the reassurance is: nothing is lost as you type, and the copy you truly keep is the file
// on your computer: save it from the File menu. (#1286)
const SS_TITLE = {
  saved: 'Saved. Nothing is lost as you type. The copy you fully own is a file on your computer: use the File menu to save it, restore an earlier version, or open the menu.',
  saving: 'Saving your latest edits…',
  unsaved: 'You have edits not yet written to your file. Click to save your file.',
  memory: 'Not saved to a file yet. The copy you keep is a file on your computer, yours to reopen anytime. Click to save one.',
};
// Read the live save state for the chip. Impure (reads globals); the pure mapping is above. (#1268)
function saveStatusState() {
  return {
    hidden: (typeof _showingExamples !== 'undefined' && _showingExamples) || (typeof _welcomeOpen !== 'undefined' && _welcomeOpen),
    noStore: (revisionBackupFailed || (autosaveDisabled && !opfsOk)) && !fileBinding.folderHandle,
    unsavedToDisk: unsavedToDisk(),
    pending: !!_savePending,
    folder: !!fileBinding.folderHandle,
    savedAt: _lastSavedAt || lastAutosaveSavedAt(),
    now: Date.now(),
  };
}
function updateSaveStatus() {
  const el = document.getElementById('save-status');
  if (!el) return;
  const { kind, text } = saveStatusLabel(saveStatusState());
  if (kind === 'hidden') { el.style.display = 'none'; return; }
  el.style.display = '';
  el.dataset.kind = kind;
  const put = (at, t) => { const said = el.querySelector(at); if (said.firstChild?.nodeType === 3) said.firstChild.data = t; else said.textContent = t; };   // in place: removing a node anywhere ends the undo step of the field being typed in (Chromium)
  put('.ss-ic', SS_GLYPH[kind] || ''); put('.ss-text', text);
  const tip = SS_TITLE[kind] || text;
  el.title = tip;
  el.setAttribute('aria-label', text + '. ' + tip);
}
