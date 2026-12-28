
// ─── agenda strip ──────────────────────────────────────────────────────────────
// A vertical stack inside the toolbar (no sidebar — stays mobile-friendly; the
// toolbar's ResizeObserver re-pads the body so the strip never overlaps the
// outline). The TOP bar holds the CONTROLS (a single Week/Month/Timeline view
// switcher + Done/Running filters) beside the always-present LIST. The switcher
// shows ONE deeper view at a time as a full-width bar below (clicking the active
// one again returns to List-only). All views read the same dated points
// (collectDueDates):
//   • List     — the permanent companion: status rows "Due" (deadlines not yet
//                started, most-overdue/soonest first) + "Running" (started points,
//                elapsed time + deadline). The urgency-ordered source of truth.
//   • Week     — a 7-day planner spread (Sun→Sat) with a leading "Earlier" column
//                for overdue/running items dated before the shown week.
//   • Month    — a month grid; each point sits on its day, with month nav.
//   • Timeline — a Gantt chart: each point a bar on a shared day axis (range bar
//                start→due, 1-day bar for a deadline, open-ended bar for a started
//                undeadlined point), horizontally scrollable with a "today" line.
// Re-renders on edit while open. The layout models (agendaGantt, agendaMonthCells)
// are pure cores.

let agendaOpen = false;
// The extra view shown as a full-width bar below the always-present List. One at a time
// (a single switcher, not additive stacked bars): '' = List only, or 'week'|'month'|
// 'timeline'. Clicking the active view again returns to List-only.
let agendaView = '';
let agendaShowRunning = true;   // List: bottom row visible by default
let agendaShowDone = false;     // completed dated points hidden by default
let agendaOverdueOnly = false;  // focus filter: when on, every view shows only overdue items
let agendaSort = 'date';        // UXP-132: 'date' (default) | 'priority' — List row ordering
let agendaFolderScope = false;  // #1099: read dated points from the whole folder, not just this doc
// Folder scope needs an open workspace (File System Access, Chromium-only). Kept as a named pair so
// the control, the gather and the message all ask the SAME question — a scope that silently fell
// back would be the silent-wrong-answer class this feature exists to avoid.
function agendaFolderScopeAvailable() { return !!(docLocation.directory && workspaceIndex?.roots?.size); }
function agendaFolderUnavailableMessage() {
  return docLocation.directory
    ? 'No other documents in this folder yet'
    : 'Open a folder first (File then Open folder). Folders need Chrome, Edge or a similar browser.';
}
let agendaMonth = null;         // Month/Week view: any epoch-day in the shown period (session-only)
let agendaWeek = null;          // Week view: any epoch-day in the shown week (session-only)
let ganttNamesW = null;         // Timeline: pinned width (px) of the titles column, null = CSS clamp default
let ganttResize = null;         // in-flight names-column resize gesture { startX, startW }

// #1385: the identity a chip keeps across a renderAgenda() rebuild. The LABEL is the default and is
// stable for most chips ('Week', 'Done'), but three of them relabel themselves as they toggle -- Sort
// flips date/priority, Scope flips document/folder, the clock shows a date -- so those pass an
// explicit key. Pure + Node-testable: a label-only identity would silently lose exactly the chips
// whose label is the thing that changed.
function agToggleKey(label, key) { return String(key || label || ''); }
// #1385: `key` is POSITIONAL and optional, so the six call sites that are happy with their label keep
// working untouched (the parseNumFmt / boardBlockReason precedent).
function mkAgToggle(label, on, onToggle, key) {
  const b = document.createElement('span');
  b.className = 'ag-toggle' + (on ? ' on' : '');
  b.setAttribute('role', 'button'); b.setAttribute('tabindex', '0');
  b.setAttribute('aria-pressed', String(on));
  b.dataset.ag = agToggleKey(label, key);
  b.textContent = label;
  // mousedown + preventDefault (caret invariant) so toggling doesn't blur an
  // active edit and rebuild the strip out from under the click; keydown is the
  // keyboard path (a role=button span has no native Enter/Space activation).
  b.addEventListener('mousedown', e => { e.preventDefault(); onToggle(); });
  // #1385: the keyboard path needs the same protection. Every onToggle calls renderAgenda(), which
  // replaces the strip, so the focused span is destroyed and focus would fall to <body>.
  //
  // Re-find the same chip in the fresh strip. This is also the P4 half with no new string: the
  // fresh chip carries aria-pressed, so landing on it is what tells a screen reader the toggle took.
  // Scope, which announces its own success, is the precedent, not the exception.
  b.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onToggle(); agRefocusToggle(b.dataset.ag); }
  });
  return b;
}
// Only on the keyboard path: on the pointer path focus was deliberately never moved here, and pulling
// it into the strip would take the caret out of a point someone is editing (the caret invariant).
function agRefocusToggle(key) {
  if (!key) return;
  document.getElementById('agenda-strip')?.querySelector(`.ag-toggle[data-ag="${CSS.escape(key)}"]`)?.focus();
}

