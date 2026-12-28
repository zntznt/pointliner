
// ── markdown-first to-do derivation (text is the source of truth) ────────────
// A node IS a to-do when its TEXT says so, in one of two markdown forms:
//   task form:    first line starts `- [ ]` / `- [x]` (GFM task item)
//   keyword form: text starts `#TODO|#NEXT|#WAITING|#DONE` (+ optional `[#A]`)
//                 (bare `TODO` without the `#` is plain text, never a badge)
// node.type==='todo' and node.checked are DERIVED HINTS computed from these,
// never independent state. Pure: no DOM.
// ── Task-checkbox grammar — single source of truth (code-review F4) ───────────
// A GFM checkbox is `[ ]`, `[x]`, or `[X]`. Every task-aware site composes TASK_BOX
// (or TASK_BOX_CAP, capturing the state) via its .source so the token is spelled
// ONCE — re-spelling it is exactly how the empty-`- [ ]` bug recurred across
// renderListItem / toggleTaskInNode / stripMd / migrateEmphasisText. Canonical rule:
// a checkbox is a task marker only when followed by a SPACE or END OF LINE, so an
// EMPTY `- [ ]` is a valid (empty) task — the consistency test in test.mjs pins that
// every function below agrees. Sites composing this grammar:
//   TASK_RE/renderListItem · TASK_LINE_RE/toggleTaskInNode · TASK_FIRST_RE/isTaskFirst
//   TASK_DONE_G/todoDoneFromText · TASK_TALLY_G/tallyMarkers · TASK_STRIP_*/stripMd,
//   textForDisplay, applyBlockCmd, export · migrateEmphasisText (its own prefix regex).
const TASK_BOX      = /\[[ xX]\]/;        // [ ] [x] [X]
const TASK_BOX_CAP  = /\[([ xX])\]/;      // …capturing the state char
const TASK_DONE_BOX = /\[[xX]\]$/;        // a matched marker that is CHECKED (ends in [x]/[X])
const TASK_RE       = new RegExp('^' + TASK_BOX_CAP.source + '(?:\\s+(.*))?$');                       // a list item's INNER text → [, state, content?]
const TASK_FIRST_RE = new RegExp('^[-*+]\\s+' + TASK_BOX.source + '(?:\\s|$)');                       // first line is a (UL) task item
const TASK_LINE_RE  = new RegExp('^(\\s*(?:[-*+]|\\d+\\.)\\s+)' + TASK_BOX_CAP.source + '(\\s.*)?$');  // a FULL line → [, prefix, state, tail?]
const TASK_DONE_G   = new RegExp('^\\s*(?:[-*+]|\\d+\\.)\\s+' + TASK_BOX.source + '(?=\\s|$)', 'gm');   // todoDoneFromText marker scan (space-or-EOL guard, like TASK_FIRST_RE)
const TASK_TALLY_G  = new RegExp('^[ \\t]*(?:[-*+]|\\d+\\.)[ \\t]+' + TASK_BOX.source + '(?=\\s|$)', 'gm'); // tallyMarkers marker scan (same guard)
const TASK_STRIP_RE = new RegExp('^[-*+]\\s+' + TASK_BOX.source + '\\s*');                             // strip a UL task marker (textForDisplay/applyBlockCmd)
const TASK_STRIP_G  = new RegExp('^\\s*[-*+]\\s+(?:' + TASK_BOX.source + '\\s*)?', 'gm');              // stripMd (per line)
const TASK_KEEP_RE  = new RegExp('^[-*+]\\s+(' + TASK_BOX.source + ')\\s*');                           // strip lead but KEEP the box (export)
const TASK_STRIP_ONE = new RegExp('^[-*+]\\s+' + TASK_BOX.source + '[ \\t]?');                         // #818: strip marker + AT MOST ONE space (mergeBodyText — boundary whitespace survives)
function isTaskFirst(text) { return TASK_FIRST_RE.test(text == null ? '' : String(text)); }
// #437: toggle the to-do marker on the line the caret is in — a plain line gains `- [ ]`, a task
// line loses it (becomes plain, body kept). The touch edit-bar's front door for "make this tickable".
// Pure: (text, caret offset) → new text; an out-of-range offset leaves the text unchanged.
function toggleTaskLine(text, off) {
  const lines = String(text == null ? '' : text).split('\n');
  let charOff = 0;
  for (let i = 0; i < lines.length; i++) {
    const lineEnd = charOff + lines[i].length;
    if (off >= charOff && off <= lineEnd) {
      const m = lines[i].match(TASK_LINE_RE);
      lines[i] = m ? (m[3] || '').replace(/^\s+/, '') : '- [ ] ' + lines[i];   // strip the box, or add one
      break;
    }
    charOff += lines[i].length + 1;
  }
  return lines.join('\n');
}

