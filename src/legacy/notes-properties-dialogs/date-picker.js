
// ─── inline date-picker calendar ─────────────────────────────────────────────
// A reusable month calendar bound to a date text input. The caret stays in the
// field; ArrowDown moves focus into the grid; arrows navigate; Enter/click picks
// → writes the ISO date back and returns the caret to the field. Day cells act on
// mousedown+preventDefault (the caret invariant) so clicking never blurs the field.
// role="grid" + roving tabindex for accessibility. Returns { el, sync, focusGrid }.
const CAL_MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'];
const CAL_DOW = ['Su','Mo','Tu','We','Th','Fr','Sa'];
const CAL_DOW_FULL = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
// Property keys that hold a date — these get the inline calendar in the props dialog.
const DATE_KEYS = new Set(['due', 'start']);

function buildDatePicker(opts) {
  const onPick = opts.onPick || (() => {});
  const onEscape = opts.onEscape || (() => {});
  let view, sel, focusEp;
  const init = opts.initialEpoch;
  view = init != null ? init : dueDateToday();
  sel = init != null ? init : null;
  focusEp = init != null ? init : dueDateToday();

  const el = document.createElement('div'); el.className = 'cal';
  const head = document.createElement('div'); head.className = 'cal-head';
  const prev = document.createElement('span'); prev.className = 'cal-nav'; prev.textContent = '‹';
  prev.setAttribute('role', 'button'); prev.setAttribute('tabindex', '0'); prev.setAttribute('aria-label', 'Previous month');
  const title = document.createElement('div'); title.className = 'cal-title'; title.setAttribute('aria-live', 'polite');
  const next = document.createElement('span'); next.className = 'cal-nav'; next.textContent = '›';
  next.setAttribute('role', 'button'); next.setAttribute('tabindex', '0'); next.setAttribute('aria-label', 'Next month');
  head.append(prev, title, next);

  // #527: the picker asks the label cores (fiction weekday headers, month title, day numbers,
  // spoken aria) and lays out in the active week's column count. Every Gregorian arm stays
  // byte-identical to the plain Gregorian output; the CSS var is set only under a fiction.
  const cols = calWeekLen();
  if (activeCalendar()) {
    el.style.setProperty('--cal-cols', String(cols));
    el.classList.toggle('cal-wide', cols > 8);
  }
  // #1821: a role=row outside its grid is an orphan (axe aria-required-parent). Hidden like its .cv-dow and
  // .agc-dow siblings: every day cell already speaks its full weekday through calDayLabel.
  const dow = document.createElement('div'); dow.className = 'cal-dow'; dow.setAttribute('aria-hidden', 'true');
  calWeekHeads().forEach(hd => { const s = document.createElement('span'); s.textContent = hd.short; dow.appendChild(s); });

  const grid = document.createElement('div'); grid.className = 'cal-grid'; grid.setAttribute('role', 'grid'); grid.setAttribute('aria-label', 'Choose a date');
  el.append(head, dow, grid);

  function renderGrid() {
    title.textContent = calMonthTitle(view);
    const vc = calComponents(view);   // the shown month's (month, year) — the in-month test
    const today = dueDateToday();
    grid.innerHTML = '';
    let row;
    calendarMonthGrid(view).forEach((ep, i) => {
      if (i % cols === 0) { row = document.createElement('div'); row.className = 'cal-week'; row.setAttribute('role', 'row'); grid.appendChild(row); }
      const cc = calComponents(ep);
      const cell = document.createElement('div');
      cell.className = 'cal-day' + (cc.month !== vc.month || cc.year !== vc.year ? ' oom' : '') + (ep === sel ? ' sel' : '') + (ep === today ? ' today' : '');
      cell.textContent = String(cc.day);
      cell.dataset.ep = String(ep);
      cell.setAttribute('role', 'gridcell');
      cell.setAttribute('tabindex', ep === focusEp ? '0' : '-1');
      cell.setAttribute('aria-label', calDayLabel(ep) + (ep === today ? ' (today)' : ''));
      if (ep === sel) cell.setAttribute('aria-selected', 'true');
      row.appendChild(cell);
    });
  }
  function moveFocus(ep) { focusEp = ep; view = ep; renderGrid(); grid.querySelector(`[data-ep="${ep}"]`)?.focus(); }
  function navMonth(delta) { view = addMonths(view, delta); focusEp = addMonths(focusEp, delta); renderGrid(); }
  function pick(ep) { sel = ep; view = ep; focusEp = ep; renderGrid(); onPick(ep); }

  grid.addEventListener('mousedown', e => { const cell = e.target.closest('.cal-day'); if (!cell) return; e.preventDefault(); pick(+cell.dataset.ep); });
  grid.addEventListener('keydown', e => {
    if (!dialogCommandKey(e)) return;
    const cur = focusEp; let nx = null;   // #527: a row is one week of THIS calendar (cols = 7 under Gregorian)
    if (e.key === 'ArrowRight') nx = cur + 1;
    else if (e.key === 'ArrowLeft') nx = cur - 1;
    else if (e.key === 'ArrowDown') nx = cur + cols;
    else if (e.key === 'ArrowUp') nx = cur - cols;
    else if (e.key === 'Home') nx = cur - calComponents(cur).weekday;
    else if (e.key === 'End') nx = cur + (cols - 1 - calComponents(cur).weekday);
    else if (e.key === 'PageUp') nx = addMonths(cur, -1);
    else if (e.key === 'PageDown') nx = addMonths(cur, 1);
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(cur); return; }
    else if (e.key === 'Escape') { e.preventDefault(); onEscape(); return; }
    else return;
    e.preventDefault(); moveFocus(nx);
  });
  prev.addEventListener('mousedown', e => { e.preventDefault(); navMonth(-1); });
  next.addEventListener('mousedown', e => { e.preventDefault(); navMonth(1); });
  prev.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && dialogCommandKey(e)) { e.preventDefault(); navMonth(-1); } });
  next.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && dialogCommandKey(e)) { e.preventDefault(); navMonth(1); } });

  renderGrid();
  return {
    el,
    sync(ep) { sel = ep != null ? ep : null; if (ep != null) { view = ep; focusEp = ep; } else { focusEp = dueDateToday(); view = dueDateToday(); } renderGrid(); },
    focusGrid() { (grid.querySelector(`[data-ep="${focusEp}"]`) || grid.querySelector('.cal-day'))?.focus(); },
  };
}