// A calendar/week nav arrow button (‹ › ‹‹ ››). onFire is wired by the caller (mousedown
// keeps the caret invariant; keydown is the keyboard path).
function mkAgNavBtn(glyph, aria) {
  const el = document.createElement('span'); el.className = 'agc-nav'; el.textContent = glyph;
  el.setAttribute('role', 'button'); el.setAttribute('tabindex', '0'); el.setAttribute('aria-label', aria);
  return el;
}

function mkAgRow(label) {
  const row = document.createElement('div');
  row.className = 'ag-row'; row.setAttribute('role', 'group'); row.setAttribute('aria-label', label);
  const l = document.createElement('span'); l.className = 'ag-rowlabel'; l.textContent = label; l.setAttribute('aria-hidden', 'true');
  row.appendChild(l);
  return row;
}

function agMini(text) {
  const s = document.createElement('span'); s.className = 'ag-mini'; s.textContent = text; return s;
}

// Spoken label for a dated point, shared by the Gantt bars and calendar items:
// title — due/starts <relative>[, running Nd][, done][· breadcrumb].
function agItemAria(it) {
  const pathStr = it.path.length ? ' · ' + it.path.join(' › ') : '';
  let s = it.title + ', ' + (it.due !== null ? 'due ' : it.start !== null ? 'starts ' : '') + agendaLabel(it);
  if (it.started && it.runningDays != null) s += it.runningDays === 0 ? ', started today' : ', running ' + it.runningDays + 'd';
  if (it.done && it.state !== 'overdue') s += ', done';  // agendaLabel already says "done" for a done+overdue item
  // #1099: a foreign row says which document it came from, and that the answer is as-saved. Without
  // this a screen reader hears a flat list and cannot tell that activating a row will switch docs.
  const dn = agDocLabel(it);
  return s + pathStr + (dn ? ` · in ${dn}, as saved` : '');
}

// The display name of the document a row belongs to, or null for this one. Reads the index's
// docId→name map, the same source the cross-doc link pills use.
function agDocLabel(it) {
  if (!it || !it.docId || it.docId === (root.docId || '')) return null;
  const n = workspaceIndex?.nameByDocId?.get(it.docId);
  return n ? displayName(n) : 'another document';
}

// Wire an agenda element to navigate (zoom) to its point. Clicking ZOOMS, never
// edits; navigate on mousedown+preventDefault (the caret invariant — a plain click
// would blur the active edit → markDirty → renderAgenda rebuilds the strip and
// destroys this element before its click lands, dropping the navigation), keydown
// is the keyboard path. zoomInto commits any in-progress edit (refold) first.
function wireAgNav(el, it, aria) {
  el.setAttribute('role', 'button'); el.setAttribute('tabindex', '0');
  el.title = aria; el.setAttribute('aria-label', aria);
  // #1099: under folder scope a row may belong to ANOTHER document. followLinkTarget is the shared
  // cross-doc path (switch, then zoom) and already reports both failure modes — the document gone
  // from the folder, and the point gone from the document — so this needs no error handling of its
  // own. Same-document rows keep zoomInto. This is the one navigation chokepoint
  // for all four views, so scope costs one branch rather than four.
  const navigate = () => {
    if (it.docId && it.docId !== (root.docId || '')) followLinkTarget(it.docId, it.id);
    else zoomInto(it.id);
  };
  el.addEventListener('mousedown', e => { e.preventDefault(); navigate(); });
  el.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); navigate(); } });
}

