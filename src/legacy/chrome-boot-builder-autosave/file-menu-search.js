

// ═════════════════ DOMAIN: Chrome, boot, builder & autosave ═════════════════
// ─── boot ─────────────────────────────────────────────────────────────────────

// file menu
const fileMenu  = document.getElementById('file-menu');
const logoBtn   = document.getElementById('logo-btn');

// The menu is a single scrollable page (all categories stacked), with a category nav that
// SCROLLS to a section, like a docs sidebar. A search box filters actions across every category. (#603)
let fmActiveCat = 'document';
function fmSetActiveNav(cat) {   // highlight the nav button for the section in view
  fmActiveCat = cat;
  fileMenu.querySelectorAll('.guide-nav-btn').forEach(b => {
    const current = b.dataset.cat === cat;
    b.classList.toggle('active', current);
    if (current) b.setAttribute('aria-current', 'location');
    else b.removeAttribute('aria-current');
  });
}
function fmRestoreAll() {   // exit search: every section + row visible again, no-results hidden
  fileMenu.querySelectorAll('.fm-search-hidden').forEach(r => r.classList.remove('fm-search-hidden'));
  fileMenu.querySelectorAll('.fm-cat').forEach(sec => { sec.hidden = false; });
  const nores = document.getElementById('fm-noresults');
  if (nores) nores.hidden = true;
}
function fmShowCategory(cat, keyboard = false) {   // nav click: exit any search, scroll the section to the top, mark it active
  const search = document.getElementById('fm-search');
  if (search && search.value) { search.value = ''; fmRestoreAll(); }
  fmSetActiveNav(cat);
  const pane = document.getElementById('fm-pane');
  const sec = fileMenu.querySelector(`.fm-cat[data-cat="${cat}"]`);
  if (pane && sec) {
    const top = pane.scrollTop + sec.getBoundingClientRect().top - pane.getBoundingClientRect().top - 6;
    // Avoid intermediate scroll-spy changes during focus handoff or a clamped jump.
    const instant = keyboard || top + pane.clientHeight >= pane.scrollHeight;
    pane.scrollTo({ top, behavior: instant ? 'instant' : 'auto' });
  }
}
function fmApplySearch(q) {
  q = (q || '').trim().toLowerCase();
  // Clearing the box is a state change too, and it must not leave the last count latched --
  // typing the same query again would then say nothing at all. (#1510)
  if (!q) { fmRestoreAll(); _fmLastSaid = null; return; }   // empty query restores the full single page
  // Reset prior search state and reveal all sections first, so each row's TRUE visibility (only
  // capability- or CSS-media hiding remains) is measurable via offsetParent before deciding matches.
  fmRestoreAll();
  let total = 0;
  fileMenu.querySelectorAll('.fm-cat').forEach(sec => {
    let any = false;
    sec.querySelectorAll('.cmd-item').forEach(row => {
      const hay = ((row.querySelector('.cmd-label')?.textContent || '') + ' ' +
                   (row.querySelector('.cmd-desc')?.textContent || '')).toLowerCase();
      const hit = row.offsetParent !== null && hay.includes(q);
      row.classList.toggle('fm-search-hidden', !hit);
      if (hit) { any = true; total++; }
    });
    sec.querySelector('#accent-row')?.classList.add('fm-search-hidden');   // no searchable text
    sec.hidden = !any;   // a category with no matching action drops out entirely
  });
  const nores = document.getElementById('fm-noresults');
  if (nores) nores.hidden = total > 0;   // P4: name the empty result instead of a silent blank pane
  // The filter runs under a caret that never moves, so the result must be announced; the empty
  // sentence is read off the node it just painted. (#1510)
  fmSayFilter(total, (nores?.textContent || 'No matching action.').trim());
}
// The last thing spoken, so a keystroke that does not change the result stays quiet rather than
// re-reading the same count on every letter.
let _fmLastSaid = null;
function fmSayFilter(total, emptyMsg) {
  const msg = filterResultSay(total, emptyMsg);
  if (msg === _fmLastSaid) return;
  _fmLastSaid = msg;
  announce(msg);
}
function fmEmptyMessage() {
  return (document.getElementById('fm-noresults')?.textContent || 'No matching action.').trim();
}
// Scroll-spy: as the single page scrolls, mark the nav for the section currently at the top (skip
// while searching, so the filter's own section-hiding doesn't fight the highlight).
function fmScrollSpy() {
  const pane = document.getElementById('fm-pane');
  if (!pane || document.getElementById('fm-search')?.value) return;
  const paneTop = pane.getBoundingClientRect().top;
  // A short last section cannot reach the top. Keep the chosen heading current while in view.
  if (pane.scrollTop + pane.clientHeight >= pane.scrollHeight - 1) {
    const chosen = fileMenu.querySelector(`.fm-cat[data-cat="${fmActiveCat}"]`);
    if (chosen && chosen.getBoundingClientRect().top >= paneTop - 1) return;
  }
  let current = 'document';
  for (const sec of fileMenu.querySelectorAll('.fm-cat')) {
    if (!sec.hidden && sec.getBoundingClientRect().top - paneTop <= 28) current = sec.dataset.cat;
  }
  if (current !== fmActiveCat) fmSetActiveNav(current);
}