// What the Ctrl/⌘+Shift+X shortcut does to `text` with the caret at `off`, and WHAT TO SAY
// about it (#1471). It must act on a line that is
// not already a task — which is the line most people try it on first, and the one the in-app label
// ("Toggle task on current line") reads as the whole point. It now adds the marker instead.
//
// Non-destructive on purpose, and this is the line between it and its neighbour: this shortcut only
// ever ADDS a marker or flips a box, never removes one. toggleTaskLine above owns removing it, and
// that is the touch edit bar's "Toggle to-do" button. Two doors, two verbs, neither one surprising.
//
// Returns { text, action, delta } — never null except on a non-string, because every outcome has to
// be sayable (P4), including the two where the text does not change:
//   'added'     a plain line gained `- [ ] `        delta = characters inserted before the caret
//   'checked' / 'unchecked'                         the box flipped, delta 0
//   'keyword'   already a to-do in the #KEYWORD form, which the state cycle owns, so hands off
//   'none'      the offset lands on no line at all
function taskShortcutAt(text, off) {
  if (typeof text !== 'string' && text != null && typeof text !== 'number') return null;
  const lines = String(text == null ? '' : text).split('\n');
  let charOff = 0;
  for (let i = 0; i < lines.length; i++) {
    const lineEnd = charOff + lines[i].length;
    if (off >= charOff && off <= lineEnd) {
      const m = lines[i].match(TASK_LINE_RE);
      if (m) {
        const checked = m[2].toLowerCase() === 'x';
        lines[i] = m[1] + '[' + (checked ? ' ' : 'x') + ']' + (m[3] || '');
        return { text: lines.join('\n'), action: checked ? 'unchecked' : 'checked', delta: 0 };
      }
      // A `#TODO body` line is already a to-do, in the form the state cycle owns. Marking it with a
      // checkbox too would give one point two independent done-nesses.
      if (parseTodo(lines[i]).keyword) return { text: String(text ?? ''), action: 'keyword', delta: 0 };
      // Add the marker AFTER any leading indent, so a nested line stays nested.
      const ind = lines[i].match(/^\s*/)[0];
      lines[i] = ind + '- [ ] ' + lines[i].slice(ind.length);
      return { text: lines.join('\n'), action: 'added', delta: 6 };
    }
    charOff += lines[i].length + 1;
  }
  return { text: String(text ?? ''), action: 'none', delta: 0 };
}
// What each outcome is called, so both entry paths (editing, and from the cursor) say the same
// thing. The 'keyword' line names the shortcut that DOES own that form rather than just refusing.
function taskShortcutSay(action, mod = 'Ctrl') {
  return action === 'added'     ? 'Turned into a to-do'
       : action === 'checked'   ? 'To-do checked'
       : action === 'unchecked' ? 'To-do unchecked'
       : action === 'keyword'   ? `This point already uses a keyword. Press ${mod}+Shift+S to cycle its state.`
       : '';
}

// Node-level done-ness from the text: keyword wins — done iff it sits right of
// its sequence's | split (generalizes the old keyword===DONE); otherwise a
// task-form node is done when EVERY task marker in it is checked (a checklist
// completes as a whole — a single `- [x]` is the common one-marker case).
function todoDoneFromText(text, seqs = allSequences()) {
  const s = text == null ? '' : String(text);
  const km = s.match(LEAD_WORD_RE);
  if (km && sequenceForKeyword(km[1], seqs)) return keywordIsDone(km[1], seqs);
  if (!TASK_FIRST_RE.test(s)) return false;
  const markers = s.match(TASK_DONE_G) || [];
  return markers.length > 0 && markers.every(m => TASK_DONE_BOX.test(m));
}
