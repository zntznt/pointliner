

// A `?` help button for a dialog header (#466): deep-links to the Concept guide entry
// `guideId`, so a dialog teaches the concept it edits. Appended to an `.io-head` (flex row);
// margin-left:auto floats it to the right edge. Keyboard-operable (Enter/Space + click, the
// pill-a11y kit), and it closes the dialog before opening the guide — the guide reuses ioCard,
// and openGuide arms the chrome-return so Escape lands back where the caret was. No-op if no id.
function dialogHelp(head, guideId) {
  if (!guideId) return;
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'io-help close-btn';
  b.setAttribute('aria-label', 'Open the guide for this'); b.title = 'Open the guide for this';
  b.textContent = '?';   // matches the app's existing #sc-toggle help affordance; subset-safe
  const go = () => {
    if (dialogSession.form) {
      const guideAfter = dialogSession.form.pane.querySelector('.builder-guide-after');
      if (guideAfter) guideAfter.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });   // #1829: an explicit behavior overrides the CSS reduce rule
    } else {
      closeIo(); openGuide(guideId);
    }
  };
  b.addEventListener('click', go);
  b.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
  head.appendChild(b);
}

// The one dialog header. Its close button takes the same exit as Escape and the backdrop.
function dialogHead({ icon, title, guideId, tone = '', nested = false }) {
  const head = document.createElement('div'); head.className = 'io-head';
  if (icon) { const ic = document.createElement('span'); ic.className = 'io-glyph ' + tone; setIcon(ic, icon); head.appendChild(ic); }
  const ttl = document.createElement('div'); ttl.className = 'io-title'; ttl.textContent = title || '';
  head.appendChild(ttl);
  dialogHelp(head, guideId);
  if (!nested) {
    const x = document.createElement('button'); x.type = 'button'; x.className = 'io-close close-btn';
    setIcon(x, { fa: 'fa-solid fa-xmark', fb: '✕' }); x.title = 'Close (Esc)'; x.setAttribute('aria-label', 'Close');
    x.addEventListener('click', () => dialogSession.cancel());
    head.appendChild(x);
  }
  return head;
}

let _builderFormDrafts = {};   // UXP-180: { cmdId: { fieldName: value, ... } }
let _builderFormCmd = null;    // UXP-180: cmd obj of the currently shown embedded form

// UXP-246: unsaved insert-dialog input, keyed by dialog kind. The rule the pack editor, the capture
// strip, the journal, the chronicle and the builder's own forms all keep (`ux-definition-of-done.md`
// §4, "Drafts survive dismissal") reaches TEN more surfaces through this one shared builder.
const _insertDrafts = {};

// UXP-246: should a dismissed insert dialog leave a draft, and what is in it? Pure.
//
// It stores the typed values AND the values the dialog was SEEDED with. The seeds are what make
// restoration safe later; see insertDraftMatches. Returns null when nothing was changed, so
// dismissing an untouched dialog stores nothing — and a dialog that opens with a default body (the
// deck's `shuffle: a | b | c`) is not mistaken for content the user typed.
function insertDraftFrom(values, seeds) {
  const v = {}, s = {};
  let changed = false;
  for (const k of Object.keys(values || {})) {
    v[k] = String(values[k] ?? '');
    s[k] = String((seeds || {})[k] ?? '');
    if (v[k] !== s[k]) changed = true;
  }
  return changed ? { values: v, seeds: s } : null;
}

// UXP-246: may this draft be offered back to a dialog opening with these seeds? Pure.
//
// Only when the dialog is opening in the SAME state the draft was abandoned from. That one
// comparison is what makes this safe where the pack editor's simpler rule would not be: an insert
// dialog reopens at a different caret for a different insertion, and EDITING a pill seeds the
// dialog from that pill's own definition. A draft taken while editing pill A can never match the
// seeds of pill B, so it can never shadow a real definition — while a blank insert reopening blank,
// or the same pill reopened, both match and get their work back.
function insertDraftMatches(draft, seeds) {
  if (!draft || !draft.seeds) return false;
  const a = draft.seeds, b = seeds || {};
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (String(a[k] ?? '') !== String(b[k] ?? '')) return false;
  }
  return true;
}

// UXP-246: give a HAND-ROLLED dialog the same draft survival the shared builder now has, without
// rewriting it onto openInsertDialog. Four dialogs (var, props, due-date, appearance) build their
// own DOM because openInsertDialog cannot express what they need — a picker grid, a segmented
// control, a date row.
//
// The dialog supplies its slot, its seeds, and a read/apply pair for its own fields. The rules of
// what a draft IS stay in the two pure cores above, so all 19 surfaces share one definition rather
// than growing four more. Returns the stash function to call from every dismissal path.
function wireDialogDraft(key, seeds, readFields, applyFields) {
  const draft = _insertDrafts[key];
  if (insertDraftMatches(draft, seeds)) applyFields(draft.values);
  return () => {
    const d = insertDraftFrom(readFields(), seeds);
    if (d) _insertDrafts[key] = d; else delete _insertDrafts[key];
  };
}