// Wire an inline calendar to a date text input. The calendar lives in `host` and
// shows while host has focus AND isDate() is true; picking writes the ISO date to
// the input (firing 'input' so the field's own listeners update) and refocuses it.
function attachDateCalendar(input, host, isDate, onPicked) {
  isDate = isDate || (() => true);
  const picker = buildDatePicker({
    initialEpoch: parseDueDate(input.value.trim()),
    onPick: ep => { input.value = formatEpochDays(ep); input.dispatchEvent(new Event('input', { bubbles: true })); if (IS_TOUCH) show(); else input.focus(); if (onPicked) onPicked(ep); },
    onEscape: () => input.focus(),
  });
  host.appendChild(picker.el);
  const open = () => {
    if (isDate() && host.contains(document.activeElement)) {
      const wasOpen = host.classList.contains('cal-open');
      host.classList.add('cal-open');
      if (!wasOpen) requestAnimationFrame(() => picker.el.scrollIntoView({ block: 'nearest' }));
    } else host.classList.remove('cal-open');
  };
  const sync = () => picker.sync(parseDueDate(input.value.trim()));
  const show = () => { sync(); host.classList.add('cal-open'); picker.focusGrid(); };   // the calendar without the text field, so without a keyboard
  input.addEventListener('focus', () => { sync(); open(); });
  input.addEventListener('input', () => { sync(); open(); });
  host.addEventListener('focusin', open);
  // Defer the close check: navigating the grid rebuilds it (innerHTML), which
  // transiently blurs the focused cell to <body> before re-focusing the new one.
  // Checking synchronously would close the calendar mid-navigation; on the next
  // tick focus is back inside the host, so only a genuine focus-leave closes it.
  host.addEventListener('focusout', () => { setTimeout(() => { if (!host.contains(document.activeElement)) host.classList.remove('cal-open'); }, 0); });
  input.addEventListener('keydown', e => { if (e.key === 'ArrowDown' && dialogCommandKey(e) && isDate()) { e.preventDefault(); show(); } });
  return { refresh: open, sync, show };
}
