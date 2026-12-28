

// ═══════════════════ DOMAIN: Notes, properties & dialogs ═══════════════════
// ─── per-point notes ──────────────────────────────────────────────────────────
// A secondary plain-text block under a point (`node.note`): muted display,
// click-to-edit in place. Plain text only (escaped; no markdown, no pills) — a
// note is annotation, not content; Enter = line break (it's a prose field, like
// a dialog textarea), Esc or blur commits. Clearing all text deletes the note.
// Persistence: `_note` OPML attribute. Undo: a commit is a structural snapshot (pushUndo), not a text entry.
let noteEditId = null; // point whose (possibly empty) note editor is open

function buildNoteRow(node, opts = {}) {
  const noteRow = document.createElement('div');
  noteRow.className = 'node-row node-note-row';
  // invisible gutter clones — same flex slots as the main row, so the note
  // aligns with the content at every viewport / touch size
  const gutterCol = document.createElement('span'); gutterCol.className = 'collapse-btn';
  const gutterBul = document.createElement('span'); gutterBul.className = 'bullet';
  // the note's gutter mark sits in the dot's 6px slot (width preserved → the
  // note text's left edge matches the content at every viewport). Built via
  // setIcon so a missing FA glyph degrades to the unicode mark, never to blank.
  const mark = document.createElement('span');
  mark.className = 'note-mark';
  setIcon(mark, NOTE_ICON);
  gutterBul.appendChild(mark);
  gutterCol.setAttribute('aria-hidden', 'true'); gutterBul.setAttribute('aria-hidden', 'true');
  noteRow.append(gutterCol, gutterBul);
  if (node.type === 'ol') {
    const gutterNum = document.createElement('span'); gutterNum.className = 'ol-num';
    gutterNum.textContent = '0.'; gutterNum.setAttribute('aria-hidden', 'true');
    noteRow.appendChild(gutterNum);
  }
  const noteEl = buildNoteEl(node, opts);
  if (opts.highlight) highlightContent(noteEl, searchQuery);
  noteRow.appendChild(noteEl);
  return noteRow;
}

// The note glyph everywhere it appears (gutter mark, hidden-note indicator):
// one spec, FA when healthy, unicode fallback when not (the paintIcon contract).
const NOTE_ICON  = { fa: 'fa-regular fa-file-lines', fb: '🗒' };
const PROPS_ICON = { fa: 'fa-solid fa-tag',          fb: '🏷' };

// The note editor element itself (no row wrapper) — shared by the outline row
// (buildNoteRow) and the zoom view (rendered under the zoom title).
function buildNoteEl(node, opts = {}) {
  const noteEl = document.createElement('div');
  noteEl.className = 'node-note';
  noteEl.dataset.id = node.id;
  noteEl.setAttribute('aria-label', 'Note');
  noteEl.dataset.ph = 'Note…';
  noteEl.textContent = node.note || '';
  if (!opts.searchCtx) {
    noteEl.contentEditable = 'plaintext-only';
    if (noteEl.contentEditable !== 'plaintext-only') noteEl.contentEditable = 'true'; // non-Chromium fallback
    noteEl.setAttribute('role', 'textbox');        // #1823: its 'Note' name sat on a generic
    noteEl.setAttribute('aria-multiline', 'true');
    noteEl.spellcheck = true;   // a per-point note is prose (policy: prose on); make it explicit, not the inherited default
    noteEl.addEventListener('focus', () => {
      noteEl.dataset.editing = '1'; noteEditId = node.id;
      forceIncludeId = node.id; // keep this row's live DOM across window re-renders (the base-cell pattern)
    });
    noteEl.addEventListener('blur', () => { forceIncludeId = null; commitNote(noteEl, node); });
    noteEl.addEventListener('keydown', e => {
      // a prose field: Enter = line break (native), Esc = commit + focus the point
      e.stopPropagation();
      if (e.key === 'Escape') {
        e.preventDefault();
        noteEl.blur();
        // return focus to the point's content row when it's on screen (zoom view
        // has no row — focusing the zoom title would flip it into raw edit, so
        // there Esc just commits and drops focus)
        document.querySelector(`.node-content[data-id="${node.id}"]`)?.focus();
      }
    });
    noteEl.addEventListener('input', () => scheduleReconcile());
  }
  return noteEl;
}

function commitNote(noteEl, node) {
  delete noteEl.dataset.editing;
  if (noteEditId === node.id) noteEditId = null;
  const next = (noteEl.innerText || '').replace(/\n+$/, '');
  const prev = node.note || '';
  if (next === prev) {
    // unchanged: still re-render to drop an abandoned empty editor, or to re-hide
    // a note that was revealed through its indicator while the toggle is off
    if (!next || !showNotes) render();
    return;
  }
  pushUndo();
  node.note = next;
  stampEdit(node); // #467: a note change is a content edit too
  markDirty();
  render();
}

// The bullet-menu door: open (creating if absent) the note editor for a point.
function openNoteEditor(nodeId) {
  noteEditId = nodeId;
  render();
  requestAnimationFrame(() => {
    const el = document.querySelector(`.node-note[data-id="${nodeId}"]`);
    if (!el) return;
    el.focus();
    const s = window.getSelection(), rng = document.createRange();
    rng.selectNodeContents(el); rng.collapse(false);
    s.removeAllRanges(); s.addRange(rng);
  });
}