function mkAgChip(it, kind) {
  const chip = document.createElement('div');
  const pathStr = it.path.length ? ' · ' + it.path.join(' › ') : '';
  let aria;
  if (kind === 'run') {
    // started point: running duration + deadline (if any), deadline drives color.
    // agendaState collapses a done item's urgency to 'done', so it's never overdue-red.
    // UXP-162: a held (blocked) dated point ALSO gets the muted "Waiting" badge + .ag-waiting, but
    // the urgency class stays (added, not replaced) so a blocked-overdue task still glows red.
    chip.className = 'ag-chip ' + (it.due !== null || it.done ? agendaState(it) : 'none') + (it.waiting && !it.done ? ' ag-waiting' : '');
    const elapsed = it.runningDays === 0 ? 'today' : it.runningDays + 'd';
    const run = document.createElement('span'); run.className = 'ag-run'; run.textContent = '▶ ' + elapsed;
    chip.appendChild(run);
    if (it.waiting && !it.done) { const w = document.createElement('span'); w.className = 'ag-badge'; w.textContent = 'Waiting'; chip.appendChild(w); }
    let deadlineTxt = '';
    if (it.due !== null) {
      const dlLabel = agendaLabel(it);
      const dl = document.createElement('span'); dl.className = 'ag-badge deadline'; dl.textContent = 'due ' + dlLabel;
      chip.appendChild(dl); deadlineTxt = ', due ' + dlLabel;
    }
    const runTxt = it.runningDays === 0 ? 'started today' : 'running ' + it.runningDays + 'd';
    aria = it.title + (it.waiting && !it.done ? ', waiting' : '') + ', ' + runTxt + deadlineTxt + pathStr;
  } else if (kind === 'action') {
    // UXP-112: an undated next-action. No date badge; a done one reads muted, and a priority
    // marker (if any) leads so the row surfaces the most urgent action first. UXP-129: a #WAITING
    // point (blocked, not mine to act on) gets a muted "Waiting" badge so it reads as blocked.
    chip.className = 'ag-chip ' + (it.done ? 'done' : it.waiting ? 'none ag-waiting' : 'none');
    if (it.waiting) {
      const w = document.createElement('span'); w.className = 'ag-badge'; w.textContent = 'Waiting';
      chip.appendChild(w);
    }
    if (it.priority) {
      const pri = document.createElement('span'); pri.className = 'ag-badge deadline'; pri.textContent = '#' + it.priority;
      chip.appendChild(pri);
    }
    aria = it.title + (it.waiting ? ', waiting' : '') + (it.priority ? ', priority ' + it.priority : '') + (it.done ? ', done' : '') + pathStr;
  } else {
    // upcoming deadline (a done item collapses to 'done', never overdue-red). UXP-162: a held dated
    // point gets the muted "Waiting" badge + .ag-waiting added, but the urgency class stays so a
    // blocked-overdue task still reads red (do NOT under-signal a blocked missed deadline).
    chip.className = 'ag-chip ' + agendaState(it) + (it.waiting && !it.done ? ' ag-waiting' : '');
    if (it.waiting && !it.done) { const w = document.createElement('span'); w.className = 'ag-badge'; w.textContent = 'Waiting'; chip.appendChild(w); }
    const badge = document.createElement('span'); badge.className = 'ag-badge deadline'; badge.textContent = agendaLabel(it);
    chip.appendChild(badge);
    aria = it.title + (it.waiting && !it.done ? ', waiting' : '') + ', due ' + agendaLabel(it) + pathStr;
  }
  // #1099: a foreign row is marked in the chip itself, not only in its aria-label, so folder scope
  // never reads as a longer version of this document's list. Its own aria comes from agItemAria via
  // wireAgNav below, which appends the document name and "as saved".
  const dn = agDocLabel(it);
  if (dn) { const d = document.createElement('span'); d.className = 'ag-doc-badge'; d.textContent = dn; chip.appendChild(d); }
  const titleEl = document.createElement('span'); titleEl.className = 'ag-chip-title'; titleEl.textContent = it.title;
  chip.appendChild(titleEl);
  wireAgNav(chip, it, dn ? `${aria} · in ${dn}, as saved` : aria);
  return chip;
}
