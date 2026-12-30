
// ── chronicle strip (#652): the journal's in-world twin. The journal logs the REAL day
//    (todayISO, observed); the chronicle logs the day the GM SETS — a movable in-world cursor,
//    "time-travel mode". It reuses the in-world-log binding (#653): root.gamelog.targetId is the
//    home subtree, root.gamelog.calendarId its calendar, root.gamelog.cursor the current in-world
//    day (an epoch-day integer). Beats file under the cursor's date via findOrCreateDatedEntry, so
//    they nest year→month→day in the GAME calendar and feed the timeline as the in-world source.
let chronicleOpen = false, chronicleDraft = '', chronicleCount = 0, chronicleReturnId = null;
// The bound in-world-log home node, or null when nothing is bound (the strip has no target then).
function chronicleHome() { const id = root.gamelog?.targetId; return id ? nodeById(id) : null; }
// The chronicle's calendar object (from the named store), or null (Gregorian) as a safe fallback.
function chronicleCal() { const cid = root.gamelog?.calendarId; return (cid && namedCalendars()[cid]) || null; }
// The current in-world cursor (epoch-day integer). Seeds from the calendar's `current` (its "today
// in this world"), else 0, the first time it's read; persisted on root.gamelog thereafter.
function chronicleCursor() {
  const gl = root.gamelog; if (!gl) return 0;
  if (Number.isSafeInteger(gl.cursor)) return gl.cursor;
  const cal = chronicleCal();
  gl.cursor = (cal && Number.isSafeInteger(cal.current)) ? cal.current : 0;
  return gl.cursor;
}
// Show/hide the toolbar Chronicle button: it only exists when an in-world log is bound (nothing to
// chronicle otherwise). Called from render() and after any bind/unbind. Closes the strip if the
// binding vanished while it was open.
function syncChronicleButton() {
  const btn = document.getElementById('btn-chronicle'); if (!btn) return;
  const bound = !!chronicleHome();
  btn.style.display = bound ? '' : 'none';
  fitToolbar();
  if (!bound && chronicleOpen) closeChronicleStrip();
}
function toggleChronicleStrip() { if (chronicleOpen) closeChronicleStrip(); else openChronicleStrip(); }
function openChronicleStrip() {
  if (!chronicleHome()) { flashHint('Set a point as the chronicle first (its bullet menu), then log to it.'); return; }
  if (!chronicleOpen) { chronicleCount = 0; armChromeReturn(); chronicleReturnId = captureCurrentPointId(); }  // #1515: by id, not by element; draft survives close/reopen
  chronicleOpen = true;
  document.getElementById('chronicle-strip').classList.add('on');
  const btn = document.getElementById('btn-chronicle');
  btn.classList.add('active'); btn.setAttribute('aria-pressed', 'true');
  renderChronicleStrip();
  requestAnimationFrame(() => document.getElementById('chr-input')?.focus());
}
function closeChronicleStrip() {
  if (!chronicleOpen) return;   // #1515: idempotent, so no second door can undo the first's restore
  chronicleOpen = false;
  document.getElementById('chronicle-strip').classList.remove('on');
  const btn = document.getElementById('btn-chronicle');
  btn.classList.remove('active'); btn.setAttribute('aria-pressed', 'false');
  const back = chronicleReturnId; chronicleReturnId = null;
  stripReturnFocus(back, 'btn-chronicle');
}
function renderChronicleStrip() {
  const strip = document.getElementById('chronicle-strip');
  strip.innerHTML = '';
  if (!chronicleOpen) return;
  const cal = chronicleCal();
  const cursor = chronicleCursor();
  const row = document.createElement('div'); row.className = 'cap-row';

  const input = document.createElement('textarea');
  input.id = 'chr-input'; input.className = 'cap-input'; input.rows = 1; input.value = chronicleDraft;
  input.placeholder = 'Log an entry in the chronicle…';
  input.setAttribute('aria-label', 'Text for the chronicle');
  input.spellcheck = true;
  input.addEventListener('input', () => { input.dataset.typed = '1'; chronicleDraft = input.value; goBtn.disabled = !input.value.trim(); autoGrowCapInput(input); });
  input.addEventListener('keydown', e => {
    if (isImeKey(e)) { e.stopPropagation(); return; }
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); doChronicleAdd(); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeChronicleStrip(); }   // #1515: a handled key stops here
    else if (!stripKeyEscapes(e)) e.stopPropagation();   // #1519: edits stay, listed global chords pass
  });
  row.appendChild(input);

  // the movable cursor: ◂ / ▸ nudge one day; the middle segment jumps to a date + zooms in.
  const cur = document.createElement('div'); cur.className = 'cap-cursor';
  cur.setAttribute('role', 'group'); cur.setAttribute('aria-label', 'Chronicle date');
  const prev = document.createElement('button'); prev.type = 'button'; prev.className = 'cap-cursor-nudge';
  prev.textContent = '◂'; prev.title = 'Previous day'; prev.setAttribute('aria-label', 'Previous day');
  prev.addEventListener('click', () => nudgeChronicleCursor(-1));
  const dateBtn = document.createElement('button'); dateBtn.type = 'button'; dateBtn.className = 'cap-cursor-date';
  dateBtn.textContent = calDayLabel(cursor, cal);
  dateBtn.title = 'Jump to a date in the chronicle'; dateBtn.setAttribute('aria-label', 'Chronicle date ' + calDayLabel(cursor, cal) + '. Jump to a date');
  dateBtn.addEventListener('click', () => openChronicleDate());
  const next = document.createElement('button'); next.type = 'button'; next.className = 'cap-cursor-nudge';
  next.textContent = '▸'; next.title = 'Next day'; next.setAttribute('aria-label', 'Next day');
  next.addEventListener('click', () => nudgeChronicleCursor(1));
  cur.append(prev, dateBtn, next);
  row.appendChild(cur);

  const goBtn = document.createElement('button'); goBtn.type = 'button'; goBtn.className = 'cap-go'; goBtn.textContent = 'Log';
  goBtn.disabled = !chronicleDraft.trim();
  goBtn.addEventListener('click', () => doChronicleAdd());
  row.appendChild(goBtn);
  strip.appendChild(row);
}
// Move the in-world cursor by whole game-days. The cursor is an epoch-day integer, so ±1 is
// calendar-agnostic; the calendar only affects how the date READS. Persisted so it survives reload.
function nudgeChronicleCursor(delta) {
  const gl = root.gamelog; if (!gl) return;
  gl.cursor = chronicleCursor() + delta;
  markDirty();
  renderChronicleStrip();
  document.getElementById('chr-input')?.focus();
}
// Jump the cursor: zoom into the cursor date's entry (creating the path), so the GM can read/write
// there directly. Reuses the dated-entry walk; the strip stays open (the button stays a toggle).
function openChronicleDate() {
  const home = chronicleHome(); if (!home) return;
  const cal = chronicleCal();
  const iso = formatEpochDays(chronicleCursor(), cal);
  pushUndo();
  const { entry } = findOrCreateDatedEntry(home, iso, (t, p) => { const n = mkNode(t); n.type = 'ul'; nodeMap.set(n.id, n); parentMap.set(n.id, p); return n; });
  markDirty(); render();
  zoomInto(entry.id, true); focusNode(entry.id);
}
function doChronicleAdd() {
  const text = (chronicleDraft || '').replace(/\s+$/, '');
  if (!text.trim()) { flashHint('Type an entry to log'); return; }
  const home = chronicleHome();
  if (!home) { flashError('The chronicle is no longer set. Set a point first.'); closeChronicleStrip(); return; }
  const cal = chronicleCal();
  const iso = formatEpochDays(chronicleCursor(), cal);
  pushUndo();
  const { entry } = findOrCreateDatedEntry(home, iso, (t, p) => { const n = mkNode(t); n.type = 'ul'; nodeMap.set(n.id, n); parentMap.set(n.id, p); return n; });
  const feedback = appendStripPoint(entry, text);
  chronicleCount++; chronicleDraft = '';
  flashHint('✓ Logged ' + (chronicleCount === 1 ? '1 entry' : chronicleCount + ' entries') + ' · ' + calDayLabel(chronicleCursor(), cal) + feedback);
  renderChronicleStrip();
  document.getElementById('chr-input')?.focus();
}
