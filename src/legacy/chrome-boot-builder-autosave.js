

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
  fileMenu.querySelectorAll('.guide-nav-btn').forEach(b => b.classList.toggle('active', b.dataset.cat === cat));
}
function fmRestoreAll() {   // exit search: every section + row visible again, no-results hidden
  fileMenu.querySelectorAll('.fm-search-hidden').forEach(r => r.classList.remove('fm-search-hidden'));
  fileMenu.querySelectorAll('.fm-cat').forEach(sec => { sec.hidden = false; });
  const nores = document.getElementById('fm-noresults');
  if (nores) nores.hidden = true;
}
function fmShowCategory(cat) {   // nav click: exit any search, scroll the section to the top, mark it active
  const search = document.getElementById('fm-search');
  if (search && search.value) { search.value = ''; fmRestoreAll(); }
  fmSetActiveNav(cat);
  // Align the section's top with the pane's top (a deterministic anchor jump — scrollIntoView skips
  // when it deems the section already "visible enough", which reads as a broken nav click).
  const pane = document.getElementById('fm-pane');
  const sec = fileMenu.querySelector(`.fm-cat[data-cat="${cat}"]`);
  if (pane && sec) pane.scrollTop += sec.getBoundingClientRect().top - pane.getBoundingClientRect().top - 6;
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
  let current = 'document';
  for (const sec of fileMenu.querySelectorAll('.fm-cat')) {
    if (!sec.hidden && sec.getBoundingClientRect().top - paneTop <= 28) current = sec.dataset.cat;
  }
  if (current !== fmActiveCat) fmSetActiveNav(current);
}

// A compact relative time for the save chip ("just now", "3 min ago", "2 hr ago"). Pure. (#1268)
function relTimeShort(savedAt, now) {
  const t = Number(savedAt) || 0;
  if (!t) return '';
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return m + ' min ago';
  const h = Math.round(m / 60);
  if (h < 24) return h + ' hr ago';
  const d = Math.round(h / 24);
  return d === 1 ? 'a day ago' : d + ' days ago';
}
// Map the save state to the honest chip label (#1268). Pure + testable. The order encodes the truth:
// nothing to show before the doc is the user's; a genuine no-durable-store tier NEVER reads "Saved";
// a bound file with unwritten edits keeps the existing "Unsaved changes" meaning; otherwise the doc is
// safe and the chip reassures with where and when it last saved.
function saveStatusLabel(st) {
  if (st.hidden) return { kind: 'hidden', text: '' };
  if (st.noStore) return { kind: 'memory', text: 'Not saved to a file' };
  if (st.unsavedToDisk) return { kind: 'unsaved', text: 'Unsaved changes' };
  if (st.pending) return { kind: 'saving', text: 'Saving…' };
  if (st.folder) return { kind: 'saved', text: 'Saved to folder' };
  const rel = relTimeShort(st.savedAt, st.now);
  return { kind: 'saved', text: rel ? 'Saved ' + rel : 'Saved' };
}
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
    noStore: autosaveDisabled && !opfsOk && !fileBinding.folderHandle,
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

// The File menu's status line. Pure: it reads the save ROUTE (#1583), so what it promises is what
// saveFile will do rather than what the API's presence suggests.
function fmStatusLine({ fileName, route, folder, dirty, saveKey } = {}) {
  if (fileName === 'unsaved') return 'Autosaved in this browser, not saved to a file';
  // "Named but unbound": a reopened session restored the filename but not the write
  // handle (single-file tier), so we can't save back to disk yet. Don't claim "saved"; point at
  // the Reopen path. Folder-backed docs always have a live handle, so this only hits detached files.
  // Only where the picker opens: after a refusal "Reopen" would send the user back through it. (UXP-127, #1583)
  if (route === 'pick' && !folder) return 'Autosaved in this browser. Reopen “' + displayName(fileName) + '” to save back to it';
  // Where Save downloads a fresh copy (dlOpml) it does not save back to an opened file, so
  // the status must not claim "saves to file". A bound file does save back in place. (UXP-152)
  if (dirty) return 'Unsaved changes. ' + saveKey + (route === 'download' ? ' downloads a copy' : ' saves to file');
  return 'All changes saved';
}
function updateFmStatus() {
  const status = document.getElementById('fm-status');
  if (!status) return;
  status.textContent = fmStatusLine({ fileName, route: currentSaveRoute(), folder: !!fileBinding.folderHandle, dirty: documentEdits.dirty, saveKey: fmtKey('S') });
}

const fmtKey = k => (typeof IS_MAC !== 'undefined' && IS_MAC) ? '⌘' + k : 'Ctrl+' + k;
function openFileMenu() {
  armChromeReturn();
  syncVerbosityCard();       // modes batch item 4: highlight the current tier in the 3-choice card
  syncVerbosityStrip();      // highlight the current tier in the header strip
  buildToolbarChooser();     // modes batch item 5: (re)build the toolbar-feature toggles, reflecting current prefs
  syncRollLogLabel();        // #918: reflect the roll-log on/off state
  syncWebImagesToggle();     // #1328: reflect this document's web-image opt-in (per-doc, so refresh on open)
  // platform-correct shortcut chips (⌘K on Mac, Ctrl+K elsewhere)
  const keySave = document.getElementById('key-save');
  if (keySave) keySave.textContent = fmtKey('S');
  const keyOpen = document.getElementById('key-open');
  if (keyOpen) keyOpen.textContent = fmtKey('O');
  const guideKey = document.getElementById('guide-key');   // UXP-125: advertise the Concept guide chord
  if (guideKey) guideKey.textContent = fmtKey('⇧/');
  document.getElementById('verbosity-key').textContent = fmtKey('⇧.');
  const searchKey = document.getElementById('search-key');
  if (searchKey) searchKey.textContent = fmtKey('F');
  renderFileName();
  updateFmStatus();
  // Firefox/Safari can't write back to a file (no File System Access API), so "Save"
  // could only download a fresh copy — a misleading verb there. Hide it; "Save As"
  // (which downloads a copy honestly) remains. Chromium keeps the real Save.
  // #1583: by route, not presence, so a profile that refused the picker is that same tier, and a
  // file it still has bound keeps its real Save.
  const saveRow = document.getElementById('btn-save');
  if (saveRow) saveRow.style.display = currentSaveRoute() === 'download' ? 'none' : '';
  // The restore safety net is legible BEFORE it is needed. Always show the row; until a snapshot
  // exists it sits disabled with an honest note (reassurance without lying about availability). It only
  // ever hides on the memory-only tier, where there is no durable snapshot ring to roll back to. (#1268)
  const restoreRow = document.getElementById('btn-restore');
  if (restoreRow) {
    const canRestore = hasEarlierVersion();
    const noStore = autosaveDisabled && !opfsOk && !fileBinding.folderHandle;
    restoreRow.style.display = noStore ? 'none' : '';
    restoreRow.classList.toggle('is-disabled', !canRestore);
    restoreRow.setAttribute('aria-disabled', canRestore ? 'false' : 'true');
    const desc = restoreRow.querySelector('.cmd-desc');
    if (desc) desc.textContent = canRestore
      ? 'Roll back to the last auto-saved snapshot'
      : 'Kept automatically as you work; available once there is an earlier version to restore';
  }
  renderWorkspaceAffordance();
  // External links surface only when online, so the offline-first identity (works
  // with the wifi off) is never undercut by a dead network link in the menu.
  const online = navigator.onLine !== false;
  for (const id of ['btn-webguide', 'btn-github']) {
    const el = document.getElementById(id);
    if (el) { el.style.display = online ? '' : 'none'; el.hidden = !online; }
  }
  // Open centered over the shared #io-back scrim, like the concept guide. Route scrim-click + Escape
  // through the shared session, and return focus to the logo. (#603)
  const search = document.getElementById('fm-search');
  if (search) search.value = '';
  fmRestoreAll();                 // full single page, no stale search filter
  fmSetActiveNav('document');     // start at the top (Document); the page scrolls from here
  dialogSession.open(closeFileMenu, { to: logoBtn });
  fileMenu.classList.add('on');
  logoBtn.setAttribute('aria-expanded', 'true');
  const pane = document.getElementById('fm-pane');
  if (pane) pane.scrollTop = 0;   // reset to the top instantly (not a smooth-scroll animation)
  requestAnimationFrame(() => focusOnOpen(search, fileMenu));
}
function closeFileMenu() {
  // Bound to every document click (click-away), so it MUST be a no-op when the menu is not open —
  // otherwise it would tear down the shared #io-back scrim out from under an open dialog or the
  // concept guide (which also live in #io-back). Only touch the scrim when WE opened it. (#603)
  if (!fileMenu.classList.contains('on')) return;
  fileMenu.classList.remove('on');
  dialogSession.release(closeFileMenu);   // #603: hide the shared scrim (only reached when the menu was open)
  setTimeout(replayTip, 300);
  logoBtn.setAttribute('aria-expanded', 'false');
  if (fileMenu.contains(document.activeElement)) logoBtn.focus();
  // Drop any armed caret-return on close. The Escape path restores it FIRST (so this clear is a
  // no-op there); every other close leaves it stale, so a later reopen + Escape would yank the
  // caret back into a point you'd long moved on from. (#506)
  chromeReturn = null;
}
// A row that ACTS and opens nothing (the exports) hands the caret back the way Escape does,
// instead of leaving it on the File button the menu was opened from. (#1705)
function closeFileMenuToCaret() { const back = chromeReturn; closeFileMenu(); chromeReturn = back; restoreChromeReturn(); }
// keyboard path added ALONGSIDE the pointer path. Per ux-discipline §7.1 the file
// menu is a settings *dialog*, not a menu — rows are buttons; arrow-roving is a
// convenience on top, not menu semantics.
// Hidden rows (the workspace connect/disconnect rows toggle by state) stay out of the
// arrow-roving order and the initial-focus pick.
// The rows the arrows rove over = only the visible ones: excludes capability-hidden rows, rows the
// search filtered out, and every row in a non-active category (offsetParent is null when any ancestor
// is display:none), unlike a style.display check. (#603)
const fmItems = () => [...fileMenu.querySelectorAll('.cmd-item')].filter(el => el.offsetParent !== null);
const fmNavBtns = () => [...fileMenu.querySelectorAll('.guide-nav-btn')];
// Only the plain <div> rows get role=button; the two external-link <a> rows keep
// their native link semantics (a SR announces "opens in new window") and the native
// <button> (Install) keeps its own role. tabindex=-1 on all of them so arrow-roving owns
// the tab order (they're reachable by arrows/Tab-wrap, not the page tab sequence).
fileMenu.querySelectorAll('.cmd-item').forEach(it => {
  if (it.tagName === 'DIV' && !it.hasAttribute('role')) it.setAttribute('role', 'button');   // preserve radio/checkbox roles on the settings cards
  it.setAttribute('tabindex', '-1');
});
// Three focus zones: the search input, the category nav, and the visible action rows. (#603)
// Arrows move within a zone and cross between them (search ↕ nav/rows; nav → rows); Tab wraps the
// whole [search, nav, rows] order (aria-modal contract); Enter/Space activates. Added ALONGSIDE the
// pointer path — rows keep their own click handlers, so the caret invariant is untouched.
fileMenu.addEventListener('keydown', e => {
  const search = document.getElementById('fm-search');
  const active = document.activeElement;
  const onSearch = active === search;
  const onNav = !!active?.classList?.contains('guide-nav-btn');
  const rows = fmItems();
  const navBtns = fmNavBtns();

  if (e.key === 'Escape') {
    e.preventDefault();
    if (onSearch && search.value) { search.value = ''; fmApplySearch(''); return; }   // first Escape clears a query
    restoreChromeReturn(); closeFileMenu(); return;
  }
  if (e.key === 'Tab') {   // trap: cycle search → nav → rows → search
    e.preventDefault();
    const tierInd = document.getElementById('fm-tier-ind');
    const order = [search, tierInd, ...navBtns, ...rows].filter(Boolean);
    const d = e.shiftKey ? -1 : 1, at = order.indexOf(active), i = at < 0 && d < 0 ? 0 : at;   // from the panel itself: the first, or the last
    order[(i + d + order.length) % order.length]?.focus();
    return;
  }
  if (e.key === 'Enter' || e.key === ' ') {
    if (onSearch && e.key === ' ') return;   // typing space in the search box is a space, not an activate
    e.preventDefault();
    if (onNav) { active.click(); fmItems()[0]?.focus(); return; }   // pick the category, dive into it
    if (onSearch) {
      if (!rows.length) { announce(fmEmptyMessage()); return; }
      rows[0].click();   // Enter runs the first filtered result; arrows remain available to choose another.
      return;
    }
    active?.click();   // a row: run its handler
    return;
  }
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    const d = e.key === 'ArrowDown' ? 1 : -1;
    if (onSearch) {
      const target = d > 0 ? rows[0] : navBtns[navBtns.length - 1];
      if (target) target.focus();
      else announce(fmEmptyMessage());   // #1510/#1474: a key that cannot act says why
      return;
    }
    if (onNav) {
      const i = navBtns.indexOf(active), next = navBtns[i + d];
      if (next) { next.click(); next.focus(); }        // switch category live as you arrow
      else if (d < 0) search?.focus();                 // up past the first category → search
      return;
    }
    const i = rows.indexOf(active);
    if (i < 0) { rows[0]?.focus(); return; }
    if (i + d < 0) { search?.focus(); return; }         // up past the first row → search
    rows[(i + d) % rows.length]?.focus();
    return;
  }
  if (e.key === 'ArrowRight' && onNav) { e.preventDefault(); fmItems()[0]?.focus(); return; }   // nav → pane
  if (e.key === 'ArrowLeft' && !onNav && !onSearch) {                                            // pane → active nav
    e.preventDefault(); fileMenu.querySelector('.guide-nav-btn.active')?.focus(); return;
  }
  if (e.key === 'Home') { e.preventDefault(); rows[0]?.focus(); }
  else if (e.key === 'End') { e.preventDefault(); rows[rows.length - 1]?.focus(); }
});
// Nav: a click scrolls to that section on the single page (mouse path; the keyboard path is above).
fileMenu.querySelector('#fm-nav')?.addEventListener('click', e => {
  const btn = e.target.closest('.guide-nav-btn');
  if (btn) fmShowCategory(btn.dataset.cat);
});
// Search: filter action rows across every category as you type.
document.getElementById('fm-close').addEventListener('click', closeFileMenu);
document.getElementById('fm-search')?.addEventListener('input', e => fmApplySearch(e.target.value));
// Scroll-spy: highlight the nav for the section currently at the top as the page scrolls.
document.getElementById('fm-pane')?.addEventListener('scroll', fmScrollSpy, { passive: true });

logoBtn.addEventListener('click', e => {
  e.stopPropagation();
  fileMenu.classList.contains('on') ? closeFileMenu() : openFileMenu();
});
logoBtn.addEventListener('keydown', e => {
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); fileMenu.classList.contains('on') ? closeFileMenu() : openFileMenu(); }
});
// The save-status chip is the door to the safety story: click it to open the File menu (export,
// Restore earlier version, folder connect). A refresh tick keeps its relative time honest as it ages. (#1268)
// Restore earlier version, folder connect). A refresh tick keeps its relative time honest as it ages.
const saveStatusEl = document.getElementById('save-status');
if (saveStatusEl) saveStatusEl.addEventListener('click', e => {
  e.stopPropagation();
  fileMenu.classList.contains('on') ? closeFileMenu() : openFileMenu();
});
// Both deferred: updateSaveStatus reads autosave state declared later in this script, so the FIRST
// paint must wait until top-level init has finished (a bare call here is a temporal-dead-zone abort).
if (typeof setInterval === 'function') setInterval(updateSaveStatus, 20000);
if (typeof setTimeout === 'function') setTimeout(updateSaveStatus, 0);
fileMenu.addEventListener('click', e => e.stopPropagation());
document.addEventListener('click', closeFileMenu);

// Close-THEN-open, matching every other dialog-opening row: newFile() opens the in-app "New document"
// prompt via openInsertDialog, which shares the #io-back scrim with the file menu, so closing the menu
// after would tear that dialog's scrim down in the same click (built but invisible). btn-open/btn-save/
// btn-save-as use native pickers, which never touch #io-back.
document.getElementById('btn-new').addEventListener('click', () => { closeFileMenu(); newFile(); });
document.getElementById('btn-open').addEventListener('click', () => { openFile(); closeFileMenu(); });
document.getElementById('btn-import')?.addEventListener('click', () => { closeFileMenu(); openImportDialog(); });   // #518 additive import (opens #io-back, so close the menu first)
document.getElementById('btn-starters')?.addEventListener('click', () => { openStarterGallery(); });   // #565 (closes the menu itself)
document.getElementById('btn-brokenlinks')?.addEventListener('click', () => { closeFileMenu(); showBrokenLinksReport(); });   // backlog #4
document.getElementById('btn-footnotes')?.addEventListener('click', () => { closeFileMenu(); showFootnotesReport(); });   // Phase B: the footnotes manager
document.getElementById('btn-seed')?.addEventListener('click', () => { closeFileMenu(); openSeedDialog(); });   // #1243: the document session seed
document.getElementById('btn-tags')?.addEventListener('click', () => { closeFileMenu(); openTagBrowser(); });   // tag browser
document.getElementById('btn-datapacks')?.addEventListener('click', () => { closeFileMenu(); _packEditId = null; openDataPackManager(); });   // #487
document.getElementById('btn-appearance')?.addEventListener('click', () => { closeFileMenu(); openAppearanceDialog(); });   // #464
document.getElementById('btn-calendar')?.addEventListener('click', () => { closeFileMenu(); openCalendarDialog(); });   // #527
document.getElementById('btn-units')?.addEventListener('click', () => { closeFileMenu(); openUnitsDialog(); });   // #875
// The roll-log on/off toggle (#918). Sets state IN PLACE (no closeFileMenu) so it reads like the
// other settings toggles; flashes the change (P4) and points at the Rolls home the first time on.
function syncRollLogLabel() {
  const on = !!root.rollLog?.on;
  const lbl = document.getElementById('rolllog-label');
  if (lbl) lbl.textContent = 'Log random results: ' + (on ? 'On' : 'Off');
  document.getElementById('btn-rolllog')?.setAttribute('aria-pressed', on ? 'true' : 'false');
  // #951: the toolbar toggle mirrors the File-menu control (active tint + aria-pressed)
  const tb = document.getElementById('btn-rolllog-tb');
  if (tb) { tb.setAttribute('aria-pressed', on ? 'true' : 'false'); tb.classList.toggle('active', on); }
  // UXP-245: the door to the log, shown only once there IS a log — the same "exists, so offer it"
  // gate btn-chronicle uses. rollLogHome never creates, so painting this row cannot conjure a point.
  const go = document.getElementById('btn-rolllog-goto');
  if (go) go.style.display = rollLogHome() ? '' : 'none';
}
// UXP-245: navigate to the log. zoomInto is the capture strip's own answer to "where does this
// land" (its cap-dest-jump uses it), so the two destinations are reached the same way.
document.getElementById('btn-rolllog-goto')?.addEventListener('click', () => {
  const home = rollLogHome();
  if (!home) { flashHint('No log yet. Turn on Log random results, then roll or generate something.'); return; }
  closeFileMenu();
  zoomInto(home.id);
});
function toggleRollLog() {
  root.rollLog = { on: !root.rollLog?.on, targetId: root.rollLog?.targetId ?? null };
  markDirty();
  syncRollLogLabel();
  // UXP-245: name the actual home (or say the first roll will start one) instead of promising
  // "your Rolls log", a place the user had no way to reach. Arm the one-shot landing confirmation.
  if (root.rollLog.on) _rollLogAnnounced = false;
  const home = rollLogHome();
  flashHint(rollLogToggleMessage(root.rollLog.on, home ? crumbLabel(home) : null));
}
document.getElementById('btn-rolllog')?.addEventListener('click', toggleRollLog);
// The per-document web-image control (#1328), the revocation half of the #1325 opt-in. The label names the
// current state (like Width / Log random results); the desc names what a click does. Synced on menu open.
function syncWebImagesToggle() {
  const on = webImagesAllowed();
  const lbl = document.getElementById('webimages-label');
  if (lbl) lbl.textContent = 'Web images: ' + (on ? 'On' : 'Off');
  const desc = document.getElementById('webimages-desc');
  if (desc) desc.textContent = on
    ? 'This document loads pictures from the web, so their hosts can see your reading. Click to turn off and keep it private.'
    : 'Loading a picture from the web reveals your reading to its host. Off keeps this document private; local files always show.';
  document.getElementById('btn-webimages')?.setAttribute('aria-pressed', on ? 'true' : 'false');
}
document.getElementById('btn-webimages')?.addEventListener('click', () => {
  if (webImagesAllowed()) {
    // revoke — becoming MORE private needs no consent; re-render so web pictures fall back to placeholders
    root.allowWebImages = false; markDirty(); render(); syncWebImagesToggle();
    flashHint('Web images are off. This document is private again; a web picture shows a click-to-allow placeholder.');
  } else {
    // grant — reuse the consent prompt (it explains the tradeoff and sets the flag); close the menu so the
    // dialog is not stacked behind it. The label refreshes the next time the menu opens.
    closeFileMenu();
    openWebImageConsent(null);
  }
});
document.getElementById('btn-rolllog-tb')?.addEventListener('click', toggleRollLog);   // #951: first-class toolbar toggle
// Guidance level is a 3-choice CARD (modes batch, item 4): picking a tier sets it IN PLACE and
// leaves the menu open, so the user can try each tier and watch the app change behind the dialog.
// The keyboard cycle (⌘⇧.) still works; both paths converge on setVerbosity so the card stays in sync.
function syncVerbosityCard() {
  document.querySelectorAll('#fm-verbosity-card .fm-choice').forEach(el => {
    const on = el.dataset.tier === verbosity;
    el.classList.toggle('cur', on);
    el.setAttribute('aria-checked', on ? 'true' : 'false');
  });
}
function syncVerbosityStrip() {
  const ind = document.getElementById('fm-tier-ind');
  if (ind) ind.textContent = verbosity.charAt(0).toUpperCase() + verbosity.slice(1);
}
// The verbosity dial is a DISPLAY setting, so it must not end your edit. A bare `render()` tears down
// the active contenteditable, so every dial door re-renders keeping the caret. (#1521) Deliberately
// NOT the row-cursor rung: Escape is a request to LEAVE the point, and the dial is not.
//
// Pure: whether the caret should be handed back, and where to. `exists` is whether the point
// survived the render; a null offset still re-enters the point rather than dropping to <body>.
function caretKeepPlan(id, offset, exists) {
  if (id == null || !exists) return null;
  // `typeof`, not coercion: `+null` is 0, so a coercing check would silently claim "caret at the
  // START of the point" whenever the offset was unreadable -- a specific and wrong answer where
  // the honest one is "re-enter it, wherever that lands".
  const ok = typeof offset === 'number' && Number.isFinite(offset) && offset >= 0;
  return { id, offset: ok ? Math.floor(offset) : null };
}
function renderKeepingCaret() {
  const id = activeContentId;
  const el = id ? document.querySelector(`.node-content[data-id="${CSS.escape(String(id))}"][data-editing]`) : null;
  const off = el ? getCaretOffset(el) : null;
  render();
  const plan = caretKeepPlan(id, off, !!nodeById(id));
  if (plan) resumeAtOffset(plan.id, plan.offset);
}

function setVerbosity(tier) {
  if (!VERBOSITY_TIERS.includes(tier) || tier === verbosity) { syncVerbosityCard(); return; }
  verbosity = tier;
  syncVerbosityClass();
  syncVerbosityCard();
  syncVerbosityStrip();
  scheduleAutosave();
  renderKeepingCaret();   // #1521: a display setting must not end the edit it renders around
  flashHint(VERBOSITY_FLASH[verbosity]);
}
document.querySelectorAll('#fm-verbosity-card .fm-choice').forEach(el => {
  // deliberately does not close the menu: the card sets state in place (item 4). mousedown+
  // preventDefault is not needed (no contenteditable is active while the menu is open).
  el.addEventListener('click', () => setVerbosity(el.dataset.tier));
});
// Header tier indicator — click to cycle verbosity (same contract: keep menu open)
document.getElementById('fm-tier-ind')?.addEventListener('click', () => toggleVerbosity(1));
document.getElementById('fm-tier-ind')?.addEventListener('keydown', e => {
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleVerbosity(1); }
});

// ── Toolbar-feature chooser (modes batch, item 5) ────────────────────────────
// Let the user pick which OPTIONAL feature buttons appear in the top-right cluster. Core controls
// (search/levels/File) stay fixed and are not listed. A hidden set is persisted in localStorage
// and applied by toggling .tb-user-hidden (which wins over each button's own display logic); an
// un-hidden button falls back to its own gate (e.g. Chronicle stays governed by the calendar gate).
const TOOLBAR_FEATURES = [
  { id: 'btn-builder',    name: 'All commands', kind: 'write' },
  { id: 'btn-capture',    name: 'Capture', kind: 'write' },
  { id: 'btn-journal',    name: 'Journal', kind: 'write' },
  { id: 'btn-chronicle',  name: 'Chronicle', kind: 'write' },
  { id: 'btn-rolllog-tb', name: 'Log random results', kind: 'write' },
  { id: 'btn-agenda',     name: 'Agenda', kind: 'look' },
  { id: 'btn-graph',      name: 'Link graph', kind: 'look' },
  { id: 'btn-timeline',   name: 'Timeline', kind: 'look' },
  { id: 'btn-done',       name: 'Done points', kind: 'show' },
  { id: 'btn-notes',      name: 'Notes', kind: 'show' },
];
const TOOLBAR_PREF_KEY = 'pl-hidden-toolbar';
const TOOLBAR_ORDER_KEY = 'pl-toolbar-order';
const hiddenToolbar = new Set();
(function loadToolbarPrefs() {
  try {
    const raw = localStorage.getItem(TOOLBAR_PREF_KEY);
    if (raw) JSON.parse(raw).forEach(id => { if (TOOLBAR_FEATURES.some(f => f.id === id)) hiddenToolbar.add(id); });
  } catch (_) { /* private mode / malformed: fall back to all-shown */ }
  try {
    const order = localStorage.getItem(TOOLBAR_ORDER_KEY);
    if (order) {
      const ids = JSON.parse(order);
      if (Array.isArray(ids) && ids.length === TOOLBAR_FEATURES.length && TOOLBAR_FEATURES.every(f => ids.includes(f.id)))
        TOOLBAR_FEATURES.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
    }
  } catch (_) { /* keep default order */ }
})();
function saveToolbarPrefs() {
  try { localStorage.setItem(TOOLBAR_PREF_KEY, JSON.stringify([...hiddenToolbar])); } catch (_) {}
}
function saveToolbarOrder() {
  try { localStorage.setItem(TOOLBAR_ORDER_KEY, JSON.stringify(TOOLBAR_FEATURES.map(f => f.id))); } catch (_) {}
}
function applyToolbarPrefs() {
  const cluster = document.getElementById('tbtn-cluster');
  let kind = null;   // the last visible button's: a change of kind gets the wider gap, in any order the user picked
  TOOLBAR_FEATURES.forEach(f => {
    const btn = document.getElementById(f.id);
    if (btn) {
      btn.classList.toggle('tb-user-hidden', hiddenToolbar.has(f.id));
      btn.classList.toggle('tb-group', !!kind && kind !== f.kind);
      if (!hiddenToolbar.has(f.id)) kind = f.kind;
      if (cluster) cluster.appendChild(btn);  // reorder buttons to match TOOLBAR_FEATURES order
    }
  });
  if (cluster) cluster.appendChild(document.getElementById('btn-more'));
  fitToolbar();
}
// Which buttons fold into "⋯" first: the user's own last ones. On touch Capture goes before them,
// because the quick bar already holds it. Pure.
function toolbarFoldOrder(ids, touch) {
  const back = [...ids].reverse();
  return touch && back.includes('btn-capture') ? ['btn-capture', ...back.filter(id => id !== 'btn-capture')] : back;
}
// Buttons that do not fit fold into "⋯" and keep all their state; a menu row only clicks its button.
function fitToolbar() {
  const strip = document.getElementById('tbtn-cluster'), more = document.getElementById('btn-more');
  if (document.getElementById('search-wrap').matches(':focus-within')) return;   // the open field frees room it takes back
  const over = () => strip.scrollWidth - strip.clientWidth > 1;
  const btns = TOOLBAR_FEATURES.map(f => document.getElementById(f.id));
  btns.forEach(b => b.classList.remove('tb-folded'));
  more.hidden = true;
  if (over()) {
    more.hidden = false;
    for (const id of toolbarFoldOrder(btns.filter(b => b.offsetWidth).map(b => b.id), IS_TOUCH)) {
      document.getElementById(id).classList.add('tb-folded');
      if (!over()) break;
    }
  }
  syncMoreTint();
  syncScrollCue(strip);
}
// The tint still means open, recording or hiding something, for whatever is folded away.
function syncMoreTint() {
  const on = document.querySelector('#tbtn-cluster .tb-folded.active');
  document.getElementById('btn-more').classList.toggle('active', !!on);
}
// Where focus returns for a toolbar button: a folded one cannot take it.
function toolbarDoor(id) {
  const b = document.getElementById(id);
  return b?.classList.contains('tb-folded') ? document.getElementById('btn-more') : b;
}
function showFoldedTools() {
  const panel = document.getElementById('mt-colpanel');
  if (panel.classList.contains('on')) { hideColPanel(); return; }
  armChromeReturn();   // now, while the interrupted edit is still fresh: a row is picked seconds later
  mtGuardPanelDismiss();
  panel.innerHTML = '';
  const { addItem, addRule } = mtMenuBuilder(panel);
  let kind = null;
  for (const f of TOOLBAR_FEATURES) {
    const btn = document.getElementById(f.id);
    if (!btn.classList.contains('tb-folded')) continue;
    if (kind && kind !== f.kind) addRule();
    kind = f.kind;
    const on = btn.classList.contains('active');
    addItem(f.name, { icon: btn.querySelector('i').className, note: f.kind === 'show' ? (on ? 'hidden' : 'shown') : on ? 'on' : '',
      // A frame late, so the menu's own focus restore runs before the panel this opens takes focus.
      onApply: () => { if (f.id === 'btn-graph') graphAnchorId = _moreAnchor; requestAnimationFrame(() => btn.click()); } });
  }
  mtOpenMenu(panel, document.getElementById('btn-more'));
}
let _moreAnchor = null;   // the point the caret was in, read before the press ends the edit (as btn-graph does)
/* UXP-258/259: a .scroll-strip never wraps to a second line — a bar that changes height as buttons
   accumulate moves every surface around it. The toolbar folds; the others scroll, and since the
   scrollbar is hidden the edge fade, tracking the live scroll position, is the only sign of more.
   Pure. The 1px slack is not cosmetic: sub-pixel layout leaves scrollLeft a fraction short of its
   own maximum, and an exact test fades a strip that is already scrolled to the end. */
function scrollCueClasses(scrollLeft, scrollWidth, clientWidth) {
  const over = scrollWidth - clientWidth;
  if (!(over > 1)) return { left: false, right: false };   // fits: no fade, or it claims a lie
  return { left: scrollLeft > 1, right: scrollLeft < over - 1 };
}
function syncScrollCue(el) {
  if (!el) return;
  const cue = scrollCueClasses(el.scrollLeft, el.scrollWidth, el.clientWidth);
  el.classList.toggle('more-l', cue.left);
  el.classList.toggle('more-r', cue.right);
}
/* Wire one strip: re-sync on scroll and on resize, and reveal a focused control clear of the fade.
   That last one is load-bearing: Chromium's own focus scroll ignores `scroll-padding-inline`. */
function wireScrollStrip(el) {
  if (!el) return;
  el.addEventListener('scroll', () => syncScrollCue(el), { passive: true });
  el.addEventListener('focusin', e => {
    const btn = e.target.closest('button,[tabindex]');
    if (!btn || !el.contains(btn)) return;
    const m = 28, r = btn.getBoundingClientRect(), rc = el.getBoundingClientRect();
    if (r.right > rc.right - m) el.scrollLeft += r.right - (rc.right - m);
    else if (r.left < rc.left + m) el.scrollLeft -= (rc.left + m) - r.left;
    syncScrollCue(el);
  });
  try { new ResizeObserver(() => syncScrollCue(el)).observe(el); }
  catch (_) { window.addEventListener('resize', () => syncScrollCue(el)); }
  syncScrollCue(el);
}
function buildToolbarChooser() {
  const host = document.getElementById('fm-toolbar-opts');
  if (!host) return;
  host.innerHTML = '';
  let _dragEl = null, _dragY = 0;

  const commitOrder = () => {
    const rows = [...host.querySelectorAll('.cmd-item')];
    const newOrder = rows.map(r => r.dataset.fid);
    if (newOrder.length !== TOOLBAR_FEATURES.length) return;
    TOOLBAR_FEATURES.sort((a, b) => newOrder.indexOf(a.id) - newOrder.indexOf(b.id));
    saveToolbarOrder();
    applyToolbarPrefs();
    saveToolbarPrefs();
  };

  const renderRows = () => {
    host.innerHTML = '';
    TOOLBAR_FEATURES.forEach((f, i) => {
      const shown = !hiddenToolbar.has(f.id);
      const row = document.createElement('div');
      row.className = 'cmd-item fm-choice fm-toggle' + (shown ? ' cur' : '');
      row.setAttribute('role', 'checkbox');
      row.setAttribute('aria-checked', shown ? 'true' : 'false');
      row.tabIndex = -1;
      row.dataset.fid = f.id;

      const grip = document.createElement('span');
      grip.className = 'tfr-grip';
      grip.setAttribute('aria-label', 'Drag to reorder ' + f.name);
      grip.innerHTML = '<span></span><span></span><span></span><span></span>';
      grip.addEventListener('pointerdown', e => {
        e.preventDefault();
        e.stopPropagation();
        _dragEl = row;
        row.classList.add('tfr-dragging');
        grip.setPointerCapture(e.pointerId);
      });
      grip.addEventListener('pointermove', e => {
        if (!_dragEl || !grip.hasPointerCapture(e.pointerId)) return;
        _dragY = e.clientY;
        e.preventDefault();
      });
      grip.addEventListener('pointerup', e => {
        if (!_dragEl || !grip.hasPointerCapture(e.pointerId)) return;
        e.preventDefault();
        e.stopPropagation();
        grip.releasePointerCapture(e.pointerId);
        const rows = [...host.querySelectorAll('.cmd-item')];
        rows.forEach(r => r.classList.remove('tfr-dragging'));
        let targetIdx = -1;
        for (const [idx, r] of rows.entries()) {
          if (r === _dragEl) continue;
          const box = r.getBoundingClientRect();
          if (_dragY >= box.top && _dragY <= box.bottom) { targetIdx = idx; break; }
        }
        if (targetIdx >= 0) {
          const srcIdx = rows.indexOf(_dragEl);
          if (srcIdx >= 0 && srcIdx !== targetIdx && targetIdx < rows.length) {
            const moved = rows.splice(srcIdx, 1)[0];
            // #1592: dropping on a row takes its slot (after it when below, before it when above)
            rows.splice(reorderIndex(srcIdx, targetIdx, targetIdx > srcIdx), 0, moved);
            rows.forEach(r => host.appendChild(r));
            commitOrder();
          }
        }
        _dragEl = null;
      });
      grip.addEventListener('pointercancel', () => {
        if (_dragEl) _dragEl.classList.remove('tfr-dragging');
        _dragEl = null;
      });

      row.appendChild(grip);
      const mark = document.createElement('span'); mark.className = 'fm-choice-mark'; mark.setAttribute('aria-hidden', 'true');
      const info = document.createElement('span'); info.className = 'fm-choice-info';
      const name = document.createElement('span'); name.className = 'fm-choice-name'; name.textContent = f.name;
      info.appendChild(name);
      row.appendChild(mark);
      row.appendChild(info);

      row.addEventListener('click', () => {
        if (hiddenToolbar.has(f.id)) hiddenToolbar.delete(f.id); else hiddenToolbar.add(f.id);
        saveToolbarPrefs();
        applyToolbarPrefs();
        const on = !hiddenToolbar.has(f.id);
        row.classList.toggle('cur', on);
        row.setAttribute('aria-checked', on ? 'true' : 'false');
      });
      // keyboard reorder: Alt+ArrowUp/Down while any row has focus (the menu is arrow-roving)
      row.addEventListener('keydown', e => {
        if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
          e.preventDefault(); e.stopPropagation();
          const rows = [...host.querySelectorAll('.cmd-item')];
          const idx = rows.indexOf(row);
          if (idx < 0) return;
          const target = e.key === 'ArrowUp' ? idx - 1 : idx + 1;
          if (target < 0 || target >= rows.length) return;
          rows.splice(idx, 1);
          rows.splice(target, 0, row);
          rows.forEach(r => host.appendChild(r));
          commitOrder();
          row.focus();
        }
      });

      host.appendChild(row);
    });
  };
  renderRows();
}
applyToolbarPrefs();   // apply saved prefs on load
document.getElementById('btn-restore')?.addEventListener('click', async (e) => { if (e.currentTarget.classList.contains('is-disabled')) return; const ok = await restoreEarlierVersion(); if (ok) closeFileMenu(); });   // UXP-147 / #1268: no-op while the net is not yet available
// Inline rename: the menu-header filename edits IN PLACE (no dialog). Click or Enter
// turns it into an editable field; Enter or blur commits, Escape cancels. Single-file
// mode only (folder docs rename via the folder). Keydowns are stopped so they don't
// reach the file-menu's own Enter/Escape/Space handlers while editing.
(() => {
  const fn = document.getElementById('file-name');
  if (!fn) return;
  let editing = false, prevText = '';

  const selectAll = () => {
    const r = document.createRange(); r.selectNodeContents(fn);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
  };
  const begin = () => {
    if (editing) return;                        // idea 6a: folder-mode is now renameable (commitFileName moves the file)
    editing = true;
    prevText = displayName(fileName) === 'Untitled' ? '' : displayName(fileName);
    fn.textContent = prevText;
    fn.classList.add('editing');
    fn.contentEditable = 'true';
    fn.focus();
    selectAll();
  };
  const end = (commit) => {
    if (!editing) return;
    editing = false;
    fn.contentEditable = 'false';
    fn.classList.remove('editing');
    const typed = fn.textContent;
    if (commit) commitFileName(typed);
    renderFileName();                          // repaint canonical display name either way
  };

  fn.addEventListener('click', () => { if (!editing) begin(); });
  fn.addEventListener('keydown', e => {
    if (!editing) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); begin(); }
      return;
    }
    // while editing, keep keys away from the file-menu handlers
    if (e.key === 'Enter')  { e.preventDefault(); e.stopPropagation(); fn.blur(); }       // commit via blur
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); end(false); } // cancel
    else { e.stopPropagation(); }
  });
  fn.addEventListener('blur', () => end(true));
})();
document.getElementById('btn-save').addEventListener('click', () => { saveFile(); closeFileMenu(); });
document.getElementById('btn-save-as').addEventListener('click', () => { saveAsFile(); closeFileMenu(); });
document.getElementById('btn-workspace').addEventListener('click', () => {
  const action = document.getElementById('btn-workspace').dataset.wsAction;
  if (action === 'reconnect') reconnectWorkspace();
  else if (action === 'save-to-workspace') saveToWorkspaceDoc();
  else connectWorkspace();
  closeFileMenu();
});
document.getElementById('btn-workspace-switch').addEventListener('click', () => { openWorkspaceSwitcher(); closeFileMenu(); });
document.getElementById('btn-workspace-disconnect').addEventListener('click', () => { disconnectWorkspace(); closeFileMenu(); });
// The whole invite row copies the page link (it's the only action it has), then closes
// the menu. Replaces the former inline "Copy link" button, which forced the row , and so
// the whole menu , wider.
document.getElementById('workspace-invite').addEventListener('click', () => {
  copyTextToClipboard(location.href,
    'Link copied. Save your document to a file first, then open it in Chrome or Edge and open the file there.',
    clipboardFailMessage('page'));   // #1585: the success only when the copy landed
  closeFileMenu();
});
document.getElementById('btn-export-md').addEventListener('click', () => { exportMarkdown(); closeFileMenuToCaret(); });
document.getElementById('btn-export-txt').addEventListener('click', () => { exportPlainText(); closeFileMenuToCaret(); });
document.getElementById('btn-export-share').addEventListener('click', () => { exportReadonlyHtml(); closeFileMenuToCaret(); });
document.getElementById('btn-export-html').addEventListener('click', () => { exportSelfContainedHtml(); closeFileMenuToCaret(); });
document.getElementById('btn-guide').addEventListener('click', () => { closeFileMenu(); openGuide('shortcuts'); });

// outline level control — collapse to first N levels / expand all
document.getElementById('level-ctl').addEventListener('click', e => {
  const btn = e.target.closest('.lvl-btn');
  if (!btn) return;
  if (btn.id === 'lvl-all') expandAll();
  else collapseToLevel(+btn.dataset.lvl);
});
// The file-menu mirror of the level control (phone, where the toolbar one is hidden).
// data-lvl="0" is All here; otherwise collapse to N. Closes the menu after, like every row.
document.getElementById('fm-levels').addEventListener('click', e => {
  const btn = e.target.closest('.lvl-btn');
  if (!btn) return;
  e.stopPropagation();   // the row's own click shouldn't also do anything
  if (+btn.dataset.lvl === 0) expandAll();
  else collapseToLevel(+btn.dataset.lvl);
  closeFileMenu();
});

// ─── theme + accent ──────────────────────────────────────────────────────────
let forcedTheme = null; // null = system, 'light', 'dark'
const themeStyle  = document.createElement('style');
const accentStyle = document.createElement('style');
document.head.appendChild(themeStyle);
document.head.appendChild(accentStyle);

// #1794: the accent is also TEXT (dice totals, results, values), so every hex clears 4.5:1 on every surface it sits on (tests/test.mjs)
const ACCENT_PRESETS = [
  { id: 'blue',  label: 'Blue',   light: '#336396', dark: '#5ba3e8' },
  { id: 'purple', label: 'Purple', light: '#6d51a8', dark: '#b39cf0' },
  { id: 'green',  label: 'Green',  light: '#216e40', dark: '#4db87a' },
  { id: 'teal',   label: 'Teal',   light: '#1d6b66', dark: '#3bbdb5' },
  { id: 'orange', label: 'Orange', light: '#8b5420', dark: '#e89a4a' },
  { id: 'red',    label: 'Red',    light: '#a83434', dark: '#ec8a88' },
  { id: 'pink',   label: 'Pink',   light: '#a2367a', dark: '#ea86c8' },
  { id: 'indigo', label: 'Indigo', light: '#4338ca', dark: '#a5b4fc' },
  { id: 'oxblood', label: 'Oxblood', light: '#9a3b2e', dark: '#e08a6d' },
];
let accentId = 'indigo';

function hexToRgb(hex) {
  const h = hex.replace('#', '');
  return [parseInt(h.slice(0,2),16), parseInt(h.slice(2,4),16), parseInt(h.slice(4,6),16)];
}

function applyAccentCSS(dark) {
  const preset = ACCENT_PRESETS.find(p => p.id === accentId) || ACCENT_PRESETS[0];
  const hex = dark ? preset.dark : preset.light;
  const [r,g,b] = hexToRgb(hex);
  // Text ON the accent: pastel accents (dark-mode presets) need dark ink, saturated ones
  // need white — pick whichever has the higher WCAG contrast against this accent.
  const lin = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  const L = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  const accFg = (1.05 / (L + 0.05)) >= ((L + 0.05) / 0.0567) ? '#fff' : '#16130f';
  accentStyle.textContent = `:root{--acc:${hex};--acc-fg:${accFg};--ring:rgba(${r},${g},${b},.25);--bullet-h:${hex};--qbdr:rgba(${r},${g},${b},${dark ? .5 : .6})}`;
  updateFavicon(hex); // keep the tab icon in sync with the chosen accent
  // refresh swatch selection ring
  document.querySelectorAll('.acc-swatch').forEach(sw => {
    sw.classList.toggle('on', sw.dataset.id === accentId);
    sw.setAttribute('aria-pressed', String(sw.dataset.id === accentId));
  });
}

// Assert OUR favicon over any other (incl. a root-site /favicon.ico). Mutating an
// existing link's .href doesn't reliably re-assert in Chrome, and a host page can
// leave its own icon link behind — so we DROP every icon link and append a fresh one.
function setFaviconHref(href, type) {
  document.querySelectorAll("link[rel~='icon']").forEach(l => l.remove());
  const link = document.createElement('link');
  link.rel = 'icon';
  link.id = 'favicon';
  if (type) link.type = type;
  link.href = href;
  document.head.appendChild(link);
}
// Repaint the circle-minus favicon in the given colour (inline, offline). Sets an SVG
// immediately, then upgrades to a rasterized PNG — SVG favicons are ignored by Safari /
// PWA / home-screen contexts, which then fall back to the root site's /favicon.ico; a
// PNG is honored everywhere and keeps the accent icon. All local (no network).
function updateFavicon(hex) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><path fill="${hex}" fill-rule="evenodd" d="M256 512A256 256 0 1 0 256 0a256 256 0 1 0 0 512zM160 216a40 40 0 1 1 0 80 40 40 0 0 1 0-80zm104 16h104c13.3 0 24 10.7 24 24s-10.7 24-24 24H264c-13.3 0-24-10.7-24-24s10.7-24 24-24z"/></svg>`;
  const svgHref = 'data:image/svg+xml,' + encodeURIComponent(svg);
  setFaviconHref(svgHref, 'image/svg+xml'); // immediate, for SVG-capable browsers
  try {
    const img = new Image();
    img.onload = () => {
      try {
        const cv = document.createElement('canvas'); cv.width = cv.height = 64;
        cv.getContext('2d').drawImage(img, 0, 0, 64, 64);
        setFaviconHref(cv.toDataURL('image/png'), 'image/png');
      } catch (_) { /* canvas unavailable — keep the SVG link */ }
    };
    img.src = svgHref;
  } catch (_) {}
}

function buildAccentSwatches(dark) {
  const container = document.getElementById('accent-swatches');
  if (!container) return;
  container.innerHTML = '';
  for (const p of ACCENT_PRESETS) {
    const sw = document.createElement('button');
    sw.className = 'acc-swatch' + (p.id === accentId ? ' on' : '');
    sw.style.background = dark ? p.dark : p.light;
    sw.dataset.id = p.id;
    sw.title = p.label;
    sw.setAttribute('aria-label', p.label + ' accent');
    sw.setAttribute('aria-pressed', String(p.id === accentId));
    sw.addEventListener('click', e => {
      e.stopPropagation();
      accentId = p.id;
      const isDark = forcedTheme === 'dark' || (forcedTheme === null && window.matchMedia('(prefers-color-scheme:dark)').matches);
      applyAccentCSS(isDark);
      scheduleAutosave();
    });
    container.appendChild(sw);
  }
}

// PWA title bar: the media-scoped theme-color metas are the palette's third home
// (the --hbg pair). System mode: the browser picks by media (self-updating on an OS
// flip). Forced mode: applyTheme collapses both metas to the forced theme's value,
// reading it from the matching meta so no color literal lives in JS.
let themeColorMetas = [];
try { // the test-harness vm stubs `document`; a throw here would abort the whole script eval
  themeColorMetas = Array.from(document.querySelectorAll('meta[name="theme-color"]'));
  themeColorMetas.forEach(m => { m.dataset.sys = m.content; });
} catch (e) { themeColorMetas = []; }

function applyTheme(theme = forcedTheme) {
  const dark = theme === 'dark' || (theme === null && window.matchMedia('(prefers-color-scheme:dark)').matches);
  const forcedMeta = theme && themeColorMetas.find(m => (m.media || '').includes('dark') === (theme === 'dark'));
  themeColorMetas.forEach(m => { m.content = forcedMeta ? forcedMeta.dataset.sys : m.dataset.sys; });
  themeStyle.textContent = theme ? (theme === 'dark'
    ? ':root{color-scheme:dark;--bg:#1b1815;--fg:#ece7de;--muted:#a39a8d;--bullet:#7a7268;--cb:#7a7268;--hbg:#252220;--bdr:#423b33;--bdr-ui:#837a6f;--cbg:#312d28;--del:#a39a8d;--ok:#84b389;--warn:#d9a25a;--bad:#f0928b;--info:#82b4e8;--sw-blue:#82b4e8;--sw-purple:#c4b5fd;--sw-green:#84b389;--sw-teal:#5ec8bd;--sw-orange:#e0a45e;--sw-red:#f0928b;--sw-pink:#e79ac8;--sw-indigo:#a5b4fc;--sw-oxblood:#e0937a;--sh-1:0 2px 6px rgba(0,0,0,.45),0 10px 28px rgba(0,0,0,.40);--sh-2:0 4px 10px rgba(0,0,0,.5),0 14px 28px rgba(0,0,0,.48);--sh-up:0 -6px 28px rgba(0,0,0,.5);--row-hover:rgba(255,255,255,.04);--edit-row:color-mix(in srgb,var(--acc) 8%,transparent);--sel:color-mix(in srgb,var(--acc) 12%,transparent);--cell-sel:color-mix(in srgb,var(--acc) 22%,transparent);--hl:color-mix(in srgb,#caa53d 42%,transparent);--scrim:rgba(0,0,0,.55);--bad-fg:#16130f;--pill-dice:#dc9180;--pill-markov:#8db4d4;--pill-grammar:#93bf95;--pill-math:#c0b094;--pill-var:#72c4b8;--pill-est:#b5a6e3;--pill-query:#98b5d0}'
    : ':root{color-scheme:light;--bg:#f7f4ed;--fg:#1f1d1a;--muted:#625d54;--bullet:#8f887b;--cb:#8f887b;--hbg:#fcfaf5;--bdr:#e5dfd2;--bdr-ui:#8f887b;--cbg:#eee9dd;--del:#6b665c;--ok:#1e7029;--warn:#8a5300;--bad:#b3271f;--info:#0f5cb0;--sw-blue:#0f5cb0;--sw-purple:#6d28d9;--sw-green:#1e7029;--sw-teal:#0f766e;--sw-orange:#9a5518;--sw-red:#b3271f;--sw-pink:#a3327a;--sw-indigo:#4338ca;--sw-oxblood:#8f2f22;--sh-1:0 1px 2px rgba(45,35,25,.08),0 6px 18px rgba(45,35,25,.10);--sh-2:0 2px 4px rgba(45,35,25,.10),0 12px 26px rgba(45,35,25,.14);--sh-up:0 -4px 24px rgba(45,35,25,.10);--row-hover:rgba(0,0,0,.028);--edit-row:color-mix(in srgb,var(--acc) 5.5%,transparent);--sel:color-mix(in srgb,var(--acc) 10%,transparent);--cell-sel:color-mix(in srgb,var(--acc) 18%,transparent);--hl:color-mix(in srgb,#e2c044 40%,transparent);--scrim:rgba(30,24,18,.38);--bad-fg:#fff;--pill-dice:#9a3b2e;--pill-markov:#3d6280;--pill-grammar:#4a7a4d;--pill-math:#6d5f49;--pill-var:#2a7f74;--pill-est:#5a4a8a;--pill-query:#4a6b8a}'
  ) : '';
  document.documentElement.style.colorScheme = theme || '';
  applyAccentCSS(dark);
  buildAccentSwatches(dark);
  setIcon(document.getElementById('theme-icon'),
    theme === 'light' ? { fa:'fa-regular fa-sun', fb:'○' }
    : theme === 'dark' ? { fa:'fa-solid fa-moon', fb:'●' }
    : { fa:'fa-solid fa-circle-half-stroke', fb:'◑' });
  document.getElementById('theme-label').textContent =
    'Theme: ' + (theme === 'light' ? 'Light' : theme === 'dark' ? 'Dark' : 'System');
}
applyTheme();
// UXP-101: on System (forcedTheme === null), an OS theme flip re-runs applyTheme so the JS-computed
// accent tokens (--acc, --acc-fg, --ring, …) follow the flip live, instead of keeping the previous
// theme's values until a reload. The CSS media-query home already flips instantly; this keeps the
// accent-derived tokens (applyAccentCSS) in step (DL §3, "native controls follow the active theme").
matchMedia('(prefers-color-scheme:dark)').addEventListener('change', () => { if (forcedTheme === null) applyTheme(); });
// tri-state cycle: System → Light → Dark → System. The menu stays open so the
// cycle is one spot to click repeatedly; outside-click still dismisses.
document.getElementById('btn-theme').addEventListener('click', () => {
  forcedTheme = forcedTheme === null ? 'light' : forcedTheme === 'light' ? 'dark' : null;
  applyTheme();
  scheduleAutosave();
  // The tri-state toggle has no aria-pressed (that's binary); announce the new state so a
  // screen reader hears the change instead of it living only in the visible label. (#504)
  announce(document.getElementById('theme-label').textContent);
});

let fullWidth = false;
function applyWidth() {
  document.body.classList.toggle('full-width', fullWidth);
  // Name the CURRENT state ("Width: Full" / "Width: Narrow"), matching Theme/Verbosity (#505).
  // The desc still names what a click does. #504: expose the binary state programmatically.
  document.getElementById('width-label').textContent = fullWidth ? 'Width: Full' : 'Width: Narrow';
  document.getElementById('btn-width').setAttribute('aria-pressed', String(fullWidth));
  document.getElementById('btn-width').querySelector('.cmd-desc').textContent =
    fullWidth ? 'Center the editing column' : 'Widen the editing column';
  // wrapping changes with the column width — discard stale row heights and re-measure
  if (vlist) { heightCache.clear(); measureTops(); winStart = 0; winEnd = -1; renderWindow(true); }
}
applyWidth();
document.getElementById('btn-width').addEventListener('click', () => {
  fullWidth = !fullWidth;
  applyWidth();
  scheduleAutosave();
  // stays open (item, modes batch): width is an in-place setting, not a navigation.
});
// The zoom-point cleanup toggle (#1613) (zoomCleanup, read at boot beside provisionalToDrop). In place
// like Width: the menu stays open, the label names the CURRENT state (#505), the description says what
// that state does, and the change is announced. Pure copy, so both states' words are testable.
function zoomCleanupCopy(on) {
  return on
    ? { label: 'Remove unused points on zoom out: On',
        desc: 'Zooming into a point with nothing under it adds a blank point to type in. Zooming out removes it again if you left it empty.',
        say: 'Zooming out now removes the blank point a zoom adds, if you left it empty.' }
    : { label: 'Remove unused points on zoom out: Off',
        desc: 'Zooming into a point with nothing under it adds a blank point to type in. It stays when you zoom out, even if you left it empty.',
        say: 'Zooming out now keeps the blank point a zoom adds, even if it is empty.' };
}
function syncZoomCleanupRow() {
  const c = zoomCleanupCopy(zoomCleanup);
  const lbl = document.getElementById('zoomcleanup-label');
  if (lbl) lbl.textContent = c.label;
  const desc = document.getElementById('zoomcleanup-desc');
  if (desc) desc.textContent = c.desc;
  document.getElementById('btn-zoomcleanup')?.setAttribute('aria-pressed', zoomCleanup ? 'true' : 'false');
}
function setZoomCleanup(on) {
  zoomCleanup = !!on;
  try { localStorage.setItem(ZOOM_CLEANUP_KEY, zoomCleanup ? 'on' : 'off'); } catch (_) { /* private mode: it still applies for this session */ }
  syncZoomCleanupRow();
  flashHint(zoomCleanupCopy(zoomCleanup).say);   // reaches assistive tech through announce (P3/P4)
}
syncZoomCleanupRow();
document.getElementById('btn-zoomcleanup')?.addEventListener('click', () => setZoomCleanup(!zoomCleanup));
document.getElementById('btn-done').addEventListener('click', () => {
  showDone = !showDone;
  syncShowBtn('btn-done', 'Done points', showDone);
  // Persist the explicit choice (rides the autosave payload, like the sibling Notes toggle). With
  // the show-done default flipped ON (#827), a user who hides done must keep that across reloads
  // even in a session with no edits; without this, only the next content edit would save it.
  scheduleAutosave();
  render();
});

// MOBILE-2: the persistent "N done hidden" cue lives ON the Done button — the cue and the
// recovery control are the SAME element, so a first-timer who ticks a to-do and watches the
// row vanish has a standing answer (the count) sitting where the fix is (tap to show). Called
// from render(), so it tracks every check/uncheck, show-done toggle, doc swap, and undo.
function syncDoneBadge() {
  const badge = document.getElementById('btn-done-badge');
  const btn = document.getElementById('btn-done');
  if (!badge || !btn) return;
  const n = countHiddenDone(root, showDone);
  badge.textContent = n > 99 ? '99+' : String(n);
  btn.classList.toggle('has-hidden', n > 0);
  // AT: the accessible name carries the count + the recovery verb so it isn't a silent visual-only cue
  btn.setAttribute('aria-label', n > 0
    ? `Done points: ${n} hidden. Activate to show them.`
    : 'Done points');
}
// aria-pressed says shown or hidden; the tint appears only while the button hides something.
function syncShowBtn(id, noun, shown) {
  const btn = document.getElementById(id);
  btn.setAttribute('aria-pressed', String(shown));
  btn.classList.toggle('active', !shown);
  btn.title = shown ? `${noun} are shown. Click to hide them.` : `${noun} are hidden. Click to show them.`;
}
function syncNotesBtn() { syncShowBtn('btn-notes', 'Notes', showNotes); }
document.getElementById('btn-notes').addEventListener('click', () => {
  showNotes = !showNotes;
  syncNotesBtn();
  scheduleAutosave();
  render();
});
// The verbosity dial: cycle guided → standard → lean → guided, + persist + flash. Reachable via the
// File menu (discoverable) and ⌘⇧. render() so any verbosity-gated chrome updates immediately.
// The body carries exactly one `v-<tier>` class; the pencil-suppress CSS keys on `body.v-lean` directly
// (one source of truth, no separate `lean-mode` class). Each
// tier's strips: guided = all on; standard = teaching text off (hints/legend/tooltips) but menus + hover
// pencils on; lean = also blind menus (a one-line match tip instead) + hide pencils.
// The modifier key is shown as ⌘ on Mac and Ctrl elsewhere to match what actually fires.
const IS_MAC = /mac|iphone|ipad/i.test(navigator.platform || navigator.userAgent || '');
const MOD = IS_MAC ? '⌘' : 'Ctrl';
// #1882: the undo route a toast names. A phone has no Ctrl+Z; its door is the ↺ button on the
// quick bar and the edit bar (qb-undo, eb-undo). Pure.
function undoHint(touch, mod) { return touch ? 'Tap ↺ to undo' : `${mod}+Z to undo`; }
// Build the verbosity toasts with the platform MOD, not a hardcoded Mac ⌘ that non-Mac
// users can't press. AP style, no serial commas. (#616)
const VERBOSITY_FLASH = {
  guided:   `Guided: point hints, pill tooltips and the search cheatsheet shown. ${MOD}+⇧+. to quiet them.`,
  standard: `Standard: those three teaching aids off; menus and edit pencils stay. ${MOD}+⇧+. for Lean.`,
  lean:     `Lean: the / and @ menus show only what you type; pencils appear on focus. ${MOD}+⇧+. cycles.`,
};
function syncVerbosityClass() {
  const b = document.body.classList;
  VERBOSITY_TIERS.forEach(t => b.toggle('v-' + t, verbosity === t));   // the pencil-suppress CSS keys on body.v-lean directly (no separate lean-mode class)
}
function toggleVerbosity(dir = 1) {
  const n = VERBOSITY_TIERS.length;
  verbosity = VERBOSITY_TIERS[(VERBOSITY_TIERS.indexOf(verbosity) + dir + n) % n];   // dir +1 forward (quieter), -1 reverse (more guidance)
  syncVerbosityClass();
  syncVerbosityCard();
  syncVerbosityStrip();
  scheduleAutosave();
  renderKeepingCaret();   // #1521: same door, same rule -- all four dial entry points kept the caret
  flashHint(VERBOSITY_FLASH[verbosity]);
}
document.getElementById('btn-builder').addEventListener('click', launchBuilder);
document.getElementById('btn-capture').addEventListener('click', () => toggleCapture());
document.getElementById('capture-strip').addEventListener('keydown', e => {
  if (e.key === 'Escape') { e.preventDefault(); closeCapture(); }
});
document.getElementById('btn-journal').addEventListener('click', () => toggleJournalStrip());
document.getElementById('btn-chronicle').addEventListener('click', () => toggleChronicleStrip());
// Right-click a toolbar button to open its concept guide entry.
// Buttons without a matching guide entry are silently ignored.
const TB_GUIDE_MAP = {
  'btn-builder': 'builder',
  'btn-capture': 'capture-inbox',
  'btn-journal': 'journal',
  'btn-chronicle': 'chronicle',
  'btn-rolllog-tb': 'roll-log',
  'btn-agenda': 'agenda',
  'btn-graph': 'link-graph',
  'btn-timeline': 'timeline',
  'btn-done': 'appearance-controls',
  'btn-notes': 'notes',
  'btn-more': 'appearance-controls',
};
// UXP-258/259: every .scroll-strip gets the same wiring — the toolbar icons and both bottom bars.
document.querySelectorAll('.scroll-strip').forEach(wireScrollStrip);
document.getElementById('btn-more').addEventListener('mousedown', () => { _moreAnchor = graphAnchorNow(); });
document.getElementById('btn-more').addEventListener('click', showFoldedTools);
new MutationObserver(syncMoreTint).observe(document.getElementById('tbtn-cluster'), { subtree: true, attributeFilter: ['class'] });
document.getElementById('tbtn-cluster').addEventListener('contextmenu', e => {
  const btn = e.target.closest('button');
  if (!btn) return;
  const guideId = TB_GUIDE_MAP[btn.id];
  if (!guideId) return;
  e.preventDefault();
  openGuide(guideId);
});
// Tier-gated toolbar tooltips: immediate (Guided), delayed (~500ms Standard), absent (Lean).
// Content is the button's title attribute; Guided also shows the right-click-for-guide hint.
const tbtnTooltip = document.getElementById('tbtn-tooltip');
let _ttpTimer = null;
function showTbtnTooltip(btn) {
  if (isLean()) return;
  clearTimeout(_ttpTimer);
  const show = () => {
    const title = btn.getAttribute('title') || '';
    let html = escHtml(title);
    if (isGuided() && TB_GUIDE_MAP[btn.id]) html += ' <span class="tt-hint">(right-click for guide)</span>';
    tbtnTooltip.innerHTML = html;
    const r = btn.getBoundingClientRect();
    tbtnTooltip.classList.add('on');
    tbtnTooltip.style.left = '0px';   // measure at full width, then keep it on screen
    tbtnTooltip.style.left = Math.max(8, Math.min(r.left, innerWidth - tbtnTooltip.offsetWidth - 8)) + 'px';
    tbtnTooltip.style.top = (r.bottom + 4) + 'px';
  };
  if (isGuided()) { show(); }
  else { _ttpTimer = setTimeout(show, 500); }
}
function hideTbtnTooltip() { clearTimeout(_ttpTimer); tbtnTooltip.classList.remove('on'); }
document.getElementById('tbtn-cluster').addEventListener('mouseover', e => {
  const btn = e.target.closest('#tbtn-cluster button');
  if (btn) showTbtnTooltip(btn);
});
document.getElementById('tbtn-cluster').addEventListener('mouseout', e => {
  const fromBtn = e.target.closest('#tbtn-cluster button');
  const toBtn = e.relatedTarget?.closest('#tbtn-cluster button');
  if (fromBtn && !toBtn) hideTbtnTooltip();
});
// ─── shortcuts / syntax reference ────────────────────────────────────────────
// Grouped, data-driven so it stays in sync as features are added. IS_MAC/MOD are defined
// above so the verbosity toasts can use MOD; the modifier renders ⌘ on Mac, Ctrl elsewhere.
// Single registry: essential:true entries drive the corner panel; cat entries
// drive the Concept guide. One source, two views, no drift.
const GUIDE = [
  // ── Navigate (essentials only) ────────────────────────────────────────────
  { id:'nav-move',    essential:true, essSection:'Navigate', keys:['↑','↓'],      essLabel:'Move between points' },
  { id:'nav-enter',   essential:true, essSection:'Navigate', keys:['Enter'],         essLabel:'Edit the point the cursor is on (after Esc leaves an edit)' },
  { id:'nav-col',     essential:true, essSection:'Navigate', keys:[`${MOD}+.`,`${MOD}+,`], essLabel:'Collapse / expand' },
  { id:'nav-levels',  essential:true, essSection:'Navigate', keys:[`${MOD}+1–6`],     essLabel:'Collapse to N levels (browser may reserve; use 1/2/3/All)' },
  { id:'nav-zoom',    essential:true, essSection:'Navigate', keys:[`${MOD}+Enter`],  essLabel:'Zoom into point' },
  { id:'nav-esc',     essential:true, essSection:'Navigate', keys:['Esc'],           essLabel:'Zoom out / close panel' },
  { id:'nav-search',  essential:true, essSection:'Navigate', keys:[`${MOD}+F`],      essLabel:'Search' },
  { id:'nav-jump',    essential:true, essSection:'Navigate', keys:['↓ from search'],   essLabel:'Jump to first match' },
  { id:'nav-panel',   essential:true, essSection:'Navigate', keys:['F6','⇧+F6'],     essLabel:'Go to the open panel (Footnotes, Linked from, Variables) and back' },
  { id:'nav-link',    essential:true, essSection:'Navigate', keys:[`${MOD}+⇧+Enter`],  essLabel:'Follow link under caret' },
  { id:'nav-help',    essential:true, essSection:'Navigate', keys:[`${MOD}+/`,`${MOD}+⇧+/`,'?'], essLabel:'Open help and the guide (this reference, and every feature)' },

  // ── Edit structure (essentials only) ──────────────────────────────────────
  { id:'edit-enter',   essential:true, essSection:'Edit', keys:['Enter'],               essLabel:'New point' },
  { id:'edit-break',   essential:true, essSection:'Edit', keys:['⇧+Enter'],               essLabel:'Line break' },
  { id:'edit-merge',   essential:true, essSection:'Edit', keys:['Bksp at start'],            essLabel:'Merge point up' },
  { id:'edit-indent',  essential:true, essSection:'Edit', keys:['Tab','⇧+Tab'],           essLabel:'Indent / outdent' },
  { id:'ins-builder',  essential:true, essSection:'Insert', keys:[`${MOD}+K`],             essLabel:'All commands' },
  { id:'edit-move',    essential:true, essSection:'Edit', keys:['Alt+↑','Alt+↓'],     essLabel:'Move point up / down' },
  { id:'edit-menu',    essential:true, essSection:'Edit', keys:['⇧+F10','Menu'],        essLabel:'Point menu' },
  // Touch GESTURES are intentionally NOT here: this panel is keys + syntax only. Gestures
  // (hold/drag/swipe the bullet, the edit-bar) live in the concept guide's "Moving and
  // nesting points" entry, reached via the panel's "Concept guide ›" footer.
  { id:'edit-capture', essential:true, essSection:'Edit', keys:[`${MOD}+⇧+I`],           essLabel:'Capture to inbox from anywhere' },
  { id:'edit-capn',    essential:true, essSection:'Edit', keys:[`${MOD}+⇧+1–0`],         essLabel:'Capture to inbox 1–10 (empty slot adopts the current point)' },
  { id:'edit-setinbox',essential:true, essSection:'Edit', keys:[`${MOD}+Alt+1–0`],       essLabel:'Set current point as inbox 1–10' },
  { id:'edit-format', essential:true, essSection:'Edit', keys:[`${MOD}+B`,`${MOD}+I`,`${MOD}+U`], essLabel:'Bold / italic / underline the selection' },
  { id:'edit-seltb',  essential:true, essSection:'Edit', keys:['Alt+F10'],             essLabel:'Reach the selection toolbar (every format, link and footnote)' },
  { id:'edit-task',    essential:true, essSection:'Edit', keys:[`${MOD}+⇧+X`],           essLabel:'Add or tick a to-do on this line' },
  { id:'edit-state',   essential:true, essSection:'Edit', keys:[`${MOD}+⇧+S`],           essLabel:'Cycle to-do state (this point, or the whole selection)' },
  { id:'edit-prio',    essential:true, essSection:'Edit', keys:[`${MOD}+⇧+P`],           essLabel:'Cycle to-do priority (this point, or the whole selection)' },
  { id:'edit-dup',     essential:true, essSection:'Edit', keys:[`${MOD}+D`],             essLabel:'Duplicate point' },
  { id:'edit-delpt',   essential:true, essSection:'Edit', keys:[`${MOD}+⇧+⌫`],           essLabel:'Delete point' },

  // ── Insert triggers (essentials only) ─────────────────────────────────────
  { id:'insert-slash',  essential:true, essSection:'Insert', keys:['/'],           essLabel:'Block type / template' },
  { id:'insert-at',     essential:true, essSection:'Insert', keys:['@'],           essLabel:'Insert a pill' },
  { id:'insert-link',   essential:true, essSection:'Insert', keys:['[['],          essLabel:'Link to a point' },
  { id:'insert-tag',    essential:true, essSection:'Insert', keys:['#'],           essLabel:'Hashtag' },
  { id:'insert-cpylink',essential:true, essSection:'Insert', keys:[`${MOD}+⇧+L`], essLabel:'Copy link to point' },

  // ── File & history (essentials only) ──────────────────────────────────────
  { id:'file-save', essential:true, essSection:'File', keys:[`${MOD}+S`,`${MOD}+O`], essLabel:'Save / open' },
  { id:'file-undo', essential:true, essSection:'File', keys:[`${MOD}+Z`,`${MOD}+Y`,`${MOD}+⇧+Z`], essLabel:'Undo / redo' },
  { id:'file-vars', essential:true, essSection:'File', keys:[`${MOD}+⇧+V`],         essLabel:'Variables panel' },
  { id:'file-verb', essential:true, essSection:'File', keys:[`${MOD}+⇧+.`,`${MOD}+⇧+,`], essLabel:'Verbosity dial: quieter / more guidance' },
  { id:'file-jmode', essential:true, essSection:'File', keys:[`${MOD}+⇧+J`],        essLabel:'Journal mode: in-doc / file per day' },
  { id:'file-tabs', essential:true, essSection:'File', keys:[`${MOD}+⇧+]`,`${MOD}+⇧+[`], essLabel:'Next / previous document tab' },
  { id:'file-tab-n', essential:true, essSection:'File', keys:['Alt+1–9'],               essLabel:'Jump to document tab 1–9' },

  // ── Multi-select (essentials only) ────────────────────────────────────────
  { id:'sel-range',  essential:true, essSection:'Select', keys:['⇧+Click'],            essLabel:'Select a range' },
  { id:'sel-toggle', essential:true, essSection:'Select', keys:[`${MOD}+Click`],        essLabel:'Add / remove one point (out of order)' },
  { id:'sel-arrows', essential:true, essSection:'Select', keys:['⇧+↑','⇧+↓'],          essLabel:'Extend selection up / down' },
  { id:'sel-copy',   essential:true, essSection:'Select', keys:[`${MOD}+C`,`${MOD}+X`], essLabel:'Copy / cut selection' },
  { id:'sel-paste',  essential:true, essSection:'Select', keys:[`${MOD}+V`],            essLabel:'Paste points' },
  { id:'sel-indent', essential:true, essSection:'Select', keys:['Tab','⇧+Tab'],         essLabel:'Indent / outdent selection' },
  { id:'sel-del',    essential:true, essSection:'Select', keys:['Delete'],         essLabel:'Delete selection' },

  // ── Getting around (guide) ────────────────────────────────────────────────
  // Each cat entry is its own item in the guide's left list, grouped by category.
  // Bodies are written plainly: lead with what you can DO, then how, no jargon.

  // Shortcuts: the guide's home group (the Shortcuts category leads CATS). All five entries
  // render the SAME scrollable page (every section, built by shortcutsAllBody from the
  // essential rows above), so the keyboard reference is one continuous document that reads
  // like every other guide page. Each entry's `scrollTo` names its section anchor: selecting
  // it shows the full page and scrolls to that section (see renderPane), rather than swapping
  // in a one-section pane. The first entry keeps the id 'shortcuts': the ? button's landing
  // entry. A new essSection needs its entry added here (the drift-guard test trips if not).
  { id:'shortcuts', cat:'shortcuts', title:'Navigate', scrollTo:'Navigate',
    bodyHtml: () => shortcutsAllBody('Navigate'), searchText: () => shortcutsSectionText('Navigate') },
  { id:'shortcuts-edit', cat:'shortcuts', title:'Edit', scrollTo:'Edit',
    bodyHtml: () => shortcutsAllBody('Edit'), searchText: () => shortcutsSectionText('Edit') },
  { id:'shortcuts-insert', cat:'shortcuts', title:'Insert', scrollTo:'Insert',
    bodyHtml: () => shortcutsAllBody('Insert'), searchText: () => shortcutsSectionText('Insert') },
  { id:'shortcuts-file', cat:'shortcuts', title:'File', scrollTo:'File',
    bodyHtml: () => shortcutsAllBody('File'), searchText: () => shortcutsSectionText('File') },
  { id:'shortcuts-select', cat:'shortcuts', title:'Select', scrollTo:'Select',
    bodyHtml: () => shortcutsAllBody('Select'), searchText: () => shortcutsSectionText('Select') },

  { id:'overview', cat:'getting-around',
    title:'Start here',
    body:"Pointliner is an outliner: your document is a tree of points (bullet points) you nest and reorder as your thinking changes. Everything you write is plain text, so a point is never locked into a special format and the whole document saves as one small file you own. Press Enter for a new point and Tab to nest it under the one above. Click any empty part of a point to start typing.\n\nWhat makes it more than a notepad is the pill. Type something live in curly braces and it becomes a small interactive pill in place: `{2d6}` rolls two dice, `{= 3 * 40}` shows 120 and recomputes if a value changes, `{red | blue | green}` picks one at random. The text in the braces stays the truth, so a pill is never a black box: click it to re-roll or recompute, and edit it by typing. This one idea, live values written inline, is the whole engine behind dice, generators, calculations, dates and more.\n\nThree keys put everything within reach without memorizing anything. Type `{` and a menu lists every kind of pill you can write, with a scaffold to fill in and a help mark that opens its guide. Type `/` at the start of a point to change what the point is (a heading, a to-do, a table), and `@` anywhere to insert a pill from a dialog. If you are not sure how to write something, type `{` and browse.\n\nThe rest of this guide tours what those menus hold; if you would rather not read, open the Put it together recipes at the end for finished examples you can copy, or choose Templates & examples in the File menu to drop a ready-made, fully live example (a project tracker, a reading log, a solo-RPG oracle and more) into your document to click through and then delete.",
    related:['brace-picker','point-types','dice','search-ops','shortcuts','appearance-controls','builder'],
    examples:[
      { syn:'Enter / Tab',    desc:'new point, then nest it under the one above' },
      { syn:'{2d6}',          desc:'a live pill: roll two dice, click to re-roll' },
      { syn:'{',              desc:'a menu of every pill you can write' },
      { syn:'/',              desc:'change what a point is (heading, to-do, table)' },
      { syn:'File → Templates & examples', desc:'drop in a ready-made live example to explore' },
    ] },
  { id:'search-ops', cat:'getting-around',
    title:'Searching & filtering',
    body:"Find anything in a large document without scrolling. Narrow to a topic, surface all open tasks or spot everything that's overdue. Type words and every word must appear.\n\nPut a minus sign before a word to exclude it, quotes around an exact phrase or a `#tag` to filter by label. Extra filters like `is:done` or `due:today` narrow things down further. A pipe with spaces around it means either side can match: `draft | review` finds points with either word.\n\nIf you use an `is:` filter this app does not know, it tells you instead of quietly answering nothing. Type `is:blocked` and it will say so and point you at `is:held`, or at the sequence state by that name if your document has one. The same message appears on a `{query:}` or `{count:}` pill, so a live count in your document is never a number derived from a filter that never ran.",
    related:['saved-searches','query','hashtags'],
    examples:[
      { syn:'word word',              desc:'all terms must match' },
      { syn:'-term',                  desc:'exclude matches' },
      { syn:'"a b"',                  desc:'exact phrase' },
      { syn:'a | b',                  desc:'either side matches (OR); spaces around the pipe, AND binds tighter' },
      { syn:'#tag',                   desc:'tag or state keyword (#todo, #done); #tag also matches nested #tag/sub' },
      { syn:'is:todo / is:done / is:note', desc:'open tasks / done tasks / noted points' },
      { syn:'is:failing / is:passing',desc:'points whose check constraint fails / passes (the lint filter)' },
      { syn:'is:scheduled / is:unscheduled', desc:'has a date / has no date' },
      { syn:'is:overdue',             desc:'past its deadline and not done (due, or start if no due)' },
      { syn:'is:held',                desc:'in its sequence’s held band (blocked / waiting)' },
      { syn:'is:leaf / is:parent',    desc:'no sub-points / has sub-points' },
      { syn:'is:collapsed / is:expanded', desc:'collapsed / expanded points' },
      { syn:'is:pill / is:random',    desc:'carries a pill / a re-rollable one (dice, generator)' },
      { syn:'has:children / has:footnote', desc:'has sub-points / a footnote' },
      { syn:'has:link / has:backlink',desc:'contains a link / is linked to by another point (this document)' },
      { syn:'has:tag / is:broken',    desc:'carries any hashtag / contains a link whose target is gone' },
      { syn:'is:empty / is:orphan',   desc:'has no text (a blank stub) / nothing links to it' },
      { syn:'is:duplicate-title',     desc:'its title collides with another point (find accidental duplicates)' },
      { syn:'is:recently-edited',     desc:'changed in the last 48 hours' },
      { syn:'has:dice (math, est, grammar, markov, var, seq, query)', desc:'carries that kind of pill' },
      { syn:'has:key / key:value',    desc:'property filters (has:owner, owner:zeo); quote a spaced value: area:"Home Reno"' },
      { syn:'key:>N / key:<=N',       desc:'numeric property compare (cost:>100, score:<=3.5)' },
      { syn:'state:value',            desc:'sequence status (state:waiting, state:done)' },
      { syn:'var:name',               desc:'the declaring point (var:strength; var:orc.hp finds the projecting base)' },
      { syn:'priority:A',             desc:'to-do priority (priority:a, priority:b); priority:none = unprioritized, priority:any = has one' },
      { syn:'due:today / due:overdue',desc:'deadline filters' },
      { syn:'due:week / due:month',   desc:'due within the next seven / 30 days, not overdue (add | due:overdue to include past-due)' },
      { syn:'start:<date',            desc:'started before date (YYYY-MM-DD or today±N)' },
    ] },
  { id:'saved-searches', cat:'getting-around',
    title:'Saved searches',
    body:"Keep a search you run often one click away instead of retyping it. Pin filters like open tasks tagged a project, everything overdue or notes mentioning a person, then bring any of them back later.\n\nType your search, then click the star at the right of the search box to save it. The star fills in once it's kept. Saved searches show as chips under the Saved heading whenever the search box has focus; click one to run it again, or the ✕ on a chip to forget it. Click the filled star to forget the one you're currently looking at.",
    related:['search-ops','query'],
    examples:[
      { syn:'☆ star button', ctl:'Save this search', desc:'save the search you just typed' },
      { syn:'★ filled star', ctl:'Forget this search', desc:'forget the current search' },
      { syn:'Saved → chip',  desc:'click a chip to run that search again' },
      { syn:'chip ✕',        desc:'forget a saved search' },
    ] },
  { id:'workspace-search', cat:'getting-around',
    title:'Searching all your documents',
    body:"When several documents are in the same folder, one search covers all documents at once, not just the one you're reading. This global search across every document is useful when you know something is in your documents but can't remember which one. Matches from other documents appear in a \"Found in other documents\" list; click one to jump straight there.",
    related:['search-ops','workspace-documents','cross-doc-links'],
    examples:[
      { syn:'connect a folder', ctl:'Connect a folder', desc:'cross-document search turns on once File → Connect a folder… opens the folder your documents live in' },
      { syn:'type in the search box', desc:'matches in the current document filter it live, as always' },
      { syn:'Found in other documents', desc:'a list below the document of matches in your OTHER folder documents' },
      { syn:'click a result', desc:'jumps straight to that point in the other document' },
    ] },
  { id:'hashtags', cat:'getting-around',
    title:'Hashtags',
    body:"Label points by topic, status or project so related ones are easy to round up later. Type `#` followed by a word anywhere in a point, like `#idea` or `#urgent`, and it becomes a clickable tag. Click any tag to filter instantly to every point that shares it. A tag covers everything filed beneath it, so tagging a heading `#campaign` and searching `#campaign` finds the work under it, not just the heading itself. Nest tags with a slash, like `#thread/torn-letter` under `#thread`, and searching the parent finds every point under it while the subtag narrows to just that branch.\n\nTwo things deliberately stay put. A status word like `#WAITING` describes the point it sits on, so it never passes down to the work underneath. And `has:tag` asks whether a point carries a tag of its own, not one it inherits from a point above it, which is what makes `-has:tag` a useful way to find points you have not labeled yet.\n\nAs you type `#`, a menu lists the tags you have already used with a count of how many points carry each, so you reuse `#todo` instead of drifting to `#todos`. Arrow to one and press Enter, or keep typing to coin a new tag.\n\nTo see all your tags at once, open File then Browse tags: it shows the whole tag hierarchy as a tree with a count on each, so nested tags sit under their parent. Type to filter, arrow to browse, and press Enter (or click) to filter the document to that tag.",
    related:['search-ops','properties','tags'],
    examples:[
      { syn:'#tag',         desc:'label a point by topic, status or project' },
      { syn:'#tag/subtag',  desc:'nest a tag; searching #tag also finds #tag/subtag' },
      { syn:'#tag on a parent', desc:'covers every point filed under it' },
      { syn:'has:tag',      desc:"the point's own tag only, so -has:tag finds unlabeled points" },
      { syn:'#',            desc:"opens a menu of tags you've used, with counts" },
      { syn:'click a tag',  desc:'filter to every point that shares it' },
      { syn:'File → Browse tags', ctl:'Browse tags', desc:'see every tag as a tree; pick one to filter' },
    ] },
  { id:'tags', cat:'getting-around',
    title:'Browse your tags',
    body:"See every tag you have used in one place: round up all the points on a topic, jump to a project's open threads or spot when you have drifted into near-duplicate tags like `#todo` and `#todos`. Open File then Browse tags and the whole tag hierarchy appears as a tree with a count on each tag you have written, so nested tags sit under their parent and you can see at a glance which topics carry the most points. A name that exists only as a parent, like `#thread` when you have written only `#thread/torn-letter`, is a grouping row and carries no count of its own.\n\nType to filter the tree to matching tags, arrow to browse, and press Enter (or click) to filter the document to that tag. It applies the same filter a tag click does, reached from one place instead of hunting for the tag in your text.",
    related:['hashtags','search-ops'],
    examples:[
      { syn:'File → Browse tags', ctl:'Browse tags', desc:'open the tag tree with a count on each' },
      { syn:'type to filter',    desc:'narrow the tree to matching tags' },
      { syn:'Enter',             desc:'filter the document to the selected tag' },
    ] },
  { id:'refile', cat:'getting-around', covers:['refile'],
    title:'Refile a point',
    body:"Move a point and everything under it to a new home anywhere in the document: drop a stray idea into the right project, tuck a finished point under an archive or pull a buried point up to the top.\n\nType `/refile:name` to move it under the point with that title (or `/refile:top` to lift it out of all nesting), or `/refile` on its own to browse the whole document as a searchable tree: type to filter, walk it with the arrow keys, then press Enter to move the point there as the chosen parent's last child. It's the searchable alternative to dragging or indenting one step at a time.",
    related:['move-nest','multi-select'],
    examples:[
      { syn:'/refile:Archive',  desc:'move it under the Archive point, inline' },
      { syn:'/refile:top',      desc:'lift it out of all nesting' },
      { syn:'/refile',          desc:'open the searchable destination tree' },
    ] },
  { id:'multi-select', cat:'getting-around',
    title:'Selecting many points',
    body:"Work on many points at once instead of one at a time: copy or move a batch, indent or outdent a whole group, set a state, date, check or property across all of them, turn them all into another type or delete them all. Start a selection by Shift+clicking a point (a contiguous range) or Ctrl/Cmd+clicking points to pick them out of order, or press Shift+up/down from the keyboard, and a selection bar appears at the bottom showing how many points are selected with a button for each bulk action: Copy, Export .md, Indent, Outdent, State, Dates, Check, Properties, Tag, Turn into, Refile and Delete. From the keyboard, Ctrl/Cmd+C copies, Ctrl/Cmd+X cuts and Ctrl/Cmd+V pastes the points, Tab and Shift+Tab indent or outdent the selection, Delete removes it and Esc clears it. Ctrl/Cmd+V pastes the points while you are typing in a point too: they land after it, or take the place of an empty one, with their pills, notes and properties. In a note or a search box it pastes their text.\n\nTag is the fast way to make a lot of points queryable at once, which matters most right after importing a wall of text: run a search for the points that belong together, Shift+click the first and last match to select them all (or Shift+Up and Shift+Down from the row cursor), then Tag adds one #tag to all of them, so a fresh document becomes something the roll, count and query pills can work on in minutes instead of an evening of hand-tagging.",
    related:['move-nest','refile','export','row-cursor'],
    examples:[
      { syn:'Shift+Click',            desc:'select a range of points' },
      { syn:'Ctrl/Cmd+Click',         desc:'add or remove one point (out of order)' },
      { syn:'Shift+↑ / Shift+↓',      desc:'extend the selection up or down' },
      { syn:'State / Dates / Turn into', ctl:'Turn into', desc:'selection-bar buttons that edit every selected point' },
      { syn:'Ctrl/Cmd+C',             desc:'copy the selection (Ctrl/Cmd+X cuts, Ctrl/Cmd+V pastes)' },
      { syn:'Tab / Shift+Tab',        desc:'indent or outdent the selection' },
      { syn:'Delete',                 desc:'delete the selection (Esc clears it)' },
    ] },
  { id:'row-cursor', cat:'getting-around',
    title:'Browsing points without editing',
    body:"Press Esc while you are typing and you stop editing, but you do not lose your place. The point you were on keeps a soft highlight, the row cursor, and the up and down arrows walk it through the document without opening anything for editing. It is the quiet way to look around: skim a long outline, find the point you want, and only then start typing in it.\n\nPress Enter to edit the point the cursor is on, with the caret at the end of its text, ready to carry on. Shift with the arrows turns the cursor into a selection of several points instead. Every move says the point and its position out loud for a screen reader, because the row cursor, not any field on the page, is what holds your place at that moment.",
    related:['multi-select','move-nest','zoom'],
    examples:[
      { syn:'Esc',        desc:'stop editing; the cursor stays on that point' },
      { syn:'↑ / ↓',      desc:'walk the cursor through the document' },
      { syn:'Enter',      desc:'edit the point the cursor is on' },
      { syn:'Shift+↑ / ↓', desc:'turn it into a selection of several points' },
    ] },
  { id:'move-nest', cat:'getting-around',
    title:'Moving and nesting points',
    body:"Reshape the document as your thinking changes: reorder points and change how deeply they nest. From the keyboard, Tab indents a point so it becomes a child of the one above, Shift+Tab outdents it back to its parent's level and Alt+Up or Alt+Down moves it among its siblings. With a mouse, drag a point's bullet: drop between rows to reorder, or drop to the right of a point to nest under it.\n\nOn a phone or tablet there is no Tab key, so swipe a point sideways instead, right to indent and left to outdent, with a chip showing the direction. While you are editing, the bar above the keyboard has one-tap indent, outdent and move buttons for the same thing.",
    related:['zoom','refile','multi-select','row-cursor'],
    examples:[
      { syn:'Tab / Shift+Tab',  desc:'indent / outdent (keyboard)' },
      { syn:'Alt+↑ / Alt+↓',    desc:'move a point among its siblings' },
      { syn:'Drag the bullet',  desc:'reorder, or drop right to nest (mouse)' },
      { syn:'Swipe sideways',   desc:'indent or outdent (touch)' },
    ] },
  // Folding: the most basic outliner gesture, which point-links' mirror, search-ops' is:collapsed and
  // verbosity's level control assume. The whole-document control sits OUTSIDE #tbtn-cluster, so the
  // toolbar chrome guard cannot see it; this entry is its door. (#1552)
  { id:'collapse', cat:'getting-around',
    title:'Collapsing points',
    body:"Hide a finished section, skim the shape of a long document or show just the headings while you find your way. Click the chevron beside any point that has children and they collapse out of sight, leaving a count of how many went with them; click it again to expand. From the keyboard, `Ctrl/Cmd+.` collapses the point you are on and `Ctrl/Cmd+,` expands it again, whether you are editing the point or just standing on it with the row cursor.\n\nTo reshape the outline at once, use the 1·2·3·All control in the toolbar: each number shows that many levels and collapses everything deeper, and All expands it again. Both act on the view you are in, so while you are zoomed into a point they reshape that branch and leave the rest of the document alone. On a phone the same control moves into File → Show levels. Collapsed points are saved with the document, so it opens the way you left it, and a search can filter on that state with `is:collapsed` and `is:expanded`.",
    related:['move-nest','zoom','row-cursor','search-ops','point-links'],
    examples:[
      { syn:'click the chevron', desc:'collapse or expand that point; a badge counts what it hides' },
      { syn:'Ctrl/Cmd+.',        desc:'collapse the point the cursor is on' },
      { syn:'Ctrl/Cmd+,',        desc:'expand it again' },
      { syn:'1·2·3·All (toolbar)', ctl:'Show levels', desc:'show that many levels of the outline, or expand it all again' },
      { syn:'Ctrl/Cmd+1 to 6',   desc:'the same levels from the keyboard; some browsers claim these keys' },
      { syn:'File → Show levels', desc:'the same control on a phone, where the toolbar hides it' },
      { syn:'is:collapsed / is:expanded', desc:'find collapsed or expanded points in a search' },
    ] },
  { id:'zoom', cat:'getting-around',
    title:'Zoom into a point',
    body:"Work on one branch full-screen with the rest of the document out of sight, so a single project, a chapter or a busy task list fills the page with just it and its children. Press Ctrl/Cmd+Enter while editing a point to zoom into it, click a point's bullet or choose Zoom into from its menu. The point becomes a large editable title with its note and children below.\n\nZooming into a point with nothing under it gives you one blank point to type in. If you leave it empty, zooming out removes it again, so a quick look leaves nothing behind. A point you typed into and then cleared counts as empty; one with a note or a property stays. To keep that blank point every time, turn off Remove unused points on zoom out in File → Settings.\n\nA breadcrumb in the top bar shows Home then each ancestor then the current point. When the path is too long for the bar, its middle steps become …, a menu that lists them. Click any crumb to jump to that level, or the Home crumb to return to the full document. Press Esc to step up one level toward the parent.\n\nParagraphs work differently. Zooming into a lone paragraph is pointless, so a paragraph's bullet collapses it to its first line instead: click the bullet (or Ctrl/Cmd+Enter, or Collapse to first line in its menu) and a long paragraph collapses to a one-line peek with an ellipsis. Click the bullet again, or click the text to edit it, to see the whole thing; the collapsed state is saved with the document.",
    related:['move-nest','point-types','corkboard'],
    examples:[
      { syn:'Ctrl/Cmd+Enter',  desc:"zoom into the point you're editing" },
      { syn:'click the bullet', desc:'zoom into that point (a paragraph collapses to its first line)' },
      { syn:'Menu → Zoom into', desc:'zoom in from the point menu' },
      { syn:'paragraph bullet', desc:'collapse a paragraph to just its first line' },
      { syn:'Esc',              desc:'zoom out one level toward the parent' },
      { syn:'Home crumb', ctl:'Home',       desc:'return to the full document' },
      { syn:'ancestor crumb',   desc:'jump to that level (click or Enter)' },
    ] },

  // ── Writing & formatting (guide) ──────────────────────────────────────────
  { id:'point-types', cat:'writing', covers:['ul','ol','h1','h2','h3','para','code','divider','quote','base'],
    title:'Point types',
    body:"Give your document real structure. Add headings to divide a long document into sections, numbered steps for instructions, a code block for a snippet you want to copy, a quote block for a passage or a table for data you'd otherwise put in a spreadsheet. Type `/` at the start of a point to open the menu and pick a type.\n\nOne type changes a key: a Paragraph is a prose block, so Enter makes a line break and Shift+Enter starts the next point, the reverse of everywhere else. Reach it with `/paragraph` when a point is a passage rather than a list.",
    related:['inline-md','todo-syntax','overview','corkboard'],
    examples:[
      { syn:'# Heading',    desc:'heading (one to six # marks for smaller sizes)' },
      { syn:'> quote',      desc:'quote block' },
      { syn:'``` or ~~~',   desc:'code block' },
      { syn:'--- or ***',   desc:'divider line' },
      { syn:'/base:3x4',    desc:'editable table, 3 rows by 4 columns (a bare /base is 3 by 3)' },
      { syn:'/bullet',      desc:'turn a point back into a plain bullet' },
      { syn:'/paragraph',   desc:'prose block: Enter is a line break, Shift+Enter is a new point' },
    ] },
  { id:'secret', cat:'writing', covers:['secret'],
    title:'Secret and spoiler blocks',
    body:"Hide a line behind a blur until you choose to reveal it. Start a line with `>!` and it becomes a spoiler: in reading view it shows as a soft blur, and a click reveals it; click again to hide it. From the keyboard, open the point's menu (Shift+F10 or the bullet menu) and choose Reveal or hide spoiler. (Enter or Space also toggle it once it has focus, the path assistive tech uses.)\n\nSpoilers are good for two things. Hand someone a self-contained copy of a document and your private notes or answers stay covered until they look. Or blind yourself: write down an oracle result, a clue or a twist you do not want to see yet, and reveal it only when you reach it.\n\nA spoiler can span several lines, one `>!` per line, and pills and links inside it still work once revealed. Revealing is not saved, so a spoiler is blurred again next time the point is drawn. In an exported Markdown or text file a spoiler line is written with a (spoiler) label in front so a reader is warned before they read it.",
    related:['inline-md','point-types'],
    examples:[
      { syn:'>! hidden text',   desc:'a spoiler line, blurred until revealed' },
      { syn:'/secret',          desc:'start a spoiler line from the menu' },
      { syn:'click / Enter',    desc:'reveal or re-hide a spoiler' },
    ] },
  { id:'inline-md', cat:'writing',
    title:'Styling text',
    body:"Format text to make key words stand out, mark something as code, highlight a phrase for review or drop in a clickable link to a source, all without leaving the document. Wrap words in the marks below to apply the style; they work on any line of any point, including headings and quotes. Or select some text and press Ctrl/Cmd+B, I or U to wrap it in bold, italic or underline for you. Every style, plus link and footnote, is also on the toolbar that appears over a selection; press Alt+F10 to reach it from the keyboard, the arrow keys to pick, and Enter to apply.",
    related:['point-types','footnotes','secret','image-size','deflist'],
    examples:[
      { syn:'**bold** or __bold__',     desc:'bold' },
      { syn:'*italic* or _italic_',     desc:'italic' },
      { syn:'++underline++',            desc:'underline' },
      { syn:'~~strike~~ or `code`',     desc:'strikethrough / code' },
      { syn:'==highlight==',            desc:'highlight' },
      { syn:'select text',              desc:'raises a formatting bar with the same styles, plus link and footnote' },
      { syn:'[text](url)',              desc:'link' },
      { syn:'![alt](url)',             desc:'image' },
      { syn:':dragon: :fire: :dice:',   desc:'emoji: type the whole name, or : and part of it to pick from a list' },
      { syn:'term, then : meaning',     desc:'definition list: a term line, then its meanings on ": " lines below' },
    ] },
  // Definition lists RENDER (isDefTerm/DD_RE in mdToHtml); this ?-panel entry is their door. It is
  // the right weight: it is multi-line markdown, so a / verb that writes one line would teach it wrong. (#717)
  // #955: the corkboard. A new user-facing feature, so it owes an entry in the same change.
  { id:'corkboard', cat:'writing',
    title:'Cards (the corkboard)',
    body:"Rearranging a chapter in a list means dragging bullets one at a time. Zoom into the point that holds the parts, choose Cards on the Outline / Cards switch above the children, and each child becomes an index card you can see all at once, move around and write on.\n\nEach card shows the point's own text, and under it the point's note if it has one, which is the card's summary. No note yet and the card shows the opening of the scene instead, dimmer, so you can tell a summary you wrote from a line the app borrowed. A card also says how many points sit directly under it, so you can see which parts are thin and which are thick without opening any of them.\n\nDrag a card to put it somewhere else, or hold Alt and press the arrow keys: left and right move it one place, up and down move it a whole row. Click into a card to edit that point exactly as you would in the outline, and use New card at the end to add one. It is the same document either way, so anything you rearrange here is rearranged in the outline too.\n\nSearching always shows the outline, since a filtered board answers less than a filtered list, and the switch says so while it is happening.",
    related:['zoom','point-types','notes','overview'],
    examples:[
      { syn:'Zoom in, then Cards', ctl:'Cards', desc:'the children become cards' },
      { syn:'drag a card',         desc:'put the part somewhere else' },
      { syn:'Alt + arrow keys',    desc:'move the card without the mouse' },
      { syn:'a point\u2019s note',     desc:'becomes that card\u2019s summary' },
    ] },
  { id:'deflist', cat:'writing',
    title:'Definition lists',
    body:"Lay out terms and their meanings so they read as a glossary rather than a flat list: a rules reference, a cast of characters, an ingredient list, the jargon at the front of a project.\n\nWrite the term on its own line, then put each meaning on the line below it starting with a colon and a space. One term can carry several meanings, each on its own `: ` line, and you can stack as many term-and-meaning pairs in a point as you need. The term renders bold, its meanings indented under it.",
    related:['inline-md','point-types'],
    examples:[
      { syn:'Oracle',             desc:'the term, alone on its line' },
      { syn:': a table you roll on', desc:'its meaning, on the next line after a colon and a space' },
      { syn:': also: a yes/no answer', desc:'a second meaning for the same term' },
    ] },
  // Image width modes. No `covers`: @image is already claimed by the footnotes entry,
  // and adding it here would double-cover a single command id. (#992)
  { id:'image-size', cat:'writing',
    title:'Image size',
    body:"An image is a REFERENCE to where the file lives, never a copy stored inside your document, so the document stays small and portable. A picture saved beside your document (or in a folder next to it) shows straight away and needs no network.\n\nA web address, https://…, is different: loading it is a request to that host every time the document opens, which can reveal your reading to them, so the app loads no web images by default. The first time you add one, it asks whether to Allow web images for this document; until you do, the picture shows as a click-to-allow placeholder rather than a silent broken box. You can turn the choice on or off any time from File → Settings → Web images.\n\nBesides the @ Image dialog you can paste an image address or a copied image, or drag a picture from a web page onto the outline, and it lands as a reference the same way; a local image file dragged in cannot be referenced (the browser hides its location), so save it beside your document and point at it instead.\n\nAn image sits inside the reading column by default, which is right for a diagram in the middle of a document and too small for a map or a piece of art you want to look at. Put a size in quotes after the image address to change that: wide for three-quarters of the window, full to run edge to edge, point to stay in the column. The Image form in All commands (`Ctrl/Cmd+K`) has Width and Scale pickers that write it for you. `wide` and `full` also center the image on the window, at any indent level, so an indented point's picture is not pushed off to one side.\n\nYou can also give a percentage, which is a percentage of the point's own width: `50%` is half as wide as the text, `150%` is half again as wide. The size word sets how far the image is allowed to grow and the percentage sets how wide it actually is, so `150%` on its own is capped by the column and looks unchanged; pair it with `wide` or `full` to see it. Anything up to `100%` always works.\n\nThe size is read only when everything inside the quotes is a size word or a percentage, so an ordinary caption is left alone: `\"full\"` resizes, `\"full moon\"` stays a caption and shows as a tooltip. Capitals are a caption too, so `\"Full\"` is a label, not a size. Cards and table cells keep their own sizing and ignore all of this.",
    related:['inline-md','point-types'],
    examples:[
      { syn:'![map](map.png "wide")',      desc:'three-quarters of the window' },
      { syn:'![art](art.png "full")',      desc:'the full width of the window' },
      { syn:'![fig](fig.png "point")',     desc:'the reading column, same as writing nothing' },
      { syn:'![fig](fig.png "50%")',       desc:'half as wide as the text' },
      { syn:'![map](map.png "wide 150%")', desc:'half again as wide as the text, up to three-quarters of the window' },
    ] },
  // Pure concept entry (no covers — /base and /querybase are covered by their own
  // entries): the one page that says WHICH of the table-family features to reach for.
  { id:'bases-overview', cat:'writing',
    title:'Tables & bases: which one?',
    body:"Pointliner has one table syntax and three ways to power it up, and it helps to know which one you want. A typed table (| pipe rows in any point) is for display: it renders formatted, but you edit it as text.\n\nA base (`/base`) is the interactive kind: click into cells, add formulas, add Calculate footers and switch views (Table, Board, Cards, Calendar). A query base (`/querybase`) is a base whose rows are a live search over your document: always current, read-only. And any base can also declare its rows as variables (the bullet menu's Use rows as variables): a stat block whose cells you read as `{Orc.HP}` in text, math and dice.\n\nRule of thumb: prose with a small table in it, type pipes. Data you keep and edit, `/base`. A live report over your points, `/querybase`. Numbers your pills should read, turn on variables.",
    related:['tables','base-views','querybase','varbase','list-table-view'],
    examples:[
      { syn:'| A | B |',   desc:'typed table: display only' },
      { syn:'/base',       desc:'interactive: cells, formulas, views' },
      { syn:'/querybase',  desc:'rows from a live search' },
      { syn:'{Orc.HP}',    desc:'a variable base cell, read anywhere' },
      { syn:'Menu → Convert table to base', desc:'turn a typed table into the interactive kind' },
      { syn:'Menu → Convert to text', desc:'turn a base back into a plain pipe table' },
    ] },
  { id:'tables', cat:'writing', covers:['table'],
    title:'Tables',
    body:"Put information in columns to compare options, lay out a small dataset or present a schedule. Type rows separated by | bars with a row of dashes under the header and it formats as a table automatically. For a table you can click into and edit cell by cell like a spreadsheet (or add formulas), type `/base` instead.\n\nWhen you make a base, the caret starts in the first header cell with its placeholder selected, so naming the columns is the first thing you do: type a name, Tab to the next header, then arrow down into the rows. Once a column's cells are all task states or all dates, the base detects it and Board or Calendar light up on their own.\n\nIn a base, arrow keys move between cells, and the Alt combinations below move, insert and resize columns and rows, and set a column's role, all without leaving the keyboard; the column menu (or Shift+F10 on a cell) has sorting, delete, the Width presets and the rest. On touch, press and hold a column header (or tap the arrow at its right edge) to open that menu; the base's bullet menu lists it too, under Column options.\n\nCells take pills too: type `{2d6}`, `{= price * 1.1}` or `{Orc.HP}` in a cell and it becomes the live pill when you leave the cell, exactly as it would in a point (the cell's @ menu inserts the same things by dialog).",
    related:['base-views','querybase','bases-overview'],
    examples:[
      { syn:'| A | B |\n|---|---|\n| 1 | 2 |', desc:'a typed table that renders formatted' },
      { syn:'/base',                            desc:'editable table (cells, formulas)' },
      { syn:'Alt + ← / →',                      desc:'move the focused column; Alt+↑/↓ moves the row' },
      { syn:'Alt + Shift + arrow',              desc:'insert a column (←/→) or row (↑/↓) on that side' },
      { syn:'Alt + , / .',                      desc:'narrow or widen the focused column' },
      { syn:'Alt + R',                          desc:'cycle the column role (Status/Date power Board and Calendar)' },
    ] },
  // NOTE: no `covers:[]` here — the view switcher has no slash-command id, and the drift-guard
  // subset assertion requires every listed command id to exist. This is a pure concept-guide entry.
  { id:'base-views', cat:'writing',
    title:'Base views',
    body:"A base is not only a table. Once you have one, the button strip along its top switches how you see the same rows: Table (the editable one), Board (a kanban of cards grouped by a status column), Cards (a gallery you can edit) or Calendar (cards placed on the days of a date column).\n\nBoard and Calendar need to know which column carries the status or the date, and most of the time they figure it out on their own: a column whose cells are all task states (TODO, DONE) is detected as Status, and a column of dates as Date, so Board and Calendar light up with nothing to set. When a column is ambiguous, mark it with the column's Show as menu, or press Alt+R on a cell in that column to cycle its role (your choice sticks from then on). A query base figures this out from its own columns (a due or start column is the date) the same way.\n\nOn a Board, drag a card between lanes or, with a card focused, press Alt+Left or Alt+Right to move it. On Cards, click any field to edit it and Tab to walk from field to field and on into the next card; drag a card to put it in a different order, and use the \u22ef button on a card to add one on either side of it, move it or delete it. A New card button sits at the end of the grid.\n\nA query base's cards are a reading view only, since its rows belong to other points. Nothing about the data changes, only how it is laid out, so you can flip between views freely.\n\nA long base can also stay out of the way in the document. The chevron at its top left collapses it to a one-line strip (click it again, or zoom in, to see the rows), and the Rows button beside it caps how many rows show there (All, 5, 10 or 20), with a Zoom in to see more footer for the rest. Zoomed into the base, every row always shows. The view and the rows cap are also in the point's menu under View & rows shown.",
    related:['tables','querybase','properties','bases-overview'],
    examples:[
      { syn:'Base → Board',   desc:'group the rows into kanban lanes by a status column' },
      { syn:'Alt + R',        desc:'mark a column Status or Date (so Board / Calendar can use it)' },
      { syn:'Alt + ← / →',    desc:'move the focused board card to the previous or next lane' },
      { syn:'▶ (top left of a base)', ctl:'Collapse this base', desc:'collapse it to one line in the document' },
      { syn:'Rows: all',      desc:'cap the rows shown in the document; zoom in to see the rest' },
      { syn:'Menu → View & rows shown', desc:'the view and rows settings from the point menu' },
    ] },
  // Base formulas: the Org-mode engine behind the column menu (parseTblfm/computeTable, @ROW$COLUMN
  // refs, the v-reducers). Chrome-only: the doors are menu rows, not commands. (#1552)
  { id:'base-formulas', cat:'writing',
    title:'Base formulas & totals',
    body:"Total a cost column, multiply a quantity by a unit price all the way down or put a grand total under the table. Click the arrow on a column's header to open its menu, or press Shift+F10 on one of its cells, then pick Calculate for Sum, Average, Count, Min or Max. A footer row appears with the total, labeled with the kind you picked, and it keeps itself current as you edit the cells; Calculate then None takes it away again. Both Calculate and the formulas below are for a base you author: a query base's rows come from your points, so it has no column menu of its own.\n\nThe same menu's Formula rows go further. A Column formula fills every data row of that column from one recipe, and a Cell formula does a single cell and wins over the column's, so one hand-set answer can sit inside a computed column. Cell formula is listed only when you opened the menu on a cell rather than the header, and either dialog asks for the expression alone, since the target is already the column or cell you opened it on.\n\nA cell a formula targets becomes computed: it shows the answer, refreshes itself and no longer takes typing. Aim one at a column you want the app to fill rather than one you have already written in, and note that a spreadsheet-style `=$1*$2` typed straight into a cell is only text. The recipe itself lives on a `#+TBLFM:` line under the table, and the bullet menu's Edit as Markdown opens that line when you want to write or read several formulas at once.\n\nFormulas point at cells the way a spreadsheet does. `$3` is the third column of the row being computed, `@2$3` is one exact cell (row 1 is the header, so `@2` is the first data row), `@-1` is the row above and `@>` is the last row. A range like `@2$1..@>$3` feeds `vsum`, `vmean`, `vmax`, `vmin`, `vcount` or `vmedian`, and a total you write by hand should end at `@-1` rather than `@>`, since a Calculate footer is itself the last row. Everything else is the same math the rest of the app speaks, so units, dates, functions and variables all work inside a formula.\n\nA formula that cannot be worked out puts the reason in the cell instead of a number. A cell that ends up feeding itself, which is what a hand-written total whose range reaches `@>` does, reads `#ERR (loops on itself)`; a cell built on one that already failed reads `#ERR (another cell)`, so fixing the first brings the rest back; a name the document does not carry reads `#ERR (bad ref)`; and a cell or range that reaches a word rather than a number reads `#ERR (non-numeric)`, where a blank cell is simply skipped.",
    related:['tables','base-views','bases-overview','math','rollups','number-format'],
    examples:[
      { syn:'Column menu → Calculate → Sum', desc:'add a footer that totals the column' },
      { syn:'Column menu → Column formula…', desc:'the dialog; type the right-hand side only' },
      { syn:'$3=$1*$2',               desc:'column formula: quantity times unit price, every row' },
      { syn:'@4$2=@2$2+@3$2',         desc:'cell formula: one cell, from two others' },
      { syn:'@>$2=vsum(@2$2..@-1$2)', desc:'total the data rows into the footer, the shape Calculate writes' },
      { syn:'@-1',                    desc:'the row above the one being computed' },
      { syn:'Menu → Copy with formulas', desc:'the table plus its recipe line, to paste into another base' },
      { syn:'Menu → Edit as Markdown',   desc:'edit the base as the pipe text underneath it, recipe line included' },
    ] },
  { id:'footnotes', cat:'writing', covers:['footnote','cite','link','image'],
    title:'Footnotes, links & images',
    body:"Annotate a claim without cluttering the main text, link out to a source or a website, or embed an image. Footnotes are useful for research notes and annotated reading: the mark stays small while the note stays out of the way. Type @ and choose Footnote, Link or Image.\n\nFootnotes are numbered automatically in the order they appear, so the same source can be cited more than once. To cite one you already wrote, type @ where you are and choose Cite footnote, then pick it from the list. Open the File menu and choose Footnotes to see every footnote in the document: copy a footnote's link and paste it into another point to cite the same source again, jump to where a footnote is used or delete one you no longer need. A footnote you have stopped citing is kept, not thrown away, and shows as unreferenced there until you delete it.\n\nYou can also make a footnote out of words already on the page. Select the phrase and click Convert to footnote in the small formatting bar above it: the words move down into a new footnote, a numbered mark takes their place and the caret lands in the note so you can keep writing.\n\nIf you brought a bibliography in from a .bib file (File → Import points), each source keeps the name your reference manager knows it by, so citing one is just writing that name: `[^ives2019]` on a claim points at the citation your file already holds. Cite the same source on 10 claims and there is still one citation, and the Footnotes list shows it used 10 times. You never have to retype a reference to cite it a second time.",
    related:['point-links','inline-md','recipe-research'],
    examples:[
      { syn:'[^key]',            desc:'footnote mark' },
      { syn:'@ → Footnote',       desc:'add the footnote text' },
      { syn:'@ → Cite footnote',  desc:'cite a footnote you already wrote' },
      { syn:'select text → Convert to footnote', desc:'move the selected words down into a new footnote' },
      { syn:'File → Footnotes',   desc:'list, copy a link to cite again or delete' },
      { syn:'[^ives2019]',        desc:'cite a source you imported from .bib by its own key' },
      { syn:'[text](url)',       desc:'link (type it, or @ → Link)' },
      { syn:'![alt](url)',       desc:'image (type it, or @ → Image)' },
    ] },
  { id:'notes', cat:'writing', covers:['note'],
    title:'Per-point notes',
    body:"Tuck a bit of context under any point without cluttering the line: a source, a note-to-self, a caption or a few sentences of background. Type `/note` to start (or open) a note right there, or use a point's menu.\n\nThe note sits below the point as a quiet plain-text block you click to edit in place; press Enter for a line break and Esc or click away to save, and clearing all the text removes it. Notes are searched along with the rest of your document and you can hide them all with the notes button in the toolbar. A small mark stays on each noted point so you can click to peek.",
    related:['point-types','properties'],
    examples:[
      { syn:'/note',            desc:'start or open a note under this point' },
      { syn:'Menu → Edit note', desc:'open an existing note to change it' },
      { syn:'is:note',          desc:'filter search to points that have a note' },
      { syn:'Notes button', ctl:'Notes',     desc:'hide or show every note at once' },
    ] },

  // ── To-dos & organizing (guide) ───────────────────────────────────────────
  { id:'todo-syntax', cat:'todos', covers:['todo'],
    title:'To-dos & tasks',
    body:"Track a shopping list, a reading list, a project backlog or a daily to-do all in the same document. Turn any point into a task with a checkbox, or start it with an UPPERCASE status word prefixed by #, like #TODO, #NEXT or #DONE (the # and the capitals are required: plain TODO stays text, and lowercase #todo is a tag that filters by status rather than a badge). Easiest is `/todo`, which writes the status for you.\n\nClick the colored badge to change the status or set a priority (A, B or C). Press Enter on a task and the next point is a task too, so running off a list is fast.",
    related:['sequences','sort-children','progress'],
    examples:[
      { syn:'- [ ] task',              desc:'task with a checkbox' },
      { syn:'- [x] done',              desc:'checked-off task' },
      { syn:'#TODO body',              desc:'task with a status word' },
      { syn:'#NEXT [#A] body',         desc:'with a priority (A, B or C)' },
      { syn:'/todo',                   desc:'menu sets the status too' },
    ] },
  { id:'sequences', cat:'todos', covers:['sequence'],
    title:'Custom workflows',
    body:"Define a workflow that matches the way you actually work. Use it to move articles through DRAFT → REVIEW → PUBLISHED, support requests through OPEN → IN PROGRESS → RESOLVED or any process with distinct stages. The states feed the progress bar and the is:done filter automatically.\n\nGive it a name and its states: type `{seq Flow: BACKLOG DOING | SHIPPED}` to declare one inline, or use the @ Sequence dialog. States to the right of `|` count as done, then apply any state with `/` (like `/BACKLOG`). Need a blocked stage? Add a second `|` for a held band, like `DOING | BLOCKED | SHIPPED`; points in that middle band read as waiting (not a live next-action), the same way the built-in WAITING does.",
    related:['todo-syntax','sort-children','progress'],
    examples:[
      { syn:'{seq Flow: BACKLOG DOING | SHIPPED}', desc:'declare a workflow by typing' },
      { syn:'TODO NEXT | WAITING | DONE', desc:'the built-in set' },
      { syn:'@ → Sequence', desc:'declare one with a form' },
    ] },
  { id:'sort-children', cat:'todos',
    title:'Sort by state and priority',
    body:"Tidy a busy list into working order in one move: bring the open work to the top and let the finished points sink. Open the bullet menu of the parent point and choose Sort children by state / priority, and its child points reorder by their to-do state and priority. Unfinished points come before done ones, higher priority before lower (an A before a B before a C, unmarked last), and within the same priority they follow the order of their workflow.\n\nYou can also sort children by due date (when any child carries a due date), by start date or alphabetically A–Z. All sort options are one undo away if you preferred the old order, and they sort only the direct children of that point, not the whole tree. The sort options appear once a point has two or more children.",
    related:['todo-syntax','sequences','properties'],
    examples:[
      { syn:'Menu → Sort children by state / priority', desc:"reorder a point's children" },
      { syn:'Menu → Sort children by due date', desc:'only appears when children carry due dates' },
      { syn:'Menu → Sort children A–Z', desc:'alphabetical, one undo away' },
      { syn:'open before done',   desc:'unfinished points rise to the top' },
      { syn:'A before B before C',desc:'higher priority first, unmarked last' },
    ] },
  { id:'addrow', cat:'todos', covers:['addrow'],
    title:'Add another like these',
    body:"When several points in a row share a shape (the same tags, the same properties), Pointliner can write the next one for you. You fill in the values; it writes the tags and the braces. So a grocery line becomes a description and a number, not a line of syntax you have to remember.\n\nThere are two ways in, and they do the same thing. A \u002b Add control appears at the end of a list that has a shape, so you can point at it. Or put the caret in the list, on the heading above it or on any row inside it, and run `/addrow`. The keyboard route matters when the list is long, when you are working without a mouse, or when you have hidden the extra controls in Lean.\n\nThe shape is read from the points already there, so the more consistent they are, the better the guess. If the points do not share anything yet, Pointliner says so rather than guessing. A list needs at least two points before there is a shape to copy.",
    related:['properties','hashtags','rollups'],
    examples:[
      { syn:'/addrow',        desc:'add a point shaped like its neighbors' },
      { syn:'\u002b Add',         desc:'the same form, at the end of the list' },
    ] },
  { id:'properties', cat:'todos', covers:['prop'],
    title:'Properties',
    body:"Tag a point with structured facts (an owner, a status, a cost, a category) so you can filter and total by them later. Each property is a key and a value, the point's own metadata, shown as a small pill below the point. Type `/prop:owner=zeo` to set one inline, or `/prop` to fill in the blanks, or open a point's menu and choose Add property for the full editor. Click any property pill to edit it again.\n\nTo add several at once (a character stat block, a set of line items), paste a list of `key: value` lines into the key field of the editor and each line becomes a property. Search by them with `has:key` to find every point that has a property, or `key:value` to match an exact one; to match a value that has spaces, quote it, like `area:\"Home Renovation\"` (a quoted value matches any value that contains it). Child properties feed the roll-up totals.\n\nA property's value can be a small calculation of its own: write `{prop cost: 60 * 3.50}` and the pill shows 210, computed, while still being an ordinary cost property that totals. So a line whose price is a small calculation (quantity times unit price, hours times a rate) stays one thing that both reads as its result and rolls up, instead of a separate math pill the total cannot see. The calculation can use the point's other properties too: on a fuel stop with `{prop gal: 100}` and `{prop ppg: 4}`, `{prop cost: gal * ppg}` shows 400 and totals like any cost.",
    related:['check','rollups','hashtags','recipe-budget','addrow'],
    examples:[
      { syn:'/prop:owner=zeo',     desc:'set a property inline, no dialog' },
      { syn:'/prop',               desc:'write the fill-in-the-blank stub' },
      { syn:'has:owner',           desc:'find points that have a property' },
      { syn:'owner:zeo',           desc:'match an exact value in search' },
    ] },
  { id:'progress', cat:'todos', covers:['progress'],
    title:'Progress bars',
    body:"Put a live tally on a project, a checklist or any parent point and see how much is done at a glance. As you check off the work underneath, the number updates on its own, with nothing to track by hand. Type `[/]` for a count like 2/5, or `[%]` for a percentage.\n\nIt counts two things together: any checkboxes in the point's own text, and each of its child points that is a task. A child counts as done when its box is ticked or its status keyword sits on the done side of its sequence (so a `#DONE` child counts, a `#TODO` child does not), which means a mix of checkboxes and status points tallies correctly. By default the tally measures one level, the immediate work under that point; write `[/subtree]` to count every level beneath it, or a number like `[/2]` to reach that many levels down. The same scopes work on a percentage (`[%subtree]`, `[%2]`).\n\nThe tally is plain text that recomputes as the document changes, so it saves and shares like any point and needs no setup. Put one in a heading to track a phase, or several down a page for an at-a-glance dashboard.",
    related:['todo-syntax','clock','meter'],
    examples:[
      { syn:'[/]', desc:'a count, e.g. 2/5 done' },
      { syn:'[%]', desc:'a percentage, e.g. 40% done' },
      { syn:'[/subtree]', desc:'count every level beneath, not just direct children' },
      { syn:'[/2]', desc:'count two levels down (any depth number works)' },
      { syn:'@ → Progress', desc:'insert one from the menu' },
    ] },
  { id:'clock', cat:'todos', covers:['clock'],
    title:'Progress clocks',
    body:"A clock you fill in segments, for tracking a rising danger, a countdown or any fuse that fills as a situation develops. It comes in two forms. A manual clock, `[o 0/6]`, is yours to advance whenever the story says so: click it to advance one segment, or Shift+click to step it back.\n\nOn a touch screen, tap to advance and press and hold to step back. From the keyboard, open the point's menu (Shift+F10 or the bullet menu): its Pills section lists Advance clock and Step clock back.\n\nA counting clock, `[o /6]` with the count left empty, fills itself from the checked sub-points and `#DONE` children beneath it, exactly the way a progress bar counts. Add or finish a sub-point and it advances, delete or reopen one and it drops back. On a counting clock, the sub-point whose completion fills the last segment is marked with a small filled ring, so you can see which one finished it.\n\nChange the 6 to any size, such as a 4 or an 8. Either form shows as a ring that fills up, with the exact count beside it, and exports as that ring and count (a half-full six-segment clock reads as a filled half-ring next to 3/6).",
    related:['progress','meter'],
    examples:[
      { syn:'[o 0/6]',        desc:'a manual clock, click to advance (Shift+click steps back)' },
      { syn:'[o /6]',         desc:'a counting clock, fills from your checked sub-points' },
      { syn:'[o 4/4]',        desc:'a full clock (a filled ring)' },
    ] },
  { id:'meter', cat:'todos', covers:['meter'],
    title:'Meters',
    body:"Show a number against its maximum as a bar, for hit points, spell slots, stress or any gauge on a character or an item. A meter reads the point's own properties, so set the two numbers on the point first with `/prop:hp=8` and `/prop:hpmax=12`, then write {meter: hp/hpmax}. It renders as a segmented bar with the exact count beside it, and it updates live as the properties change.\n\nYou can also fix the maximum with a number, {meter: hp/20}, or leave the maximum off, {meter: hp}, to read it as a percentage out of 100. Either side can be a plain number too, so {meter: 8/12} draws a fixed bar. To read a declared variable rather than a property, wrap its name in braces: {meter: {done}/{goal}} tracks two variables you declared with :=, which is the way to gauge something that belongs to the document as a whole rather than to one point.\n\nAdd a style word at the end for a row of icons instead of a bar: {meter: hp/5 hearts} draws five hearts, filled for the current value and dimmed for the rest. The styles are dots, boxes, hearts, skulls, stars, shields and droplets. An icon row is capped at 10, so a larger maximum falls back to the bar rather than drawing a runaway row.\n\nEither side can also be a live calculation, so a meter doubles as a goal that fills as you work. Write {meter: words(subtree)/1000} under a point and the bar tracks your word count toward a 1,000-word target, growing as you write beneath it; {meter: sum(cost)/budget} watches spending against a budget. Any math the point can compute works here.\n\nIf a property is missing or is not a number, the meter shows a small {meter?} marker instead of a wrong bar. A meter is display only, so it is not clickable. It exports as its bar and count.",
    related:['progress','clock','math','variables','rollups','action','properties'],
    examples:[
      { syn:'{meter: hp/hpmax}', desc:'a bar of one property over another' },
      { syn:'{meter: hp/20}',    desc:'a fixed maximum' },
      { syn:'{meter: words(subtree)/1000}', desc:'a writing goal: the bar fills as you write beneath the point' },
      { syn:'{meter: {done}/{goal}}', desc:'read declared variables instead of properties' },
      { syn:'{meter: hp/5 hearts}', desc:'a row of icons (dots, boxes, hearts, skulls, stars, shields, droplets)' },
    ] },
  { id:'action', cat:'todos', covers:['action'],
    title:'Action buttons',
    body:"A button that changes a stat when you click it. Where a meter or a roll-up READS a number, an action WRITES one, so a live playthrough can spend, take damage, count down ammo or reset between scenes without you retyping the value. Write the stat's name, an operator and an amount in braces: `{hp -= 1}` draws a small button, and each click subtracts 1 from the point's hp. The operators are `+=` to add, `-=` to subtract, `*=` to multiply, `/=` to divide and a plain `=` to set: `{gold += 50}`, `{ammo -= 1}`, `{stress *= 2}`, `{hp = hpmax}` to refill.\n\nThe amount is a live expression, so it can roll dice and read other values, which is where it earns its keep. Write the roll straight into the button and it rolls fresh on every click: `{hp -= 1d6}` takes a random hit, `{gold += 2d6+10}` pays out a random haul, and modifiers and stats work too, so `{hp -= 1d6+str}` adds the striker's strength. A roll takes a flat modifier, not a multiplier, so write `2d6+10` rather than `2d6*10`.\n\nA list in bars picks one, `{hp -= 2|4|6}`. Or roll once into a variable and apply it in more than one place: `{damage := 1d6}` then `{hp -= damage}` on the target and `{log += damage}` on a tally, so the same number lands everywhere. Plain sums work as well, `{gold -= price * qty}`.\n\nThe button finds the stat the same way a calculation does. It looks for a property called hp on the point itself, then on the points above it, and it changes the nearest one; if no point carries that property it changes a variable of that name declared with `:=` instead. So a character point with an `hp: 20` property gets a personal button, while `{gold += 50}` under a party ledger adjusts one shared gold variable for the whole table.\n\nEach click is one document change, so a single Undo puts the stat back. If there is no stat by that name to change, or the amount does not work out to a number, the button says so instead of changing anything silently. An action is a control, not a value, so it is not frozen and does not export a number; it exports as its own text.",
    related:['variables','meter','math','dice','recipe-crit','clock'],
    examples:[
      { syn:'{hp -= 1d6}',       desc:'roll a random hit and apply it, fresh each click' },
      { syn:'{gold += 50}',      desc:'add a fixed amount to a gold property or variable' },
      { syn:'{hp = hpmax}',      desc:'set one stat to another (a full heal)' },
      { syn:'{hp -= 1d6+str}',   desc:'a roll plus a stat, rolled on each click' },
      { syn:'{damage := 1d6} then {hp -= damage}', desc:'roll once, apply the same number in several places' },
    ] },
  { id:'querybase', cat:'todos', covers:['querybase'],
    title:'Query bases',
    body:"Turn a live search into a table. A query base's rows are the points matching a search, and its columns show whatever you pick per point: the title (clickable), a property like due or cost, or a formula computed for each row (roll-ups like sum(cost) work). The grid updates itself as the document changes; nothing is stored, so it is always a view of the live document.\n\nType / and choose Query base, then give it a search and one column per line. Click the strip above the grid to change either. Click a column's header to sort by it: once for ascending, again for descending, a third time for document order (Enter on a focused header does the same). Right-click a header, or press Shift+F10 on it, for its Column menu: a formula column takes a Number format there, so it can round to a set number of places or read as hours and minutes, and Edit columns opens the same editor as the strip. A column that shows a property is editable in place: type in a cell and the value writes back to that point. The title column and any `= formula` column stay read-only, so change those on the points themselves and the rows follow.",
    related:['query','base-views','tables','bases-overview','list-table-view'],
    examples:[
      { syn:'/querybase',            desc:'create one from the / menu' },
      { syn:'is:todo | due:week',    desc:'any search works as the row source' },
      { syn:'Cost: = sum(cost)',     desc:'a column computed per matching point' },
    ] },
  { id:'list-table-view', cat:'todos',
    title:'See a list as a table',
    body:"When the points in a list carry the same properties (crops with beds and yield, hives with honey, a cast with HP), you can see them as a table, like a spreadsheet grid with one row per point and one column per property. Click \u002b Table view at the end of the list, or open the menu on the list's heading or on any of its points and choose Show list as table view.\n\nThe table goes in as the first point of the list and shows only that list's points, kept up to date as you add, change or remove them. Nothing is copied: each row IS the point. Type a new number into a cell and the point's property changes too (Undo puts it back). Type in a Name cell to rename the point: its tags and pills stay.\n\nTo add a point, press Tab past the last cell, or open a row's menu (its handle, or Shift+F10 on a cell) and choose At the end of the list. To reorder, press Alt+Up or Alt+Down on a row, use Move up or Move down in the same menu, or drag the row's handle: the points move in the list too. A sorted table keeps its order, so clear the sort first. To delete a point, choose Delete point in its row's menu: its points beneath go with it, as in the outline, and Undo brings them back.\n\nTo sort, click a column's header (or press Enter on it): once for ascending, again for descending, a third time for document order. To filter or pick columns, click the strip above the table: Sort rows also takes a column name and desc, Show as columns has a box per property to tick or untick (formula columns are still typed under Columns), a search narrows the rows within the list, and unticking Only the points in this list (with a search) widens it to the whole document. The table is a query base, so Board, Cards and Calendar work on it too, and Convert to text in its menu freezes it into a typed table.",
    related:['querybase','bases-overview','properties','addrow'],
    examples:[
      { syn:'\u002b Table view',            desc:'at the end of a list whose points share properties', ctl:'Show list as table view' },
      { syn:'Menu → Show list as table view', desc:'the same, from the keyboard (Shift+F10 on the list or a row)' },
      { syn:'Alt+↑ / Alt+↓', desc:'on a table row: move the point within its list' },
      { syn:'Tab', desc:'on the table\u2019s last cell: add a point at the end of the list' },
    ] },
  { id:'query', cat:'todos', covers:['query','count'], related:['querybase','search-ops','progress','recipe-dashboard','workspace-documents'],
    title:'Embedded queries',
    body:"Drop a live search into a point that lists every matching point and keeps itself up to date. Use it for a this-week view, an open-questions roundup, everything tagged a project or any slice you want to see in one place without moving the points.\n\nType `@` and choose Query, or type it inline: `{query: is:todo | due:week}`. The body is a normal search (words, `#tag`, `is:todo`, `due:week`, `key:value`, `|` for OR), and the list re-runs every time the document changes. Click a result to jump to it, or click the pill to change the search. Long lists cap with a +N more.\n\nWant just the number? `{count: is:todo}` (or `@` then Count) shows a live count instead of the list, handy for a dashboard line like open bugs: 7.\n\nWith a connected folder, the dialog offers Search the whole folder: the pill then matches across every document, each result naming the document it lives in (click to open it there). Your current document counts live; the others count as they were last saved.",
    examples:[
      { syn:'{query: is:todo}',        desc:'every open task, live' },
      { syn:'{query: #idea -is:done}', desc:'combine any search operators' },
      { syn:'{count: #thread is:todo}',desc:'just the number, live' },
      { syn:'@ → Query',            desc:'insert one from the menu' },
      { syn:'Search the whole folder', desc:'the dialog checkbox: match across every document' },
    ] },
  { id:'templates', cat:'todos', covers:['template','savetemplate'],
    title:'Templates',
    body:"Stop rebuilding the same structure from scratch every time. Save a meeting-notes format, a weekly-review layout, a bug-report checklist or any subtree you use repeatedly, then stamp a fresh copy in one step. Type `/savetemplate:name` to save this point and its children as a template, then `/template:name` to stamp a copy directly, or `/template` on its own to pick from a list. You can also save from any point's menu.\n\nA pack can carry templates too (a pre-made character sheet or oracle layout, for example); those show up in the same picker with a pack badge and stamp exactly like your own, so importing one pack can hand you a whole set of ready structures.",
    related:['capture-inbox','datapacks'],
    examples:[
      { syn:'/savetemplate:weekly review',       desc:'save this subtree as a template inline' },
      { syn:'/template:weekly review',           desc:'stamp that template inline' },
      { syn:'/template',                         desc:'pick and drop in a saved template' },
    ] },
  { id:'capture-inbox', cat:'todos',
    title:'Capture & quick inbox',
    body:"Jot down a task, an idea or a quick note the moment it strikes without leaving what you're doing or hunting for the right spot. It works with nothing set up: with no inbox chosen, captures land at the top level of the document. What you type is Markdown-aware, so a typed `- [ ]` becomes a to-do.\n\nCapture is a toolbar strip, not a pop-up dialog. Press `Ctrl/Cmd+Shift+I` (or the toolbar inbox button) to toggle it open below the toolbar with the cursor in its input, while the document stays fully visible and usable underneath. The strip stays open after each capture with a running count, so you can empty your head in one sitting. Enter captures, Shift+Enter adds a line break, Esc closes.\n\nSet up to 10 inboxes, numbered 1 to 10, and capture into any of them from anywhere; each entry lands as a new point at the bottom of that inbox. `Ctrl/Cmd+Shift+1` through 0 open the strip targeting inbox 1 to 10. If a numbered slot has no inbox yet and a point is selected, that point becomes that inbox. `Ctrl/Cmd+Alt+1` through 0 set the current point as inbox 1 to 10, and the point's menu adds or removes an inbox slot too.\n\nWhile the strip is open, the same number keys switch the destination (they move the selector, they do not reopen it). Click the destination name to open the inbox manager, where you pick a slot or add and remove inboxes inline; the small ↗ next to the name jumps to that inbox's point. In the manager, clicking a chip (its number badge or its name) selects it as the capture target, and each chip's own ↗ jumps to that inbox's point. To change which number a chip answers to, reorder the chips: drag one, or focus it and press Alt+Left or Alt+Right.\n\nWhen Pointliner is installed as an app (or open on the web), you can also capture from a link. Opening it with `?append=your%20text` in the address adds that text as a point to your inbox, and sharing a page or selection to Pointliner from your system share menu does the same. Since any website can link to that address, Pointliner first shows you the text and asks: Add point adds it, Discard adds nothing. It is added as plain text, never run as a pill, and the address is cleaned up so a reload will not add it twice; with no inbox set it lands at the top level, like any capture.",
    related:['templates','journal'],
    examples:[
      { syn:'Ctrl/Cmd+Shift+I / toolbar button', desc:'toggle the Capture strip from anywhere' },
      { syn:'Ctrl/Cmd+Shift+1 … 0',   desc:'capture straight to inbox 1 to 10' },
      { syn:'Ctrl/Cmd+Alt+1 … 0',     desc:'set the current point as inbox 1 to 10' },
      { syn:'Menu → Set as inbox N', desc:'add this point as the next inbox slot' },
      { syn:'- [ ] buy milk',       desc:'a typed task captures as a to-do' },
      { syn:'?append=Buy milk',     desc:'capture from a link or the share menu' },
    ] },
  { id:'aliases', cat:'todos', covers:['alias'],
    title:'Nicknames (aliases)',
    body:"Make a point findable under different names. Useful when a concept has a short form and a long form: add 'JS' as an alias for a 'JavaScript' point, or 'NYC' for 'New York City'.\n\nThe `[[` link picker and the unlinked-references panel both recognize any alias, so links and mentions find the right point regardless of which name you used. Type `/alias:wyrm, drake` to add them inline (comma-separated), or `/alias` on its own for the dialog.",
    related:['point-links','hashtags'],
    examples:[
      { syn:'/alias:wyrm, drake', desc:'add extra names inline' },
      { syn:'/alias',       desc:'open the aliases dialog' },
    ] },

  // ── Dates & agenda (guide) ────────────────────────────────────────────────
  { id:'dates', cat:'dates', covers:['due'],
    title:'Scheduling dates',
    body:"Track when things need to happen. Set a deadline on a deliverable, a start date on a project phase or both on a running task. Once a point has a date, it shows up in the agenda and turns red when overdue, and you can filter to it in search.\n\nType `/due:tomorrow` (or `/start:2026-07-01`) to set a date inline without leaving the keyboard, or `/due` on its own to open the Schedule dialog. Dates can be exact or relative like `today+7`.\n\nThe Schedule dialog also has a Repeat field for recurring tasks: type a phrase like `every week`, `every Monday` or `monthly on the 1st`, and when you complete the task its date rolls forward to the next occurrence and it reopens, so the one point keeps recurring. The cadence is fixed off the due date, so finishing late does not shift the schedule.\n\nThat Repeat field is for ONE task that recurs. To lay down a whole SERIES of separate dated to-dos at once, a planting every two weeks through the season or a filing on a fixed cadence, open a point's menu and choose Repeating dates. Give it what repeats, a start, an interval in days and an end, and it generates a dated to-do for each occurrence, all sitting in the agenda. It only makes points, so you edit, reschedule or delete any of them like anything else you typed.",
    related:['agenda','timeline','custom-calendars'],
    examples:[
      { syn:'/due:tomorrow',    desc:'set the due date inline' },
      { syn:'/start:2026-07-01',desc:'set the start date inline' },
      { syn:'/due',             desc:'open the Schedule dialog (dates + repeat)' },
      { syn:'today+7',          desc:'a week from now (also today, today-N)' },
      { syn:'every week',       desc:'repeat: rolls forward when you complete it' },
      { syn:'monthly on the 1st', desc:'repeat: a fixed monthly slot (also every Monday)' },
    ] },
  { id:'agenda', cat:'dates',
    title:'Agenda & calendar',
    body:"See all your upcoming work without scrolling the document. Click the calendar button in the toolbar to open the agenda below the toolbar (click it again to close). A compact List is always shown, ordered by urgency (most overdue and soonest-due first, with done points sunk to the end) so nothing gets lost; a Sort chip switches it to priority order. Click any point to jump straight to it.\n\nA single view switcher opens one deeper view at a time below the List: Week (a seven-day planner spread, with overdue points gathered in a leading Earlier column), Month (a month calendar) or Timeline (a Gantt of overlapping tasks, where a Titles chip cycles the name-column width). Click the active one again to return to just the List.\n\nIn Week and Month, every day box is the same size; each shows how many points it holds (x to do, y done) and lists the active ones first. When a day holds more than fit, click its 'more' to expand that day in place and see them all. On a wide screen the Month view also shows the previous and next months peeking in at the sides at the same size as the centered one; click either to jump to it. The ‹‹ and ›› buttons jump a whole month (Week) or year (Month).\n\nA Scope chip reads either `Scope: document` or `Scope: folder`. Switch it to folder and the agenda gathers dated points from EVERY document in the open folder, not just this one, which is what you want when a project lives in its own file. Rows from another document carry its name, and activating one opens that document at that point.\n\nThe line beside the chip says how many documents answered and that they answer as saved: your own edits are instant, another window's are as of its last save. Folders need Chrome, Edge or a similar browser; without one the chip says so instead of quietly doing nothing.\n\nTwo filters shape every view: turn on Done to include completed points and turn on Overdue to focus on just the late points. A third, Running, belongs to the List alone, showing or hiding its row of started work. Below the dated rows, an Actions row gathers your undated next-actions (any to-do with no date, whether it is a checkbox line or carries a status word), so the things you have not scheduled yet still have a home; the same list is a search away with `is:todo is:unscheduled`.\n\nPointliner has no background reminders or notifications: it runs entirely offline with no server, so the agenda is where you come to check what is due. A one-off dated point stays where it is once done; a task with a Repeat schedule (set in the Schedule dialog) rolls its date forward and reopens when you complete it.",
    related:['dates','timeline','custom-calendars'],
    examples:[
      { syn:'List (always on)', desc:'urgency-ordered: most overdue / soonest first' },
      { syn:'Week', ctl:'Show Week view',       desc:'a seven-day planner spread, with an Earlier column' },
      { syn:'Month', ctl:'Show Month view',      desc:'a month calendar' },
      { syn:'Timeline', ctl:'Show Timeline view',   desc:'bars across a scrolling day axis' },
      { syn:'Done / Running', ctl:'Include completed points', desc:'filters: include done, show/hide started work' },
      { syn:'Scope: folder', desc:'gather dated points from every document in the folder' },
    ] },

  { id:'timeline', cat:'dates',
    title:'Timeline',
    body:"See the whole story of your document in time order, so you can find something by when it happened rather than by its exact date. Every dated point lines up in one chronological list, grouped by month, from the earliest to the far future. This is the history view for a long project or a big set of notes: a launch, a decision, a milestone, in the order they land, so you can browse the arc instead of searching a date you half-remember.\n\nIt draws from up to four kinds of dated point, so a whole day sits on one line: tasks (anything with a start or due date), your daily journal entries, lore events (any point carrying a `when` or `date` property, for events that are not tasks), and, when a chronicle is set, its entries. A row of source toggles (Tasks, Journal, Lore and Chronicle when present) at the top shows or hides each kind, so you can read the planned schedule alone, the journal alone or the whole braided history.\n\nOpen it from the hourglass button in the toolbar. Each entry shows its date and title, colored by urgency (an overdue task in red), with done points struck through, start-only points marked with a small arrow, and journal and lore entries tagged with their source; click any entry to jump to that point.\n\nIt opens scrolled near today, so a long history starts at 'now'. When a custom calendar is active, the months and years are that calendar's own, so the history reads in its own time. This is different from the agenda's Timeline (a Gantt of the near-term schedule): this one spans the whole archive and reads as a chronicle, not a work plan.",
    related:['agenda','dates','chronicle'],
    examples:[
      { syn:'Toolbar hourglass button', ctl:'Timeline', desc:'open the timeline' },
      { syn:'when: 1247-03-02',         desc:'date a lore point so it joins the timeline (or date:)' },
      { syn:'Tasks / Journal / Lore', ctl:'Tasks',   desc:'toggles that show or hide each source (Chronicle joins when set)' },
      { syn:'Click an entry',           desc:'jump to that point in the document' },
    ] },
  { id:'journal', cat:'dates', covers:['journal'],
    title:'Daily journal',
    body:"Keep a running log of what you worked on, decisions you made or anything worth noting each day. The toolbar journal button toggles the Journal bar: type a point and press Enter (or click Journal) to file it under today's entry without leaving your place. The bar shows the date it saves to; click the year, month or day to jump to that part of the journal. Type `/journal` to open today's entry directly.\n\nEntries go one of two ways: in this document, filed by date under a Journal point (nested year then month then day, 2026 > 06 > 16), or as one file per day in a connected folder. Switch between the two with `Ctrl/Cmd+Shift+J`.",
    related:['chronicle','capture-inbox','timeline'],
    examples:[
      { syn:'/journal', desc:"open or start today's entry" },
      { syn:'Ctrl/Cmd+Shift+J', desc:'switch between in-document and one file per day' },
    ] },
  { id:'roll-log', cat:'dates',
    title:'Random results',
    body:"Keep a running record of every random or generated result, a roll history of past rolls, picks and draws, so nothing is lost when you click a pill again. Normally reusing a pill replaces its result; with logging on, each result is ALSO written to a dated log the moment it happens, and each entry links back to the point that produced it. This covers all of the generating pills at once: dice, generators and named tables, decks, chains, the yes/no oracle, pick-from-your-document and estimates. Deterministic pills (a math total, a query count, a meter) never log, because they do not change on their own.\n\nTurn logging on with the toolbar button (or from the File menu, Log random results: Off/On). Entries land under a top-level Random results point, filed by date like the journal (year then month then day), each line reading the time, what produced it and the value. Your first result after switching on says where it landed, and the File menu then offers Go to your random results, which takes you straight there, since the log sits at the end of a long document where you would not stumble on it.\n\nTo keep the log somewhere specific, open any point's bullet menu and choose Log random results here; that point becomes the home and logging turns on. It is off by default and adds nothing until you switch it on, so an ordinary document is untouched. Useful whenever the sequence of what came up is itself the record: a shuffled running order, a sampling run, an estimate you re-drew, a solo game session.",
    related:['journal','dice','gen-rules'],
    examples:[
      { syn:'Toolbar scroll button', ctl:'Log random results', desc:'toggle logging on or off' },
      { syn:'File → Go to your random results', desc:'jump to the log once you have one' },
      { syn:'Menu → Log random results here', desc:'set a point as the log home (bullet menu)' },
      { syn:'14:32 · 2d6 → 9',  desc:'a log line: time, source, result' },
    ] },
  { id:'chronicle', cat:'dates',
    title:'Chronicle (dated log)',
    body:"Keep a log dated on a day you choose instead of the real day. The journal records the day you actually wrote an entry; a chronicle records the day you decide, so you can log an event under a date in a custom calendar, past or future. First give the document a custom calendar, then make the point that will hold the log and choose Set as chronicle from its bullet menu; a chronicle button then appears in the toolbar.\n\nThe chronicle's bar works like the journal's, but the date is a cursor you steer: the left and right arrows step one day back or forward (honoring the calendar's months and week), and clicking the date jumps to a day you name. Type an entry and press Enter to file it under the cursor's date, nested year then month then day in that calendar. Chronicle entries appear on the timeline as their own Chronicle source, dated in the calendar and toggleable on their own.",
    related:['journal','custom-calendars','timeline'],
    examples:[
      { syn:'Menu → Set as chronicle', desc:'make this point the chronicle home' },
      { syn:'◂ / ▸',           desc:'step the current day back or forward' },
      { syn:'Click the date',  desc:'jump the cursor to a day you name' },
    ] },
  { id:'custom-calendars', cat:'dates',
    title:'Custom calendars',
    body:"Give a document its own calendar, a fictional world's or any alternate scheme: your months, week length, day names and era, plus the current date. Open File then Custom calendar and type the months one per line (like Firstfrost: 30), the week as day names or a length, plus an era offset (with AE: 1200, year 4 displays as 1204 AE).\n\nOnce active, dates in the document speak that calendar: due dates, the agenda month and week, the date picker and date math. There is no wall clock in a fiction, so the agenda counts from the calendar's Today in this world; edit it in the dialog (or the agenda's date chip) as time passes. Dates you type follow the same Year-Month-Day form the chips show. Changing or removing a calendar re-reads every stored date, so the dialog first shows what would change and what would become unreadable; your text is never touched, and undo reverses the switch.\n\nReal and custom-calendar dates can coexist in one document, because a date's calendar is decided by where the point lives. Your journal always reads the real calendar, even in a custom-calendar document, so it keeps tracking actual days. To keep a dated log in that calendar, make its home point, open its bullet menu and choose Set as chronicle: every date inside that subtree then reads the custom calendar while the rest of the document stays on the regular one. The timeline lays each row out under its own calendar, real and custom months on separate axes.",
    related:['dates','agenda','chronicle'],
    examples:[
      { syn:'File → Custom calendar', desc:"define or edit this document's calendar" },
      { syn:'Firstfrost: 30',         desc:'a month line: name and day count' },
      { syn:'due: 1204-04-12',        desc:"dates use the calendar's own year-month-day" },
      { syn:'Menu → Set as chronicle', desc:'this subtree reads the custom calendar; the rest stays real' },
    ] },

  // ── Generators (guide) ────────────────────────────────────────────────────
  { id:'brace-picker', cat:'generators',
    title:'The { menu: write any pill',
    body:"Discover and write every kind of pill without memorizing the syntax. Type an opening curly brace and a menu appears listing the pill forms you can build: a dice roll, a random pick, a calculation, a live list, a meter and the rest. Type a word to filter (`{ro` narrows to roll-ups, rolls and roll tables), then press Enter and it drops in a ready-to-edit scaffold with the first part selected, so you fill in the blanks instead of remembering the shape.\n\nThe same menu completes as you write inside a pill. In a calculation it offers function names, and in a live search it offers filters like `is:todo`. Once you have defined named rules it offers those by name. Where a suggestion has a full guide entry, a small help mark opens it, so the menu is also the fastest way to learn what each form does.\n\nThe menu is keyboard-first: arrow keys move, Enter accepts, Esc dismisses and F1 opens the guide entry for the highlighted suggestion (the keyboard twin of the small help mark). It is the front door to everything on the rest of this page, so if you are not sure which pill you want, type `{` and browse.",
    related:['dice','grammar','math','overview'],
    examples:[
      { syn:'{',          desc:'open the menu of pill forms' },
      { syn:'{pick',      desc:'filter the menu by typing (here: a random pick)' },
      { syn:'{= su',      desc:'inside a calculation, complete sum / functions' },
      { syn:'Enter',      desc:'drop in the form with the first blank selected' },
      { syn:'F1',         desc:'open the guide for the highlighted suggestion' },
    ] },
  // The pattern palette (PATTERN_RECIPES): the drift guard derives its ids from BLOCK_CMDS/INSERT_CMDS
  // only, so these covers are not guarded; builderGuideEntry resolves a command through this covers
  // lookup, so without them All commands falls back to the one-line desc. (#1552)
  { id:'patterns', cat:'generators',
    covers:['pat-dice','pat-contest','pat-oracle','pat-either','pat-track','pat-range','pat-sum','pat-rollon','pat-scoped','pat-check'],
    title:'Ready-made patterns',
    body:"Drop a complete, working example and change the values, instead of writing a pill from scratch. Open All commands with `Ctrl/Cmd+K` and browse the Patterns section: each one lands as a finished line or a small block with example rows, and most arrive with the part you are meant to edit already selected, ready to overtype.\n\nThere are 10, one for each thing people reach for first: a dice roll, a contested roll, a yes/no oracle, an either/or pick, a tracked value, an estimated range, a running total, a roll on your own list, a scoped total and a pass/fail check. A pattern fills the point you are on if that point is empty, otherwise it lands as the next point below, and one Undo removes the whole drop. They are ordinary text once dropped, so you can edit, delete or build on them like anything else you typed.",
    related:['builder','brace-picker','composing-pills','rollups','check','recipe-crit'],
    examples:[
      { syn:'Ctrl/Cmd+K → Patterns', desc:'browse the ready-made lines' },
      { syn:'Damage {2d6}',          desc:'a live dice roll; click the pill to re-roll' },
      { syn:'HP {hp := 10}',         desc:'a tracked value you can reuse as {hp}' },
      { syn:'Travel days {2 to 5}',  desc:'an uncertain value, shown as a range' },
    ] },
  { id:'dice', cat:'generators', covers:['dice'],
    title:'Dice rolls',
    body:"Roll dice for random generation, decision-making, tabletop RPGs or any time you need a number from a range. Results stay frozen until you click to re-roll, so they won't change just from opening the file.\n\nType `@` and choose Dice roll, or type the formula in braces: `{2d6}` for two six-sided dice. The braces are what make it a pill, so bare `2d6` stays plain text, and an unclosed `{2d6` waits until you type the closing brace. A modifier can sit on either side of the die: `{1d20+str}` and `{str+1d20}` roll the same. Advanced options let you keep the highest rolls, explode on a max, re-roll low results or count successes against a threshold.",
    related:['grammar','deck','variables','contest','roll-log','random-seed'],
    examples:[
      { syn:'{2d6}',      desc:'roll two six-sided dice' },
      { syn:'{4d6kh3}',   desc:'roll 4, keep the highest 3' },
      { syn:'{2d6!}',     desc:'exploding dice (a max rolls again)' },
      { syn:'{4d6r1}',    desc:'re-roll any die 1 or lower, once' },
      { syn:'{dF}',       desc:'Fate dice (−1, 0 or +1)' },
      { syn:'{2d6>=4}',   desc:'count how many roll 4 or more' },
    ] },
  { id:'contest', cat:'generators', related:['dice','variables'],
    title:'Contested rolls',
    body:"Pit two rolls against each other and read the margin: the most common tabletop resolution, an attack against a defense or a contest against a contest. Declare it as a variable with `vs` between the two sides, like `{hit := 2d6+str vs 2d6+def}`. Clicking rolls both sides at once and freezes them together; the pill shows each total and the margin, the winner's lead.\n\nThat margin is a number you can compute with: `{= hit}` is the margin, `{= hit > 0}` is true when the first side wins, `{= hit * 5}` scales damage by how decisively it won. It works at every level, from a simple `2d6 vs 2d6` up to a success pool against a success pool (`{tussle := 6d10>=7 vs 5d10>=7}`), where the margin is the net successes.\n\nEither side can also be a fixed target instead of a roll: a number for a difficulty, like `{check := 2d6+str vs 15}`, or one of your own variables on the right, like `{check := 2d6+str vs ac}`. When one side is a fixed target, the pill reads from the roll's point of view, beat by or short by, and the margin is how far over or under you landed. When that target is your own number and the roll is a bare die, like a progress score against the dice, the pill reads from your side instead (see Your number against the dice). You do not even need a name: type `{2d6+2 vs 2d6+1}` on its own and it drops a one-off pill that just shows who won, no variable to feed. Compare like with like: a sum against a success pool mixes pips and successes, so the pill flags that with a dashed edge.",
    examples:[
      { syn:'{hit := 2d6+str vs 2d6+def}', desc:'attack vs defense; the margin is the lead' },
      { syn:'{= hit > 0}',                 desc:'read the margin in math: did the first side win' },
      { syn:'{clash := 6d10>=7 vs 5d10>=7}', desc:'success pool vs pool: the margin is net successes' },
    ] },
  { id:'contest-pov', cat:'generators', related:['contest','variables'],
    title:'Your number against the dice',
    body:"Some checks pit a number you track against a bare roll, like an Ironsworn progress score against the challenge dice. Keep the number in a variable and put it on one side of `vs`: `{prog := 6}`, then `{prog vs 1d10}`. The pill reads from your side, because the number is yours: you beat it by 3, you fall short by 4, or you match it.\n\nThis happens only when the fixed side is one of your variables and the other side is a bare roll with no variable in it. A roll that carries your own modifier, like `{check := 2d6+str vs 15}`, is your roll, so it keeps reading from the roll's side: beat by or short by.\n\nOnly the words change. The margin a named contest feeds math is still the roll's, so `{= p > 0}` is true when the dice beat your number. The pill's tip names it the roll's margin.",
    examples:[
      { syn:'{prog := 6}', desc:'a number you track, like progress' },
      { syn:'{prog vs 1d10}', desc:'your number against the die: reads you beat it by N or you fall short by N' },
      { syn:'{p := prog vs 2d10}', desc:'named, so the roll\'s margin feeds math' },
    ] },
  { id:'random-seed', cat:'generators', related:['dice','deck'],
    title:'Reproducible rolls (random seed)',
    body:"Every roll in a document is normally fresh randomness, so two people opening the same file and re-rolling get different results. If you want a document's dice, decks and rolls to come out the same for everyone, give it a seed: open the File menu and choose Random seed, then enter a number.\n\nFrom then on the rolls you make follow that seed, so sharing the file on the same seed reproduces the same session, which is useful for a scripted encounter or a shared table. Leave the field blank to turn it back off. A seed changes future rolls, not ones already frozen on the page, so re-roll a pill to draw the next value in the seeded sequence.",
    examples:[
      { syn:'File → Random seed', desc:'fix the document to a seed number' },
    ] },
  { id:'grammar', cat:'generators', covers:['grammar','rolltable'], related:['range-table','gen-rules','dice','deck','recipe-npc','markov'],
    title:'Random picks & tables',
    body:"Build a random-anything picker. Choose a random lunch spot from a short list, run a loot drop that favors common items, generate story prompts or make a raffle picker.\n\nWrite choices in CURLY braces and one is picked at random each click: `{red|blue|green}`. Square brackets do not make a pill: `[red|blue]` stays plain text, so use `{ }` not `[ ]`. Add a number after a choice to make it more likely, or mix in a dice roll or calculation. Type @ and choose Grammar or Roll table to start.",
    examples:[
      { syn:'{red|blue|green}',       desc:'pick one at random' },
      { syn:'{sword|gem 5}',          desc:'weighted: gem 5x as likely as sword' },
      { syn:'a {2d6} gold purse',     desc:'mix in a dice roll' },
      { syn:'{= 1 + 1} apples',       desc:'mix in a calculation' },
    ] },
  { id:'range-table', cat:'generators', related:['grammar','gen-rules','dice'],
    title:'Paste a printed table',
    body:"Most published random tables are printed with ranges: roll a d100, and 01-15 is Goblins, 16-30 is Wolves. Paste one straight into the Roll table dialog (type @ and choose Roll table), with its title on the first line and one row per line:\n\n```\nEncounters\n01-15 Goblins\n16-30 Wolves\n31-95 Nothing\n96-00 Dragon\n```\n\nThe dialog finds the die from the ranges (d6, d8, d10, d12, d20, d66 or d100), and each row is as likely as the book makes it, so Nothing comes up 65 times in 100. A table that runs from 2 to 12 is read as 2d6, and one from 3 to 18 as 3d6: the middle rows come up more often, as the dice make them. The title names the table, so it is callable anywhere as `{encounters}`. Ranges may use a hyphen or an en dash, `00` reads as 100, and a line with no range continues the row above. The pill shows only the result.\n\nA list with no ranges works too: a title, then one name per line, and each line is one equally likely entry.\n\nThe preview tells you which die it found. If two rows overlap or a number is missing, it names the line to fix instead, and the table is not made until every roll has exactly one result. What you get is an ordinary weighted table, the one you could write by hand.",
    examples:[
      { syn:'{rule encounters: Goblins 15 | Wolves 15 | Nothing 65 | Dragon 5}', desc:'what the pasted d100 table above becomes' },
      { syn:'{encounters}', desc:'roll it anywhere' },
    ] },
  { id:'roll-query', cat:'generators', covers:['rollpick'],
    title:'Roll on your own document',
    body:"Pick a random point from your live document instead of a typed list. Keep a list of open questions, ideas or tasks as ordinary points, then let one get chosen at random: great for any \"surprise me from what I already wrote\" moment, breaking a brainstorm rut or solo tabletop play (advance a random thread, a random NPC reacts).\n\nType `{roll: SEARCH}` where `SEARCH` is a normal search (words, `#tag`, `is:todo`, `key:value`). It searches the whole document, exactly like `{query:}` and `{count:}`, so the list it draws from can live anywhere; place the pill wherever it reads best. It re-rolls when you click it. To keep one result steady and re-roll it on click, name it: `{thread := {roll: is:todo}}`, then use `{thread}`.\n\nThe @ insert menu has it too, under Generate. With a folder connected, tick \"Roll on the whole folder\" in that menu (or write `{roll folder: SEARCH}`) to draw from every document in the folder, not just this one: the other documents count as they were last saved, and if no folder is connected the pill says so and rolls on this document alone. The word `folder` before the colon is the switch, so `{roll: folder}` still searches for points containing the word.",
    related:['grammar','gen-rules','roll-palette','workspace-documents'],
    examples:[
      { syn:'{roll: is:todo}',          desc:'a random open thread from anywhere in the document' },
      { syn:'{roll: #npc}',             desc:'a random point tagged #npc, anywhere' },
      { syn:'{who := {roll: #npc}}',    desc:'freeze one pick; {who} stays put, click to re-roll' },
      { syn:'{roll folder: #npc}',      desc:'draw from every document in the connected folder' },
      { syn:'{roll 3: #history}',       desc:'deal three different matching points at once, no repeats' },
    ] },
  { id:'roll-palette', cat:'generators',
    title:'Roll menu (touch)',
    body:"Drop a roll mid-scene on a phone without hunting for braces on the keyboard. On a touch device the bottom bar has a dice button; tap it for a small palette of ready-made rolls (2d6, a d20, a d100, a yes/no oracle, a roll on your own document, a this-or-that pick).\n\nTap one and it lands as an editable point you can tweak, then tap Done to turn it into a pill and tap the pill to roll. Everything it inserts is ordinary pill text, so a roll you make this way is the same as one you typed by hand: it re-rolls on tap and can be named and reused. The palette is a shortcut for the common rolls; the @ insert menu still has the full set.",
    related:['roll-query','grammar'],
    examples:[
      { syn:'Dice button on the bottom bar', desc:'touch only: opens the roll menu' },
      { syn:'{2d6} / {1d20}',           desc:'a dice roll, ready to edit then tap to roll' },
      { syn:'{oracle: likely}',         desc:'a yes/no oracle at the chosen odds' },
    ] },
  { id:'gen-rules', cat:'generators',
    title:'Building generators',
    body:"Build a name generator, an NPC generator, a themed random list, a full story prompt or a procedural description (of a place, a person, an item, anything). The building block is a named list, a rule. Type `{rule color: red | blue | green}` in any point and it becomes a rule pill; from then on `{color}` picks one at random wherever you use it, anywhere in the document. The `rule` keyword is what names it: without it, `{color: red | blue}` names nothing and simply picks between the two halves as written, since Pointliner cannot tell a rule you meant from a sentence with a colon in it.\n\nRules call each other, which is what makes them powerful. A sentence rule can pull from `{subject}`, `{verb}` and `{object}`, each its own list, so a small set of short rules produces enormous variety. A rule can also roll dice (`{rule reward: {2d6} gold}`) or calculate (`{rule price: {= base * 2}}`), so the pieces that vary and the pieces that compute live side by side and the whole thing stays short to read.\n\nFor several rules at once, type @ and choose Grammar: that dialog takes one rule per line, without the keyword, and gives you a live preview. Either way you get the same kind of pill, and a rule pill you typed can be edited straight back into text.\n\nTo build one name from parts, wrap the parts in one more brace: `{{Ael|Bor}{ric|wyn}}` is a single pill that re-rolls the whole syllable name as a unit, and plain letters glue straight onto a group (`{{Grey|Salt}haven}`). Weight a choice by writing a number after it (`orc | dragon 2` makes the dragon twice as likely), or let a variable decide the odds live with `{= ...}`. For finer control of the output, see text modifiers and conditions, the next two entries.\n\nOrder matters once, when a document first opens. A pill runs when it is made and the file loads top down, so a rule written above the rules it calls is built before they exist: it opens reading `The {adjective?} {noun?}` and carries a small dot. The dot's tooltip separates two cases that look alike: the name has a value now and one click re-generates it for good, or nothing by that name is defined yet and a click will not help. Declaring the small rules first and the rule that calls them last keeps the question from coming up.",
    related:['gen-modifiers','gen-conditions','grammar'],
    examples:[
      { syn:'{rule color: red | blue | green}', desc:'define a named list (a rule)' },
      { syn:'{color}',                desc:'use it anywhere in the document' },
      { syn:'{rule origin: a {color} {animal}}', desc:'one rule built from others' },
      { syn:'{rule reward: {2d6} gold}', desc:'a rule that rolls dice' },
      { syn:'{rule price: {= base * 2}}', desc:'a rule that calculates' },
      { syn:'{rule sword.damage: 1d8}', desc:'a field on a picked item' },
      { syn:'{{Ael|Bor}{ric|wyn}}',   desc:'glue syllables into one name, one pill' },
      { syn:'{common | rare {= luck}}', desc:'a choice weighted by a variable' },
    ] },
  { id:'gen-modifiers', cat:'generators',
    title:'Text modifiers',
    body:"Make generator output read like real prose instead of raw picks. Without them a result like 'they grab axe' reads awkwardly; with them it becomes 'they grab an axe'. A modifier is a dot and a keyword added after any rule or variable reference, so `{beast}` becomes `{beast.cap}` to capitalize it.\n\nThe set covers the everyday fixes: capitalize the first letter (`cap`) or every word (`title`), force upper or lower case, put the right article in front so 'a' becomes 'an' before a vowel (`a`), make a noun plural (`s`), make it possessive (`poss`), put a verb in the past or continuous tense (`ed`, `ing`), or turn a number into an ordinal like 3rd (`ord`). Stack several with more dots and they apply left to right, so `{beast.a.cap}` gives 'An ogre', the article added first and then the whole thing capitalized. Common irregulars are built in, so 'child' becomes 'children' and 'hour' takes 'an'; anything outside those short lists falls back to the regular rule, so write a separate rule for a word it still gets wrong.",
    related:['gen-rules','gen-conditions'],
    examples:[
      { syn:'{beast.cap}',   desc:'capitalize the first letter' },
      { syn:'{name.title}',  desc:'title case: Capitalize Each Word' },
      { syn:'{word.upper}',  desc:'uppercase: ALL CAPS (or .lower for all lowercase)' },
      { syn:'{beast.a}',     desc:'add a or an in front' },
      { syn:'{sword.s}',     desc:'make it plural' },
      { syn:'{walk.ed}',     desc:'past tense, e.g. walked (.ing for walking)' },
      { syn:"{beast.poss}",  desc:"possessive: the ogre's" },
      { syn:'{3.ord}',       desc:'1st, 2nd, 3rd…' },
      { syn:'{beast.a.cap}', desc:'chain them: An ogre' },
    ] },
  { id:'gen-conditions', cat:'generators',
    title:'Conditions & item details',
    body:"Two tools for smarter generators. A condition lets output adapt to what you are tracking: show 'alive' or 'dead' depending on a hit-points variable, change a description based on a stat or branch on a text value by quoting it (`{mood == \"angry\": …}` reads a text pick; matching ignores capitalization, and `==` / `!=` are the text-friendly tests). If a condition cannot resolve (the variable is missing or the comparison makes no sense), it shows the condition itself with a question mark, like `{hp > 0?}`, instead of a wrong guess.\n\nA pill keeps what it last showed, so re-rolling a variable never rewrites it; instead the pill grows a small dot and its tooltip says the inputs changed. Click the pill to re-judge. An item detail keeps related facts together: give each sword or axe its own name and damage, then read them off a pick. Two bare reads pick separately, so `{weapon.name} {weapon.damage}` can mix two different weapons. Freeze the pick in a variable first, as the examples do, and both details come from the SAME one.",
    related:['gen-rules','variables','gen-modifiers'],
    examples:[
      { syn:'{hp>0: alive|dead}', desc:'show the first if true, else the second' },
      { syn:'{luck>=10: lucky!}', desc:'the else part is optional' },
      { syn:'{mood == "angry": attacks | waits}', desc:'quote a value to branch on text' },
      { syn:'sword.damage: 1d8',  desc:'give an item a detail' },
      { syn:'{weapon.damage}',    desc:'read a detail of a picked item' },
      { syn:'{w.name.cap}',       desc:'shape a detail with a modifier' },
      { syn:'{w := {weapon}}',    desc:'freeze one pick in a variable…' },
      { syn:'{w.name} {w.damage}',desc:'…then read its details together' },
    ] },
  { id:'deck', cat:'generators', covers:['deck'],
    title:'Decks & repeats',
    body:"Step through a list without repeating, cycle through states in rotation or deal from a shuffled deck. Useful for flashcard sequences, rotating chores, non-repeating daily prompts or any 'what's next' situation. Write a mode word before the colon: `{shuffle: a|b|c}` deals the choices without repeating, `{cycle: …}` goes in order and loops, `{once: …}` runs through and stops, and `{stopping: …}` advances then stays on the last. Click the pill to draw the next one.\n\nA number after shuffle deals that many cards at once (`{shuffle 3: …}`), the classic 'draw three, no duplicates'. Point a deck at a named table and it deals that table's entries: with a rule `loot`, `{shuffle 3: {loot}}` deals three different entries of loot, weights included. Ask for more than the table holds and it deals every entry once and says so in the pill's tip. To get several results in one click instead, repeat a template: `{3x: {beast}}` expands it three times, each rolled independently.",
    related:['grammar','dice','oracle','random-seed','roll-log'],
    examples:[
      { syn:'{shuffle: a|b|c}', desc:'deal without repeats' },
      { syn:'{shuffle 3: a|b|c|d}', desc:'deal 3 at once, no duplicates' },
      { syn:'{shuffle 3: {loot}}', desc:'deal 3 different entries of a named table' },
      { syn:'{cycle: a|b|c}',   desc:'go in order, then loop' },
      { syn:'{once: a|b|c}',    desc:'go through once, then stop' },
      { syn:'{stopping: a|b|c}',desc:'advance, then stay on the last' },
      { syn:'{3x: {beast}}',    desc:'repeat 3 times, each may repeat' },
      { syn:'{1d4x: goblin}',   desc:'roll the count itself (1 to 4 here)' },
    ] },
  { id:'markov', cat:'generators', covers:['markov'],
    title:'Markov chains',
    body:"Generate made-up text that sounds like it belongs to a style you define: invented place names, character names in the style of a language, sample dialogue or procedural flavor text. You give it a set of transitions (each state points to the next, with optional weights) and it walks them at random.\n\nType `{markov: a→b, b→c}` to make one inline, or use the @ Markov chain dialog to name it and set a start state and the number of steps. Click the pill to walk it again.\n\nA walk is five steps unless you set a different number. A chain that reaches a state with nowhere to go stops there and marks the end, so a short result means the transitions ran out, not that the pill failed.",
    related:['grammar','gen-rules','recipe-stocker'],
    examples:[
      { syn:'{markov: a→b, b→c}', desc:'make one by typing (→ or ->)' },
      { syn:'{markov: sun→rain, sun→sun 2}', desc:'weight a transition' },
      { syn:'@ → Markov chain', desc:'name it, set a start state and steps' },
      { syn:'{chainName}',     desc:'call a named chain in a generator' },
    ] },
  { id:'oracle', cat:'generators', covers:['oracle'],
    title:'Yes/no oracle',
    body:"Resolve uncertain questions at a glance, useful in creative writing, brainstorming, solo tabletop games or any situation where you want a random yes or no with a bias toward likely or unlikely. Set the odds to match how plausible the answer feels (Certain, Likely, Even, Unlikely or Impossible), then click to ask. Even is a straight coin flip; the other bands lean the answer the way the situation already does.\n\nFor a yes/no with a twist, pick a \"+ swing\" likelihood: it answers six ways (Yes and, Yes, Yes but, No but, No, No and) so a complication or a bonus rides along. Type @ and choose Oracle, or type the band name directly: `{oracle: likely}`.",
    related:['oracle-state','deck','dice','grammar'],
    examples:[
      { syn:'@ → Oracle (yes/no)', desc:'add a yes/no oracle' },
      { syn:'{oracle: likely}',  desc:'type it: certain, likely, even, unlikely, impossible' },
      { syn:'{oracle: 70}', desc:'a custom percentage (70% yes)' },
      { syn:'{oracle: even + swing}', desc:'the six-way answer, typed' },
      { syn:'Yes 4 | No 1',      desc:'custom odds (80% yes here)' },
    ] },
  { id:'reroll-point', cat:'generators', covers:['reroll'],
    title:'Re-roll a whole point',
    body:"Roll everything in one point again with a single command, for a procedure that takes several dice or draws at once: an action roll against two challenge dice, a fate check with its event check, an encounter with its reaction and loot. Put the pieces in one point, then type `/reroll` there, or open its bullet menu and choose Re-roll this point.\n\nEvery random pill in the point rolls again, in reading order, so a variable declared first is fresh before the formula after it reads it: dice, picks and contests, tables and generators, shuffled decks, chains, estimates and math with dice in it. Pills that do not roll, like a plain total, a meter or a deck that steps in order, are left alone. One undo puts them all back, and with the roll log on the results are filed together under one heading that links to the point.",
    related:['dice','variables','contest','roll-log'],
    examples:[
      { syn:'/reroll', desc:'roll every random pill in this point again' },
      { syn:'Menu → Re-roll this point', desc:'the same, from the bullet menu, once the point holds two or more' },
    ] },
  { id:'roll-faces', cat:'generators', related:['dice','variables','contest','reroll-point'],
    title:'Read the dice of a roll',
    body:"Some rules read the dice, not the total: doubles for a critical or a random event, or an Ironsworn match when both challenge dice show the same number. Capture the roll in a variable, like `{c := 2d10}`, and `face(c, 1)` is its first die and `face(c, 2)` its second, counted from 1 in the order they were rolled. Type `face` in a calculation and the function menu offers it.\n\nA face is an ordinary number, so it goes anywhere math does: `{= face(c, 1) == face(c, 2)}` is 1 on doubles, and a check reads it too, like `{face(c, 1) == face(c, 2): a match | no match}`. Re-roll the variable, or the whole point with `/reroll`, and every face follows.\n\nEvery die counts, kept or dropped, and an exploding die is one die with its chain added up. Ask for a die the roll does not have, like `face(c, 3)` on two dice, or give it a name that holds no dice, and the pill shows an error that says which. A roll captured before face() existed needs one re-roll to keep its dice.",
    examples:[
      { syn:'{c := 2d10}', desc:'capture a roll of two dice in a variable' },
      { syn:'{= face(c, 1)}', desc:'its first die' },
      { syn:'{face(c, 1) == face(c, 2): a match | no match}', desc:'both dice show the same number' },
    ] },
  { id:'oracle-state', cat:'generators',
    title:'Oracle odds from your state',
    body:"Let the oracle read the odds from something you track, like a chaos factor or a tension score, so the answer leans further as the session heats up. Keep the number in a variable, then name it after the colon: `{oracle: chaos_odds}`. Or write the odds as a formula over your variables: `{oracle: {= 25 + chaos*5}}`.\n\nThe odds are a percentage from 0 to 100, read again every time you click to ask, so raising chaos changes the next answer. A pill whose inputs changed shows a dot until you ask again. Add `+ swing` for the six-way answer at the same odds.\n\nIf the odds do not read as a number, or fall outside 0 to 100, the oracle says so and tells you how to fix it instead of guessing. A band word (certain, likely, even, unlikely, impossible) always means the band, even if a variable shares its name.",
    related:['oracle','variables','math'],
    examples:[
      { syn:'{chaos := 5}', desc:'a number you raise or lower as you play' },
      { syn:'{oracle: {= 25 + chaos*5}}', desc:'odds from a formula: 50% yes at chaos 5, 70% at chaos 9' },
      { syn:'{oracle: chaos_odds}', desc:'odds held in a variable' },
      { syn:'{oracle: {= 25 + chaos*5} + swing}', desc:'the six-way answer at those odds' },
    ] },

  // ── Compute (guide) ───────────────────────────────────────────────────────
  { id:'math', cat:'compute', covers:['math'],
    title:'Calculations',
    body:"Build a budget where every line adds to a running sum, or track a project cost that recomputes when you change a rate, all live in the document. Write `{= expression}` and the result appears inline as a pill; change a variable the expression uses and it updates the moment you do.\n\nThe expression handles arithmetic and parentheses, powers with `^` and remainder with `%`. Comparisons (`>`, `<`, `==`) return 1 or 0, and a ternary `a > b ? x : y` (or `if(a>b, x, y)`) picks between two results, so a pill can decide as well as compute. Constants `pi`, `e`, `tau` and `today` are built in, and any variable you have set is a name you can use.\n\nThis is the base calculator; three companions build on it. Named functions like `sqrt` and `round` are on the functions page, dates are their own arithmetic (see Dates & units in math), and a parent point can roll up its children with `sum`, `avg` or `count` (see Roll-up totals). Every result stays a number, so pills, variables and roll-ups all compose.\n\nIf a pill's formula reads as clutter in your prose (a word count inside a heading, say), open it and check Show value only to render just the result; the formula comes back when you edit the pill.\n\nBig numbers group their thousands automatically, so a total reads `840,000`, not `840000`. To show a result as money, a measurement or a percentage, open the pill and set a prefix, a suffix or fixed decimals (see formatting numbers).",
    related:['math-fns','math-dates','variables','number-format','odds','composing-pills'],
    examples:[
      { syn:'{= 2 * (3 + 4)}',   desc:'arithmetic with parentheses' },
      { syn:'{= 2 ^ 10}',        desc:'powers (^) and remainder (%)' },
      { syn:'{= price * 1.1}',   desc:'use a variable you set' },
      { syn:'{= a > b ? a : b}', desc:'if a is bigger use a, else b' },
      { syn:'{= if(stock>0, price, 0)}', desc:'another way to choose' },
      { syn:'{= 70000 * 12}',    desc:'big results group thousands: 840,000' },
      { syn:'{= pi * r ^ 2}',    desc:'constants: pi, e, tau, today' },
    ] },
  { id:'number-format', cat:'compute',
    title:'Formatting numbers',
    body:"Show a calculation as money in any currency, a measurement or a percentage instead of a bare number: render a budget line as `$1,200.00`, a weight as `12 kg` or a rate as `8%`. Open the pill and set a format below the expression: Decimal places (2 for money), Significant figures, a Prefix like `$` and a Suffix like ` kg` or `%`. A live preview shows the result as you type.\n\nDecimal places and Significant figures are alternatives, not a pair, so setting one clears the other. Decimal places counts digits after the point, which is what money wants. Significant figures counts the digits that carry meaning, ignoring leading zeros, and holds its meaning at any scale: Three significant figures shows `0.0124` and `1,240`, where three decimal places would show `0.012` and `1,240.000`. Reach for it when your numbers span very different sizes, as measurements usually do.\n\nIn a base, a whole column can carry the same format. Mark the column as a Number (its menu, Show as, Number), then open the menu again and choose Number format to set decimals or significant figures, a prefix and a suffix. Every cell in the column reads in that format, and so does its Calculate total.\n\nBig numbers group their thousands on their own, so a total reads `840,000` with no setup. The format is display only, so the pill still computes at full precision and the value in your text stays plain; the formatting comes back the next time the pill renders. To hide the formula and show just the value, check Show value only in the same dialog.\n\nFor running times and logbooks, write a duration as hours and minutes in a property, like `{prop t: 1:15}`. It counts as 1.25 hours, so totals, averages, checks and `convert(t, hr, min)` all work on it, and `1:15:30` adds seconds. A total over a column written that way shows as `2:05` on its own. To show any number of hours that way, check Show as hours and minutes (h:mm) in the format; uncheck it to see decimal hours. A time written inside a formula is not read, because `:` there belongs to the `?` choice, so keep durations in properties.",
    related:['math','units'],
    examples:[
      { syn:'Decimal places: 2, Prefix: $', desc:'money reads $1,200.00' },
      { syn:'Suffix: kg',                   desc:'a measurement reads 12kg, or 12 kg with a leading space' },
      { syn:'Suffix: %',                    desc:'a rate reads 8%' },
      { syn:'Significant figures: 3',       desc:'holds across scales: 0.0124 and 1,240' },
      { syn:'Show as hours and minutes (h:mm)', desc:'2.0833 hours reads 2:05', ctl:'Show as hours and minutes (h:mm)' },
    ] },
  { id:'units', cat:'compute', covers:['convert','units'],
    title:'Units & conversion',
    body:"Convert units right in a pill, km to miles or pounds to kilograms. Write `{= convert(10, km, mi)}` and the result renders live, or use `@convert` to fill in the amount and units in a small form. Built-in units need no setup: length (m, km, cm, mm, mi, yd, ft, in), mass (kg, g, mg, lb, oz, stone), volume (l, ml, gal, qt, pt, cup) and time (s, min, hr, day, week).\n\nNeed your own units? Type `/units` (or File → Custom units) and define them one per line with the base first, like `cp` then `gp = 100 cp`, then convert with them: `{= convert(2, gp, cp)}` is 200. Converting between mismatched dimensions (km to kg) shows #ERR rather than a wrong number.\n\nA conversion on its own rounds to four significant figures so it reads at a glance: 180 miles is 289.7 km, not 289.68192. Significant figures rather than decimal places, so a small answer still reads properly (1 inch is 0.02540 m, where two decimals would have shown 0.03). A whole number stays whole. Set the precision yourself with the number format on the pill, and note that a conversion composed into a bigger calculation keeps its full precision: the rounding is what you see, never what is calculated with.\n\nTemperature is different: it needs an offset, not a ratio, so it is not a `convert()` unit. Use the `c2f()` and `f2c()` functions instead, like `{= c2f(100)}`.",
    related:['math','math-fns','custom-units'],
    examples:[
      { syn:'{= convert(10, km, mi)}', desc:'10 kilometers in miles (6.214)' },
      { syn:'@convert',                desc:'fill in amount and units in a form' },
      { syn:'/units',                  desc:'define your own units (cp, then gp = 100 cp)' },
      { syn:'{= c2f(100)}',            desc:'temperature: Celsius to Fahrenheit' },
    ] },
  { id:'math-fns', cat:'compute',
    title:'Math functions',
    body:"Do the things arithmetic alone can't easily express: round a price to a whole number or to the nearest 5, clamp a score to a valid range (never below 0, never above 100), find the smallest, largest or average of a set of values, combine several comparisons into one test with and, or and not, compute a percentage change or run a scientific calculation. Call any function by name; they mix freely with variables, dice and other functions.",
    related:['math','math-dates','rollups'],
    examples:[
      { syn:'{= round(3.7)}',     desc:'round (also floor, ceil, trunc)' },
      { syn:'{= roundto(x, 5)}',  desc:'round to the nearest 5, 25 or 0.5' },
      { syn:'{= abs(-5)}',        desc:'absolute value; sign(x) for the sign' },
      { syn:'{= avg(a, b, c)}',   desc:'mean of several values (min, max too)' },
      { syn:'{= and(a > 0, b > 0)}', desc:'1 when every test holds (or, not)' },
      { syn:'{= clamp(x, 0, 100)}', desc:'keep a value within a range' },
      { syn:'{= gcd(12, 8)}',     desc:'greatest common divisor (lcm too)' },
      { syn:'{= sqrt(16)}',       desc:'square root (cbrt, log, ln, sin…)' },
      { syn:'{= pctof(20, 80)}',  desc:'20 is what percent of 80' },
      { syn:'{= pctchange(50, 75)}', desc:'percent change (here +50%)' },
    ] },
  { id:'math-dates', cat:'compute',
    title:'Dates & units in math',
    body:"Calculate how many days until a deadline, show what date is 30 days from today, find someone's age in years, shift a date by whole months, land on the last day of a month, count the working days to a deadline or convert between units for a recipe or a travel plan. Dates are just numbers in math, so all the usual arithmetic works; wrap the result in `asdate(…)` to display it as a calendar date.\n\nYou do not have to remember the names: the @ Math dialog offers `today`, `asdate`, `daysbetween` and `addmonths` as click chips, beside the reducers. The month and year functions follow a custom calendar when one is set; weeknum and workdaysbetween use the ordinary Mon-Sun week.",
    related:['math','dates','custom-calendars'],
    examples:[
      { syn:'{= today + 30}',      desc:'30 days from today' },
      { syn:'{= asdate(today+30)}',desc:'show that as a calendar date' },
      { syn:'{= daysbetween(start, due)}', desc:'whole days apart' },
      { syn:'{= age(born)}',       desc:'whole years old (birthdays, reigns)' },
      { syn:'{= addmonths(due, 3)}', desc:'shift a date by whole months (day clamped)' },
      { syn:'{= eom(due)}',        desc:'the last day of that month' },
      { syn:'{= workdaysbetween(start, due)}', desc:'Mon-Fri days between (weeknum for the ISO week)' },
      { syn:'{= moonphase(due, 28, 0)}', desc:'a moon phase glyph for a 28-day cycle' },
      { syn:'{= weekday(today)}',  desc:'0=Sun…6=Sat (also year, month, quarter)' },
      { syn:'{= km2mi(10)}',       desc:'km to miles (c2f, kg2lb, l2gal…)' },
    ] },
  { id:'custom-units', cat:'compute', related:['math-dates','math','varbase'],
    title:'Custom units',
    body:"Convert between units in a calculation with `convert(x, from, to)`, and teach the document your own units when the built-ins aren't enough. Many common units are built in already (m, km, mi, ft, in for length; kg, g, lb, oz for mass; l, ml, gal, cup for volume; s, min, hr, day for time), so `{= convert(10, km, mi)}` works with nothing to set up. To add your own, like a currency or a fictional measure, open File → Custom units and declare them one per line: a bare name is a new base unit, and `name = number unit` relates it to a built-in or an earlier line, so `gp = 10 sp` chains from a `cp` base and `league = 3 mi` extends the built-in distances. Conversions only work within one dimension, so converting length to mass is left unresolved rather than guessed.\n\nThe result is an ordinary number, so it composes with the rest of math: `{= convert(weight, kg, lb) * price}`. A composed conversion keeps full precision, while a conversion on its own rounds to four significant figures for display. Temperature stays on the c2f and f2c functions, since that is a shift, not a ratio.",
    examples:[
      { syn:'{= convert(10, km, mi)}', desc:'built-in units need no setup' },
      { syn:'File → Custom units',     desc:'declare units for this document' },
      { syn:'gp = 10 sp',              desc:'relate a unit to an earlier one (a coin chain)' },
      { syn:'league = 3 mi',           desc:'extend a built-in dimension' },
      { syn:'{= convert(2, gp, cp)}',  desc:'convert across your declared chain' },
    ] },
  { id:'variables', cat:'compute', covers:['var','variables'], related:['math','properties','gen-conditions','recipe-crit','varbase','composing-pills'],
    title:'Variables',
    body:"Change one number and have it update everywhere it's used. Set a tax rate, a day rate, a budget cap or a project score as a named variable, then use `{name}` in any calculation or generator. Update the variable and everything that references it recalculates instantly.\n\nA variable can be a fixed number, a formula that depends on other variables, a bit of text, a frozen random pick or an uncertain value. Declare one with the @ Variable dialog, or just type it inline as `{name := value}`: a number or formula on the right makes a number, quoted text like `{company := \"Acme Corp\"}` makes a text value, options split on the bar like `{tone := warm | cool}` make a random pick, and a range like `{cost := 100 to 200}` makes an uncertain value.\n\nAn uncertain variable is one number you do not know yet, not a new guess each time it is mentioned: `{cost}` and `{cost * 2}` draw from the same declaration, so they move together and a model built on one uncertain input stays consistent. Click the declaration to re-sample and every mention follows. See Estimates & ranges for how to write the range.\n\nA point's own numeric properties are variables too: give a point a `STR: 14` property and `{= STR + 2}` on it reads 16, no declaration needed. Properties also inherit down the document, so a pill reads a numeric property set on an ancestor point (a scene under a `STR: 14` character sees STR). The nearest value wins: the point's own property beats an ancestor's, and a nearer ancestor beats a farther one.",
    examples:[
      { syn:'{rate := 0.2}', desc:'a number, by typing' },
      { syn:'{company := "Acme Corp"}', desc:'a text value (quote it)' },
      { syn:'{tone := warm | cool}', desc:'a random pick' },
      { syn:'{cost := 100 to 200}', desc:'an uncertain value; every mention is the same draw' },
      { syn:'{markup := cost * 1.2}', desc:'built from another variable' },
      { syn:'{name}',      desc:'drop the value in' },
      { syn:'{= 2 * area}',desc:'use a number in a calculation' },
      { syn:'STR: 14 then {= STR + 2}', desc:'a property is a variable (inherits from ancestors)' },
      { syn:'{r := 1d20} {r == 20: Critical!}', desc:'capture one roll, then test it' },
      { syn:'Ctrl/Cmd+Shift+V', desc:'the Variables panel: every name and its value right now' },
      { syn:'/variables', desc:'open the same panel by typing' },
    ] },
  { id:'varbase', cat:'compute', related:['variables','math','tables','bases-overview'],
    title:'Variable bases',
    body:"Keep a character sheet, a stat block, a price list or any table of named things in a base, and read every cell as a variable. Open the base's bullet menu and choose Use rows as variables: each row then declares one variable per column, named Row.Column. A base with a Name column holding Orc and an HP column holding 12 gives you `{Orc.HP}` in text and `{= Orc.HP + 5}` in math, updating live as you edit the cells.\n\nCells follow one simple rule. A cell starting with `=` computes, and it can reference other variables, including other cells (`= Orc.AC - 1` in Goblin's row tracks Orc's). A plain number is a number. Anything else is text, kept exactly as written.\n\nFor a rolled, re-rollable value, make the cell a pill: type `{2d6}` in it and the pill's frozen roll becomes the variable; click the pill to re-roll and every reference updates. The first column works too: `{Orc.Name}` is the display name as typed, so `{Orc.Name.s}` says Orcs.\n\nGive the base a name in the dialog to file every row under it, like `{Monsters.Orc.HP}`, which keeps two bases with an Orc row apart. A named base can also total a column: `{= sum(Monsters.HP)}` adds the HP cell of every row (avg, count, min and max work too). The dialog previews every name the base will declare and warns about anything it has to skip. A `$` badge on the base shows the feature is on; click it to change the name, or use the bullet menu to turn it off. In the Variables panel, a base's names collapse under one header so your own variables stay in front.",
    examples:[
      { syn:'{Orc.HP}',            desc:'read a cell anywhere' },
      { syn:'{= Orc.HP + 5}',      desc:'use it in a calculation' },
      { syn:'= Orc.AC - 1',        desc:'a cell that tracks another cell' },
      { syn:'{2d6} in a cell',     desc:'a frozen roll; click the pill to re-roll' },
      { syn:'{Orc.Name.s}',        desc:'the display name, pluralized' },
      { syn:'{Monsters.Orc.HP}',   desc:'a named base files rows under it' },
      { syn:'{= sum(Monsters.HP)}',desc:'total a named base\'s column' },
    ] },
  { id:'estimates', cat:'compute', covers:['est'],
    title:'Estimates & ranges',
    body:"Plan honestly when you do not have exact numbers. Instead of pretending a task takes exactly three days, say it takes `{2 to 5}`. The pill shows the average and a small spread chart, so you read the realistic range at a glance rather than a false-precise single number.\n\nWrite the uncertainty a few ways: `lo to hi` is a 90% range (nine times in ten the real value lands between them), `normal(mean, spread)` is a bell curve and `uniform(lo, hi)` treats every value in the range as equally likely. Combine them with `+`, `-`, `*` and `/`, and the math is done right: three phases of `2 to 5 days` each roll up to the true combined spread, wider than the midpoints added but far narrower than the worst cases stacked, because they rarely all run long at once.\n\nGive an uncertain number a name and every mention of it means the SAME number. Declare `{cost := 100 to 200}`, then `{cost}` and `{cost * 2}` are one draw and its double, not two unrelated guesses, so a model built on one uncertain input moves as a piece. Click the declaration to re-sample and every mention follows. Declare the name again further down and that is a separate number from there on, since values resolve top to bottom.\n\nAny bound can be a declared variable too: declare `cost_low` and `cost_high` and write `{cost_low to cost_high}`, or scale an uncertain unit cost by a count with `{units * (5 to 10)}`. A variable that holds text fails visibly, the same as in a calculation.\n\nOnce a range has a name, you can ask it real questions, anywhere in the document. `{= percentile(cost, 90)}` is the number to budget if you want to be safe nine times in ten, and `{= chanceover(cost, 500)}` is the percentage chance it lands over 500 (`chanceunder` is its twin). Those are ordinary numbers, so they add and multiply like any other: `{= percentile(cost, 90) * 1.1}` works. The threshold can be another variable, so `{= chanceover(cost, budget)}` reads as the question it is.\n\nThe result is a genuine simulation, not a formula, so it is separate from the plain `{= …}` calculator: an estimate cannot go inside a math pill, or the reverse, and neither can a variable that holds one. To scale one, leave the `=` off and keep it an estimate: `{cost * 2}` works where `{= cost * 2}` does not. Asking for a percentile is not an exception to that: a percentile IS a single number, which is why it is allowed through. Click the pill to re-sample it, the way you re-roll dice. A parent can roll up its children's estimated properties with `sum` or `avg`, so a project's total time is the honest combination of its parts.",
    related:['math','rollups','variables','odds'],
    examples:[
      { syn:'{5 to 10}',      desc:'a 90% range, most likely 5 to 10' },
      { syn:'{normal(8, 2)}', desc:'a bell curve around 8' },
      { syn:'{uniform(1, 6)}',desc:'any value 1 to 6, equally likely' },
      { syn:'{cost := 100 to 200}', desc:'name an uncertain number' },
      { syn:'{cost} and {cost * 2}', desc:'every mention is the same draw' },
      { syn:'{= percentile(cost, 90)}', desc:'the number to budget to be safe nine times in ten' },
      { syn:'{= chanceover(cost, 500)}', desc:'the percentage chance it lands over 500' },
      { syn:'{= chanceunder(cost, budget)}', desc:'and the odds it comes in under a declared budget' },
      { syn:'{cost_low to cost_high}', desc:'a range driven by declared variables' },
      { syn:'{(5 to 10) + (2 to 4)}', desc:'combine two ranges in one estimate' },
      { syn:'Click the pill', desc:'re-sample it, like re-rolling dice' },
    ] },
  { id:'odds', cat:'compute',
    title:'Odds & simulation',
    body:"Three questions the dice and roll-ups do not answer on their own: the odds of a draw WITHOUT replacement, the odds a random roll clears a bar, and how much a rate from a small sample really tells you. All three are ordinary numbers, so they live in a `{= …}` pill beside your other math and read as a percentage.\n\n`{= hypergeom(pop, successes, draws, atleast)}` is the chance of drawing AT LEAST `atleast` of the good things when you take `draws` from a pile of `pop` of which `successes` are good, and put none back. \"Odds I see at least three of my 12 key cards in an opening seven from a 60-card deck\" is `hypergeom(60, 12, 7, 3)`; \"odds I draw the antidote before three cards are gone\" is the same shape. This is a different calculation from the dice engine, which rolls WITH replacement, so it is the honest answer for anything you deal from a finite pile.\n\n`{= simulate(N, roll, over a bar)}` rolls a dice expression `N` times and reports the percentage that clear the bar: `{= simulate(2000, 2d6+3, >= 10)}` is roughly how often two dice plus three beat a target of 10. It runs the very same dice engine your `{2d6}` pills roll with, so any expression they accept works here, including keep-highest and pools. Reach for it when there is no tidy probability formula: a messy combination of dice, an unusual keep rule, a threshold you would otherwise work out on scratch paper.\n\nAll three return a plain percentage, so round it and add a sign the way you would any odds: `{= round(hypergeom(60, 12, 7, 3))}%`. The simulation is seeded, so the number holds still between edits rather than flickering, and a larger `N` is a steadier estimate up to 20,000 trials, which is where it stops. Ask for a million and you get exactly the answer 20,000 gives, since the pill recomputes on every render and a bigger sample costs time it cannot pay back. Give the threshold as a declared variable and the question reads as a sentence: `{= simulate(2000, 2d6+3, >= ac)}`. The roll itself stays written out, because the simulation re-rolls it thousands of times and needs the dice, not one frozen result.\n\nAnd when a rate comes from a SMALL sample of real results, `{= wilsonlow(wins, games)}` and `{= wilsonhigh(wins, games)}` give the honest 95% range around it, so 12 wins in 20 games reads not as a flat 60% but as \"60% (39 to 78%)\", wide, because 20 games is not many. This is the Wilson interval, which stays sane at the edges (a perfect 20 for 20 reads 84 to 100%, not a flat 100%). Use it to tell a real edge from noise before you trust a win rate.",
    related:['math','estimates','dice'],
    examples:[
      { syn:'{= hypergeom(60, 12, 7, 3)}', desc:'odds of at least 3 of 12 key cards in an opening 7' },
      { syn:'{= round(hypergeom(60, 24, 10, 3))}%', desc:'the land-count question, rounded with a percent sign' },
      { syn:'{= simulate(2000, 2d6+3, >= 10)}', desc:'how often 2d6+3 beats a target of 10' },
      { syn:'{= simulate(5000, 4d6kh3, >= 15)}', desc:'odds a keep-highest stat rolls 15 or more' },
      { syn:'{= simulate(2000, 2d6+3, >= ac)}', desc:'the threshold can be a declared variable' },
      { syn:'{= round(wilsonlow(12, 20))}-{= round(wilsonhigh(12, 20))}%', desc:'the honest range around a 12/20 win rate' },
    ] },
  { id:'rollups', cat:'compute',
    title:'Roll-up totals',
    body:"Automatically total a budget across the tasks under a heading, find the most expensive item in a list, count how many children have a value set or surface the latest deadline in a project. The result updates whenever a child changes, with no manual adding. Name properties on child points, then roll them up on the parent with `sum`, `avg`, `count`, `min` or `max`.\n\nYou do not have to type any of it. On a heading whose rows carry a number, a + Total door totals the column in one click; and in the @ Math dialog, sum, avg, count, min and max are click chips (the `/check` dialog offers sum and count), and so are your own property keys, so a total is built by clicking the reducer and then the key, never spelling either out. In Guided, editing a total a door made opens on a What to add up picker of the properties on the points below, so changing what it adds up is a pick too; the formula itself waits under Edit as a formula. When the rows carry exactly TWO number columns (a quote and an actual, an estimate and an invoice), a + Variance door writes the over-or-under for you: the difference on every row and the total on the heading, so a budget-vs-actual reads its variance without you authoring a single formula.\n\nBy default a roll-up counts the DIRECT children; add a scope to reach deeper: sum(cost, subtree) totals every descendant, and sum(cost, 2) reaches two levels down. Widen it all the way with sum(cost, document), which totals the property across the WHOLE document from any point, the same widener word a search reducer takes. min and max take these scopes too: max(cost, subtree) is the priciest point anywhere below, and min(cost, document) the cheapest in the document. The one exception is the NUMBER form: min(cost, 2) is the smaller of cost and 2, the everyday two-value min, not a depth. Use min(cost, subtree) when you mean depth. If you write min(cost, 2) meaning depth, the pill says so rather than leaving you to guess.\n\nYou can also roll up the prose itself: words(subtree) counts a point's own words and every word beneath it, a live word count for a writing target, and reading time is just words(subtree) / 200. Per-point notes stay out of the count unless you ask: words(subtree, notes) includes them.\n\nQuote the first argument and give a property as the second, and the SAME reducers total that property over a live SEARCH instead of by child position: sum(\"#task\", cost) totals the cost of everything tagged #task below this point, at any depth, and avg(\"#risk\", severity) averages a tag's severity. The query takes all the usual search operators, so the search is the filter and the property is what you add up. A bare name stays the child-position roll-up, so the two never collide; an empty match reduces to zero, like count(\"query\").\n\nA search reducer looks below the point it sits on by default. Widen it with a third word: sum(\"#task\", cost, document) totals across the WHOLE document, and count(\"is:todo\", folder) reaches every document in the folder. Every reducer takes the widener, so max(\"#task\", cost, folder) is the priciest tagged point across the whole folder. If a search reducer sits on a point that has nothing below it, the pill says so, reading \"0 here · N in document\" when the same search matches elsewhere and \"0 in scope\" when it does not, instead of a silent zero that looks broken.\n\nTo see exactly what a total is made of, hover the pill and click the magnifier beside the pencil (or open the pill's actions by right-clicking it, or by focusing it and pressing the menu key, then choose Explain this number). It lists every row that went into the sum with its value, and, importantly, every row that was left OUT because it carries no number for that property, so a point you forgot to price never hides inside a total that looks complete.",
    related:['math','properties','check'],
    examples:[
      { syn:'{= sum(cost)}',  desc:'total the cost of the direct children' },
      { syn:'{= sum(cost, subtree)}', desc:'total the cost of every descendant, all the way down' },
      { syn:'{= sum(cost, 2)}', desc:'reach two levels down (children + grandchildren)' },
      { syn:'{= sum(cost, document)}', desc:'total the property across the whole document, from any point' },
      { syn:'{= avg(score)}', desc:'average the scores' },
      { syn:'{= count(cost)}',desc:'how many children have a cost' },
      { syn:'{= sum("#task", cost)}', desc:'total a property over everything matching a search' },
      { syn:'{= count("is:todo", document)}', desc:'count across the whole document, from any point' },
      { syn:'{= sum("has:cost", cost, folder)}', desc:'total across every document in the folder' },
      { syn:'{= max("due:overdue", cost)}', desc:'the priciest overdue point below' },
      { syn:'{= max(cost, subtree)}', desc:'the priciest point anywhere below, not just the direct children' },
      { syn:'{= min(cost, document)}', desc:'the cheapest in the whole document, from any point' },
      { syn:'{= max("#task", cost, folder)}', desc:'the priciest tagged point across every document in the folder' },
      { syn:'{= asdate(max(due))}', desc:'the latest due date below' },
      { syn:'{= words(subtree)}', desc:'count the words in this point and everything beneath it' },
      { syn:'{= words(subtree, notes)}', desc:'include per-point notes in the count' },
    ] },
  { id:'check', cat:'compute', covers:['check'], related:['rollups','properties','recipe-budget'],
    title:'Checks & rules',
    body:"Automatically flag when a constraint breaks: a task over its time budget, a list that doesn't have enough points, a total that exceeds a cap. That is validation you write yourself. The badge on the point turns red the moment numbers go out of range, and `is:failing` in search finds every violation at once. Type `/check:sum(cost) <= budget` to set it inline, or `/check` on its own for the dialog.\n\nNo need to recall the syntax: on a section heading whose rows carry a number (a budget, a set of costs), a + Check door appears beside + Total. It opens the dialog with the hard part already written, `sum(KEY) <=`, so you fill in only the limit and the heading flags itself when the column crosses it.\n\nWrite the condition with a comparison like `<=` or `>=`; combine several into one check with `and(…)` or `or(…)`. `count(\"query\")` counts the matching points below this one, so a check can test STRUCTURE: `count(\"-has:hp\") == 0` means every point below carries an `hp` property; sum, avg, min and max take the same quoted-search form with a property, so `sum(\"#task\", cost) <= budget` caps a live query's total. A check reads numeric properties as named values, from the point itself or any ancestor (nearest wins), so `budget` above can live on a parent point as `budget: 12` and every check below sees it.\n\nA check points at your PROSE, not just numbers. `count(\"#claim -has:footnote\") == 0` asserts every point tagged `#claim` carries a footnote, so a claim with no source fails; `words(subtree) >= 500` sets a section's minimum length. When a failing check names a search, its red badge shows a magnifying glass: click it (or focus it and press Enter) to run that query and jump straight to the points it flags. A check scoped to this point's subtree zooms in first; a check widened with `, document` searches the whole document.",
    examples:[
      { syn:'/check:sum(cost) <= budget', desc:'set it inline, stay within budget' },
      { syn:'hours <= 8',          desc:"a point's own limit" },
      { syn:'count(score) >= 3',   desc:'at least three scored children' },
      { syn:'and(hours <= 8, cost <= cap)', desc:'two tests in one check' },
      { syn:'count("-has:hp") == 0', desc:'structure: every point below needs an hp' },
      { syn:'count("#claim -has:footnote") == 0', desc:'prose: every claim carries a source' },
      { syn:'words(subtree) >= 500', desc:"a section's minimum length" },
      { syn:'is:failing',          desc:'find everything that fails' },
    ] },
  { id:'datapacks', cat:'compute',
    title:'Reusable packs',
    body:"Bundle the pieces of a whole game system, setting or adventure into one file you can share: grammar rules, variables and captured pieces of your document like a character sheet, an oracle or a thread deck. A pack is pure data, stored with the document, and never runs code; it is a plugin only in the sense of shared content, adding the same rules, variables and pills the engine already understands.\n\nTo ship a working piece of a system, you capture it rather than typing it as a rule. Build a character sheet, a stat block or a shuffle deck as ordinary points, then choose Add to a pack from the point's bullet menu. The whole subtree, with its pills intact, becomes a template in the pack; a deck you add this way keeps drawing without repeats when someone stamps it. A deck typed into a pack's rules instead just draws at random, because a rule has no memory, so capture decks as templates.\n\nOpen File then Reusable packs to manage them. Type grammar rules (one per line, `name: choices`) and variables, and every rule and variable becomes callable across the whole document, exactly as if you had declared it in a pill. The pack's captured templates are listed there too, ready to stamp from the `/template` picker. A pack variable is either a formula (`name = expression`, like `tax = 0.2`, which recomputes live) or a random pick (`name: choices`, like `strength: 3d6`, rolled once when you save and then fixed, so a pack can ship a rolled stat block).\n\nExport a pack to a file to share it, and import one back; a shared pick keeps the value it was rolled to, so everyone sees the same one, and a captured deck arrives mid-shuffle exactly as you left it. A document rule or variable of the same name always wins over a pack, so a pack sets defaults you can override locally. Toggle a pack off to remove its contents without deleting it. Start a rules line with `#` for a section header comment (skipped), and if you leave the colon off a rule the editor skips just that line and tells you how many it skipped.",
    related:['grammar','variables','templates'],
    examples:[
      { syn:'Menu → Add to a pack',       desc:'capture a subtree (sheet, oracle, deck) into a pack' },
      { syn:'File → Reusable packs',      desc:'create, enable, edit, import or export packs' },
      { syn:'npc: knight | rogue | mage', desc:'a pack grammar rule, callable as {npc} anywhere' },
      { syn:'tax = 0.2',              desc:'a pack formula variable, usable in any {= …}' },
      { syn:'strength: 3d6',          desc:'a random pick variable, rolled once on save then fixed' },
      { syn:'toggle off',             desc:'disable a pack without deleting it' },
    ] },
  { id:'composing-pills', cat:'compute',
    title:'Composing pills',
    body:"Pills are not meant to be used one at a time. The whole engine is designed so one pill can feed another: a variable holds a die roll, a condition reads that variable, a math pill reads the same one. Pills work together in three basic patterns.\n\nPut pills side by side in the same line to make a combined readout. Type `Spent {= sum(cost)} of {= budget}` and the point reads \"Spent 320 of 500\", a live budget statement with two pills and a few words of text between them. The range of a property across children is just two math pills and a dash: `{= min(cost)}–{= max(cost)}`. A progress bar toward a word-count goal is `{= words(subtree)} / 5,000` with a meter underneath.\n\nCapture a value in a variable, then read that variable from other pills. Declare `{r := 1d20}`, and every other pill that reads `r` sees the same rolled number: `{= r + mod}` adds a modifier, and `{r == 20: Critical!}` branches on it. The variable freezes the random result so the condition and the math agree.\n\nProperties inherit down the tree, so a child point reads its ancestor's numbers. Put `budget: 500` on a heading, and a child underneath writes `{= sum(cost)}` and a check `sum(cost) <= budget`, and the child reads the parent's number without declaring anything itself. The nearest value wins: a point's own property beats an ancestor's, and a nearer ancestor beats a farther one.\n\nEstimates and math are separate engines and cannot mix inside one pill (`{= (5 to 10) * 2}` fails). Compose them side by side instead: `{5 to 10} × 2 ≈ {= avg_cost * 2}`. The Put it together recipes at the end of this guide show every pattern at work in a finished document you can copy.",
    related:['variables','math','rollups','estimates','meter','gen-conditions','check','recipe-crit','recipe-npc','recipe-budget','recipe-dashboard','recipe-stocker'],
    examples:[
      { syn:'{= sum(cost)} of {= budget}', desc:'side by side: a live budget statement' },
      { syn:'{r := 1d20} {= r + mod}', desc:'through a variable: capture once, read many times' },
      { syn:'budget: 500', desc:'through the tree: ancestor holds it, children read it' },
    ] },

  // ── Links & knowledge (guide) ─────────────────────────────────────────────
  { id:'point-links', cat:'links',
    title:'Linking points',
    body:"Build a personal wiki where ideas refer to each other, create a table of contents that jumps to sections or connect a task to the point that holds its context. Type `[[` and pick the point to link to, then click the link to go straight there.\n\nA link tracks the point it points at, so it never goes stale. The picker makes a title reference (`[[#id]]`): it shows that point's current title, so renaming the point updates every link to it at once. If the point you want does not exist yet, the picker offers a + New point row: choosing it creates a stub titled with what you typed and links to it in one step, so you can declare something by linking to it. Give it a label (`[[#id|my wording]]`) when you want your own phrasing instead.\n\nTo embed rather than refer, add an empty pipe (`[[#id|]]`): the linked point's rendered content appears right there inline, a live mirror of the other point, so a summary can pull in a definition or a stat block without copying it. You do not have to type the pipe: in the `[[` picker, press Shift+Enter (or Shift+click a result) to embed instead of reference.\n\nA mirror on its own line goes further: it embeds the point AND everything under it, indented like the source, so an overview can compose whole sections of other points without copying them. Collapse a point in the source and the mirror hides its children too, which is how you control how much a mirror shows. Long subtrees cap at 40 rows with a note to open the source; a mirror inside a sentence stays a single line so prose never breaks.\n\nLinks are two-way for free: the point you link to lists everything that links to it, covered under backlinks. That turns a pile of points into a connected web you can navigate from either end.",
    related:['backlinks','cross-doc-links','aliases'],
    examples:[
      { syn:'[[',                   desc:'open the link picker' },
      { syn:'[[#id]]',              desc:"show the target's live title" },
      { syn:'[[#id|label]]',        desc:'link with your own wording' },
      { syn:'[[#id|]]',             desc:'embed the target inline (a live mirror)' },
      { syn:'Menu → Copy link',     desc:'grab a link to paste elsewhere' },
    ] },
  { id:'backlinks', cat:'links',
    title:'Backlinks',
    body:"See the full web of what connects to an idea: not just what you linked from this point, but everything across your documents that links to it. Useful in a personal wiki or research documents when you want to know what else depends on or references this concept.\n\nZoom into a point and its Linked from list sits under its children, at the foot of the page, once something links to the point or names it without a link. On the plain outline the same list rises from the bottom of the screen instead, following whichever point you are working in, and only when something links to it.\n\nEach row shows a line of context from the source under its title, so you can see what it says about this point without visiting. Both lists also surface mentions of the title that aren't linked yet, so you can connect them with one click. In a connected folder they list unlinked mentions in your other documents too, so you can spot where a topic is talked about but not yet linked; click one to open that document.\n\nFrom the keyboard, press F6 to step from the point into the list, then Enter on a row to open it. Tab means indent everywhere in the outline, so F6 is the key that crosses into a panel: it walks the open panels in turn (Footnotes, Linked from, Variables) and one more press takes you back to the point, with the caret where you left it. Escape from the list does the same. It works the same way on the zoomed page, where the list sits under the children.",
    related:['point-links','link-graph','cross-doc-links','aliases'],
    examples:[
      { syn:'Linked from', ctl:'Linked from',          desc:'points that link here (this document + the folder)' },
      { syn:'zoom into a point',    desc:'its Linked from list sits under its children, always' },
      { syn:'F6',                   desc:'step from the point into the list; F6 again goes back' },
      { syn:'Unlinked references',  desc:'mentions; click Link to connect them' },
      { syn:'…in other documents',  desc:'mentions in your other folder documents; click to open' },
    ] },

  { id:'link-graph', cat:'links',
    title:'Link graph',
    body:"See your whole document as a web instead of a list, so you can find something by looking rather than by searching for its exact name. Every point that links to another shows up as a dot, joined by a line to what it connects to, with the most-linked points drawn larger so the hubs stand out. This is the recognition half of a long project or a big set of notes: the source everything cites, the person who keeps recurring, the one everything else points back to, spotted at a glance.\n\nOpen it from the graph button in the toolbar (the linked-dots icon). Click any dot to jump to that point; a point that links to a deleted target shows as a red dot so a dangling reference is visible. Points with no links do not appear, so the graph stays a web, not a scatter.\n\nWith a connected folder of two or more documents, a Folder view joins the panel: each document becomes one dot, joined to the documents it links to, with a thicker line where more links run between them. Your current document wears a ring, and clicking a document opens it. It is the map of your folder, one level up from the map of a document.\n\nA third view, Nearby, answers a smaller question: what is close to the point I am on? It draws that point, ringed, plus everything within two steps of it, following links in both directions and across your other documents. It is the local map rather than the whole web, and it is what you want while you are reading one point rather than surveying the document. Open the graph with the cursor in a point and the Nearby chip appears; a very busy point is capped, and the count line says how many of how many you are seeing.",
    related:['point-links','backlinks','broken-links'],
    examples:[
      { syn:'Toolbar graph button', ctl:'Link graph', desc:'open the link graph (the linked-dots icon)' },
      { syn:'Click a dot',          desc:'jump to that point in the document' },
      { syn:'A larger dot',         desc:'a hub: a point many others link to' },
      { syn:'A red dot',            desc:'a link whose target point was deleted' },
      { syn:'Folder',               desc:'documents as dots; click one to open it' },
      { syn:'Nearby', ctl:'Show what links to the point you are on',               desc:'the point you are on, plus two steps in every direction' },
    ] },
  { id:'cross-doc-links', cat:'links',
    title:'Links across documents',
    body:"Weave a network out of separate files: link a project to a person's page, connect a meeting to an action item in another document or build a topic index that points across your whole folder. This works once you have a connected folder, a folder of documents Pointliner reads together (see Working with a folder of documents).\n\nWith a folder connected, the `[[` picker searches every document, not just the one you are in, so linking to a point in another file is the same move as linking inside this one. Pick it and Pointliner writes a cross-document link that carries which file it lives in, and clicking it opens that document at that point. If the point you want does not exist yet, choose New document from the picker to create it and link to it in one step.\n\nCross-document links are two-way like ordinary ones: a point lists the links that reach it from other documents too, so a person's page shows every project, meeting and note that mentions it, gathered from across the folder.\n\nMirrors work across documents too: an empty pipe (`[[docId#id|]]`) embeds the other document's point right here, the same live-mirror move as inside one document; on its own line it brings that point's whole subtree along, so an index point can compose sections from several files. The copy shows that point as it was last saved in its file; hover the mirror to see which document it comes from, and click it to open the source.",
    related:['point-links','workspace-documents','backlinks'],
    examples:[
      { syn:'[[',                   desc:'search every document in the folder' },
      { syn:'+ New document', ctl:'New document in the folder',       desc:'make a document and link to it at once' },
      { syn:'[[docId#id|label]]',   desc:'the written form of a cross-doc link' },
      { syn:'[[docId#id|]]',        desc:'embed a point from another document (as saved)' },
    ] },
  { id:'broken-links', cat:'links',
    title:'Find broken links',
    body:"When you delete or rename the point a link pointed at, the link goes stale and shows with a dotted underline. To round them all up, open the File menu and choose Broken links. It lists every link whose target point or document is gone, in this document and, when a folder is connected, across the whole folder. Click one to jump to the point that holds the broken link so you can fix or remove it.",
    related:['point-links','link-graph'],
    examples:[
      { syn:'File → Broken links',  desc:'list every dangling link, click to jump to its source' },
    ] },

  // ── Files & workspace (guide) ─────────────────────────────────────────────
  { id:'saving', cat:'files',
    title:'Saving your work',
    body:"You don't need to think about saving: the app stores everything in your browser automatically as you type. To keep a file on disk that you own and can back up, press Ctrl/Cmd+S. Connect a folder (Chromium only) and the file updates on disk every time you make a change, with no manual step. Sync is whatever you already use: the file is yours, so keeping it in Dropbox, iCloud or a git repository carries it between machines with no account or server.\n\nIf auto-save has overwritten something you wanted back, open the File menu and choose Restore earlier version to roll back to the last auto-saved snapshot. Earlier versions are kept for you automatically as you work, so the row is there before you ever need it. And when you use Pointliner at its web address, an Install Pointliner row appears in the File menu once your browser offers it: installed, the app opens in its own window and keeps working offline.\n\nOne document is one file, which is what makes it yours and portable, but it is not meant to hold everything forever. A single document that grows to many years of history in one file gets heavy, and one file is one thing to search rather than a tree you can grep across. When a document starts to feel large, that is the moment to split it: connect a folder and keep several documents in it, each its own file, searchable and linkable together, instead of one document that only grows.",
    related:['export','workspace-documents','import'],
    examples:[
      { syn:'Ctrl/Cmd+S',           desc:"save to your file (or download a copy if your browser can't write to disk)" },
      { syn:'Ctrl/Cmd+O',           desc:'open a saved file' },
      { syn:'File → Connect a folder…', desc:'auto-save into a folder (Chromium only)' },
      { syn:'File → Restore earlier version', desc:'roll back to the last auto-saved snapshot' },
      { syn:'File → Install Pointliner', desc:'install the web app (shown when your browser offers it)' },
    ] },
  { id:'workspace-documents', cat:'files',
    title:'Working with a folder of documents',
    body:"Keep all your documents in one folder on your computer and move between them the way you would tabs: a project document, a daily log, a person page, each its own file but searchable and linkable together. Connect a folder once (Chrome, Edge or a similar browser only) and every document saves to disk as you type and reopens right where you left it after a reload.\n\nOpen File then Switch document to see all the documents in the folder, jump to one, add a fresh + New document (it asks you to name it) or delete an old one. Rename a document any time by clicking its name at the top left and typing a new one. Each document also remembers where you were: switch away and come back and it restores your zoom and scroll position.\n\nThe documents you open also line up as a tab strip under the toolbar, so switching back is one click. The ✕ on a tab closes it (the file stays in the folder), the + at the end opens another and your open tabs come back after a reload. From the keyboard, `Ctrl/Cmd+Shift+]` and `[` cycle through the tabs and Alt+1 to 9 jumps straight to one. The strip is a single Tab stop however many documents are open: Tab into it, then use the arrows to move along, Home and End for the ends, Enter to open the one you are on and Delete to close it.\n\nFile then Disconnect folder steps back out to single-file mode, and on other browsers the menu shows a copy-link invite to reopen in a Chromium browser instead.",
    related:['saving','cross-doc-links','workspace-search'],
    examples:[
      { syn:'File → Connect a folder…',   desc:'link a folder of documents (Chromium only)' },
      { syn:'File → Switch document…',  desc:'list, open, create or delete documents' },
      { syn:'+ New document', ctl:'New document in the folder',           desc:'start a fresh document, named as you like' },
      { syn:'Click the file name',      desc:'rename the current document' },
      { syn:'Ctrl/Cmd+Shift+] / [',     desc:'next or previous document tab (Alt+1 to 9 jumps)' },
      { syn:'← / →, Home, End',       desc:'move along the tab strip (one Tab stop for the whole strip)' },
      { syn:'Delete',                 desc:'close the tab you are on (the file stays in the folder)' },
      { syn:'File → Disconnect folder', desc:'return to a single file' },
    ] },
  { id:'appearance-controls', cat:'files',
    title:'Appearance & display',
    body:"Tune how the document looks and what it shows. Switch to dark mode for night work, pick an accent color, widen the editing column for a big screen or tuck completed tasks out of the way. The theme, color and width controls live in the File menu under Settings; theme cycles system, light then dark each click. Done points is the checkmark button in the toolbar: finished to-dos and DONE points stay in the document, struck through, until you turn the button off to hide them; turn it back on and they reappear.\n\nWhen the window is too narrow for every toolbar button, the last ones move behind the ⋯ button, listed by name. File, then Settings, is where you choose which buttons show and in what order.\n\nHow much guidance the app shows is adjustable too. The File menu's Guidance card offers three levels: Guided shows point hints, pill tooltips and the search cheatsheet; Standard turns those teaching aids off but keeps the menus and edit pencils; Lean also trims the / and @ menus to just what you type, and the toolbar slides away until you hover the top. `Ctrl/Cmd+Shift+.` steps quieter and `Ctrl/Cmd+Shift+,` brings the guidance back.",
    related:['appearance','verbosity'],
    examples:[
      { syn:'File → Theme',      desc:'cycle system, light then dark' },
      { syn:'File → Color',      desc:'pick an accent color' },
      { syn:'File → Width', desc:'widen or narrow the editing column' },
      { syn:'Done points', ctl:'Done points',  desc:'toolbar button: show or hide completed points (shown by default)' },
      { syn:'File → Settings → Guidance',  desc:'pick Guided, Standard or Lean (how much the app teaches)' },
    ] },
  { id:'verbosity', cat:'files',
    title:'Guidance levels',
    body:"Pointliner has three guidance levels, so the app can be as helpful as you want at any point. Change the level any time from the Guidance card in the File menu under Settings, or press `Ctrl/Cmd+Shift+.` to cycle through them, `Ctrl/Cmd+Shift+,` to step back. Everything still works the same way at every level with no feature ever locked behind a mode.\n\nGuided shows every description, hint and tooltip (the default for learning). Standard keeps the menus and shortcuts but hides the teaching text. A list's + Add buttons wait until you are on its row. Lean strips everything to the essentials for a keyboard-first bare canvas: the toolbar slides away until you hover the top or focus the search box, the + New point row disappears and the 1·2·3·All level control hides. A small chip in the File menu header shows your current level and lets you click to cycle.",
    related:['appearance-controls'],
    examples:[
      { syn:'Ctrl/Cmd+Shift+.',   desc:'cycle through Guided, Standard and Lean' },
      { syn:'File → Settings → Guidance', desc:'pick a level with a description of what changes' },
    ] },
  { id:'appearance', cat:'files',
    title:'Tag colors & property icons',
    body:"Make your document easier to scan at a glance. Open File then Tag & property styling to give a tag its own color and a property key a small icon. Type a tag name and click a color swatch: every #tag with that name shows in that color, and nested tags inherit it (a color on #thread also colors #thread/idea).\n\nType a property key and pick an icon: that property's chip shows the icon before its name (a dollar sign on cost, a calendar on due). Both are purely visual, stored with the document and change nothing about the text or how search works. The colors are a curated on-brand set that stays legible in light and dark mode; the icons are drawn from the built-in set.",
    related:['appearance-controls','hashtags'],
    examples:[
      { syn:'File → Tag & property styling', desc:'color tags and icon properties' },
      { syn:'#urgent → red',       desc:'a tag color (nested tags inherit it)' },
      { syn:'cost → $ icon',       desc:'a property icon before the key' },
    ] },
  { id:'export', cat:'files',
    title:'Exporting & sharing',
    body:"To back up or move your document, use File → Save (or the storage warning's Save to file): it writes an OPML file (the app's own file format) that File → Open reads straight back in, pills and all, with nothing lost. That is the format to archive and restore.\n\nThe Export a copy options are one-way and for sharing, and they differ in what they keep. Markdown freezes the pills to their shown text and keeps your links, writing each one as a real Markdown link so the connections survive in a blog post or a README. A code block is the deliberate exception: it exports as a real fenced block, keeping its line breaks, its language and its text exactly as you wrote it, pills included as the source you typed rather than the value they happen to show. A code block is literal text and a reader is meant to be able to copy it, so paste that Markdown back in and it comes in as a code block again. Plain text has no way to write a link, so links become the words they point at, and the message after the export tells you how many.\n\nShareable page is a read-only web page: a clean, static page anyone opens in any browser with no app, where every pill shows the value it had when you saved (a total is its number, a roll its result, an estimate its range, a check its ✓ or ✗). This is the one to hand to a client, a stakeholder or anyone who just needs to READ your work, dice and formulas rendered as plain results rather than live controls. Web page (HTML) is the opposite choice: it packs the whole app and your document into one file that anyone can double-click to open offline in any browser with the dice, calculations and links still live (it reopens as the running app, not a static page). Send the Shareable page when someone should read it, the Web page when they should use it. All in the File menu.\n\nWhen a point holds a list of same-shaped rows with properties (a budget, an inventory, a set of costs), its menu also offers Export table to CSV: a spreadsheet file an accountant or Excel opens, one row per point and a column per property, values frozen. It is the exact reverse of pasting a spreadsheet in, so a table can round-trip out and back.\n\nTo keep scaffolding out of a shared copy (variable declarations, planning notes, anything that is not the prose), open a point's menu and choose Exclude from export: every one of the Export a copy formats skips that point and everything under it, Markdown, plain text, Shareable page and Web page alike. Your OPML save is the one thing that keeps it, which is the point: the save is your backup, the exports are what you hand to someone else. An excluded point shows a faint ring on its bullet so you can see what will be left out.\n\nOne thing to watch when you exclude a variable declaration. The Markdown and plain-text exports freeze pills to the values they are showing, so a frozen number survives. The Web page export stays live and recomputes on the other person's machine, so a point that reads a variable declared inside an excluded section has nothing to read there. The app tells you when that happens: the message after the export names the variables the copy lost, so you can move the declaration somewhere kept or leave it out on purpose.",
    related:['saving','workspace-documents','import'],
    examples:[
      { syn:'File → Save', desc:'an OPML file you can Open again later (the archive format)' },
      { syn:'File → Export a copy → Markdown', desc:'a one-way plain text snapshot for sharing' },
      { syn:'Menu → Exclude from export', desc:'leave a point (and its subtree) out of the prose export' },
      { syn:'File → Export a copy → Shareable page', desc:'a read-only web page anyone reads in a browser; pills show their values' },
      { syn:'File → Export a copy → Web page (HTML)', desc:'a shareable file that reopens as the live app' },
    ] },

  // Chrome-only door (#518) (a File-menu button, no / or @ command), so this entry stays covers-less,
  // like the tag-browser entry. It is tracked by the chrome-feature drift guard in tests/test.mjs.
  { id:'import', cat:'files',
    title:'Importing points from a shared file',
    body:"When someone shares a Pointliner document with you, or you want to pull a piece of one document into another, use File → Import points. It adds the points to the end of your current document and leaves everything you already have untouched. This is the difference from File → Open, which replaces the whole document: Import only ever adds. Everything comes in live, so dice, calculations, oracles, decks and links keep working exactly as they did.\n\nIt reads four formats. A Pointliner .opml file comes in exactly as it left. A Markdown (.md) file is turned into points: headings become the outline's shape, bullets and numbered lists nest by their indentation, checkboxes become to-dos, quotes and footnotes carry over, so notes from any Markdown app come in as a real outline you can then bring to life.\n\nA spreadsheet comes in as data: paste rows straight from Excel or Google Sheets, or open a .csv, and each row becomes a point under one heading, with every column after the first attached as a property. Numbers keep being numbers even with a dollar sign or thousands commas, so the moment it lands you can click + Total on the heading to sum a column, with no formula typed. You do not even need this dialog for a spreadsheet: paste rows straight into the outline and they land the same way, as a heading with a property column per column, and a toast tells you it happened so a single Undo backs it out if you wanted plain text.\n\nA BibTeX (.bib) bibliography comes in as your sources: every entry becomes a point titled by the work, and the citation itself is kept as that point's footnote, so a source you cite while writing is the one your bibliography file already holds rather than a copy you retyped. The key your reference manager knows the source by becomes the footnote's own name, so you can cite that source anywhere else just by writing it: type `[^ives2019]` on a claim and it points at the citation your .bib already holds, rather than a second, empty note. It is kept as a property too, so it can still be matched up later, and so is the year, so a reading list sorts by it.\n\nYou do not have to remember the key: the @ menu's Cite footnote row lists every source you have, and the File menu's Footnotes row lists them with how many times each is cited. Names spelled the LaTeX way come out as the characters they spell. This is not a reference manager: it writes no bibliography, has no citation styles and never talks to another program. It reads the file, once.\n\nThe format is detected for you, so you can paste any of the four into the box. Anything Pointliner does not model yet (a page's frontmatter, a bibliography's macros) is kept as plain text and the toast tells you what was simplified, never a silent loss.\n\nYou can also choose several Markdown files at once, which brings in a whole vault of linked notes, say an Obsidian folder, as one document. Each file becomes its own section, and the wiki-links between them are wired up: a `[[Page]]` link becomes a live link to that section, and a `![[Page]]` embed becomes a live mirror of it, so a linked note collection arrives with its connections intact rather than as loose text. A link to a page that was not among the files you chose is left as plain text. This works in any browser and writes nothing to your disk; it is all one document you can save as usual.\n\nWhatever the format, the whole thing lands below your current points and the view jumps to the first one that arrived. If it turns out to be the wrong file, one Undo removes the whole import in a single step. A file with no points in it is refused with a message rather than doing anything silently.",
    related:['saving','export','templates','rollups'],
    examples:[
      { syn:'File → Import points → Choose a file', desc:'add points from an .opml, Markdown, .csv or .bib file, or several Markdown files as one linked document' },
      { syn:'Paste spreadsheet rows',               desc:'rows from Excel or Sheets become points with each number column ready to + Total' },
      { syn:'Paste a spreadsheet into the outline',  desc:'no dialog needed: rows land as a table with property columns right where you paste' },
      { syn:'File → Import points → a .bib file',   desc:'each entry becomes a point, and its citation becomes a footnote' },
      { syn:'File → Import points → paste box',     desc:'paste an .opml file, Markdown, a table you copied or BibTeX entries' },
      { syn:'Ctrl/Cmd+Z',                           desc:'undo removes the whole import in one step' },
    ] },

  // ── Put it together (#597): recipes that combine several features. Each uses only verified syntax
  //    from the entries above; the "See also" chips link back to the pieces. ──────────────────────
  { id:'recipe-crit', cat:'recipes', related:['variables','dice','gen-conditions','math'],
    title:'Capture a roll, then branch on it',
    body:"The move behind every crit, save and skill check: roll once, remember the result, then react to it. Type a variable that captures a die and the same number is there to test and to add to. The capture holds still until you click it, so the whole line stays consistent. Click it to roll again: the calculation follows at once, and the condition grows a small dot until you click it to re-judge. This is composition through a variable: one pill captures a die roll, and a condition and a math pill both read the same captured value.",
    examples:[
      { syn:'{r := 1d20}',          desc:'roll a d20 and remember it as r' },
      { syn:'{r == 20: Critical!}', desc:'react when it is a natural 20' },
      { syn:'{= r + mod} to hit',   desc:'and add your modifier to the same roll' },
    ] },
  { id:'recipe-npc', cat:'recipes', related:['grammar','gen-conditions','variables'],
    title:'A character who stays consistent',
    body:"Roll up a character or NPC once and have every mention agree: the same weapon, the same damage die, all the way down the sentence. Write the choices as a rule, give each choice its own fields, then freeze the pick in a variable so it holds still. Click the pill to meet someone new. This is composition through item details: grammar picks a weapon once, and the variable and its fields both read that same choice.",
    examples:[
      { syn:'weapon: longsword | warhammer | dagger', desc:'a rule of choices (@ Grammar)' },
      { syn:'longsword.dmg: 1d8',                      desc:'give a choice its own field' },
      { syn:'{w := {weapon}}',                         desc:'freeze one pick in a variable (or use @ Variable)' },
      { syn:'She draws her {w} for {w.dmg}.',          desc:'both mentions are the same weapon' },
    ] },
  { id:'recipe-budget', cat:'recipes', related:['properties','rollups','check','search-ops'],
    title:'A budget that totals and checks itself',
    body:"Make a parent point a budget and each line item a child with a cost, and the total keeps itself. Add a check and the point flags the moment you go over, with no watching on your part. One search then finds every over-budget point in the document. This is composition through the tree: properties feed roll-ups, roll-ups feed checks and checks feed search.",
    examples:[
      { syn:'Trip: spent {= sum(cost)} of {= budget}', desc:'totals the children live' },
      { syn:'sum(cost) <= budget',                   desc:'a check on the parent (/check)' },
      { syn:'is:failing',                            desc:'find every point that fails its check' },
    ] },
  { id:'recipe-dashboard', cat:'recipes', related:['query','progress','search-ops'],
    title:'A live status line',
    body:"Turn the top of a project into a line that reads itself. A count pill shows how many points match a search, an embedded query lists them and a progress tally counts the boxes below. Every piece updates on its own as the work moves. This is composition side by side: different pill forms on the same line each pull from a different part of the document.",
    examples:[
      { syn:'{count: #idea}',           desc:'how many points carry a tag (count counts tags, not just numbers)' },
      { syn:'{count: is:todo} open',    desc:'just the number, live' },
      { syn:'[/]',                      desc:'a done tally over the child tasks' },
      { syn:'{query: #idea -is:done}',  desc:'the matching points, listed live' },
    ] },
  { id:'recipe-stocker', cat:'recipes', related:['deck','grammar','gen-rules','dice'],
    title:'Stock a scene from parts',
    body:"Build a generator that assembles a scene from smaller tables: repeat pulls several features at once, each feature is its own rule and a rule can roll dice or reach into another table. Want each thing to come up only once? Swap the repeat for a deck and deal them out.",
    examples:[
      { syn:'This room holds {3x: {feature}}.', desc:'three independent features (repeat)' },
      { syn:'feature: a {monster} | {treasure}', desc:'each feature is its own rule (@ Grammar)' },
      { syn:'monster: rat | goblin | ghoul',     desc:'the tables a rule reaches into are rules too' },
      { syn:'treasure: {2d6} silver | a {gem}',  desc:'a rule can roll dice or call another' },
      { syn:'gem: opal | ruby | jade',           desc:'name every one you call, or the pill shows a question mark' },
    ] },
  // A prose-audience recipe. Pairs the two features a writer or researcher
  // leads with: roll on your own tagged questions (a live prompt from your notes) and a footnote that
  // keeps a citation attached to the sentence. Uses only shipped forms. (#1196)
  { id:'recipe-research', cat:'recipes', related:['roll-query','footnotes','hashtags'],
    title:'Question your own document, with sources',
    body:"Turn a pile of open questions into a thinking prompt, and keep every claim next to the source that backs it. Tag your open questions, then roll on that tag to draw one at random when you are stuck, live from your own document. On a claim, add a footnote from the @ menu to pin its citation to the sentence itself, so the source travels with the argument instead of sitting in a separate file. The Research notes starter, in File → Templates & examples, is this recipe already laid out.",
    examples:[
      { syn:'a question #openq',  desc:'tag an open question and the roll learns it' },
      { syn:'{roll: #openq}',     desc:'draw a random open question from your own document' },
      { syn:'a claim here [^ref]', desc:'add a footnote from @ to pin its source to the sentence' },
    ] },
  { id:'builder', cat:'getting-around',
    title:'All commands',
    body:"Every command in one place. Open All commands and search across every point type, generator, calculation and pill, then insert the one you want without memorizing its syntax. Open it from the toolbar (the checklist icon), by pressing `Ctrl/Cmd+K` or by typing `/builder`. In Guided mode, typing / or @ opens it too; typing { opens the pill menu instead, whose Browse all pills row leads here.\n\nType to filter, arrow keys to browse, Enter to insert. The right pane shows what each command does as you move through the list, so browsing is also how you learn what the app can do.",
    related:['overview','point-types','brace-picker','patterns'],
    covers:['builder'],
    examples:[
      { syn:'Ctrl/Cmd+K',   desc:'open the command browser from anywhere' },
      { syn:'toolbar button', ctl:'All commands', desc:'the checklist icon opens it too' },
      { syn:'/builder',      desc:'type it at the start of a point' },
    ] },
];
// GUIDE-END — stable boundary marker: tests slice the GUIDE array from `const GUIDE = [` to
// here. Keep this line right after the array's closing `];`.

// A plain-text guide body becomes HTML: escape first, then two authoring conveniences
// (#598, #599). Blank lines split the body into separate <p>s so a long entry reads as
// paragraphs, not a wall; backtick pairs become <code> so a syntax token stands out from
// prose. Both run AFTER escHtml, so the transform sees no live markup and can't inject: a
// backtick pair only ever wraps already-escaped text, and a lone backtick stays literal.
function guideBodyHtml(body) {
  return (body || '').split(/\n\n+/).map(para => {
    const html = escHtml(para).replace(/`([^`]+)`/g, '<code>$1</code>');
    return '<p class="guide-entry-body">' + html + '</p>';
  }).join('');
}

// The five keyboard sections rendered as ONE scrollable page (Navigate, Edit, Insert,
// File, Select), each under an anchored eyebrow heading. The guide's five Shortcuts nav
// entries all render this same page and scroll to their own section (see openGuide), so
// the reference is one continuous document, not five swapped panes. `active` highlights the
// section the clicked entry targets. Built from the GUIDE essential rows — one source, so
// the pages and the essential registry never drift.
const SC_SECTIONS = ['Navigate', 'Edit', 'Insert', 'File', 'Select'];
function shortcutsAllBody(active) {
  let html = '';
  for (const sec of SC_SECTIONS) {
    const rows = GUIDE.filter(e => e.essential && e.essSection === sec);
    if (!rows.length) continue;
    html += '<div class="guide-sc-sec' + (sec === active ? ' active' : '') +
      '" id="sc-sec-' + sec + '">' +
      '<div class="guide-sc-head" role="heading" aria-level="4">' + escHtml(sec) + '</div>' +
      '<div class="guide-sc">';
    for (const e of rows) {
      const keys = e.keys.map(k => `<kbd>${escHtml(k)}</kbd>`).join('<span class="sc-or">/</span>');
      html += `<div class="sc-row"><span class="sc-keys">${keys}</span><span class="sc-desc">${escHtml(e.essLabel)}</span></div>`;
    }
    html += '</div></div>';
  }
  return html;
}
// The searchable text for one Shortcuts page: its keys + labels (+ the words a user
// types to find the reference), so the guide search matches a shortcut (e.g. "bold",
// "indent") even though the page has no plain body.
function shortcutsSectionText(sec) {
  return GUIDE.filter(e => e.essential && e.essSection === sec)
    .map(e => e.keys.join(' ') + ' ' + e.essLabel).join(' ') + ' ' + sec + ' keyboard shortcuts';
}

// The `?` chrome button opens the one help surface — the Concept guide, on its Shortcuts
// home entry. It is a toggle (press again to close); the guide handles click-away/Escape.
const scToggle = document.getElementById('sc-toggle');
scToggle.addEventListener('click', e => { e.stopPropagation(); toggleGuide('shortcuts'); });
// Mark every occurrence of `q` (already lowercased) in the guide entry's text, like document
// search's highlightContent: walk text nodes and split each into text + <mark> + rest, so it
// operates on textContent (never innerHTML) and can't inject. Marks all hits (a guide entry is
// short) rather than only the earliest.
function highlightGuideMatch(root, q) {
  if (!q) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes = [];
  let n;
  while ((n = walker.nextNode())) nodes.push(n);
  for (const tn of nodes) {
    const text = tn.textContent;
    const lo = text.toLowerCase();
    if (!lo.includes(q)) continue;
    const frag = document.createDocumentFragment();
    let from = 0, i;
    while ((i = lo.indexOf(q, from)) !== -1) {
      if (i > from) frag.appendChild(document.createTextNode(text.slice(from, i)));
      const mark = document.createElement('mark');
      mark.textContent = text.slice(i, i + q.length);
      frag.appendChild(mark);
      from = i + q.length;
    }
    if (from < text.length) frag.appendChild(document.createTextNode(text.slice(from)));
    tn.parentNode.replaceChild(frag, tn);
  }
}
// The guide is the one help surface. `?` (and the help chords) toggle it: open on
// `shortcuts` if closed, close if already open. `guideOpen()` reads the modal's own state.
function guideOpen() { return dialogSession.isOpen() && ioCard.classList.contains('guide-open'); }
function toggleGuide(initialId) {
  if (guideOpen()) { dialogSession.cancel(); return; }
  openGuide(initialId || 'shortcuts');
}
// ── #1510: what a filter says when it changes the list under a caret that never moved ───────────
// The concept guide and the File menu filter a list under a caret that never moves, so they must
// announce the change, as the builder (#1474) and the document search do.
//
// Pure. `emptyMsg` is passed IN, read off the rendered node by the caller, so the announcement and
// the screen cannot drift apart: two strings for one state let the list paint one sentence while
// the live region speaks another.
function filterResultSay(n, emptyMsg) {
  if (!n) return emptyMsg;
  return n === 1 ? '1 result' : n + ' results';
}
function openGuide(initialId) {
  armChromeReturn();
  document.getElementById('sc-toggle')?.setAttribute('aria-expanded', 'true');
  const CATS = [
    { id:'shortcuts',      label:'Shortcuts' },
    { id:'getting-around', label:'Getting around' },
    { id:'writing',        label:'Writing & formatting' },
    { id:'todos',          label:'To-dos & organizing' },
    { id:'dates',          label:'Dates & agenda' },
    { id:'generators',     label:'Generators' },
    { id:'compute',        label:'Compute' },
    { id:'links',          label:'Links & knowledge' },
    { id:'files',          label:'Files & folders' },
    { id:'recipes',        label:'Put it together' },
  ];
  const entries = GUIDE.filter(e => e.cat);            // every guide entry, in order
  const catLabels = Object.fromEntries(CATS.map(c => [c.id, c.label]));
  let activeId = (initialId && entries.some(e => e.id === initialId)) ? initialId
               : (entries[0] && entries[0].id);
  let filterQ  = '';
  ioCard.classList.add('guide-open');
  // The shared io-card is reused across dialogs, each of which sets its own aria-label on open
  // (see openInsertDialog / the Properties, Schedule, template dialogs), so the guide must set its own
  // or a screen reader announces whatever the LAST dialog set. (#560)
  ioCard.setAttribute('aria-label', 'Concept guide');
  ioCard.innerHTML =
    '<div class="guide-wrap">' +
      '<div class="guide-header" role="search">' +
        '<span class="guide-title" role="heading" aria-level="2">Concept guide</span>' +
        '<button type="button" class="guide-close close-btn" title="Close (Esc)" aria-label="Close guide"></button>' +
        '<input class="guide-search" type="search" placeholder="Search guide…" aria-label="Search guide" data-first>' +
      '</div>' +
      '<div class="guide-body">' +
        '<nav class="guide-nav" aria-label="Guide topics"></nav>' +
        '<div class="guide-pane" tabindex="-1" role="document" aria-label="Guide content"></div>' +
      '</div>' +
    '</div>';
  function close() { if (restoreChromeReturn()) dialogSession.dropReturn(); document.getElementById('sc-toggle')?.setAttribute('aria-expanded', 'false'); closeIo(); }
  dialogSession.open(close, { to: document.getElementById('sc-toggle') });
  const closeBtn = ioCard.querySelector('.guide-close');
  setIcon(closeBtn, { fa: 'fa-solid fa-xmark', fb: '✕' });
  closeBtn.addEventListener('click', close);
  const searchEl = ioCard.querySelector('.guide-search');
  const nav      = ioCard.querySelector('.guide-nav');
  const pane     = ioCard.querySelector('.guide-pane');
  function matchEntry(e, q) {
    // searchText: extra haystack for an entry with a bodyHtml (no plain e.body to index) —
    // the Shortcuts entry supplies its keys + labels so a search for "bold"/"indent" finds it.
    const extra = typeof e.searchText === 'function' ? e.searchText() : '';
    const hay = ((e.title||'') + ' ' + (catLabels[e.cat]||'') + ' ' + (e.body||'') + ' ' + extra + ' ' +
      (e.examples||[]).map(x => x.syn + ' ' + x.desc).join(' ')).toLowerCase();
    return hay.includes(q);
  }
  function visibleEntries() {
    const q = filterQ.trim().toLowerCase();
    return q ? entries.filter(e => matchEntry(e, q)) : entries;
  }
  // The left list is two-level: a category header per group, then each entry as
  // its own clickable item. Search filters the items and hides empty groups.
  function renderNav() {
    const visIds = new Set(visibleEntries().map(e => e.id));
    let html = '';
    for (const c of CATS) {
      const items = entries.filter(e => e.cat === c.id && visIds.has(e.id));
      if (!items.length) continue;
      html += '<div class="guide-nav-group" role="heading" aria-level="3">' + escHtml(c.label) + '</div>';
      for (const e of items) {
        html += '<button type="button" class="guide-nav-btn' + (e.id === activeId ? ' active' : '') +
          '" data-id="' + e.id + '"' + (e.id === activeId ? ' aria-current="true"' : '') + '>' + escHtml(e.title || e.id) + '</button>';
      }
    }
    // ONE sentence for this state, so the nav, the reading pane and the announcement cannot
    // tell three different stories about it. The builder's wording, for a sibling that reads alike. (#1510)
    if (!html) html = '<p class="guide-no-results">No topics match your search.</p>';
    nav.innerHTML = html;
  }
  // The empty-state words, read back off the RENDERED node rather than re-spelled. (#1510, #1474)
  function guideEmptyMessage() {
    return (nav.querySelector('.guide-no-results')?.textContent || 'No topics match your search.').trim();
  }
  function renderPane() {
    const e = entries.find(x => x.id === activeId);
    if (!e) {
      // TWO different nothings. With a filter that matched nothing there is no topic to pick
      // on the left, so pointing at it is advice the reader cannot take, and the previous entry
      // must not stay on screen. (#1510)
      pane.innerHTML = '<p class="guide-no-results">' +
        escHtml(visibleEntries().length ? 'Pick a topic on the left.' : guideEmptyMessage()) + '</p>';
      return;
    }
    const exHtml = (e.examples||[]).length
      ? '<dl class="guide-ex">' + (e.examples||[]).map(x =>
          '<dt><code>' + escHtml(x.syn) + '</code></dt><dd>' + escHtml(x.desc) + '</dd>').join('') + '</dl>'
      : '';
    // Optional "See also" chips (#597). Each related id points to another entry; a click navigates to
    // it via selectItem. Unknown ids are dropped defensively (a drift test also pins that all exist).
    const relHtml = (e.related||[]).length
      ? '<div class="guide-related" role="group" aria-label="See also">' + '<span class="guide-related-lbl">See also</span>' +
        (e.related||[]).map(id => {
          const t = entries.find(x => x.id === id);
          return t ? '<button type="button" class="guide-related-chip" data-id="' + id + '">' + escHtml(t.title || id) + '</button>' : '';
        }).join('') + '</div>'
      : '';
    // An entry may supply pre-built body HTML (bodyHtml) instead of the plain-text body
    // paragraph — used by the Shortcuts entry to render the grouped key rows. The builder
    // is trusted app HTML (it escHtml's its own dynamic parts); e.body stays escaped.
    const bodyHtml = e.bodyHtml ? e.bodyHtml() : guideBodyHtml(e.body || '');
    // The five Shortcuts entries render one continuous page, so they share one title and drop
    // the category label, which would only repeat it.
    const sc = e.cat === 'shortcuts';
    const title = sc ? 'Keyboard shortcuts' : (e.title || '');
    pane.innerHTML = '<div class="guide-entry">' +
      (sc ? '' : '<div class="guide-cat-badge">' + escHtml(catLabels[e.cat] || e.cat) + '</div>') +
      '<div class="guide-entry-title" role="heading" aria-level="3">' + escHtml(title) + '</div>' +
      bodyHtml + exHtml + relHtml + '</div>';
    // When a search is active, mark the matched text in the shown entry (like document search),
    // so a hit shows WHERE it matched, not just which entry survived the filter.
    const q = filterQ.trim().toLowerCase();
    if (q) highlightGuideMatch(pane, q);
    // A Shortcuts entry scrolls the one page to its own section; the first section and every
    // other entry start at the top, title in view.
    const target = e.scrollTo && e.scrollTo !== SC_SECTIONS[0] && pane.querySelector('#sc-sec-' + e.scrollTo);
    if (target) target.scrollIntoView({ block: 'start' });
    else pane.scrollTop = 0;
    nav.querySelector('.guide-nav-btn.active')?.scrollIntoView({ block: 'nearest' });
  }
  // Selecting only flips the .active class (no nav rebuild) so keyboard focus
  // survives arrow navigation; renderNav is reserved for search changes.
  function selectItem(id) {
    activeId = id;
    nav.querySelectorAll('.guide-nav-btn').forEach(b => { const on = b.dataset.id === id; b.classList.toggle('active', on); on ? b.setAttribute('aria-current', 'true') : b.removeAttribute('aria-current'); });
    renderPane();
  }
  renderNav();
  renderPane();
  // A "See also" chip navigates to the related entry (delegated, survives renderPane rebuilds). (#597)
  pane.addEventListener('click', ev => {
    const chip = ev.target.closest('.guide-related-chip');
    if (chip) { selectItem(chip.dataset.id); pane.focus(); }
  });
  nav.addEventListener('click', e => {
    const btn = e.target.closest('.guide-nav-btn');
    if (!btn) return;
    selectItem(btn.dataset.id);
    btn.focus();
  });
  nav.addEventListener('keydown', e => {
    const btn = e.target.closest('.guide-nav-btn');
    if (!btn) return;
    const items = [...nav.querySelectorAll('.guide-nav-btn')];
    const i = items.indexOf(btn);
    if (e.key === 'ArrowDown') { e.preventDefault(); const n = items[i+1]; if (n) { n.focus(); selectItem(n.dataset.id); } }
    else if (e.key === 'ArrowUp') { e.preventDefault(); const p = items[i-1]; if (p) { p.focus(); selectItem(p.dataset.id); } else searchEl.focus(); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); pane.focus(); }
    // Home/End, required of a roving overlay group by ux-discipline §3 ("`Home`/`End` the ends …
    // Ends CLAMP, never wrap"), matching the File menu (the same two-pane shape) for P1.
    // PageUp/PageDown stay UNBOUND on purpose: the File menu does not bind them either, and claiming
    // them here would just invert the same asymmetry (§3 leaves them to scroll the panel).
    else if (e.key === 'Home') { e.preventDefault(); const f = items[0]; if (f) { f.focus(); selectItem(f.dataset.id); } }
    else if (e.key === 'End') { e.preventDefault(); const l = items[items.length - 1]; if (l) { l.focus(); selectItem(l.dataset.id); } }
    // Esc from the nav CLOSES the guide (the shortcut list says "Esc: close panel"); a
    // focus-the-search move would be invisible. (#826)
    else if (e.key === 'Escape') { e.stopPropagation(); close(); }
  });
  pane.addEventListener('keydown', e => {
    // ArrowLeft back to the nav, so a keyboard reader who stepped right can step back. The File
    // menu binds ArrowLeft for exactly this, so the pair is P1 symmetry, not a new key.
    if (e.key === 'ArrowLeft') {
      const active = nav.querySelector('.guide-nav-btn.active') || nav.querySelector('.guide-nav-btn');
      if (active) { e.preventDefault(); active.focus(); return; }
    }
    if (e.key === 'Escape') { e.stopPropagation(); close(); }   // #826: same from the reading pane
  });
  // The last thing spoken (#1510), so a keystroke that does not change the RESULT stays quiet. A
  // count re-read on every letter is a stutter; the state changing is the thing worth saying.
  let _lastSaid = null;
  function sayFilter(n) {
    const msg = filterResultSay(n, guideEmptyMessage());
    if (msg === _lastSaid) return;
    _lastSaid = msg;
    announce(msg);
  }
  searchEl.addEventListener('input', () => {
    filterQ = searchEl.value;
    const vis = visibleEntries();
    // keep the current topic if it still matches; otherwise jump to the first hit
    if (vis.length && !vis.some(e => e.id === activeId)) activeId = vis[0].id;
    // When NOTHING matches, stop pointing at an entry the filter just excluded, so the left
    // pane's "No topics match" is not contradicted by that entry on the right. (#1510)
    else if (!vis.length) activeId = null;
    renderNav();
    renderPane();
    sayFilter(vis.length);   // P4-4/P3-5: the list changed under a caret that never moved
  });
  searchEl.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      const first = nav.querySelector('.guide-nav-btn');
      if (first) { first.focus(); selectItem(first.dataset.id); }
      // A key that cannot act on an empty list says why rather than doing nothing at all (#1474).
      else announce(guideEmptyMessage());
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      if (!nav.querySelector('.guide-nav-btn')) announce(guideEmptyMessage());
    }
    if (e.key === 'Escape') { e.stopPropagation(); close(); }
  });
  requestAnimationFrame(() => focusOnOpen(searchEl, ioCard));
}
// ─── builder window ───────────────────────────────────────────────────────────
// Guided-only: a unified command browser that absorbs the /, @ and { inline menus.
// Two-pane: commands on the left (three sections, reordered by trigger), the
// selected command's guide entry on the right.
let builderState = null; // { nodeId, content, trigger, offset, query, rawArg }

// The sentence that names a selected builder command (UXP-173, #1660). Pure, so the caller can compare
// it with what it last said: the selection holding still while an argument is typed is not news.
function builderCmdSay(cmd) {
  return cmd.desc ? cmd.label + ': ' + cmd.desc : cmd.label;
}

// The builder's search is the COMMAND LINE in Guided (the default tier): `/` matches every
// command, so the window opens on the trigger char alone and every keystroke after it lands in the
// search box, not in the point. It therefore has to speak the same `verb:value` grammar the inline
// menu does, or a documented form like /prop:owner=zeo filters to nothing and Insert greys out.
// Reuse parseSlashQuery rather than re-splitting: ONE splitter, or the two doors drift apart.
// `id` joins the haystack too. Pure (pool in, pool out), so it is pinned
// DOM-free rather than only source-pinned. (#1106)
function builderFilterCmds(cmds, rawQuery, trigger) {
  const raw = String(rawQuery || '').trim();
  if (!raw) return cmds;
  const { matchWord } = parseSlashQuery(raw, trigger || '/');
  const q = (matchWord || raw).toLowerCase();
  return cmds.filter(c => {
    const hay = (c.id||'') + ' ' + (c.label||'') + ' ' + (c.desc||'') + ' ' + (c._section||'') + ' ' + ((c.keys||[]).join(' '));
    return hay.toLowerCase().includes(q);
  });
}
// Which row Enter actually fires. The list keeps POOL order so renderNav's section headers
// stay contiguous, so the pick cannot just be "the first row" (typing `prop` would match querybase,
// math and meter first, whose descriptions mention properties). Prefer the command whose own id IS
// what you typed, then an id prefix, then a hidden `keys` synonym, then a label prefix. Generalises
// checkSlash's exact-id preselect to the bare verb. Pure. (#1106)
function builderBestIdx(vis, rawQuery, trigger) {
  const raw = String(rawQuery || '').trim();
  const { matchWord } = parseSlashQuery(raw, trigger || '/');
  const q = (matchWord || raw).toLowerCase();
  if (!q) return 0;
  // A command's whole NAME beats a prefix of someone else's id: typing the full word `Variable`
  // must select the command named Variable (id `var`), not `Variables panel` (id `variables`).
  // Typing a thing's whole name is the strongest signal a person can send. (#1472)
  //
  // Exact id still wins outright, which is what keeps `/todo` selecting the To-do command ahead of
  // a document's own `#TODO` state row (measured: that pair is the only exact-label collision left
  // in the pool, and exact-id is the right answer for it).
  //
  // `keys` deliberately stay BELOW an id prefix, exactly where they were. They are hidden synonyms,
  // not names, and promoting an exact key over an id prefix reorders five unrelated queries that
  // nobody reported (`state`, `stat`, `item`, `unit`, `like` — measured across 1818 queries). One
  // inversion is the bug; the rest is a separate judgement call and is left alone.
  // #1878: `owns` is the one everyday word a command answers ahead of any id. At a table "roll"
  // means dice, but the {roll:} form's id is the word itself. Not in the { menu, where it is that form.
  const rank = c => {
    const id = (c.id || '').toLowerCase();
    const label = (c.label || '').toLowerCase();
    if (c.owns === q && trigger !== '{') return -1;
    if (id === q) return 0;
    if (label === q) return 1;
    if (id.startsWith(q)) return 2;
    if ((c.keys || []).some(k => String(k).toLowerCase().startsWith(q))) return 3;
    if (label.startsWith(q)) return 4;
    return 5;
  };
  let best = 0, bestRank = 6;
  (vis || []).forEach((c, i) => { const r = rank(c); if (r < bestRank) { bestRank = r; best = i; } });
  return best;
}

function builderCmdPool(trigger) {
  const cmds = [];
  // / — point commands (BLOCK_CMDS + dynamic per-sequence states)
  for (const c of blockCmdsPool()) {
    cmds.push({ ...c, trigger: '/', type: 'block', _section: c.section || 'Format' });
  }
  // @ — insert commands
  for (const c of INSERT_CMDS) {
    cmds.push({ ...c, trigger: '@', type: 'insert', _section: c.section || 'Insert' });
  }
  // #1267: ready-to-use {…} recipe lines. A pattern drops a COMPLETE working line/block (see
  // insertRecipe), not a pill to author, so a person lifts syntax instead of typing it cold. Rides
  // the @ trigger so it also surfaces in the @ menu; applyBuilder routes type:'pattern' to insertRecipe.
  for (const r of PATTERN_RECIPES) {
    cmds.push({ id: r.id, icon: '✦', fa: 'fa-solid fa-wand-magic-sparkles', keys: r.keys || [], label: r.label, desc: r.desc || '', ex: r.line || (r.block && r.block.parent) || '', trigger: '@', type: 'pattern', _section: 'Patterns', _recipe: r });
  }
  // { — brace forms (constant set) + dynamic doc callables (variables, rules, chains)
  for (const f of BRACE_FORM_ROWS) {
    cmds.push({ id: f.name, icon: '{', fa: '', label: f.name, desc: f.desc || '', ex: f.insert, trigger: '{', type: 'brace', _section: 'Grammar', _brace: f });
  }
  // Create doors — ALWAYS present, so a fresh document shows how to define its first name (the
  // reference rows below only exist once names do). Each reuses a real @-command's id, so
  // applyBuilder's @-insert path opens its define-dialog with no special dispatch. One per {}-callable
  // group Your names lists (var / rule / chain) — sequences are named via /state, not {name}, so they
  // stay out of this { section.
  cmds.push({ id: 'var',     icon: '$', fa: '', label: 'Define a variable',     desc: 'A named value or pick you can reuse with {name}.', trigger: '@', type: 'insert', _section: 'Your names', _create: true });
  cmds.push({ id: 'grammar', icon: '❖', fa: '', label: 'Define a rule',         desc: 'A named list the generators can call with {name}.', trigger: '@', type: 'insert', _section: 'Your names', _create: true });
  cmds.push({ id: 'markov',  icon: '⛓', fa: '', label: 'Define a Markov chain', desc: 'A named chain you can walk with {name}.',            trigger: '@', type: 'insert', _section: 'Your names', _create: true });
  for (const c of collectCallables()) {
    const icon = c.group === 'var' ? '$' : c.group === 'rule' ? '❖' : '⛓';
    // `c.val` is the variable's LIVE value (`{rate := 85}` gives a Number), and every consumer
    // treats this field as text. Coerce at the source too, not only in escHtml: a
    // command's desc is also searched, measured and truncated elsewhere, and those paths have no
    // reason to re-learn this. (UXP-262)
    cmds.push({ id: c.name, icon, fa: '', label: c.name, desc: String(c.hint || c.val || ''), trigger: '{', type: 'callable', _section: 'Your names', _brace: { name: c.name, group: c.group, insert: '{' + c.name + '}', sel: [c.name.length + 1, c.name.length + 1] } });
  }
  // Reorder sections so the summoning trigger's section appears first. At the FRONT DOOR
  // (trigger === null — the toolbar "All commands", the /builder verb, Ctrl/Cmd+K) no command's
  // trigger matches, so lead with the generative + computational sections rather than insertion
  // order (product-identity §1/§8b: the {…} engine IS the product), the same thesis the @ menu
  // opens on (#915); block types are one short scroll down. The /,
  // @ and { menus keep hoisting their own summoning section (their filter still matches). (#1202)
  const FRONT = trigger == null ? ['Patterns', 'Generate', 'Compute', 'Trackers'] : [];
  // One Set over the whole sequence so the FIRST occurrence of each section sets its rank: a section
  // named in FRONT (or in the summoning-trigger group) must not have its rank overwritten by a later
  // appearance in the trigger!==trigger tail (Object.fromEntries keeps the LAST index, so a per-spread
  // Set would let the tail win and undo the lead, hiding Generate at rank 32). (#1202)
  const order = [...new Set([
    ...FRONT,
    ...cmds.filter(c => c.trigger === trigger).map(c => c._section),
    ...cmds.filter(c => c.trigger !== trigger).map(c => c._section),
  ])];
  const secRank = Object.fromEntries(order.map((s, i) => [s, i]));
  cmds.sort((a, b) => (secRank[a._section] ?? 99) - (secRank[b._section] ?? 99) || a._section.localeCompare(b._section));
  return cmds;
}

// Find the GUIDE entry that covers a command. BLOCK_CMDS/INSERT_CMDS ids are
// matched via the `covers` field; brace forms have an explicit `guide` field.
function builderGuideEntry(cmd) {
  if (!cmd) return null;
  if (cmd._brace && cmd._brace.guide) {
    return GUIDE.find(e => e.id === cmd._brace.guide) || null;
  }
  // Dynamic per-sequence state commands (state:TODO, state:NEXT, …) carry ids that can't live in a
  // static covers[]; route them to the to-do guide, the same entry the /todo block command uses.
  if (typeof cmd.id === 'string' && cmd.id.startsWith('state:')) {
    return GUIDE.find(e => e.id === 'todo-syntax') || null;
  }
  return GUIDE.find(e => e.covers && e.covers.includes(cmd.id)) || null;
}

// Curated, self-contained sample expressions for the builder pane's live preview — one runnable
// one-liner per previewable generator (NOT cmd.ex, which is often a `·`-list or a non-runnable
// illustration). Keyed by command id (both the @ command and its { brace form share the id).
const PREVIEW_SAMPLES = {
  dice:   { kind: 'pick', expr: '2d6+3' },              // rollPickSource sniffs dice
  pick:   { kind: 'pick', expr: 'red | blue | green' },
  deck:   { kind: 'pick', expr: 'shuffle: a | b | c' },
  oracle: { kind: 'pick', expr: 'oracle: likely' },
  math:   { kind: 'math', expr: 'sqrt(16) + 2' },
  meter:  { kind: 'meter', expr: '8/12' },
};
// DOM-free: run a previewable command's sample through the same pure cores the pill uses and return a
// one-line result STRING (or null for non-previewable commands / an unresolvable sample — never a
// wrong or blank value, P4). Fresh random draw each call, so re-selecting or clicking re-samples.
function builderPreviewSample(cmd) {
  if (!cmd || typeof cmd.id !== 'string') return null;
  const s = PREVIEW_SAMPLES[cmd.id];
  if (!s) return null;
  try {
    if (s.kind === 'pick') {                            // dice, pick, deck, oracle — one resolver
      const r = rollPickSource(s.expr, {}, {});
      return (r == null || r === '') ? null : s.expr + ' → ' + r;
    }
    if (s.kind === 'math') {
      const n = evalMath(s.expr, {});
      return n == null ? null : s.expr + ' = ' + formatMathResult(n);
    }
    if (s.kind === 'meter') {
      const parsed = parseMeter('meter: ' + s.expr);
      const r = parsed && resolveMeter({}, parsed);
      return r ? formatMeter(r.value, r.max) : null;
    }
  } catch (_) { return null; }
  return null;
}

// Render the guide entry detail for a command into the right pane.
// Mirrors renderPane() from openGuide — shows title, body, examples, related.
function renderBuilderPane(cmd) {
  const pane = document.querySelector('#io-card .builder-pane');
  if (!pane) return;
  renderBuilderPaneInto(cmd, pane);
}
function renderBuilderPaneInto(cmd, container) {
  if (!container) return;
  // Live sample: for a generator, show a real one-line result above the guide entry (dice → a roll,
  // oracle → Yes/No, meter → a bar). Prepended into whichever branch follows; wired to re-sample on
  // click/Enter, mirroring click-a-pill-to-re-roll. Non-generative commands get no block.
  const sample = builderPreviewSample(cmd);
  const previewHtml = sample
    ? '<div class="builder-preview"><span class="builder-preview-lbl">Sample</span>' +
      '<span class="builder-preview-result" role="button" tabindex="0" title="Click to re-sample">' + escHtml(sample) + '</span></div>'
    : '';
  const wirePreview = () => {
    if (!sample) return;
    const res = container.querySelector('.builder-preview-result');
    if (!res) return;
    const resample = () => { const next = builderPreviewSample(cmd); if (next != null) res.textContent = next; };
    res.addEventListener('click', resample);
    res.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); resample(); } });
  };
  const ge = builderGuideEntry(cmd);
  if (!ge) {
    container.innerHTML = previewHtml + `<div class="guide-entry"><div class="guide-entry-title" role="heading" aria-level="3">${escHtml(cmd.label)}</div><div class="guide-entry-body">${escHtml(cmd.desc || '')}</div>${cmd.ex ? `<div class="guide-entry-body"><code>${escHtml(cmd.ex)}</code></div>` : ''}</div>`;
    wirePreview();
    return;
  }
  const catLabels = { 'shortcuts':'Shortcuts','getting-around':'Getting around','writing':'Writing & formatting','todos':'To-dos & organizing','dates':'Dates & agenda','generators':'Generators','compute':'Compute','links':'Links & knowledge','files':'Files & folders','recipes':'Put it together' };
  const exHtml = (ge.examples||[]).length
    ? '<dl class="guide-ex">' + ge.examples.map(x =>
        '<dt><code>' + escHtml(x.syn) + '</code></dt><dd>' + escHtml(x.desc) + '</dd>').join('') + '</dl>'
    : '';
  const bodyHtml = ge.bodyHtml ? ge.bodyHtml() : guideBodyHtml(ge.body || '');
  const relHtml = (ge.related||[]).length
    ? '<div class="guide-related" role="group" aria-label="See also">' + '<span class="guide-related-lbl">See also</span>' +
      ge.related.map(id => {
        const t = GUIDE.find(x => x.id === id);
        return t ? '<button type="button" class="guide-related-chip" data-id="' + id + '">' + escHtml(t.title || id) + '</button>' : '';
      }).join('') + '</div>'
    : '';
  container.innerHTML = previewHtml +
    '<div class="guide-entry">' +
      '<div class="guide-cat-badge">' + escHtml(catLabels[ge.cat] || ge.cat || '') + '</div>' +
      '<div class="guide-entry-title" role="heading" aria-level="3">' + escHtml(ge.title || cmd.label) + '</div>' +
      '<div class="guide-entry-body">' + bodyHtml + '</div>' +
      exHtml + relHtml +
    '</div>';
  wirePreview();
  container.querySelectorAll('.guide-related-chip').forEach(chip => {
    chip.addEventListener('click', () => {
      const id = chip.dataset.id;
      const e = GUIDE.find(x => x.id === id);
      // Render the CLICKED entry directly via the guide-id lookup (builderGuideEntry's _brace.guide
      // branch). Not `{ ...cmd, id: e.id }`: that keeps the original cmd's _brace (whose guide wins the
      // lookup, so a brace command's chip shows the wrong entry) and, for a related entry whose id is
      // not a command id, resolves to null (a bare title). (#1025)
      if (!e) return;
      renderBuilderPaneInto({ _brace: { guide: e.id }, label: e.title, desc: '' }, container);
      const title = container.querySelector('.guide-entry-title');   // the chip is gone; focusing the pane would load the command again
      title.tabIndex = -1; title.focus();
    });
  });
}
// ─── #1240 guided authoring: "Add another like this" — the pure shape core ────
// Reading a starter is easy; authoring one means typing the brace language.
// The fix (guidance/guided-authoring-proposal.md) infers a list row's TEMPLATE from its siblings so the
// Builder can offer a values-only form (fill values, we write the braces). This half is DOM-free +
// Node-tested — the shape inference and the row builder — the risky, testable heart of the feature.
//
// Tags live as literal `#tag` in node.text; props live in node.props as {key, val} (a `{date due:}`
// lands as a prop whose val is an ISO date, a number as a numeric string). These mirrors of the app's
// own tag/state rules keep the core self-contained (a leading ALL-CAPS #WORD is the status marker, never
// a content tag — same shape as LEAD_WORD_RE; the optional `states` set makes it exact when a caller has one).
// Intentionally MORE lenient than collectTags' TAG_RE (which needs a letter, so it skips a bare `#2026`):
// a row must re-apply whatever makes it behave like its siblings, and search/sum match `#2026` by text
// even though the render index skips it (that is how the reading-log this-year total works). The `[`
// exclusion keeps `[#A]` priority markers and `[[#id]]` links out of the tag set.
const ROW_TAG_RE = /(?<![a-zA-Z0-9\[])#([\w-]+(?:\/[\w-]+)*)/g;
const ROW_LEAD_STATE_RE = /^\s*#([A-Z][A-Z0-9_-]*)(?=[\s\[]|$)/;                   // mirror LEAD_WORD_RE
const ROW_CHECKBOX_RE = /^\s*(?:[-*+] )?\[[ xX/\-]\]/;                             // - [ ] / [x] / [/] / [-]
const ROW_ISODATE_RE = /^\d{4}-\d{2}-\d{2}$/;
function rowLeadState(text, states) {
  const m = ROW_LEAD_STATE_RE.exec(String(text || ''));
  if (!m) return null;
  return (!states || states.has(m[1])) ? m[1] : null;   // a leading #WORD counts as state iff states is absent or lists it
}
function rowContentTags(text, states) {
  const lead = rowLeadState(text, states);
  const out = []; let m; ROW_TAG_RE.lastIndex = 0;
  while ((m = ROW_TAG_RE.exec(String(text || '')))) if (m[1] !== lead) out.push(m[1]);
  return out;
}
function rowIsTodo(text, states) {
  return ROW_CHECKBOX_RE.test(String(text || '')) || rowLeadState(text, states) != null;
}
function inferPropType(vals) {
  const v = (vals || []).map(x => String(x == null ? '' : x).trim()).filter(x => x !== '');
  if (!v.length) return 'text';
  if (v.every(x => ROW_ISODATE_RE.test(x))) return 'date';
  if (v.every(x => readNumber(x) !== null || propExprValue(x) !== null)) return 'number';   // #1317: a formula column ("60*3.50") is numeric; #1666: so is an h:mm one
  return 'text';
}
// Keys that are never a USER COLUMN, so they can neither become one nor make a row look like data.
// `created`/`edited` are the app's own bookkeeping, stamped on every point, so they would pass the
// "on every row" test and become columns a + Add form asks a user to fill in. (#1281)
// `check` likewise holds an ASSERTION about the section ("am I still inside the quote?"), not a value
// of a row; left in, its health-badge row survives the commentary filter and then fails the every-row
// test for the real columns, leaving the section doorless. (#1428)
const SHAPE_SKIP_KEYS = new Set([CREATED_KEY, EDITED_KEY, 'check']);
function dataPropKeys(n) {
  return ((n && n.props) || []).filter(p => p && p.key
    && !SHAPE_SKIP_KEYS.has((p.key || '').trim().toLowerCase())).map(p => p.key);
}
// inferRowShape(siblings, states?) → { sharedTags:[...], props:[{key,type}], todo } | null. A tag/prop is
// part of the shape only when it is on EVERY row (the reliable template; a one-off is not the shape). Type
// is guessed from the values across rows. Returns null with under 2 rows or when nothing is shared.
function inferRowShape(siblings, states) {
  // A PLACEHOLDER row is not a data row. Pressing Enter after the last item leaves an empty
  // point, and because a key only counts as a column when EVERY row carries it (below), that one
  // blank row would take the whole shape to null and every door with it. A row with no text and no
  // properties carries no information either way, so dropping it cannot change a shape that was real. (#1281)
  //
  // Neither is a COMMENTARY row. Every starter we ship writes a section with the total or the note on
  // top and the list beneath:
  //     ## Habits
  //       One small win, picked for me: {grammar …}   ← no tags, no data props, no checkbox
  //       Stretch for five minutes #habit
  //       Read ten pages #habit
  // The rule is a KIND test, not a tolerance (#1428). A row carrying no tags, no data props and no checkbox says nothing about the
  // shape in either direction, so dropping it cannot invent a shape that was not already there.
  const rows = (siblings || []).filter(n => n && typeof n.text === 'string'
    && (rowContentTags(n.text, states).length || dataPropKeys(n).length || rowIsTodo(n.text, states)));
  if (rows.length < 2) return null;
  const tagSets = rows.map(n => new Set(rowContentTags(n.text, states)));
  const sharedTags = [...tagSets[0]].filter(t => tagSets.every(s => s.has(t)));
  const vals = new Map();   // prop key → the value seen on each row (one entry per row that carries it)
  for (const n of rows) {
    const here = new Map();
    for (const k of dataPropKeys(n)) if (!here.has(k)) {
      const raw = String((n.props.find(p => p && p.key === k) || {}).val ?? '');
      const ev = propExprValue(raw, rowPropVars(n));   // #1656: a row formula (gal * ppg) types as its number
      here.set(k, ev !== null ? String(ev) : raw);
    }
    for (const [k, v] of here) { if (!vals.has(k)) vals.set(k, []); vals.get(k).push(v); }
  }
  const props = [];
  for (const [key, vs] of vals) {
    const type = inferPropType(vs);
    if (vs.length === rows.length) props.push({ key, type });
    // A ticket's parts and labour lines each carry their own number, so neither is on EVERY
    // row. A number on 2+ rows is a column (the same 2+ this function
    // already asks of rows; sum() skips a row without it); a text key stays every-row, so a stray note
    // never becomes a field. (#1658)
    else if (type === 'number' && vs.length >= 2) props.push({ key, type, sparse: true });
  }
  const todo = rows.every(n => rowIsTodo(n.text, states));
  if (!sharedTags.length && !props.length && !todo) return null;
  return { sharedTags, props, todo };
}
// #1797: the spreadsheet user's first list, "Rent 1200 / Food 300 / Bus pass 60". Each line ends in a
// plain number, a column the engine cannot read until it is a property, so inferRowShape sees nothing.
// Every non-blank row (2+) must be a label then a number readNumber accepts, with no property or pill
// yet: a half-converted list belongs to the shape doors. Pure; [{ node, label, num }] or null.
function bareNumberRows(siblings) {
  const rows = (siblings || []).filter(n => n && String(n.text || '').trim());
  if (rows.length < 2) return null;
  const out = [];
  for (const n of rows) {
    const m = /^(.*\S)\s+(\S+)$/.exec(n.text.trim());
    if (!m || dataPropKeys(n).length || n.text.includes('[[') || readNumber(m[2]) === null) return null;
    out.push({ node: n, label: m[1].replace(/\s*:$/, ''), num: m[2] });
  }
  return out;
}
// The column name that door proposes: the key an existing sum(KEY) on the parent already asks for
// (it matches nothing yet, the rows have no properties), else "amount". Pure.
function bareTotalKey(node) {
  for (const m of (node && node.math) || []) {
    const k = /\bsum\(\s*([A-Za-z_]\w*)\s*\)/i.exec(String(m.expr || ''));
    if (k) return k[1];
  }
  return 'amount';
}
// The door's one write: each row becomes `label {prop KEY: N}`, and the parent gains {= sum(KEY)}
// unless it already sums KEY. Shorthand only, the caller promotes. Pure; false for a bad key or list.
function totalBareRows(node, key) {
  const rows = bareNumberRows(node && node.children);
  if (!rows || !/^[A-Za-z_]\w*$/.test(String(key || ''))) return false;
  for (const r of rows) r.node.text = r.label + ' {prop ' + key + ': ' + r.num + '}';
  const sums = (node.math || []).some(m => new RegExp('\\bsum\\(\\s*' + key + '\\s*\\)', 'i').test(String(m.expr || '')));
  if (!sums) node.text = node.text.replace(/\s+$/, '') + ' {= sum(' + key + ')}';
  return true;
}
// Which list a point's menu offers to show as a table view: the point's own list (it is the heading),
// else the list it sits in (it is a row), the way /addrow works from either. {list, cols} or null. Pure.
function tableViewListFor(node, parent, states) {
  for (const list of [node, parent]) { const sp = list && listTableSpec(list, states); if (sp) return { list, cols: sp.cols }; }
  return null;
}
// table-view-proposal.md slice 1: the columns a list's "+ Table view" shows (Name, then each property
// column the row shape found, in its order), or null when the door does not apply: no property column
// (a table of titles is the outline itself), or the list already holds its own table view. Pure.
function listTableSpec(list, states) {
  const kids = (list && list.children) || [];
  if (kids.some(k => k && k.qbase && k.qbase.scope === 'siblings')) return null;
  const shape = inferRowShape(kids, states);
  if (!shape || !shape.props.length) return null;
  return { cols: [{ name: 'Name', field: 'title' }, ...shape.props.map(p => ({ name: p.key, field: p.key }))] };
}
// buildRow(shape, values, textValue) → the bullet text a filled form produces, in the authored order the
// starters use: [todo prefix] text [content tags] [props]. Dates emit `{date KEY: v}`, everything else
// `{prop KEY: v}`. Pure string assembly — no DOM, no promotion (the caller inserts this into a point).
function buildRow(shape, values, textValue) {
  const text = String(textValue == null ? '' : textValue).trim();
  if (!shape) return text;
  const vals = values || {};
  let s = (shape.todo ? '- [ ] ' : '') + text;
  for (const t of (shape.sharedTags || [])) s += ' #' + t;
  for (const p of (shape.props || [])) {
    const v = String(vals[p.key] == null ? '' : vals[p.key]).trim();
    if (p.sparse && !v) continue;   // #1658: a labour line leaves the parts column out, as its siblings do
    s += p.type === 'date' ? ` {date ${p.key}: ${v}}` : ` {prop ${p.key}: ${v}}`;
  }
  return s;
}

// #1240 phase 2: the STRUCTURED path. When a list's rows are PAGES (they have their own children — a
// series-bible character with trait/debt/wants, a scene), a flat row can't reproduce them, so "+ Add"
// STAMPS a fresh copy instead. The structure comes from the richest sibling as an implicit template,
// blanked to a scaffold: the title keeps only its tags (drops the specific name), a "label: value" child
// keeps its label and blanks the value, everything else empties. Pure; the clone/insert is the DOM half.
function _descCount(n) { let c = 0; for (const k of (n && n.children) || []) c += 1 + _descCount(k); return c; }
function richestStructuredSibling(children) {
  let best = null, bestN = 0;
  for (const c of (children || [])) {
    if (!c || !c.children || !c.children.length) continue;    // a "page" has children of its own
    if (/^\s*#{1,6}\s/.test(String(c.text || ''))) continue;  // a markdown-heading child is a SECTION, not a list-item page
    const n = _descCount(c);
    if (n > bestN) { bestN = n; best = c; }
  }
  return best;                                                 // null → the list is flat (or sections), use the values form / no door
}
function blankScaffoldText(text, isRoot) {
  const t = String(text == null ? '' : text);
  if (isRoot) return rowContentTags(t).map(x => '#' + x).join(' ');   // keep the tags, drop the specific name
  const m = t.match(/^\s*([^{[:\n]{1,40}:)/);                          // a "label:" prefix (trait:, debt:, who is here:)
  return m ? m[1] + ' ' : '';                                          // keep the label, blank the value; else empty
}
function blankScaffoldNode(node, isRoot) {
  node.text = blankScaffoldText(node.text, isRoot);
  // a blanked scaffold references no pills/props — clear the sidecars the cloned template carried
  for (const k of ['props', 'dice', 'markov', 'math', 'vars', 'grammar', 'est', 'rolltable', 'query', 'footnotes', 'seq']) if (Array.isArray(node[k])) node[k] = [];
  node.checked = false;
  for (const c of (node.children || [])) blankScaffoldNode(c, false);
  return node;
}

// #1240 phase 3: "Add a card" to a {shuffle:}/deck pill. A deck lives in node.grammar as a record
// { mode, items } (mode ∈ shuffle/cycle/once/stopping); adding a card appends to `items`, which round-trips
// to the `{shuffle: a | b | c}` shorthand on edit/export. Pure helpers; the append + form are the DOM half.
const DECK_MODES = ['shuffle', 'cycle', 'once', 'stopping'];
function findDeckRecord(node) {
  return ((node && node.grammar) || []).find(g => g && DECK_MODES.includes(g.mode) && Array.isArray(g.items)) || null;
}
function deckCardText(card, answer) {
  const clean = s => String(s == null ? '' : s).replace(/[|{}]/g, ' ').replace(/\s+/g, ' ').trim();  // | { } would break the deck
  const c = clean(card), a = clean(answer);
  return a ? c + ' (' + a + ')' : c;
}

// #1240 the DOM half (phase 1): a focused "Add another" dialog. Opened for a shaped list (a heading whose
// children share a template), it shows a values-only form — a description field plus one field per shared
// prop — and on submit assembles the row via buildRow and inserts it as a PROMOTED point (so its tags and
// {prop}/{date} pills go live and the totals move). Reuses the io-card modal + the .builder-form field
// styles; it is dialog-class per the verbosity plan (shown on explicit invoke at any tier, adding no
// at-rest chrome). The visible "+ Add" affordance (phase 1b) and a /-verb call straight into this; here it
// is reachable via openAddRowForm(headingId) for the live-drive. No new syntax — buildRow emits existing forms.
function rowNoun(contextNode, shape) {
  // The DISPLAYED text (pills resolved, markers gone), never node.text, or a `{= sum(honey)}` on the
  // heading leaks a raw `[[math:…]]` token into the dialog title, toast and aria-label. (#1658, #1526)
  let t = contextNode ? displayText(contextNode) : '';
  t = t.replace(ROW_TAG_RE, '').replace(/\s*\[[\/%xX \-]\]\s*$/, '').trim();
  if (t) return t;
  const tags = (shape && shape.sharedTags) || [];
  return tags.length ? tags[tags.length - 1] : 'item';
}
function createPromotedRow(parentNode, text, focus = true) {
  if (!parentNode) return null;
  pushUndo();                             // one Ctrl/Cmd+Z takes the new point away
  const n = mkNode(text);                 // canonical fresh point carrying the built shorthand text
  parentNode.children.push(n);            // append to the end of the shaped list
  promoteInlineShorthand(n);              // {prop}/{date} → live props (tags stay as #text); mirrors the load path
  buildIndex(root, null);                 // re-index so searches/rollups see the new point (like stampTemplate)
  markDirty();
  render();
  if (focus) focusNode(n.id);
  return n;
}
// #1240 phase 2 DOM half: stamp a blank scaffold of a structured sibling under its heading. Clones the
// implicit template (deepCloneNodeNewIds — new ids, internal [[#id|]] links remapped), blanks it to a
// fill-in scaffold, appends it, and lands the caret on the new title. Reuses the same insert path as
// createPromotedRow / stampTemplate.
function stampScaffold(headingNode, template) {
  if (!headingNode || !template) return null;
  const clone = deepCloneNodeNewIds(template);   // fresh ids + link remap (the #1233 clone fix)
  blankScaffoldNode(clone, true);
  headingNode.children.push(clone);
  promoteInlineShorthand(clone);                 // blanked text carries no pills; kept for parity/safety
  buildIndex(root, null);
  markDirty();
  render();
  focusNode(clone.id);
  return clone;
}
// Built on openInsertDialog (the shared dialog shell, UXP-247) so it inherits the draft-save, focus,
// escape/backdrop and button-order discipline every dialog shares — never a hand-rolled shell.
// ── #1438 / UXP-329: the keyboard route to "add a row like these" ────────────────────────────
// DOM-free. The "+ Add" door is mouse-only (every affordance is tabindex="-1" with no keydown
// path), so the keyboard route is a `/` command, as the guided-authoring proposal specified.
//
// From the caret, which list does "add another" mean? Two positions, one answer each:
//   - the caret is ON the container (a heading or bullet whose children are the list) -> that node
//   - the caret is on a ROW inside the list                                           -> its parent
// Returns the node to add to, or null when neither is a list (the caller then says why -- P4).
// The SHAPE check is deliberately not repeated here: openAddRowForm already infers it and flashes
// its own reason, and a second copy of that gate is the divergence trap.
function addRowTarget(node, parent) {
  if (node && (node.children || []).length >= 2) return node;   // on the container itself
  if (parent && (parent.children || []).length >= 2) return parent;   // on one of its rows
  return null;
}

function openAddRowForm(contextNodeId) {
  const ctx = nodeById(contextNodeId);
  if (!ctx) return;
  const shape = inferRowShape(ctx.children || [], knownStates(root));
  if (!shape) { flashHint('These points do not share a shape to copy yet'); return; }
  const noun = rowNoun(ctx, shape);
  const ph = t => t === 'number' ? 'a number' : (t === 'date' ? 'YYYY-MM-DD or today+3' : '');
  const fields = [{ key: '__text', label: 'Description', required: true }];
  for (const p of shape.props) fields.push({ key: p.key, label: p.key.charAt(0).toUpperCase() + p.key.slice(1), placeholder: ph(p.type) });
  openInsertDialog({
    icon: { fa: 'fa-solid fa-plus', fb: '＋' },
    title: 'Add to “' + noun + '”',
    draftKey: 'addrow:' + contextNodeId,
    submitLabel: 'Add',
    fields,
    onSubmit: vals => {
      const propVals = {};
      for (const p of shape.props) propVals[p.key] = String(vals[p.key] || '').trim();
      const rowText = buildRow(shape, propVals, String(vals.__text || '').trim());
      if (createPromotedRow(ctx, rowText)) flashHint('Added to ' + noun);   // openInsertDialog closes itself after onSubmit
    },
  });
}
// #1240 phase 1b: the VISIBLE front door. On a heading whose children share a shape, append a "+ Add"
// convenience that opens the values-only dialog — so a non-syntax user grows the list by pointing, never
// typing tags. The edit-pencil gating lives in CSS (.addrow-affordance; Lean hides it at rest, keyboard
// focus reveals it, always clickable); the tooltip is Guided-only; the caret is never stolen (mousedown
// preventDefault + a keyboard path alongside, P3-3). A Guided-only once-ever nudge points at it (#519).
// The doors are built ONCE, while a row is being built (buildRow's `!opts.searchCtx` line), and
// a text commit never rebuilds a row — exitEdit repaints `.node-content` innerHTML and repaintComputed
// Dependents does the same for its worklist, but the affordances live on the ROW, outside both. So a
// commit must refresh them explicitly, or a freshly typed priced list shows no `+ Total`. (#1281)
//
// WHICH rows a commit on `node` can change, as a pure rule (no DOM, no globals — the caller supplies
// the parent). The point itself, because its own `+ property` / `+ Card` doors read its own text; and
// its PARENT, because the parent's `+ Add` / `+ Total` / `+ Check` / `+ Variance` all read the shape
// inferred across its children, which this commit just altered. Deduped and null-safe so a point at
// the top level returns one id rather than a hole.
function affordanceDirtyIds(node, parent) {
  const out = [];
  for (const n of [node, parent]) if (n && n.id && !out.includes(n.id)) out.push(n.id);
  return out;
}

// The DOM half. Everything buildRow puts on a point OUTSIDE `.node-content` goes stale after a commit,
// because the only incremental repaints are `content.innerHTML = renderContentHTML(node)` in exitEdit
// and the same line in repaintComputedDependents:
//
//   .props-area         the property chips, due dates included (#1373). The brace is consumed into
//                       node.props, so without this the typed text vanishes and nothing replaces it.
//   .addrow-affordance  the + Add / + Total / + Check / + Variance doors — #1281.
//
// Rebuilt from the node in the same order buildRow uses, so one point cannot render two ways. Clears
// each piece first: a second commit would otherwise append the chips and the `+ Total` twice.
// Silently does nothing for a row that is not mounted (virtualization) — it will be built the normal
// way when it next mounts, which is the existing path and needs no help.
function refreshRowChrome(nodeId) {
  const node = nodeById(nodeId);
  if (!node) return;
  const div = document.querySelector(`.node[data-id="${CSS.escape(nodeId)}"]`);
  const row = div && div.querySelector(':scope > .node-row');
  if (!row) return;
  for (const el of row.querySelectorAll(':scope > .props-area, :scope > .addrow-affordance')) el.remove();
  if (hasVisibleProps(node)) row.appendChild(buildPropsArea(node));   // #494: timestamp-only props render nothing
  maybeAddRowAffordance(node, row); maybeAddFieldAffordance(node, row); maybeAddCardAffordance(node, row);
}

// May a door WRITE onto `node`? Not onto the document root: the top-level view renders no
// title for it, so + Total would write a sum into text nobody sees (P4). A
// zoomed point shows its text as the masthead, and a row shows its own, so only the root is out. (#1658)
function doorWritesShow(node, rootNode = root) {
  return !!node && node !== rootNode;
}

// ── #1240 phase 4: the doors of the point you are LOOKING AT ─────────────────────────────────
// DOM-free. Every "+ Add" / "+ Total" / "+ Check" / "+ Variance" door hangs off its parent's
// rendered row. The point you are looking AT — the document root, or the point you zoomed into —
// rendered row. The point you are looking AT (the document root, or the point you zoomed into)
// has no row in its own view (its title is the masthead), so its doors need a host:
//   - a shaped list under "## Groceries"        -> + Add, + Total, + Check
//   - zoom INTO that same heading               -> hosted by the view
//   - the same rows at the top level of a doc   -> hosted by the view
// Zooming in to work on precisely that list must not make the doors disappear (P1), and a blank
// document must not gate them behind first creating a parent heading.
//
// Returns the node whose doors the VIEW should host, or null when a rendered row already carries
// them (or when this view is not an outline at all).
function viewDoorHost(vp, opts = {}) {
  if (!vp || !vp.children || vp.children.length < 2) return null;   // maybeAddRowAffordance needs 2+ rows
  if (opts.corkOn) return null;        // the corkboard replaces the row list; its cards are not a shaped list
  if (opts.searchQuery) return null;   // a filtered view is not the list you would be adding to
  if (vp.type === 'base') return null; // a zoomed base is a table widget with its own controls
  return vp;
}

// The DOM half: give the view parent's doors a home at the END of the list they belong to. It
// calls the SAME maybe*Affordance builders the row path uses — deliberately not a copy of their
// gating, so the two placements cannot drift apart (the sibling-divergence trap). The host is
// dropped when nothing lands in it, so an ordinary prose outline grows no chrome.
function renderViewDoors(vp, container, opts = {}) {
  const host = viewDoorHost(vp, opts);
  if (!host) return null;
  const bar = document.createElement('div');
  bar.className = 'view-doors';
  maybeAddRowAffordance(host, bar, { noWrite: !doorWritesShow(host) });
  maybeAddFieldAffordance(host, bar);
  maybeAddCardAffordance(host, bar);
  if (!bar.children.length) return null;   // earned no doors — add no bar
  // The row path announces these as chrome on a point; here they act on the view, so the group
  // says which point they act on (P3: the control must be self-describing out of row context).
  bar.setAttribute('role', 'group');
  // The heading markers are syntax, not the name of the thing — a screen reader saying "Add to
  // hash hash Groceries" is the marker leaking into speech. displayText drops them AND
  // resolves a pill to its value. (#1658)
  const title = displayText(host);
  bar.setAttribute('aria-label', 'Add to ' + (title || 'this document'));
  container.appendChild(bar);
  return bar;
}

// Keep the view bar honest after an edit that changes the shape (a new property makes a column
// totalable). refreshRowChrome finds its target by `.node[data-id]`, which the view parent has
// none of in its own view, so without this the bar keeps offering a stale door.
function refreshViewDoors() {
  const container = document.getElementById('outline');
  if (!container) return;
  for (const el of container.querySelectorAll(':scope > .view-doors')) el.remove();
  const vp = zoomRoot.id ? nodeById(zoomRoot.id) : root;
  if (!vp) return;
  const bar = renderViewDoors(vp, container, { corkOn: !!(zoomRoot.id != null && vp.cards && !searchQuery), searchQuery });
  // The bar belongs at the end of the list, not after the backlinks/empty-state that follow it.
  const anchor = container.querySelector(':scope > #search-empty');
  if (bar && anchor) container.insertBefore(bar, anchor);
}

// ponytail: prefix collision (cost vs costume) at worst hides a duplicate door; harmless.
function columnSummed(node, k) {
  return (node.math || []).some(m => String(m.expr || '').replace(/\s/g, '').toLowerCase().includes('sum(' + k.toLowerCase()));
}
// The + Total door the function below would draw for KEY if `rows` were the point's list, or null. Pure.
function totalDoorLabel(node, key, rows) {
  if (columnSummed(node, key) || richestStructuredSibling(rows)) return null;
  const cols = (inferRowShape(rows, knownStates(root))?.props || []).filter(p => p.type === 'number').map(p => p.key);
  const col = cols.find(c => c.toLowerCase() === key.toLowerCase());
  return !col ? null : cols.length === 1 ? '+ Total' : '+ Total ' + col;
}
function maybeAddRowAffordance(node, row, opts = {}) {
  // A section heading — derived from the TEXT, not node.type: a `## Groceries` point renders as an H2 via
  // the content markdown while its node.type stays 'ul', so deriveTypeFromText is the reliable check.
  const isHeading = /^h[1-6]$/.test(deriveTypeFromText(node.text) || '');
  if (!node.children || node.children.length < 2) return;  // inferRowShape needs 2+ rows; cheap early out
  // A plain-BULLET parent (the section container users actually make) earns the doors too, but only
  // when its rows form a real NUMBER column (gated below); this cheap pre-filter skips the shape walk for an
  // ordinary prose outline (no propertied/computed child), so a normal outline never sprouts a door. (#1330)
  // #1797: a list of "label number" lines is the other way in: it has no property yet, only numbers.
  const bare = bareNumberRows(node.children);
  if (!isHeading && !bare && !node.children.some(c => (c.props || []).length || (c.math || []).length)) return;
  const template = richestStructuredSibling(node.children);            // structured rows (pages) → stamp a scaffold
  const shape = template ? null : inferRowShape(node.children, knownStates(root));  // flat rows → the values form
  // The "two number systems" nudge (#1317). If the rows carry a MATH PILL but no numeric property
  // column (so no + Total door can appear), teach the totalable form: a formula PROPERTY, which both shows
  // its result and rolls up. Fires once; only when every row has a math pill and none has a number column.
  if (!template && (!shape || !shape.props.some(p => p.type === 'number')) && node.children.every(c => (c.math || []).length))
    fireNudge('formula-prop', 'Tip: to total a column of computed values, write each line as a property, {prop cost: 60 * 3.50}, and a + Total door appears.');
  if (!template && !shape && !bare) return;                            // no usable shape either way → no door
  const numKeys = (shape ? shape.props : []).filter(p => p.type === 'number').map(p => p.key);
  // A heading earns the doors on ANY shape (a tag-only / to-do list still gets the + Add helper); a
  // plain bullet earns them only when there is a NUMBER column to total, so a tagged/checkbox outline stays
  // door-free unless the user deliberately made it a heading. (A structured-template list stays heading-only
  // too: template stamping is the #1240 heading behavior.) (#1330)
  if (!isHeading && !numKeys.length && (template || shape)) return;   // #1797: a bare-number list passes
  const noun = rowNoun(node, shape || { sharedTags: template ? rowContentTags(template.text) : [] });
  // One affordance builder so the caret-invariant guards (mousedown preventDefault+stopPropagation, a
  // keyboard path alongside) live in ONE place for the + Add and + Total doors alike. (#1278)
  const mkAff = (label, aria, onClick) => {
    const b = document.createElement('span');
    b.className = 'addrow-affordance';
    b.setAttribute('role', 'button');
    b.setAttribute('tabindex', '-1');
    b.setAttribute('aria-label', aria);
    if (isGuided()) b.title = aria;
    b.textContent = label;
    b.addEventListener('mousedown', e => { e.preventDefault(); e.stopPropagation(); });
    b.addEventListener('click', e => { e.stopPropagation(); onClick(); });
    b.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick(); } });
    row.appendChild(b);
  };
  const writes = fn => opts.noWrite ? () => flashHint('The top of a document has no line to show this on. Indent these points under a heading first.') : fn;
  // #1797: plain numbers, no column yet. The one door names the column, then converts and totals.
  if (!template && !shape) {
    mkAff('+ Total', 'Name the numbers in this list and total them', writes(() => openInsertDialog({
      icon: { fa: 'fa-solid fa-calculator', fb: '∑' },
      title: 'Total these numbers',
      submitLabel: 'Total',
      fields: [{ key: 'key', label: 'Column name (each point keeps its number under this name)', value: bareTotalKey(node), required: true }],
      validate: v => /^[A-Za-z_]\w*$/.test(String(v.key || '').trim()),
      onSubmit: v => {
        const key = String(v.key).trim();
        pushUndo();                      // the whole conversion is one undo step
        if (!totalBareRows(node, key)) return;
        promoteLoadedShorthand(node);    // every {prop}/{= sum} it wrote becomes a live pill
        buildIndex(root, null); markDirty(); render();
        flashHint('Totalling ' + key);
      },
    })));
    return;
  }
  const onAdd = template ? () => { if (stampScaffold(node, template)) flashHint('Added to ' + noun); }
                         : () => openAddRowForm(node.id);
  mkAff('+ Add', 'Add to ' + noun, onAdd);
  // table-view-proposal.md slice 1: see the list as a grid. It inserts a point rather than writing onto
  // `node`, so unlike the doors below it works at the top of a document too (#1658 does not apply).
  const tv = !template && listTableSpec(node, knownStates(root));
  if (tv) mkAff('+ Table view', 'Show list as table view: ' + noun, () => createListTableView(node, tv.cols));
  fireNudge('addrow-affordance', 'Tip: the + Add on a section grows the list without typing tags or braces');
  // Every door below WRITES onto `node` (#1658) (a sum, a check, a variance). Where its text is never
  // rendered (the document root) the result would be invisible, so the door stays (P2) but refuses
  // with the way out instead of a "Totalling" toast over nothing (P4). (writes is defined above.)
  // "Add up a column here" (#1281): when the flat rows carry a number property, a
  // point-and-click door totals that column with a child-scoped {= sum(KEY)} (correct on THIS heading, no
  // scope recall, no braces typed). One number column -> "+ Total"; several -> one door each. Skip a
  // column already summed (checked against the promoted math records, since the text holds a token by then).
  // (numKeys computed above, since #1330 gates the plain-bullet case on it.)
  for (const key of numKeys) {
    if (columnSummed(node, key)) continue;
    mkAff(numKeys.length === 1 ? '+ Total' : '+ Total ' + key, 'Total the ' + key + ' column', writes(() => {
      node.text = node.text.replace(/\s+$/, '') + ' {= sum(' + key + ')}';
      promoteLoadedShorthand(node);      // {= sum(KEY)} -> a live math pill, the load path's promoter
      buildIndex(root, null); markDirty(); render();
      flashHint('Totalling ' + key);
    }));
  }
  // Check door: the sum/CHECK half ("trust the numbers"). One "+ Check" (#1281)
  // on the first number column opens the check dialog with the scary part already written (sum(KEY) <= ),
  // so the user supplies only the limit; the check then flags the heading when the column crosses it.
  // Skipped when the heading already carries a check, so the door never fights an existing one.
  if (numKeys.length && !checkExprOf(node)) {
    mkAff('+ Check', 'Add a check on the ' + numKeys[0] + ' column', writes(() => openCheckDialog(node.id, null, 'sum(' + numKeys[0] + ') <= ')));
  }
  // Variance door (#1312): quote-vs-actual. On a section with EXACTLY two
  // number columns, one click writes the over/under with no hand-authoring: a per-row {= B - A} (a
  // property is a variable, so each row reads its own two numbers) and a total {= sum(B) - sum(A)} on the
  // heading. Columns in document order are A (e.g. quote) then B (e.g. actual), so a positive result is
  // over. Skipped once a variance (any `- sum(` on the heading) exists, so the door never doubles up.
  if (numKeys.length === 2 && !shape.props.some(p => p.sparse) && !(node.math || []).some(m => /-\s*sum\(/.test(String(m.expr || '')))) {
    const [a, b] = numKeys;
    const has = (c, k) => (c.props || []).some(p => (p.key || '').trim().toLowerCase() === k.toLowerCase());
    mkAff('+ Variance', 'Add the ' + b + ' minus ' + a + ' variance (over or under)', writes(() => {
      for (const c of node.children) if (has(c, a) && has(c, b)) { c.text = c.text.replace(/\s+$/, '') + ' {= ' + b + ' - ' + a + '}'; promoteLoadedShorthand(c); }
      node.text = node.text.replace(/\s+$/, '') + ' {= sum(' + b + ') - sum(' + a + ')}';
      promoteLoadedShorthand(node);
      buildIndex(root, null); markDirty(); render();
      flashHint('Added ' + b + ' minus ' + a + ' variance');
    }));
  }
}
// #1240 phase 3 DOM half: append a card to a deck record + re-render (round-trips to the shuffle shorthand).
function addDeckCard(nodeId, card, answer) {
  const rec = findDeckRecord(nodeById(nodeId));
  const text = deckCardText(card, answer);
  if (!rec || !text) return false;
  rec.items.push(text);
  markDirty();
  render();
  return true;
}
function openAddCardForm(nodeId) {
  if (!findDeckRecord(nodeById(nodeId))) return;
  openInsertDialog({
    icon: { fa: 'fa-solid fa-clone', fb: '🃏' },
    title: 'Add a card',
    draftKey: 'addcard:' + nodeId,
    submitLabel: 'Add',
    fields: [
      { key: 'card', label: 'Card', required: true },
      { key: 'answer', label: 'Answer (optional, shown in parentheses)' },
    ],
    onSubmit: vals => { if (addDeckCard(nodeId, vals.card, vals.answer)) flashHint('Card added'); },
  });
}
// The "+ Card" door on a line that carries a deck pill — same affordance class + verbosity gating as "+ Add".
function maybeAddCardAffordance(node, row) {
  if (!findDeckRecord(node)) return;
  const btn = document.createElement('span');
  btn.className = 'addrow-affordance';
  btn.setAttribute('role', 'button');
  btn.setAttribute('tabindex', '-1');
  btn.setAttribute('aria-label', 'Add a card to this deck');
  if (isGuided()) btn.title = 'Add a card';
  btn.textContent = '+ Card';
  // caret invariant: preventDefault stops focus theft; stopPropagation stops the press bubbling to the
  // point's own mousedown, which would enter edit mode on the deck line instead of opening the dialog.
  btn.addEventListener('mousedown', e => { e.preventDefault(); e.stopPropagation(); });
  btn.addEventListener('click', e => { e.stopPropagation(); openAddCardForm(node.id); });
  btn.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openAddCardForm(node.id); } });
  row.appendChild(btn);
  fireNudge('addcard-affordance', 'Tip: + Card adds to a deck without editing the pipe list');
}

// ─── builder embedded forms ──────────────────────────────────────────────────
// Commands that need a dialog get a mini-form rendered in the builder's right
// pane instead. The form replaces the GUIDE entry. On submit: strips the trigger
// text, inserts/applies the result, and closes the builder.

const BUILDER_FORMS = {
  // @link: URL + display text
  'link': { fields: [
    { name:'url', label:'URL', type:'text', required:true },
    { name:'text', label:'Display text', type:'text' },
  ], insert: vals => '[' + (vals.text || vals.url) + '](' + vals.url + ')' },
  // @image: URL + alt text + width (#992). The width modes live on the markdown title field;
  // the SELECT here is the door (P2-3: no syntax-only capability), and its options are the
  // literal title keywords, so using the form teaches the syntax. `point` is the default and
  // emits no title at all, keeping the plain insert unchanged.
  'image': { fields: [
    { name:'url', label:'Image URL', type:'text', required:true },
    { name:'alt', label:'Alt text', type:'text' },
    { name:'width', label:'Width', type:'select', options:['point','wide','full'] },
    { name:'scale', label:'Scale (of the point width)', type:'select', options:['','50%','75%','100%','125%','150%','200%'] },
  ], insert: vals => {
    const w = (vals.width && vals.width !== 'point') ? vals.width : '';
    const sc = String(vals.scale || '').trim();
    const t = [w, sc].filter(Boolean).join(' ');
    return '![' + (vals.alt || '') + '](' + vals.url + (t ? ' "' + t + '"' : '') + ')';
  } },
  // @table: rows × cols number inputs (insert path only; /table uses slash-menu size picker)
  '@table': { fields: [
    { name:'rows', label:'Rows', type:'number', min:1, max:8 },
    { name:'cols', label:'Columns', type:'number', min:1, max:8 },
  ], block: true, insert: vals => starterTableText(+(vals.rows||3), +(vals.cols||3)) },
  // @convert: amount + from/to units → a live {= convert()} math pill (built-in units, or /units-defined).
  // An unknown unit resolves to null → the existing #ERR pill (P4), so no client-side validation here.
  'convert': { fields: [
    { name:'amount', label:'Amount', type:'number', required:true },
    { name:'from', label:'From unit', type:'text', required:true, placeholder:'km' },
    { name:'to', label:'To unit', type:'text', required:true, placeholder:'mi' },
  ], insert: vals => '{= convert(' + (vals.amount || '0') + ', ' + String(vals.from).trim() + ', ' + String(vals.to).trim() + ')}' },
  // @meter: value/max (each a literal, a child-property name, a {var} ref, or a live expression like
  // words(subtree)) + a style. max blank → out of 100. Style is a SELECT, not free text: an unknown
  // trailing word invalidates the whole meter (parseMeter → null → {meter?}), so it must be
  // constrained. Surfaces the prop/var-backed forms, the writing-goal expression form, and the seven
  // icon styles.
  'meter': { fields: [
    { name:'value', label:'Value', type:'text', required:true, placeholder:'8, hp, or words(subtree)' },
    { name:'max', label:'Max (blank = out of 100)', type:'text', placeholder:'12, hpmax, or a goal like 1000' },
    { name:'style', label:'Style', type:'select', options:['bar','dots','boxes','hearts','skulls','stars','shields','droplets'] },
  ], insert: vals => {
    const v = String(vals.value).trim();
    const m = String(vals.max || '').trim();
    const s = (vals.style && vals.style !== 'bar') ? ' ' + vals.style : '';
    return '{meter: ' + v + (m ? '/' + m : '') + s + '}';
  } },
};

function showBuilderForm(cmd, pane, cfgOverride) {
  const cfg = cfgOverride || BUILDER_FORMS[cmd.id];
  if (!cfg) return false;
  let html =
    '<div class="builder-form">' +
      '<div class="builder-form-title">' + escHtml(cmd.label) + '</div>' +
      '<div class="builder-form-desc">' + escHtml(cmd.desc || '') + '</div>';
  for (const f of cfg.fields) {
    const fid = 'bf-' + f.name;   // associate <label for> ↔ <input id> so the field is named (P3-1)
    // A `select` field constrains the value to a fixed option set (e.g. meter style, where a free-text
    // typo would invalidate the whole pill). Reads back through the same [data-bf]/.value path as an
    // input, so builderFormApply and the UXP-180 draft-save need no change.
    const control = f.type === 'select'
      ? '<select class="builder-field-input" id="' + fid + '" data-bf="' + f.name + '"' + (f.required ? ' aria-required="true"' : '') + '>' +
          (f.options || []).map(o => '<option value="' + escAttr(o) + '">' + escHtml(o) + '</option>').join('') +
        '</select>'
      : '<input class="builder-field-input" id="' + fid + '" type="' + (f.type || 'text') + '" placeholder="' + escAttr(f.placeholder || f.label) + '" data-bf="' + f.name + '"' + (f.required ? ' aria-required="true" required' : '') + '>';
    html += '<div class="builder-field">' +
      '<label class="builder-field-label" for="' + fid + '">' + escHtml(f.label) + (f.required ? ' <span class="builder-field-req" aria-hidden="true">*</span>' : '') + '</label>' +
      control +
    '</div>';
  }
  html += '<div class="builder-form-actions">' +
    '<button class="builder-form-submit" type="button">Insert</button>' +
    '<button class="builder-form-cancel" type="button">Cancel</button>' +
  '</div></div>';
  pane.innerHTML = html;
  // Focus first input
  const first = pane.querySelector('.builder-field-input');
  if (first) first.focus();
  _builderFormCmd = cmd;
  // UXP-180: pre-populate fields from saved drafts
  const drafts = _builderFormDrafts[cmd.id];
  if (drafts) {
    for (const f of cfg.fields) {
      if (drafts[f.name] !== undefined) {
        const input = pane.querySelector('[data-bf="' + f.name + '"]');
        if (input) input.value = drafts[f.name];
      }
    }
  }
  // Submit handler
  pane.querySelector('.builder-form-submit').addEventListener('click', () => builderFormApply(cmd, pane));
  pane.querySelector('.builder-form-cancel').addEventListener('click', () => {
    // UXP-180: save non-empty field values as drafts before dismissing
    const vals = {};
    let hasAny = false;
    for (const f of cfg.fields) {
      const input = pane.querySelector('[data-bf="' + f.name + '"]');
      if (input && input.value.trim()) { vals[f.name] = input.value.trim(); hasAny = true; }
    }
    if (hasAny) _builderFormDrafts[cmd.id] = vals;
    else delete _builderFormDrafts[cmd.id];
    _builderFormCmd = null;
    renderBuilderPane(cmd);
    // #1877: the form held focus and is gone now, so hand it to the builder search, as the form's cancel does
    const searchEl = ioCard.querySelector('.builder-search');
    if (searchEl && searchEl.isConnected) focusOnOpen(searchEl, ioCard);
  });
  return true;
}

function builderFormApply(cmd, pane) {
  const cfg = BUILDER_FORMS[cmd.id] || BUILDER_FORMS['@' + cmd.id];
  if (!cfg) return;
  const vals = {};
  for (const f of cfg.fields) {
    const el = pane.querySelector('[data-bf="' + f.name + '"]');
    const v = (el?.value || '').trim();
    if (f.required && !v) { announce(f.label + ' is required'); el?.focus(); return; }   // P4: no silent refocus
    vals[f.name] = v;
  }
  const st = builderState;
  const node = nodeById(st.nodeId);
  if (!node || !st.content) { closeBuilder(); return; }
  const result = cfg.insert(vals);
  // Cut the trigger from node.text, never from the DOM (builderSpliceText), then insert as every @ command does.
  node.text = stripTriggerRun(builderSpliceText(node), builderSpliceOffset(node, st.offset), st.query.length).text;
  st.content.innerHTML = editModeHTML(node);
  markDirty();
  heldPlace = st;
  closeBuilder();
  (cfg.block ? applyBlockInsertion : applyInlineInsertion)(st.nodeId, st.offset, result);
}
// ─── builder nested dialog helpers ───────────────────────────────────────────

function builderRestoreTrigger() {
  const rs = dialogSession.form?.trigger;
  if (!rs) return;
  rs.node.text = rs.text;
  rs.content.innerHTML = editModeHTML(rs.node);
  markDirty();
  dialogSession.closeForm();
}

// The text a builder apply must splice, and the offset in ITS coordinate space. (#1396)
//
// The builder TAKES FOCUS, so the row it was opened from has already left edit mode and REFOLDED by
// the time a command applies. editableText(content) would return the pill's RENDERED glyphs
// (display-mode HTML carries no data-token for it to read), and st.offset was measured in the
// unfolded edit-mode space, so splicing the DOM text would write the glyphs back as the point's text
// and prune the pill's record.
//
// node.text is the truth on both sides of that boundary, and foldedOffsetFor the translator. It is the
// IDENTITY while the node is still unfolded, so this is ONE rule for both states.
function builderSpliceText(node) { return node.text; }
// Except inside a link's label, where the trigger to cut really stands: an insert goes after the link, a cut must not.
function builderSpliceOffset(node, offset) { const p = foldedPlace(node, offset); return p.label ? p.at - p.left : p.at; }

function showNestedDialog(cmd, pane) {
  if (!builderState) return;
  const st = builderState;
  const node = nodeById(st.nodeId);
  if (!node || !st.content) return;
  const currentText = builderSpliceText(node);                       // #1396
  const off = builderSpliceOffset(node, st.offset);
  const trigger = { text: currentText, node, content: st.content, offset: off, queryLen: st.query.length };
  const cancel = () => { builderRestoreTrigger(); renderBuilderPane(cmd); const searchEl = ioCard.querySelector('.builder-search'); if (searchEl && searchEl.isConnected) focusOnOpen(searchEl, ioCard); };
  dialogSession.openForm({ pane, cmd, trigger, cancel });
  node.text = stripTriggerRun(currentText, off, st.query.length).text;
  st.content.innerHTML = editModeHTML(node);   // no caret here: setting one would take focus from the window
  markDirty();
  insertInlineArtifact(cmd.id, st.nodeId, st.content, st);
}

// Keep the toolbar Command-browser button's pressed state in sync with the modal.
function syncBuilderBtn() {
  const btn = document.getElementById('btn-builder');
  if (!btn) return;
  const on = ioCard.classList.contains('builder-open');
  btn.setAttribute('aria-pressed', String(on));
  btn.classList.toggle('active', on);
}

// The builder's visible front door (UXP-178): open it WITHOUT a typed /@{ trigger, from the
// toolbar button, the /builder verb, or Ctrl/Cmd+K — in any verbosity tier (explicit intent is
// honored regardless of the Guided-only typed-trigger gate). It resolves the point the user means,
// enters edit with the caret at END of text, and sets builderState.offset there with query:'', so the
// shared strip removes nothing (it slices past the end) — see openBuilder/applyBuilder.
function launchBuilder() {
  if (ioCard.classList.contains('builder-open')) {   // toggle off: a cancel, but its own search is dropped, not handed back
    if (!builderState?.trigger) document.querySelector('.builder-search').value = '';
    closeBuilder(true); return;
  }
  let id = captureCurrentPointId();                              // active edit → row cursor → anchor
  if (!id) id = root.children[0] && root.children[0].id;         // fallback: the first point
  const node = id && nodeById(id);
  if (!node) { flashHint('Add a point first, then open the command browser'); return; }
  if (node.type === 'base') { flashHint('Open All commands from a text point'); return; }
  const el = document.querySelector(`.node-content[data-id="${id}"]`);
  if (!el) return;
  armChromeReturn();
  const back = chromeReturn?.id === id ? chromeReturn.offset : null;   // where a cancel puts the caret
  if (!el.dataset.editing) enterEdit(el, node);
  el.focus();
  const end = editableText(el).length;
  try { setCaretByOffset(el, end); } catch (_) {}
  builderState = { nodeId: id, content: el, trigger: null, offset: end, query: '', rawArg: '', back };
  openBuilder(null);
}

function openBuilder(trigger) {
  if (!builderState) return;
  // Re-entrancy guard: if the builder is already open (e.g., IME composition fires
  // input event while builder is active), don't rebuild and destroy user state.
  if (ioCard.classList.contains('builder-open')) return;
  // Hide inline menus — the builder replaces them
  hideSlashMenu(); hideBraceMenu();
  armChromeReturn();
  ioCard.classList.add('builder-open');
  ioCard.setAttribute('aria-label', 'All commands');
  ioCard.setAttribute('aria-labelledby', 'builder-title');   // UXP-181
  syncBuilderBtn();
  const cmds = builderCmdPool(trigger);
  // Seed the filter with the query the trigger already consumed (checkSlash passes it in
  // builderState.query). MID-LINE the #1108 guard suppresses the bare trigger, so the FIRST word
  // character is what opens the builder; it lands in node.text and, with an empty filter, `/note`
  // would filter on "ote" and Enter would pick Quote. (#1396)
  //
  // rawArg is deliberately NOT folded in here: it is carried separately on builderState and re-joined
  // by the apply path, and doubling it would re-introduce the ":value" twice.
  let filterQ = (builderState && builderState.query) || '';
  // trigger === null is the front-door launch (toolbar / verb / Ctrl+K): show every command.
  const title = trigger === '/' ? 'Point commands' : trigger === '@' ? 'Insert commands'
              : trigger === '{' ? 'Pill picker' : 'All commands';

  ioCard.innerHTML =
    '<div class="builder-wrap">' +
      '<div class="builder-header" role="search">' +
        '<span class="builder-title" id="builder-title" role="heading" aria-level="2">' + escHtml(title) + '</span>' +
        '<button type="button" class="guide-close close-btn" title="Close (Esc)" aria-label="Close commands"></button>' +
        '<span class="builder-search-wrap">' +
          '<input class="guide-search builder-search" type="search" placeholder="' + (IS_TOUCH ? 'Search commands…' : 'Search commands. Enter to insert') + '" aria-label="Search commands" data-first>' +
          '<span class="builder-search-ghost" aria-hidden="true"></span>' +
        '</span>' +
        '<button class="builder-insert-btn" type="button" aria-label="Insert selected command">Insert</button>' +
      '</div>' +
      '<div class="builder-body">' +
        '<div class="builder-nav" role="listbox" aria-label="Commands"></div>' +
        '<div class="builder-pane guide-pane" tabindex="-1" role="document" aria-label="Command detail"></div>' +
      '</div>' +
    '</div>';
  // the backdrop is a CANCEL: hand typed text back (#1108); #1024
  dialogSession.open(() => closeBuilder(true), { to: builderState.content });

  const searchEl = ioCard.querySelector('.builder-search');
  const nav = ioCard.querySelector('.builder-nav');
  const pane = ioCard.querySelector('.builder-pane');
  const insertBtn = ioCard.querySelector('.builder-insert-btn');
  const closeBtn = ioCard.querySelector('.guide-close');
  setIcon(closeBtn, { fa: 'fa-solid fa-xmark', fb: '✕' });
  closeBtn.addEventListener('click', () => dialogSession.cancel());
  // Show the seeded query, so the box reads what the user typed. Otherwise the filter and the
  // visible field disagree and the user cannot tell why the wrong command is highlighted. (#1396)
  if (filterQ) searchEl.value = filterQ;

  let activeIdx = 0;
  let liveSuppress = true;   // UXP-173: suppress aria-live announcement on initial render
  // Has the list ALREADY been empty? (#1474) The empty state is announced on the way in, not on
  // every keystroke that leaves it empty. Scoped to this builder session, so re-opening speaks.
  let _builderWasEmpty = false;
  // The command sentence last spoken. Only a different selection, or recovery from empty, is worth
  // saying; re-reading the description under every typed letter is noise. (#1660)
  let _builderLastSaid = null;

  // In Guided (the DEFAULT tier) this search box IS the command line: `/` matches every
  // command, so the builder opens on the trigger char alone and every keystroke after it lands
  // here, not in the point. It therefore has to speak the same `verb:value` grammar the inline
  // menu does (see builderFilterPool). (#1106)
  function visibleCmds() { return builderFilterCmds(cmds, filterQ, (builderState && builderState.trigger) || '/'); }

  function renderNav() {
    const vis = visibleCmds();
    let html = '';
    let lastSection = null;
    vis.forEach((cmd, i) => {
      if (cmd._section !== lastSection) {
        html += '<div class="builder-section-hdr">' + escHtml(cmd._section) + '</div>';
        lastSection = cmd._section;
      }
      // tabindex="-1" makes the option programmatically focusable — without it every
      // item.focus() in the nav/search handlers is a no-op, so arrow-nav never enters the
      // list and the Arrow/Home/End/PageUp/PageDown handler below is unreachable.
      // The row carries its description and typed form, not just its label: Guided is the
      // DEFAULT tier and the one aimed at beginners, and `/` routes it here instead of to
      // #slash-menu, so it must teach at least as much as Standard. Same `.cmd-info` shape the
      // slash menu uses. (UXP-250)
      const typed = cmd.ex ? cmd.ex : (cmd.trigger || '') + cmd.id;
      html += '<div class="builder-item' + (i === activeIdx ? ' active' : '') + '" tabindex="-1" data-i="' + i + '" role="option" aria-selected="' + (i === activeIdx ? 'true' : 'false') + '">' +
        '<span class="cmd-icon"></span>' +
        '<span class="cmd-info">' +
          '<span class="cmd-label">' + escHtml(cmd.label) + '</span>' +
          '<span class="cmd-desc">' + escHtml(cmd.desc || '') + '</span>' +
        '</span>' +
        '<span class="builder-typed">' + escHtml(typed) + '</span>' +
      '</div>';
    });
    if (!html) html = '<div class="builder-no-results">No commands match your search.</div>';
    nav.innerHTML = html;
    nav.querySelectorAll('.cmd-icon').forEach((el, i) => setIcon(el, { fa: vis[i].fa || '', fb: vis[i].icon || vis[i].trigger || '{' }));
  }

  // The empty-state words, read back off the RENDERED node rather than re-spelled, so the
  // announcement cannot drift from what is on screen (the announceOverlayCount precedent). (#1474)
  function builderEmptyMessage() {
    return (nav.querySelector('.builder-no-results')?.textContent || 'No commands match your search.').trim();
  }

  function syncActive() {
    const vis = visibleCmds();
    insertBtn.disabled = !vis.length;
    if (activeIdx >= vis.length) activeIdx = Math.max(0, vis.length - 1);
    const items = nav.querySelectorAll('.builder-item');
    items.forEach((it, i) => { it.classList.toggle('active', i === activeIdx); it.setAttribute('aria-selected', String(i === activeIdx)); });
    const active = items[activeIdx];
    if (active) active.scrollIntoView({ block: 'nearest' });
    if (activeIdx < vis.length) {
      // Keep active dialog/form in the pane while browsing — only update
      // when no form is showing (user is viewing GUIDE entries).
      if (!dialogSession.form && !pane.querySelector('.builder-form, .io-foot')) {
        renderBuilderPane(vis[activeIdx]);
      }
    }
    // UXP-173: announce selected command via aria-live (suppressed on initial render)
    if (!liveSuppress) {
      const cmd = vis[activeIdx];
      if (cmd) {
        const msg = builderCmdSay(cmd);
        if (msg !== _builderLastSaid) announce(msg);
        _builderLastSaid = msg;
        _builderWasEmpty = false;
      } else if (!_builderWasEmpty) {
        // The list emptying is a state change: the live region must not keep naming a command
        // that is no longer in the list, over an empty list where Enter does nothing (P4). Only on
        // the TRANSITION into empty: announce() clears and re-sets to force a re-read, so repeating
        // it on every further keystroke would be a stutter. (#1474)
        announce(builderEmptyMessage());
        _builderWasEmpty = true;
        _builderLastSaid = null;   // #1660: recovery names the command again, even the same one
      }
    }
    liveSuppress = false;
  }

  function applyBuilder() {
    const vis = visibleCmds();
    if (!vis.length) return;
    const cmd = vis[activeIdx];
    if (!cmd) return;
    // Another command's form is up and has cut the trigger: put it back, or this one cuts the text after it.
    if (dialogSession.form && dialogSession.form.cmd !== cmd) builderRestoreTrigger();
    // Commands with embedded forms: show the form in the right pane instead
    // of applying immediately. The form's submit handler does the insert + close.
    const formCfg = BUILDER_FORMS[cmd.id] || BUILDER_FORMS['@' + cmd.id];
    if (formCfg) {
      if (formIsUp()) enterPane(); else showBuilderForm(cmd, pane, formCfg);
      return;
    }
    // (#1267) A Patterns recipe drops a whole working line/block below (or into an empty current point),
    // never a pill spliced at the caret. Strip any typed trigger run first so an "@budget" search does
    // not survive in the point, then hand off to insertRecipe.
    if (cmd.type === 'pattern' && cmd._recipe) {
      const pst = builderState, pnode = nodeById(pst.nodeId);
      if (pnode && pst.content) {
        pnode.text = stripTriggerRun(builderSpliceText(pnode),        // #1396
          builderSpliceOffset(pnode, pst.offset), pst.query.length).text;
      }
      // insertRecipe focuses the dropped point and selects its first value, so disarm the chrome-return
      // BEFORE closing: closeBuilder schedules it a frame out, where it would put the caret back in the
      // point the builder was opened from and the selection would never land.
      // Same reason closeBuilder disarms it after builderRestoreTrigger.
      chromeReturn = null;
      closeBuilder();
      insertRecipe(cmd._recipe, pst.nodeId);
      return;
    }
    const st = builderState;
    const node = nodeById(st.nodeId);
    if (!node || !st.content) { closeBuilder(); return; }
    // Commands that open the standard dialog harness: render the dialog form
    // in the right pane via openForm so it stays embedded in the builder. A direct insert
    // (UXP-336) is not one: it falls through to the shared strip + closeBuilder + insert below, so
    // it lands once, the builder closes, and the caret is in the point rather than behind the modal.
    if (builderPaneKind(cmd) === 'dialog') {
      // If form is already showing from browse, just submit it
      if (dialogSession.form?.ok?.disabled === false) { dialogSession.form.ok.click(); return; }
      if (dialogSession.form) { pane.querySelector('input, textarea, .tpl-pick')?.focus(); return; }   // up, but not ready
      // Otherwise strip trigger text and open the form
      const currentText = builderSpliceText(node);                   // #1396
      const dOff = builderSpliceOffset(node, st.offset);
      const trigger = { text: currentText, node, content: st.content, offset: dOff, queryLen: st.query.length };
      const cancel = () => { builderRestoreTrigger(); renderBuilderPane(cmd); if (searchEl && searchEl.isConnected) focusOnOpen(searchEl, ioCard); };   // #1464: focus returns with the pane
      dialogSession.openForm({ pane, cmd, trigger, cancel });
      node.text = stripTriggerRun(currentText, dOff, st.query.length).text;
      st.content.innerHTML = editModeHTML(node);
      markDirty();
      insertInlineArtifact(cmd.id, st.nodeId, st.content, st);
      return;
    }
    // /-commands are fully handled by slashApply, including every `:value` arm, so delegate
    // BEFORE the shared strip, since slashApply strips its own text. Not gated on `slashState`:
    // checkSlash's guided fork nulls it via hideSlashMenu before opening the builder, so the state is
    // synthesized here. That makes Guided and Standard share ONE apply path, which is the P1 point. (#1106)
    if (cmd.trigger === '/') {
      // stripLen is the NODE-text query length: 0 in Guided (only `/` reached the point, the rest
      // was typed into the search box), the real length when the text carries the verb, and a
      // no-op strip for the front door (launchBuilder parks offset at end of text). The parsed
      // value rides in query/rawArg, which is where slashApply's per-verb arms read it.
      const seed = { nodeId: st.nodeId, content: st.content, slashOffset: st.offset,
                     query: st.argQuery || st.query || '', rawArg: st.argRaw || st.rawArg || '',
                     stripLen: (st.query || '').length, tailInsert: st.argTail || '', trigger: '/' };
      closeBuilder();
      if (!slashState) slashState = seed;
      slashState.matches = [cmd]; slashState.activeIdx = 0;
      slashApply(); return;
    }
    // Strip the trigger text from the node (non-dialog commands) — shared strip math.
    // node.text at the folded offset (see builderSpliceText), or a pill on this point is
    // overwritten by its own rendered glyphs. (#1396)
    const currentText = builderSpliceText(node);
    const spliceOff = builderSpliceOffset(node, st.offset);
    node.text = stripTriggerRun(currentText, spliceOff, st.query.length).text;
    st.content.innerHTML = editModeHTML(node);
    try { setCaretByOffset(st.content, spliceOff); } catch (_) {}
    markDirty();
    // Commands that fall through to the / block-command path (non-@{</>) or
    // brace-forms also close the builder before applying.
    closeBuilder();
    // Apply the selected command
    if (cmd.trigger === '/' || cmd.trigger === '@') {
      if (cmd.trigger === '/') {
        applyBlockCmd(cmd.id, st.nodeId, node, st.content);
      } else {
        insertInlineArtifact(cmd.id, st.nodeId, st.content, st);
      }
    } else if (cmd.trigger === '{' && cmd._brace) {
      // Insert the brace scaffold — fall through to blink in content
      const cur = nodeById(st.nodeId);
      if (cur) {
        cur.text = stripTriggerRun(currentText, spliceOff, st.query.length, cmd._brace.insert).text;
        st.content.innerHTML = editModeHTML(cur);
        try {
          const caret = spliceOff + cmd._brace.sel[0];
          setCaretByOffset(st.content, caret);
          // Select the scaffold's placeholder so the first keystroke replaces it, as the inline { menu
          // does (braceApply).
          if (cmd._brace.sel[1] > cmd._brace.sel[0])
            selectLogicalRange(st.content, spliceOff + cmd._brace.sel[0], spliceOff + cmd._brace.sel[1]);
        } catch (_) {}
        markDirty();
        scheduleReconcile();
      }
    }
  }

  renderNav();
  renderBuilderPane(cmds[0] || null);
  syncActive();

  // Click: select a command
  nav.addEventListener('click', e => {
    const item = e.target.closest('.builder-item');
    if (!item) return;
    activeIdx = parseInt(item.dataset.i, 10);
    syncActive();
    const vis = visibleCmds();
    if (vis.length && vis[activeIdx]) loadPaneForCmd(vis[activeIdx]);
    item.focus();
  });
  // Double-click or Ctrl+click: apply immediately
  nav.addEventListener('dblclick', e => {
    const item = e.target.closest('.builder-item');
    if (item) applyBuilder();
  });
  // Keyboard nav
  nav.addEventListener('keydown', e => {
    const vis = visibleCmds();
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (vis.length) { activeIdx = Math.min(activeIdx + 1, vis.length - 1); syncActive(); nav.querySelector('.builder-item.active')?.focus(); }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (vis.length && activeIdx > 0) { activeIdx = Math.max(activeIdx - 1, 0); syncActive(); nav.querySelector('.builder-item.active')?.focus(); }
      else { activeIdx = 0; searchEl.focus(); }
    } else if (e.key === 'Home') {
      e.preventDefault();
      if (vis.length) { activeIdx = 0; syncActive(); nav.querySelector('.builder-item.active')?.focus(); }
    } else if (e.key === 'End') {
      e.preventDefault();
      if (vis.length) { activeIdx = vis.length - 1; syncActive(); nav.querySelector('.builder-item.active')?.focus(); }
    } else if (e.key === 'PageUp') {
      e.preventDefault();
      if (vis.length) { activeIdx = Math.max(0, activeIdx - 8); syncActive(); nav.querySelector('.builder-item.active')?.focus(); }
    } else if (e.key === 'PageDown') {
      e.preventDefault();
      if (vis.length) { activeIdx = Math.min(vis.length - 1, activeIdx + 8); syncActive(); nav.querySelector('.builder-item.active')?.focus(); }
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      enterPane();
    } else if (e.key === 'Enter') {
      if (e.target.closest && e.target.closest('button')) return;   // #1464: see the pane handler
      e.preventDefault();
      applyBuilder();
    } else if (e.key === 'Tab' && !e.shiftKey) {
      e.preventDefault();
      enterPane();
    } else if (e.key === 'Escape') {
      e.stopPropagation();
      builderStepBack();
    }
  });
  // Pane: Shift+Tab back to nav, Escape closes
  pane.addEventListener('keydown', e => {
    if (e.key === 'ArrowLeft' || (e.key === 'Tab' && e.shiftKey)) {
      e.preventDefault();
      const active = nav.querySelector('.builder-item.active');
      if (active) active.focus();
    } else if (e.key === 'Tab' && !e.shiftKey && e.target === pane) {
      e.preventDefault();
      searchEl.focus();
    } else if (e.key === 'Enter') {
      // A focused BUTTON already does the right thing with Enter (the browser fires its click).
      // Hijacking Enter here would make Tab-to-Cancel-then-Enter submit the form. Let any button
      // keep its native activation. (#1464)
      if (e.target.closest && e.target.closest('button, .guide-entry-title')) return;   // a topic title: nothing to insert
      e.preventDefault();
      if (dialogSession.form?.ok?.disabled === false) { dialogSession.form.ok.click(); }
      else if (pane.querySelector('.builder-form-submit')) { builderFormApply(visibleCmds()[activeIdx], pane); }
      else applyBuilder();
    } else if (e.key === 'Escape') {
      e.stopPropagation();
      builderStepBack();
    }
  });
  // Load dialog form or GUIDE entry when pane receives focus (Tab/Right from search or nav)
  function loadPaneForCmd(cmd) {
    if (formIsUp()) return;   // loading it again would drop what was typed in it
    // UXP-180: save active form drafts before switching to a new command
    if (_builderFormCmd && pane.querySelector('.builder-form')) {
      const cfg = BUILDER_FORMS[_builderFormCmd.id] || BUILDER_FORMS['@' + _builderFormCmd.id];
      if (cfg) {
        const vals = {};
        let hasAny = false;
        for (const f of cfg.fields) {
          const el = pane.querySelector('[data-bf="' + f.name + '"]');
          if (el && el.value.trim()) { vals[f.name] = el.value.trim(); hasAny = true; }
        }
        if (hasAny) _builderFormDrafts[_builderFormCmd.id] = vals;
        else delete _builderFormDrafts[_builderFormCmd.id];
      }
      _builderFormCmd = null;
    }
    if (!cmd) return;
    builderRestoreTrigger();
    const kind = builderPaneKind(cmd);   // UXP-336: a click previews; it never runs a direct insert
    if (kind === 'form') showBuilderForm(cmd, pane);
    else if (kind === 'dialog') showNestedDialog(cmd, pane);
    else renderBuilderPane(cmd);
    if (!ioCard.contains(document.activeElement)) pane.focus();   // closing a form put the caret behind
  }
  function formIsUp() {
    const up = pane.querySelector('.builder-form') ? _builderFormCmd : dialogSession.form?.cmd;
    return !!up && up === visibleCmds()[activeIdx];
  }
  function enterPane() {
    (formIsUp() && pane.querySelector('input:not(:disabled), select, textarea') || pane).focus();
  }
  pane.addEventListener('focus', e => {
    if (pane.contains(e.relatedTarget)) return;   // a click between its own controls, not an arrival
    const vis = visibleCmds();
    if (vis.length) loadPaneForCmd(vis[activeIdx]);
  });
  // Search
  searchEl.addEventListener('input', () => {
    filterQ = searchEl.value;
    // Carry the typed `verb:value` so applyBuilder can hand it to slashApply (#1106). These land in
    // their OWN fields, never on builderState.query — that one is the NODE-text query and drives
    // the strip math in applyBuilder, and in Guided it is correctly empty (only the trigger char
    // reached the point). Overwriting it would strip the arg's length out of the user's sentence.
    if (builderState && builderState.trigger === '/') {
      const psq = parseSlashQuery(filterQ.trim(), '/');
      builderState.argQuery = psq.query;
      builderState.argRaw   = psq.rawArg;
      builderState.hasArg   = psq.hasArg;
      // A colon after a NON-opted-in verb is plain text, per the §3 inventory rule (/quote:x →
      // quote, and `:x` stays). In Standard that falls out for free because the tail sits in the
      // node; here it was typed into the search box, so carry it back and re-insert it on apply,
    // or the same keystrokes would mean different things in different tiers (P1).
      const colon = filterQ.indexOf(':');
      builderState.argTail = (!psq.hasArg && colon >= 0) ? filterQ.slice(colon) : '';
    }
    activeIdx = builderBestIdx(visibleCmds(), filterQ, (builderState && builderState.trigger) || '/');
    renderNav();
    syncActive();
    // Ghost text: show the SELECTED command's label as a suggestion suffix. It follows activeIdx,
    // not the first row, so the suggestion always names the command Enter will actually fire.
    const vis = visibleCmds();
    const ghost = ioCard.querySelector('.builder-search-ghost');
    if (ghost && vis.length && filterQ) {
      const top = (vis[activeIdx] || vis[0]).label;
      const prefix = filterQ.toLowerCase();
      if (top.toLowerCase() !== prefix) {
        ghost.textContent = filterQ + top.slice(filterQ.length);
      } else {
        ghost.textContent = '';
      }
    } else if (ghost) {
      ghost.textContent = '';
    }
  });
  searchEl.addEventListener('keydown', e => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      const first = nav.querySelector('.builder-item');
      if (first) { activeIdx = 0; syncActive(); first.focus(); }
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      enterPane();
    } else if (e.key === 'Tab' && !e.shiftKey) {
      e.preventDefault();
      const ghost = ioCard.querySelector('.builder-search-ghost');
      if (ghost && ghost.textContent && !formIsUp()) {
        searchEl.value = ghost.textContent;
        searchEl.dispatchEvent(new Event('input', { bubbles: true }));
      }
      enterPane();
    } else if (e.key === 'Tab' && e.shiftKey) {
      e.preventDefault();
      const active = nav.querySelector('.builder-item.active');
      if (active) active.focus();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (visibleCmds().length) applyBuilder();
      else announce(builderEmptyMessage());   // #1474: one state, one sentence
    } else if (e.key === 'Escape') {
      e.stopPropagation();
      closeBuilder(true);
    }
  });
  // Insert button
  insertBtn.addEventListener('click', () => applyBuilder());
  // Backdrop-dismiss is handled globally (ioBack mousedown → the session's cancel, closeBuilder above), so
  // no separate click listener here. (#1023)
  if (trigger) searchEl.focus(); else focusOnOpen(searchEl, ioCard);   // a typed / @ { is mid-word: keep typing
}

// Escape in All commands: out of the form that is open, else out of the window.
function builderStepBack() {
  const formCancel = ioCard.querySelector('.builder-form-cancel');
  // The form's cancel returns to the BUILDER, so focus must go with it, or it falls onto the point
  // BEHIND the overlay and typing lands invisibly under a full-screen modal. (#1464)
  if (dialogSession.form) { dialogSession.form.cancel(); ioCard.querySelector('.builder-search')?.focus(); }
  else if (formCancel) formCancel.click();
  else closeBuilder(true);
}

// The one closeBuilder — shared by openBuilder (via the session + its handlers) and the top-level
// builderFormApply. Restores a stripped trigger if a nested dialog was mid-flight, then tears down. #1024
function closeBuilder(cancelled = false) {
  // builderRestoreTrigger sets its own caret (after the restored trigger run), so disarm the
  // chrome-return or the rAF below would overwrite it a frame later with the pre-open offset.
  if (dialogSession.form) { builderRestoreTrigger(); chromeReturn = null; }
  // A DISMISS hands back what was typed, from inside a form too. Only on cancel: an apply has already
  // spliced its own result in. The search box is the only place these characters ever existed. (#1108)
  if (cancelled) builderReturnTypedText();
  closeBuilderWindow();
}

// Put the palette's search text back into the point it was typed from (#1108), and the caret after it.
function builderReturnTypedText() {
  const st = builderState, node = st && nodeById(st.nodeId);
  if (!node || !st.content) return;
  const typed = document.querySelector('.builder-search')?.value || '';
  // The apply path's text and coordinates: the refolded row's DOM would destroy a pill. (#1396)
  const from = builderSpliceOffset(node, st.offset), run = (st.trigger ? 1 : 0) + (typed || st.query).length;
  if (typed) {
    node.text = restoreTypedRun(builderSpliceText(node), from, st.query.length, typed).text;
    st.content.innerHTML = editModeHTML(node);
    markDirty();
  }
  // Last, and as the reopened editor will count it: entering edit redraws the point and drops a caret
  // set here, and it may spell a pill longer than it was typed.
  const at = run ? from + run : st.back == null ? null : builderSpliceOffset(node, st.back);
  const offset = at == null ? null : unfoldedPrefixLen(node, node.text.slice(0, at));
  if (typed && st.trigger) _dismissedRun = { id: node.id, offset: offset - run };
  chromeReturn = { id: node.id, offset };
}

document.addEventListener('keydown', e => {
  const ctrl = e.ctrlKey || e.metaKey;
  if (e.key==='Escape' && fileMenu.classList.contains('on')) { e.preventDefault(); restoreChromeReturn(); closeFileMenu(); return; }
  if (e.key==='Escape' && menuPointId()) { e.preventDefault(); hideBpop(); return; }   // a right-clicked menu: focus is still on the bullet
  // #1465 C2: F6 is the door into the docked panels (footnotes / linked from / variables) and,
  // one step past the last of them, the way back out — see ux-discipline §3. Not claimed when no
  // docked panel is open (the browser's own F6 still works) and never while a modal holds focus,
  // which would otherwise be a way to escape a dialog sideways.
  if (e.key==='F6' && !ctrl && !e.altKey && !keyIsForWindow(e) && !document.activeElement?.closest?.('[aria-modal="true"],[role="dialog"]')) {
    if (stepDockedPanels(e.shiftKey)) { e.preventDefault(); return; }
  }
  // Esc from inside a docked panel is the other way home, restoring the caret exactly where it
  // stood (P1-3 back-out order). The footnote text editor handles its own Esc and stops the
  // event, so this covers the rows and controls that do not.
  if (e.key==='Escape' && focusedDockedPanel()) {
    if (leaveDockedPanel(focusedDockedPanel())) { e.preventDefault(); return; }
  }
  // Help chords all open the ONE help surface, the Concept guide, on its Shortcuts home entry; again closes it.
  // ⌘/Ctrl+/ and ⌘/Ctrl+Shift+/ work mid-edit; a bare ? only when NOT typing into a point/field, so
  // it never eats a literal "?". Shift+/ is ? on most layouts, so accept either char.
  if (ctrl && e.shiftKey && (e.key==='/' || e.key==='?')) { e.preventDefault(); toggleGuide('shortcuts'); return; }
  if (ctrl && e.key==='/') { e.preventDefault(); toggleGuide('shortcuts'); return; }
  if (e.key==='?' && !ctrl && !e.altKey) {
    const t = e.target;
    const typing = activeContentId != null || (t && (t.isContentEditable || t.tagName==='INPUT' || t.tagName==='TEXTAREA'));
    if (!typing) { e.preventDefault(); toggleGuide('shortcuts'); return; }
  }
  if (ctrl && e.key==='s') { e.preventDefault(); saveFile(); }
  if (ctrl && e.key==='o') { e.preventDefault(); openFile(); }
  if (ctrl && (e.key==='k' || e.key==='K') && !e.shiftKey && !e.altKey) { e.preventDefault(); launchBuilder(); return; }   // command browser (UXP-178 front door)
  if (ctrl && e.shiftKey && (e.key==='.' || e.key==='>')) { e.preventDefault(); toggleVerbosity(1); return; }    // DIAL: forward, guided → standard → lean
  if (ctrl && e.shiftKey && (e.key===',' || e.key==='<')) { e.preventDefault(); toggleVerbosity(-1); return; }   // DIAL: reverse, toward MORE guidance (no one-way ratchet)
  // Everything above is the app's in any state. Everything below acts on the outline, its strips or its tabs,
  // so with a window up none of it runs: the key belongs to the window, or to the browser (a field's own undo).
  if (keyIsForWindow(e)) {
    const own = ctrl && e.key==='f' && (fileMenu.classList.contains('on') ? fileMenu : ioCard).querySelector('.guide-search');
    if (own) { e.preventDefault(); own.focus(); own.select(); }
    else if (ctrl && !e.shiftKey && (e.key==='d' || e.key==='D')) { e.preventDefault(); }   // not the browser's bookmark box
    return;
  }
  if (ctrl && e.shiftKey && e.key==='V') { e.preventDefault(); toggleVarPanel(); return; }
  if (ctrl && e.shiftKey && (e.key==='I' || e.key==='i')) { e.preventDefault(); toggleCapture(); return; }   // I = Inbox: toggle the capture strip (default slot)
  // ⌘/Ctrl+Shift+1..0 → capture to inbox N (0 = inbox 10). Opens the dialog targeting that
  // slot; if the slot is empty and a point is current (editing or row-cursor), that point
  // becomes inbox N. e.code (Digit) is layout-safe. An open capture dialog's own textarea handler
  // intercepts this first (moving the selector without reopening).
  if (ctrl && e.shiftKey && !e.altKey && /^Digit[0-9]$/.test(e.code)) {
    e.preventDefault();
    const d = +e.code.slice(5);
    openCaptureDialog(d === 0 ? 10 : d);
    return;
  }
  // ⌘/Ctrl+Alt+1..0 → SET the current point as inbox N explicitly (reassigns even if N is
  // already set). Needs a current point (editing or row cursor); flashes when there's none.
  if (ctrl && e.altKey && !e.shiftKey && /^Digit[0-9]$/.test(e.code)) {
    e.preventDefault();
    const d = +e.code.slice(5); const slot = d === 0 ? 10 : d;
    const id = menuPointId() ?? captureCurrentPointId();
    if (id) { setInboxSlot(slot, id); flashHint(`Inbox ${slot === 10 ? '0' : slot} set to ` + crumbLabel(nodeById(id))); }
    else flashHint('Select a point first, then set it as an inbox');
    return;
  }
  if (ctrl && e.shiftKey && (e.key==='J' || e.key==='j')) { e.preventDefault(); cycleJournalMode(); return; }
  // With Shift held the browser delivers `}` and `{`, never `]` and `[`. Accept either character,
  // exactly as the help chord above does for Shift+/ -> ?. (#1572)
  if (ctrl && e.shiftKey && (e.key===']' || e.key==='}')) { e.preventDefault(); cycleDocTab(1); return; }
  if (ctrl && e.shiftKey && (e.key==='[' || e.key==='{')) { e.preventDefault(); cycleDocTab(-1); return; }
  // Alt/Option+1..9 jumps to the Nth open document tab. Use e.code (layout-independent): on macOS
  // Option+digit yields a special glyph in e.key (Option+1 → "¡"). Gated to when a workspace folder is
  // connected and has tabs.
  if (e.altKey && !ctrl && !e.shiftKey && /^Digit[1-9]$/.test(e.code) && workspaceDir && openTabs.length) {
    e.preventDefault(); gotoDocTab(+e.code.slice(5)); return;
  }
  if (ctrl && e.key==='f') { e.preventDefault(); const sb = document.getElementById('search-box'); sb.focus(); sb.select(); }

  // Point-level accelerators that also work from the ROW-CURSOR state (arrow-navigating
  // without editing), not just while a point's text is focused. The target point is the
  // edit target if editing, else the row cursor, so the
  // panel's collapse / task-toggle rows work when you're navigating rows.
  // Skip entirely when a plain text input (search box, dialog field) has focus, so a stale
  // row cursor can't be acted on from an unrelated field.
  const inTextInput = (() => { const a = document.activeElement; return a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA'); })();
  const kbdTargetId = () => menuPointId() ?? activeContentId ?? pointSelection.cursor ?? pointSelection.anchor;
  if (!inTextInput) {
    // ⌘/Ctrl+. collapse · ⌘/Ctrl+, expand — from the cursor state (the edit-context handler
    // covers the while-editing case).
    if (ctrl && (e.key==='.' || e.key===',') && activeContentId == null) {
      const id = kbdTargetId();
      if (id) { e.preventDefault(); setCollapsed(id, e.key==='.'); return; }
    }
    // ⌘/Ctrl+⇧+X add or tick a to-do on the point's first line, from the cursor state. The
    // same core the editing path uses, at offset 0, so standing on a point and editing it answer
    // the key identically (P1). (#1471)
    if (ctrl && e.shiftKey && (e.key==='X'||e.key==='x') && activeContentId == null) {
      const n = nodeById(kbdTargetId());
      if (n) {
        e.preventDefault();
        const r = taskShortcutAt(n.text, 0);
        // node.type and node.checked are DERIVED hints and the row's shape depends on both, so
        // keep re-deriving them.
        if (r && r.text !== n.text) {
          pushUndo();
          n.text = r.text;
          n.type = deriveTypeFromText(n.text) || n.type;
          n.checked = todoDoneFromText(n.text);
          markDirty(); render();
        }
        if (r) announce(taskShortcutSay(r.action, MOD));
        return;
      }
    }
    // #1851: the rest of the point chords the Shortcuts sheet promises for "this point" answer from
    // the cursor too, as they do while editing (P1). A selection keeps its own bulk S/P branch below.
    if (activeContentId == null && pointSelection.size === 0) {
      const n = nodeById(kbdTargetId());
      const k = e.key.toLowerCase();
      if (n && ctrl && e.shiftKey && (k === 's' || k === 'p')) { e.preventDefault(); bulkCycleTodo(k === 'p' ? 'priority' : 'state', 1, [n]); return; }
      if (n && ctrl && e.shiftKey && k === 'l') { e.preventDefault(); copyNodeLink(n.id); return; }
      if (n && (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey))) {
        const bullet = document.querySelector(`.node[data-id="${CSS.escape(n.id)}"] .bullet`);
        if (bullet) { e.preventDefault(); showBulletPopup(n.id, bullet, { keyboard: true }); return; }
      }
    }
    // ⌘/Ctrl+D duplicate the current point (subtree). Works editing or from the cursor.
    if (ctrl && !e.shiftKey && (e.key==='d'||e.key==='D')) {
      const id = kbdTargetId();
      if (id) { e.preventDefault(); duplicateNode(id); return; }
    }
    // ⌘/Ctrl+⇧+Backspace delete the current point (subtree). The plain Backspace edit-flow
    // (merge-up / delete-empty) is untouched; this is the explicit "remove this whole point".
    if (ctrl && e.shiftKey && e.key==='Backspace') {
      const id = kbdTargetId();
      if (id) { e.preventDefault(); const el = document.querySelector(`.node-content[data-id="${id}"][data-editing]`); if (el) el.blur(); deleteNode(id); return; }
    }
  }

  // collapse outline to first N levels (Ctrl/Cmd+1..6). e.code (Digit1..6) is layout-safe.
  // Some browsers reserve these for tab switching and won't deliver the event — the toolbar
  // control (and the menu) is the reliable path; this is a best-effort accelerator.
  if (ctrl && !e.shiftKey && !e.altKey && /^Digit[1-6]$/.test(e.code)) { e.preventDefault(); collapseToLevel(+e.code.slice(5)); return; }
  if (ctrl && !e.shiftKey && e.key==='z') { e.preventDefault(); undo(); }
  // Accept both 'z' and 'Z' for Ctrl/Cmd+Shift+Z redo: with Ctrl held, browsers report
  // the LOWERCASE key even though Shift is down. Undo above already uses lowercase 'z'. (#827)
  if (ctrl && (e.key==='y' || (e.shiftKey && (e.key==='z' || e.key==='Z')))) { e.preventDefault(); redo(); }
  // multi-select shortcuts. #1617: never from a field that takes text (takesTypedText): there the
  // three chords are the field's own, for its own text.
  const fieldOwnsClipboard = takesTypedText(document.activeElement);
  if (ctrl && e.key==='c' && !e.shiftKey && pointSelection.size > 0 && !fieldOwnsClipboard) { e.preventDefault(); copySelection(); }
  if (ctrl && e.key==='x' && pointSelection.size > 0 && !fieldOwnsClipboard) { e.preventDefault(); cutSelection(); }
  if (ctrl && e.key==='v' && nodeClipboard && activeContentId == null && !fieldOwnsClipboard) {
    e.preventDefault();
    const el = document.activeElement?.closest?.('.node[data-id]');
    // In row-cursor mode focus sits on <body>, so an activeElement→last-row fallback would paste
    // at the DOCUMENT END. Target the row cursor (then the selection anchor) before falling back to
    // the last row. (#817, UXP-209)
    const id = el?.dataset?.id ?? pointSelection.cursor ?? pointSelection.anchor ?? (flatRows.length ? flatRows[flatRows.length - 1].node.id : null);
    if (id) pasteFromNodeClipboard(id);
  }
  // DOES THE OUTLINE OWN THE KEYBOARD RIGHT NOW? Any focused non-input outside the outline must not
  // reach the arrow and Delete/Backspace branches (#1512). What matters is not what the focused
  // element IS but WHOSE surface it belongs to.
  //
  // Containment, not identity. `<body>` is the row-cursor state, so it must stay true -- but a bare
  // `activeElement === document.body` gate (the Enter branch's rule) would BREAK bulk delete:
  // Shift+ArrowDown moves focus onto the selection action bar, so at the moment Backspace
  // is pressed in the legitimate flow the active element is BUTTON.nsb-btn, not <body>.
  const outlineOwnsKeys = () => {
    // A MODAL LAYER owns its own keys while it is up, wherever focus happens to sit: the bullet popup
    // can be open with focus still on <body>, which the containment test below cannot tell apart from
    // the row-cursor state. Layer ROOTS, not one entry per dialog: #io-back is the shared scrim.
    if (document.getElementById('bpop')?.classList.contains('on')) return false;
    if (document.getElementById('io-back')?.classList.contains('on')) return false;
    if (typeof graphOpen !== 'undefined' && graphOpen) return false;
    // Otherwise: WHOSE SURFACE is the focused element in? Not what kind of element it is. A docked
    // strip (the agenda) is not modal and the outline stays usable behind it, so containment -- not
    // an open-flag -- is the right test there.
    const a = document.activeElement;
    if (isRowCursorHome(a, document.body)) return true;      // the row-cursor state (#1824: #vlist or <body>)
    // An interactive grid (a base, a Table view, a calendar) is an island INSIDE #outline: its cells
    // own their arrows and Backspace, so the row cursor must not move or select behind them. (#1793)
    if (a.closest('[role=grid]')) return false;
    return !!a.closest('#outline, #node-sel-bar');           // the outline and its own selection chrome
  };
  // Backspace deletes the selection too — on Mac the only "delete" key IS Backspace
  // (no forward-Delete). Safe here: this block only runs when not editing text
  // (activeContentId == null), so in-text Backspace is never intercepted.
  if ((e.key==='Delete' || e.key==='Backspace') && pointSelection.size > 0 && activeContentId == null && !ctrl && outlineOwnsKeys()) { e.preventDefault(); deleteSelected(); }
  if (e.key==='Escape' && pointSelection.size > 0 && activeContentId == null) { clearSelection(); }
  // Zoomed with focus stranded on <body> (#816) (a dialog close, a stray blur), the
  // advertised Esc = zoom out must still fire even though the title/content handlers
  // can't see the key. Runs after the selection-clear above (back-out order, P1-3).
  else if (e.key==='Escape' && zoomRoot.id && activeContentId == null && isRowCursorHome(document.activeElement, document.body)) { e.preventDefault(); zoomOut(); }
  if (e.key==='Tab' && pointSelection.size > 0 && activeContentId == null) {
    e.preventDefault();
    if (e.shiftKey) outdentSelected(); else indentSelected();
  }
  // LEAN FLOOR: bulk cycle to-do state / priority across the SELECTION, no picker. Same chords as the
  // single-node cycle (Ctrl/⌘+Shift+S / +P), extended to a selection when not editing — the enumerable
  // bulk verb reaches the floor here. (Free-value bulk verbs — date, arbitrary prop — keep the
  // action-bar modal, since a value needs a type target and entering edit clears the selection.)
  if (ctrl && e.shiftKey && (e.key==='s' || e.key==='S') && pointSelection.size > 0 && activeContentId == null) { e.preventDefault(); bulkCycleTodo('state', 1); return; }
  if (ctrl && e.shiftKey && (e.key==='p' || e.key==='P') && pointSelection.size > 0 && activeContentId == null) { e.preventDefault(); bulkCycleTodo('priority', 1); return; }
  // Arrow row-nav and Shift+Arrow range selection in non-editing state (UXP-57)
  if ((e.key==='ArrowDown' || e.key==='ArrowUp') && activeContentId == null && !ctrl && !e.altKey) {
    // The containment test, not an element-type check: an input outside the outline is simply
    // one of the many things that is not ours. (#1512)
    if (!outlineOwnsKeys()) return;
    if (!flatRows.length) return;
    const dir = e.key === 'ArrowDown' ? 1 : -1;
    // Ask flatIndex (#1522), not the variable. `??` cannot see a stale id, and the defence belongs
    // here as well as in adoptDoc: any future path that leaves a cursor behind gets a working arrow
    // instead of a page scroll.
    const fromId = rowCursorAnchorId(pointSelection.cursor, pointSelection.anchor, id => flatIndex.has(id));
    if (fromId == null) {
      e.preventDefault();
      moveRowCursor(flatRows[rowCursorEntryIndex(dir, flatRows.length)].node.id);
      return;
    }
    const nextId = flatRowStep(fromId, dir);
    if (!nextId) return;
    e.preventDefault();
    if (e.shiftKey) {
      pointSelection.extendTo(nextId, fromId);
      rangeSelectTo(nextId);
    } else {
      moveRowCursor(nextId);   // announced (P3-5) (#1490)
    }
  }
  // #1490: Enter is the way back IN. Without it the row cursor was a read-only state: you could
  // move it and never act on it, and the only key that got you back into the document was Tab,
  // which lands on a DIFFERENT point than the one under the cursor.
  //
  // #1496: `<body>` holds focus is NOT "exactly the stranded state and nothing else" — this comment
  // used to claim that and it was wrong. Focus also lands on `<body>` TRANSIENTLY, mid-dispatch,
  // whenever an in-content control repaints the point on activate: the pill/clock/checkbox twins
  // above destroy the focused element with a synchronous repaint and restore it in a later frame.
  // So a single Enter on a focused pill was handled twice — the pill re-rolled, then this branch
  // saw `<body>` and opened the point behind it, and the NEXT Enter split that point.
  //
  // `defaultPrevented` is the guard because it states the real rule: an Enter that another handler
  // has already acted on is not an Enter into a stranded outline. Every in-content twin calls
  // preventDefault before acting, so this covers the whole family — present and future — rather
  // than the one control that happened to be reported.
  if (e.key === 'Enter' && !e.defaultPrevented && activeContentId == null && !ctrl && !e.altKey && !e.shiftKey
      && pointSelection.size === 0 && pointSelection.cursor != null && isRowCursorHome(document.activeElement, document.body)) {
    const el = document.querySelector(`.node-content[data-id="${CSS.escape(String(pointSelection.cursor))}"]`);
    const node = nodeById(pointSelection.cursor);
    if (el && node) {
      e.preventDefault();
      ensureRowVisible(pointSelection.cursor);
      el.focus();   // the focus listener enters edit; a base focuses without one
      if (node.type !== 'base') { try { setCaretByOffset(el, editableText(el).length); } catch (_) {} }
    }
  }
});
document.addEventListener('keydown', e => {
  if (bpop.dataset.asked && bpopReturnFocus == null && !/^(Control|Shift|Alt|Meta)$/.test(e.key)) hideBpop();   // a right-clicked menu answers one key, or it would keep the next ones too
});
document.addEventListener('keydown', e => {   // capture: the strips keep their keys to themselves
  if (/^(Control|Shift|Alt|AltGraph|Meta|CapsLock|NumLock|Fn)$/.test(e.key)) return;
  clearTimeout(bpopShowTimer); bpopDue = 0;
  if (!bpop.dataset.asked && bpopReturnFocus == null && !bpop.contains(document.activeElement)) hideBpop();   // a resting mouse opened it, and the keyboard has taken over
}, true);
// Only block reload when data would genuinely be lost:
// Prompt only on a genuine loss-on-reload risk — the same unsavedToDisk() predicate the dirty
// dot and the New/Open confirms use (P1), so the three never disagree:
// - a file handle / folder-backed doc whose disk copy is stale
// - a shared snapshot (loadedFromEmbed): reload re-hydrates the embedded island, discarding edits (UXP-102)
// - autosave disabled with no OPFS fallback: memory is the only copy
// Plain default-mode autosave (OPFS/localStorage) survives a reload, so it needs no warning.
window.addEventListener('beforeunload', e => { if (unsavedToDisk()) { e.preventDefault(); e.returnValue=''; } });
// An open point shows its {…} source, so commit it before printing; paper gets the values. (#1661)
window.addEventListener('beforeprint', () => { if (document.activeElement?.dataset?.editing) document.activeElement.blur(); });
function setPrinting(on) {
  printing = on;
  applyTheme(on ? 'light' : forcedTheme);   // the argument, not the setting: autosave keeps the chosen theme
  if (vlist) renderWindow(true);
}
window.addEventListener('beforeprint', () => setPrinting(true));
window.addEventListener('afterprint', () => setPrinting(false));

// keep body padding in sync with the fixed top chrome: the toolbar (breadcrumb changes its height)
// PLUS the #storage-warn banner while it shows. Banners push the outline down, never overlap it
// (#401; same §4 rule the docked
// strips follow). Observing the banner too catches its show/hide (a display flip resizes it to/from
// 0) and its narrow-width wrapping. getElementById here, not the storageWarn const: that const is
// declared further down and observe() runs at module init (TDZ).
{
  const _tb = document.getElementById('toolbar');
  const _warn = document.getElementById('storage-warn');
  const syncBodyPad = () => {
    const warnH = _warn.classList.contains('on') ? _warn.offsetHeight + 16 : 0;  // 8px gap above the banner + 8 below
    document.body.style.paddingTop = (_tb.offsetHeight + warnH) + 'px';
    // Publish the live toolbar height so a top banner tracks it as the toolbar grows (agenda bars
    // open, breadcrumb wraps); the observer already fires on toolbar resize. (#658)
    document.documentElement.style.setProperty('--toolbar-h', _tb.offsetHeight + 'px');
  };
  const _ro = new ResizeObserver(syncBodyPad);
  _ro.observe(_tb);
  _ro.observe(_warn);
  const _fit = new ResizeObserver(() => requestAnimationFrame(() => { fitBreadcrumb(); fitToolbar(); }));
  for (const id of ['toolbar-row', 'save-status', 'search-wrap', 'tbtn-cluster']) _fit.observe(document.getElementById(id));
}

// Publish the classic-scrollbar width (#992). `100vw` INCLUDES the scrollbar, so a full-bleed
// image sized at 100vw is wider than the page can show and pushes it into horizontal scroll on
// every platform that does not use overlay scrollbars (html sets scrollbar-width:thin, so this
// app has a real one on Linux/Windows). The CSS subtracts --sbw from the full-bleed width.
// body's width IS the client width, so its resize observer fires exactly when a scrollbar
// appears or disappears; writing only on a real change keeps that from feeding back into itself.
{
  let _sbw = -1;
  const syncScrollbarW = () => {
    const w = Math.max(0, Math.round(window.innerWidth - document.documentElement.clientWidth));
    if (w === _sbw) return;
    _sbw = w;
    document.documentElement.style.setProperty('--sbw', w + 'px');
  };
  syncScrollbarW();
  new ResizeObserver(syncScrollbarW).observe(document.body);
  window.addEventListener('resize', syncScrollbarW);
}

// Keep every bottom-docked panel above the software keyboard; each sync function no-ops its
// offset while hidden so an empty panel can't appear above the keyboard.
function syncBottomDockedPanels() {
  syncFnPanelBottom();
  syncBlPanelBottom();
  syncVarPanelBottom();
}

window.addEventListener('resize', syncBottomDockedPanels);
if (window.visualViewport) {
  const syncBottomPanels = () => syncBottomDockedPanels();
  window.visualViewport.addEventListener('resize', syncBottomPanels);
  window.visualViewport.addEventListener('scroll', syncBottomPanels);
}

// ─── autosave ─────────────────────────────────────────────────────────────────

const AUTOSAVE_KEY = 'pointliner_autosave';
// UXP-147: ONE rolling pre-overwrite snapshot, so the in-session "Ctrl+Z to undo" promise survives a
// reload/crash for default-tier users (no file, no folder). Before an autosave overwrites the live
// slot, and at most once per SNAPSHOT_EVERY_MS, the OUTGOING value is copied here — so the snapshot
// always trails the current state by at least that interval (the "a mistake I made a while ago" window).
const AUTOSAVE_PREV_KEY = 'pointliner_autosave_prev';
const SNAPSHOT_EVERY_MS = 5 * 60 * 1000;   // 5 min: old enough to predate an unnoticed edit, fresh enough to matter
// The prev-version store is a PER-DOC map { [docId]: { prev, at } }, so switching docs keeps each
// doc's restore point.
// Bounded so a folder of docs can't blow the localStorage ceiling: keep the newest N by `at`, then
// drop oldest until under a byte cap. evictPrevVersions is the pure core (Node-tested).
const PREV_KEEP_DOCS = 5;              // how many recently-edited docs keep a restore point
const PREV_BYTE_CAP  = 3_000_000;      // ~3MB total across all kept prev snapshots (well under STORAGE_SOFT_LIMIT)
// Parse the prev-version store into a { [docId]: {prev, at} } map. Migrates the LEGACY single-slot
// format (the value was one snapshot string) into the map under its own docId, so an existing
// restore point survives the upgrade. Returns {} on anything unreadable. Pure (Node-tested);
// readPrevVersions is the thin localStorage wrapper.
function parsePrevStore(raw) {
  if (!raw) return {};
  let d; try { d = JSON.parse(raw); } catch (_) { return {}; }
  if (!d || typeof d !== 'object') return {};
  // Legacy sniff is STRUCTURAL, not key-name-based: a legacy payload's `.root` is the document
  // tree (no string `.prev`), while a new-format entry always carries one. Testing only for an
  // object under the `root` key would misclassify a per-doc map whose docId is literally "root"
  // (reachable via a hand-edited <_docid>) as legacy, return {}, and the next stash would discard
  // EVERY document's restore point. (#733)
  if (d.root && typeof d.root === 'object' && typeof d.root.prev !== 'string') {
    const id = d.root.docId;
    return id ? { [id]: { prev: raw, at: 0 } } : {};
  }
  return d;
}
function readPrevVersions() {
  let raw; try { raw = localStorage.getItem(AUTOSAVE_PREV_KEY); } catch (_) { return {}; }
  return parsePrevStore(raw);
}
// (#846) The prev-version store is ONE localStorage JSON map maintained by read-modify-
// write, and two same-origin tabs interleaving that RMW can silently drop a freshly-
// stashed restore point (tab A reads, tab B reads, A writes, B writes without A's
// entry). navigator.locks serializes the RMW across tabs (present on every Chromium the
// workspace targets, plus modern Firefox/Safari; feature-detected). `fn` must do its
// READ inside itself so the read+write both run under the lock. Where locks are
// unavailable, fn runs synchronously: single-tab correct, with only a tiny cross-tab window.
// Returns a Promise: async callers await it (stashPayloadAsPrev), the sync autosave
// path fires-and-forgets it (see writeLocalAutosave).
function withPrevStoreLock(fn) {
  if (typeof navigator !== 'undefined' && 'locks' in navigator && navigator.locks && typeof navigator.locks.request === 'function') {
    return navigator.locks.request('pl-prev-store', async () => { fn(); }).catch(() => { console.warn('Pointliner: could not acquire lock for autosave restore point'); });
  }
  try { fn(); } catch (_) {}
  return Promise.resolve();
}
// Capture from memory: first-run edits may not have reached the browser slot yet.
function capturePayloadOf(rootNode) {
  if (!rootNode || !rootNode.docId) return null;
  try { return withFoldedActive(() => JSON.stringify({ root: rootNode, focusedId: zoomRoot.id, fileName, showDone, showNotes, verbosity, forcedTheme, fullWidth, accentId, agendaView, agendaShowRunning, agendaShowDone, agendaOverdueOnly, agendaSort, agendaFolderScope, ganttNamesW, savedAt: Date.now(), fileModified: 0 })); }
  catch (_) { return null; }
}
async function stashPayloadAsPrev(prev, docId, sameDocument = false) {
  if (!prev || !docId) return false;
  const owner = sameDocument ? restoreOwner : null;
  let ok = false;
  await withPrevStoreLock(() => {
    try {
      const store = readPrevVersions();
      store[docId] = { prev, at: Date.now(), owner };
      localStorage.setItem(AUTOSAVE_PREV_KEY, JSON.stringify(evictPrevVersions(store)));
      ok = true;
    } catch (_) {}
  });
  return ok;
}
// Rewrite an autosave payload's embedded docId. The reconnect stash keys an identity-
// unknown local copy under the doc NOW on screen — but earlierVersionForCurrentDoc
// defensively rejects an entry whose embedded id differs from its store key (the
// mis-keyed-entry guard), so the payload itself must carry the new identity too. That
// key is for lookup only: remember the original identity even if a file copy shares
// the same id. A rekeyed snapshot must never inherit the current file on Restore.
function rekeyPayloadDocId(payload, docId) {
  if (!payload || !docId) return null;
  try {
    const d = JSON.parse(payload);
    if (!d || !d.root || typeof d.root !== 'object') return null;
    d.replacedDocId = d.root.docId || null;
    d.root.docId = docId;
    return JSON.stringify(d);
  } catch (_) { return null; }
}
// `strict` drops the keep-at-least-the-newest exemption: the quota-budgeted stash (see
// writeLocalAutosave) passes the headroom REMAINING under the live payload as the cap, and
// keeping an over-budget snapshot there would make the LIVE autosave write throw — losing a
// restore point is strictly better than tripping autosaveDisabled (#733). Entry cost is the
// SERIALIZED size (JSON.stringify escapes the embedded snapshot's quotes/backslashes, which
// roughly doubles a quote-heavy payload), not the raw length.
function evictPrevVersions(map, keepN = PREV_KEEP_DOCS, byteCap = PREV_BYTE_CAP, strict = false) {
  if (!map || typeof map !== 'object') return {};
  // newest-first by `at` (missing/garbage `at` sorts oldest so it's evicted first)
  const entries = Object.entries(map)
    .filter(([, v]) => v && typeof v.prev === 'string')
    .sort((a, b) => (b[1].at || 0) - (a[1].at || 0))
    .slice(0, keepN);
  const out = {};
  let bytes = 0;
  for (const [id, v] of entries) {
    const cost = JSON.stringify(v.prev).length + id.length + 16 + (typeof v.owner === 'string' ? v.owner.length + 11 : 0); // serialized entry ≈ escaped prev + key + syntax
    if (bytes + cost > byteCap && (strict || Object.keys(out).length >= 1)) break;
    bytes += cost;
    out[id] = { prev: v.prev, at: v.at || 0 };
    if (typeof v.owner === 'string') out[id].owner = v.owner;
  }
  return out;
}
let _lastSnapshotAt = 0;
let autosaveTimer = null;
let _autosaveIdleCancel = null;   // the idle-time write the debounce queued (#1888)
let autosaveDisabled = false; // set once an outline proves too large for localStorage

// ── OPFS durable autosave (the working-copy store on non-folder-backed browsers) ──
// The localStorage crash-buffer caps near 5MB and silently disables past it. OPFS
// (Origin Private File System — Baseline since 2023, works in Chrome/Edge/Firefox/
// Safari, desktop + mobile) is real durable browser-managed storage with a multi-GB
// quota, so it replaces localStorage as the primary working-copy store wherever it
// exists. localStorage stays as a synchronous fast-boot read + a fallback for the rare
// browser without OPFS. Folder-backed mode is unaffected (it writes to the user's disk).
// OPFS is async, so it can't feed the synchronous boot restore directly; instead boot
// restores from localStorage instantly, then reconcileOpfsOnBoot() swaps in a newer OPFS
// copy a beat later via adoptDoc. The async main-thread API (createWritable/getFile) is
// used — no Web Worker needed since autosave is debounced, not per-keystroke-sync.
const hasOPFS = !!(navigator.storage && navigator.storage.getDirectory);
// hasOPFS is PRESENCE (#1113). `getDirectory` exists in a private window and on file://,
// where calling it throws, so presence is not capability. opfsOk starts optimistic and is
// cleared the first time a real OPFS call fails; everything that asks "is there a durable
// copy" must read THIS, never hasOPFS.
let opfsOk = hasOPFS;
let _lastLsQuota = false;   // #1113: was the last localStorage failure a quota one, or a block?
const OPFS_AUTOSAVE_NAME = 'autosave.json';
let _opfsWriting = false, _opfsPending = null;   // coalesce: one write in flight, keep only the latest pending payload
let _lastOpfsModified = 0;   // #1840: autosave.json's lastModified after THIS tab's last write (unchanged = ours)
// Gate: until the boot reconcile has read OPFS, autosave is held entirely, or the
// fresh-boot empty doc would clobber a durable OPFS copy before we can restore it (the
// reload race). Set true once reconcileOpfsOnBoot finishes (or when there's no OPFS).
let _opfsReconciled = !hasOPFS;

async function opfsHandle(create) {
  const dir = await navigator.storage.getDirectory();
  return dir.getFileHandle(OPFS_AUTOSAVE_NAME, { create: !!create });
}
// Coalesced async write of the autosave payload to OPFS. Never throws to callers.
async function writeOpfsAutosave(payload) {
  if (!hasOPFS) return false;
  if (_opfsWriting) { _opfsPending = payload; return true; }   // newest write wins
  _opfsWriting = true;
  try {
    const fh = await opfsHandle(true);
    // #1840: other tabs share this one file. The slot's foreign-document guard, for OPFS: a copy this
    // tab did not write (it changed since our last write) that holds another document is kept first.
    const f = await fh.getFile();
    if (f.size && f.lastModified !== _lastOpfsModified) {
      const cur = await f.text();
      if (isForeignAutosave(cur, null, root.docId, performance.timeOrigin)) keepForeignAutosave(cur);
    }
    const w = await fh.createWritable();
    await w.write(payload); await w.close();
    _lastOpfsModified = (await fh.getFile()).lastModified;
    return true;
  } catch (_) {
    opfsOk = false;   // #1113: capability learned by experience -- this sink does not work here
    // OPFS is the durable primary (#748), and writeLocalAutosave suppresses its own quota warning
    // whenever hasOPFS (trusting this sink). If OPFS ALSO fails, there is no folder file to land
    // on, AND the localStorage buffer is unavailable, there is NO durable copy left — surface the
    // hard warning instead of failing silently. localStorage runs synchronously earlier in the
    // same autosave tick, so autosaveDisabled already reflects its outcome; showStorageWarn dedups.
    if (autosaveDisabled) {
      const advice = storageAdvice({ lsFailed: true, quota: _lastLsQuota, opfsOk: false, workspaceFile: !!fileBinding.folderHandle });
      if (advice) showStorageWarn(advice.level, advice.message);
    }
    return false;
  }
  finally {
    _opfsWriting = false;
    if (_opfsPending != null) { const p = _opfsPending; _opfsPending = null; writeOpfsAutosave(p); }
  }
}
// Read the OPFS autosave: returns { text, lastModified } or null. Never throws.
async function readOpfsAutosave() {
  if (!hasOPFS) return null;
  try {
    const fh = await opfsHandle(false);
    const f = await fh.getFile();
    return { text: await f.text(), lastModified: f.lastModified || 0 };
  } catch (_) { return null; }   // missing file → null. #1113: deliberately does NOT clear opfsOk --
  // a first boot has no autosave.json yet and getFileHandle throws NotFoundError, which is not a
  // capability failure. Clearing it here raised a false "unsaved" alarm on every fresh start.
  // The WRITE path is the honest capability test, and it is where opfsOk is cleared.
}
// Most browsers cap localStorage near 5MB. Warn before we hit the wall so the
// user can save to a real file rather than discovering a silent autosave loss.
const STORAGE_SOFT_LIMIT = 4_200_000; // chars — proactive warning threshold
// The working assumption the code plans around: most browsers cap localStorage near 5M
// UTF-16 units per origin. The prev-version stash budgets itself against the headroom
// REMAINING under the live payload (LS_TOTAL_BUDGET - payload.length), so prev snapshots
// can never crowd the live autosave into a QuotaExceededError (live 2M + prev 3M fails where
// live 2M alone fits, #733). The 400k margin
// under 5M covers the small preference/tab keys sharing the origin.
const LS_TOTAL_BUDGET = 4_600_000;
let storageWarnState = null;          // null | 'soft' | 'hard' — avoid re-nagging

const storageWarn     = document.getElementById('storage-warn');
const storageWarnMsg  = document.getElementById('storage-warn-msg');
const storageWarnBtn  = document.getElementById('storage-warn-save');
// The action button is mode-aware: normally "Save to file", the reconnect banner (folder needs a
// fresh permission gesture after a relaunch) repurposes it to "Reconnect", and the shared-snapshot
// banner (UXP-102) repurposes it to "Export a copy".
let _warnAction = 'save';
storageWarnBtn.addEventListener('click', () => {
  if (_warnAction === 'export') { exportSelfContainedHtml(); return; }  // keep the banner up: the doc is still an unsaved snapshot
  hideStorageWarn();
  if (_warnAction === 'reconnect') reconnectWorkspace();
  else if (_warnAction === 'reopenfile') reopenPendingFile();   // UXP-127
  else if (_warnAction === 'startblank') { _blankInviteDismissed = true; startBlankOutline(); }   // UXP-126; an explicit blank choice also waives the blank-canvas invite
  else if (_warnAction === 'blankexamples') openStarterGallery();   // the blank-canvas door: the templates gallery, not the tour
  else saveFile();
});
document.getElementById('storage-warn-close').addEventListener('click', hideStorageWarn);
// A second action shown ONLY on the first-run examples banner, beside "Start a blank document". (#565)
// It has its own handler (not routed through _warnAction) and is hidden by default + on every other
// banner state, so it never leaks into the save/reconnect/snapshot banners that share this element.
const storageWarnExamples = document.getElementById('storage-warn-examples');
storageWarnExamples.addEventListener('click', () => { hideExamplesBanner(); hideBlankInviteBanner(); openStarterGallery(); });

// A folder was connected in a previous session and its handle is still stored, but the
// browser dropped the permission on relaunch (File System Access re-gates persisted
// handles to 'prompt' across sessions — the folder was NOT moved or renamed). This is
// recoverable with one click, so surface a soft, non-alarming banner with a Reconnect
// button rather than leaving the app looking silently disconnected. pendingDir is already
// set by the boot reopen path; reconnectWorkspace() re-requests permission on the click.
function showReconnectBanner() {
  if (!pendingDir) return;
  storageWarnExamples.style.display = 'none';   // #565: examples-only door
  _warnAction = 'reconnect';
  storageWarnBtn.textContent = 'Reconnect';
  storageWarnMsg.textContent = 'Reconnect “' + (pendingDir.name || 'your folder') + '” to keep auto-saving to it. It was not moved, the browser just needs permission again.';
  storageWarn.classList.add('soft');
  storageWarn.classList.add('on');
}

// A stored standalone handle may need permission again after reload.
let pendingFile = null;
let reopenGeneration = 0;
// Open, New and Save As retire both the visible prompt and any outstanding permission answer.
function retireFileReopen() {
  reopenGeneration++;
  pendingFile = null;
  if (_warnAction === 'reopenfile') {
    hideStorageWarn();
    _warnAction = 'save';
  }
}
function showReopenFileBanner(name) {
  storageWarnExamples.style.display = 'none';   // #565: examples-only door
  _warnAction = 'reopenfile';
  storageWarnBtn.textContent = 'Reopen';
  storageWarnMsg.textContent = 'Reopen “' + displayName(name) + '” to save back to it. It was not moved, the browser just needs permission again.';
  storageWarn.classList.add('soft');
  storageWarn.classList.add('on');
}
// UXP-126: the first-run Examples banner. Reuses the soft #storage-warn surface with a "Start a
// blank outline" button; dismissing keeps the examples visible to read.
function showExamplesBanner() {
  _warnAction = 'startblank';
  storageWarnBtn.textContent = 'Start a blank document';   // V-1: "document", not "outline" (UXP-185)
  storageWarnMsg.textContent = `Live examples: ${IS_TOUCH ? 'tap' : 'click'} any pill, or start your own document.`;
  // the invite variant, not the warn caution lane (issue #404): a greeting is not a warning,
  // and it announces politely (role=status), not assertively (role=alert)
  storageWarn.classList.remove('soft');
  storageWarn.classList.add('invite');
  storageWarn.setAttribute('role', 'status');
  storageWarnExamples.style.display = '';   // #565: the second door, examples-banner only
  storageWarn.classList.add('on');
}
function hideExamplesBanner() {
  if (_warnAction === 'startblank') hideStorageWarn();
}
// The blank-canvas door: past first-run, an empty document would be a dead end,
// the only path back to the tour or examples being the File menu. When the CURRENT doc is blank,
// offer both doors on the same invite surface as the
// first-run banner. Session-dismissible; never in Lean (the expert opt-in keeps its clean canvas,
// LF-2); never over a real warn/save banner; never during the pristine first-run tour; and never
// after the user explicitly chose "Start a blank document" (that click waives it).
let _blankInviteDismissed = false;
var _blankInviteReady;   // var (hoisted): set true only after _showingExamples exists, so early renders no-op
// Pure show-decision (DOM-free, pinned): every gate in one testable place.
function blankInviteDecision(blank, tier, bannerBusy, firstRun, dismissed) {
  return !!blank && tier !== 'lean' && !bannerBusy && !firstRun && !dismissed;
}
function showBlankInviteBanner() {
  _warnAction = 'blankexamples';
  // The primary door is the Templates & examples gallery, the same one the
  // File menu and the first-run chooser open. The tour lives on inside the chooser ("Poke a live
  // example"), so this banner does not name it as its own door.
  storageWarnBtn.textContent = 'Templates & examples';
  storageWarnMsg.textContent = 'Starting fresh? Drop in a live example.';
  // the invite greeting lane, polite announce (#404), same as the first-run banner
  storageWarn.classList.remove('soft');
  storageWarn.classList.add('invite');
  storageWarn.setAttribute('role', 'status');
  storageWarnExamples.style.display = 'none';   // one door now: the primary button is the gallery
  storageWarn.classList.add('on');
}
function hideBlankInviteBanner() {
  if (_warnAction === 'blankexamples') hideStorageWarn();
}
// Re-evaluated on every render (the single repaint point), so the banner appears when a doc goes
// blank and vanishes the moment it isn't. _blankInviteReady is a hoisted var set only after ALL the
// state this reads exists (past _showingExamples), so a boot-path render can never hit a TDZ.
function syncBlankInvite() {
  if (!_blankInviteReady) return;
  const ours = storageWarn.classList.contains('on') && _warnAction === 'blankexamples';
  const busy = storageWarn.classList.contains('on') && !ours;
  // The Welcome chooser counts as "first run" for this decision too (#1192), or the blank-canvas
  // invite paints on the surface behind the modal that is already offering those same two doors.
  const show = blankInviteDecision(docIsBlank(root), verbosity, busy, _showingExamples || _welcomeOpen, _blankInviteDismissed);
  if (show && !ours) showBlankInviteBanner();
  else if (!show && ours) hideBlankInviteBanner();
}
// Dismissing the blank-canvas invite with the banner's own close button waives it for the session.
document.getElementById('storage-warn-close').addEventListener('click', () => {
  if (_warnAction === 'blankexamples') _blankInviteDismissed = true;
});
// A browser restore is clean relative to the browser, not necessarily to the file.
async function bindReopenedFile(handle, current) {
  let differs;
  try {
    const file = await handle.getFile();
    const text = await file.text();
    if (!current()) return false;
    const local = withFoldedActive(() => toOpml(root));
    const disk = sameSavedOpml(local, text) ? null : fromOpml(text);
    differs = disk && !sameSavedOpml(local, toOpml(disk));
    // A newer timestamp is a reason to stop, never proof that a file is ours.
    if (differs && (disk.docId !== root.docId || file.lastModified > lastAutosaveSavedAt())) {
      retireFileReopen();
      flashError('The file may have changed elsewhere. Use Save As to keep your copy.');
      return false;
    }
  } catch (_) {
    if (current()) flashError('Could not read the file. Use Save As to keep your work.');
    return false;
  }
  fileBinding.standalone(handle);
  if (differs) documentEdits.missingFromFile();   // not a new edit; never clear edits made during the read
  updateDirtyDot();
  updateFmStatus();
  return true;
}
async function reopenPendingFile() {
  const handle = pendingFile, doc = root;
  if (!handle || fileBinding.handle || fileBinding.folderHandle) return;
  try {
    const perm = await handle.requestPermission({ mode: 'readwrite' });
    const current = () => pendingFile === handle && root === doc && !fileBinding.handle && !fileBinding.folderHandle;
    if (!current()) return;
    if (perm !== 'granted') { flashHint('Permission needed to reopen the file'); return; }
    if (!await bindReopenedFile(handle, current) || root !== doc || fileBinding.handle !== handle) return;
    retireFileReopen();
    flashHint('Reopened “' + displayName(fileName) + '”. Saves now write to the file.');
  } catch (_) { flashError('Could not reopen the file'); }
}

// Shared-snapshot banner (UXP-102). A self-contained-HTML recipient's edits autosave but are
// discarded on reload (restoreEmbeddedDoc re-hydrates the embedded island), and the file has no
// disk target, so the one-time boot flash is too weak a warning. Show a persistent, dismissible
// soft banner whose action exports a fresh copy — the recovery path. Independent of storageWarnState.
function showSnapshotBanner() {
  storageWarnExamples.style.display = 'none';   // #565: examples-only door, never on this banner
  _warnAction = 'export';
  storageWarnBtn.textContent = 'Export a copy';
  storageWarnMsg.textContent = "You're editing a shared snapshot. Reloading this page loses your changes. Export a copy to keep them.";
  storageWarn.classList.add('soft');
  storageWarn.classList.add('on');
}

function showStorageWarn(kind, msg) {
  if (storageWarnState === kind) return; // already showing this level
  storageWarnState = kind;
  storageWarnExamples.style.display = 'none';   // #565: examples-only door, never on the save/reconnect banners
  _warnAction = 'save'; storageWarnBtn.textContent = 'Save to file';   // not the reconnect banner
  storageWarnMsg.textContent = msg;
  storageWarn.classList.toggle('soft', kind === 'soft');
  storageWarn.classList.add('on');
}
function hideStorageWarn() {
  storageWarnExamples.style.display = 'none';   // #565: never outlives the examples banner
  storageWarn.classList.remove('on');
  storageWarn.classList.remove('invite');           // the invite variant never outlives its banner (#404)
  storageWarn.setAttribute('role', 'alert');        // restore the default for the caution variants
  // keep storageWarnState so a dismissed warning doesn't immediately reappear;
  // it clears only when a save succeeds comfortably under the limit
}

// Lost-workspace-access banner (brief #4). Reuses the dismissible #storage-warn alert
// element (its Save-to-file + ✕ buttons are the right fallback here) but with its own
// one-shot guard so it shows ONCE per lost-access event, never per autosave tick. The
// guard (_wsWarned) resets on reconnect/disconnect/swap so a later loss can warn again.
// Renders error-tier (red, no .soft). Does not touch storageWarnState (independent guard).
function showWorkspaceWarn(msg) {
  if (_wsWarned) return;
  _wsWarned = true;
  _warnAction = 'save'; storageWarnBtn.textContent = 'Save to file';   // error-tier: offer the Save-As fallback
  storageWarnMsg.textContent = msg;
  storageWarn.classList.remove('soft');
  storageWarn.classList.add('on');
}

function scheduleAutosave() {
  // The durable working-copy store is OPFS (no size cap) where available, else the
  // localStorage crash-buffer. Folder-backed docs (brief #4) ALSO write to the user's
  // disk. Only bail when there is NO durable store at all: localStorage disabled AND no
  // OPFS AND no folder. With OPFS present, a too-large tree still autosaves to OPFS.
  if (autosaveDisabled && !opfsOk && !fileBinding.folderHandle) return;   // #1113: capability, not presence
  if (_showingExamples) return;   // UXP-126: the pristine first-run Examples doc never persists as the user's doc
  if (_welcomeOpen) return;       // #1192: nor does the blank document sitting under the Welcome chooser, until a pick
  // Boot race guard: until the OPFS boot reconcile has run, do NOT autosave at all — a
  // fresh-boot empty doc would clobber the durable OPFS copy before we can restore it.
  // A real user keypress in that tiny window sets _userEdited, so we don't lose it: the
  // pending flag re-fires the autosave the moment reconcile completes.
  if (!_opfsReconciled) { _autosaveDeferred = true; return; }
  cancelPendingAutosave();
  // #1888: the write serializes the whole document (~118 ms at 50k points), so after the pause it
  // waits for idle time, at most a second, instead of blocking the next keystroke.
  autosaveTimer = setTimeout(() => { _autosaveIdleCancel = whenIdle(writeAutosavePayloadNow, 1000, window); }, 800);
  _savePending = true; updateSaveStatus();   // #1268: the chip reads "Saving…" until the debounced write lands
}
let _persistAsked = false;   // navigator.storage.persist() is requested once, on the first autosave write
// #1888: run fn once the main thread is idle, at most `timeout` ms late; returns its cancel. `env` is
// the window (passed, so this stays testable); without requestIdleCallback (Safari) a 0 ms timeout.
function whenIdle(fn, timeout, env) {
  if (typeof env.requestIdleCallback === 'function') { const id = env.requestIdleCallback(() => fn(), { timeout }); return () => env.cancelIdleCallback(id); }
  const id = env.setTimeout(fn, 0);
  return () => env.clearTimeout(id);
}
// Drops a pending autosave in either phase: the debounce timer or the queued idle-time write.
function cancelPendingAutosave() {
  clearTimeout(autosaveTimer); autosaveTimer = null;
  if (_autosaveIdleCancel) { _autosaveIdleCancel(); _autosaveIdleCancel = null; }
  _savePending = false;   // the next document must not inherit a cancelled write
}
// The debounce body, extracted so the pagehide flush below can run it synchronously.
function writeAutosavePayloadNow() {
  cancelPendingAutosave();   // a flush writes now, so the queued idle-time copy must not write again
  const payload = withFoldedActive(() => JSON.stringify({ root, focusedId: zoomRoot.id, fileName, showDone, showNotes, verbosity, forcedTheme, fullWidth, accentId, agendaView, agendaShowRunning, agendaShowDone, agendaOverdueOnly, agendaSort, agendaFolderScope, ganttNamesW, savedAt: Date.now(), standaloneKey, folderKey, fileModified: (fileBinding.folderHandle ? _wsKnownModified : 0) }));
  // A shared snapshot never writes the browser slot: the embed wins every reload, so it could never
  // read the write back, and the slot belongs to the user's OWN document on this origin.
  if (!loadedFromEmbed) {
    if (hasOPFS) writeOpfsAutosave(payload);             // durable primary (no 5MB cap) — coalesced, not awaited
    if (!autosaveDisabled) writeLocalAutosave(payload);  // fast-boot copy + fallback where OPFS is absent
    // Ask once that the browser not evict this origin's storage under pressure. Best-effort: the
    // browser may say no, and there is nothing to do differently either way.
    if (!_persistAsked && navigator.storage && navigator.storage.persist) { _persistAsked = true; try { navigator.storage.persist().catch(() => {}); } catch (_) {} }
  }
  // `&& dirty`: the folder write follows the DOCUMENT, not the view. Many scheduleAutosave() call
  // sites are pure view state (the agenda Running/Done/Overdue filters, its sort order and folder
  // scope, the Gantt column width). Those live in the JSON payload above and change no point text.
  //
  // Rewriting the file anyway changes an untouched document's mtime, which wakes
  // Dropbox/iCloud/Syncthing to re-upload the whole
  // file, re-anchors the staleness guard that exists to prevent clobbering, and re-serializes the
  // entire tree on every drag frame of a Gantt resize.
  //
  // Gate view-only ticks here. Manual saves, first writes and conflict decisions share the writer. (#1440)
  if (fileBinding.folderHandle && documentEdits.dirty) flushWorkspaceFile();    // continuous folder write (brief #4) — coalesced, not awaited
  maybeBackupNudge(payload.length);                    // UXP-119: gentle backup reminder on the weakest durability tier
  _lastSavedAt = Date.now(); _savePending = false; updateSaveStatus();   // #1268: the working copy is written; the chip settles to "Saved just now"
}
// Text typed in the debounce window must survive a tab close: flush the PENDING autosave
// synchronously on pagehide/hidden (the localStorage write is sync; OPFS/folder writes are fired
// best-effort). The beforeunload guard only covers disk-mode (unsavedToDisk). (#802, UXP-195)
function flushPendingAutosave() {
  if (!autosaveTimer) return;                          // nothing pending — already written
  writeAutosavePayloadNow();
}
window.addEventListener('pagehide', flushPendingAutosave);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushPendingAutosave(); });
// UXP-119: on the weakest durability tier (no working File System Access, so no folder auto-write and
// "Save" is a plain download), the notes live in this browser only and vanish on clear-site-data.
// Nudge once per session, after the doc has real content, to download a backup — reusing the soft
// #storage-warn banner (its "Save to file" button already triggers the download). Session-scoped
// (not persisted), so it re-reminds on a later session but never nags twice in one sitting; skipped
// entirely when a file/folder target exists (the work already lands on disk) or the size warning
// is already showing.
let _backupNudged = false;
const BACKUP_NUDGE_MIN = 4000; // chars — a doc with a paragraph or two of real work, not an empty shell
function maybeBackupNudge(size) {
  // "Save is a plain download" by capability, not hasFSA: a profile that refused the picker is
  // exactly the one whose browser storage is likeliest to be wiped. (#1583)
  if (_backupNudged || currentSaveRoute() !== 'download' || fileBinding.folderHandle || storageWarnState) return;
  if (size < BACKUP_NUDGE_MIN) return;
  _backupNudged = true;
  showStorageWarn('soft', 'Your document lives in this browser only. Save to a file to keep a backup you can reopen.');
}

// ── depth nudges (#519): the firing side ──────────────────────────────────────
// Generalizes the storage-quota nudge (the sanctioned proactive-hint precedent, ux-
// discipline §P4). Fires a one-time toast when a deep feature just became relevant —
// e.g. a numeric property gains a sibling it could total, or a #tag roster grows big
// enough to roll on. STRICT constraints (all enforced here so the trigger sites stay
// dumb): Guided-verbosity only (silent in Standard/Lean — the dial contract), once
// per nudge id EVER (persisted in localStorage so it never nags across sessions), and
// through the standard flashHint toast (no new UI, the one-feedback-pattern rule).
const NUDGE_STORE_KEY = 'pl-nudges-seen';
// Long enough that a same-tick functional announcement settles and is spoken first, short enough
// that the tip still reads as a response to what just happened.
const NUDGE_YIELD_MS = 1500;
function nudgeSeen(id) {
  try { const seen = JSON.parse(localStorage.getItem(NUDGE_STORE_KEY) || '{}'); return seen[id] === true; }
  catch (_) { return false; }
}
function markNudgeSeen(id) {
  try { const seen = JSON.parse(localStorage.getItem(NUDGE_STORE_KEY) || '{}'); seen[id] = true; localStorage.setItem(NUDGE_STORE_KEY, JSON.stringify(seen)); }
  catch (_) {}
}
// #1825: tips take turns. Two tips in one render (the + Add and + Card doors) both reached the single
// polite region 15ms apart and the second overwrote the first before it was spoken. Each tip now books
// the channel: it speaks after its yield AND after the previous tip's toast has faded, and holds the
// channel through its own dwell. Queued, never dropped: a tip that waits is still said. Pure.
function nudgeHold(busyUntil, now, msg) {
  const at = Math.max(now + NUDGE_YIELD_MS, busyUntil);
  return { at, until: at + hintDwell(msg) };
}
let _nudgeBusyUntil = 0;
// The single door. Returns true if it fired (for tests / callers that want to stop probing).
function fireNudge(id, msg) {
  if (!isGuided()) return false;        // the verbosity dial: teaching aids are Guided-only
  if (nudgeSeen(id)) return false;      // once ever, never a nag
  const now = Date.now(), slot = nudgeHold(_nudgeBusyUntil, now, msg);
  _nudgeBusyUntil = slot.until;
  markNudgeSeen(id);
  // A tip YIELDS to whatever the app is saying about the thing the user just did. announce()
  // clears synchronously and sets on rAF, so two messages in one tick both clear and then both set
  // in the same frame -- the first is never a settled value of the polite region and is therefore
  // never spoken at all. A coaching aid is the lowest-
  // priority thing on this channel, so it waits for the functional message to settle and be read. (#1498)
  setTimeout(() => flashHint(msg), slot.at - now);
  return true;
}
// Trigger 1: a numeric property just added to a point that has a sibling/child sharing it.
// Called from openPropsDialog after commit. Cheap: only runs the sibling scan in Guided.
function maybeNudgeSum(node, key) {
  if (!isGuided() || nudgeSeen('sum')) return;
  const parent = parentOf(node.id);
  const k = nudgeSumKey(node, parent ? parent.children : [node], key, parent);
  if (k) fireNudge('sum', `Tip: put {= sum(${k})} on the point above these to total their ${k}, live. See the Calculations guide.`);
}
// Trigger 2: a #tag roster grew big enough to be a random-draw pool. Called after a
// render pass (cheap: reuses the cached collectTags index, guarded by Guided + not-seen).
function maybeNudgeRoll() {
  if (!isGuided() || nudgeSeen('roll')) return;
  const tag = nudgeRollTag(collectTags());
  if (tag) fireNudge('roll', `Tip: {roll: #${tag}} draws a random one of your #${tag} points, a live oracle from your own document. See the Roll on your own document guide.`);
}
// Trigger 3: the first time a user's OWN typing turns {…} into a live pill, welcome it once.
// Called from exitEdit right after the promote pass, gated on a real pill token being produced
// this exit (_promotedLit is empty for a chip-only or no-op pass). Loads/examples never reach
// exitEdit, so this greets genuine authoring, not the first-run tour or an inserted starter.
function maybeNudgeFirstPill(node) {
  if (_promotedLit.size === 0) return;   // no real pill token created this exit
  for (const m of node.math || []) if (_promotedLit.has(m.key)) {   // a total with nothing under it is no first success
    const empty = firstEmptyRollup(m.expr, node, { extrema: true }), tip = empty && totalBesideTip(m.expr, node, empty, parentOf(node.id));
    if (tip) { fireNudge('totalbeside', 'Tip: ' + tip[0].toLowerCase() + tip.slice(1)); return; }
  }
  fireNudge('firstpill', firstPillNudgeText(node, _promotedLit));
}
// #1871: the tip teaches the click the new pill really has. A random pill (pointRerollPlan's census,
// or any generator) answers again; a calculation or variable that draws nothing opens its editor,
// so telling a spreadsheet user that it re-rolls is wrong at the one moment they are coached. Pure.
const FIRST_PILL_CALC_TYPES = new Set(['math', 'var', 'varref', 'query']);
function firstPillNudgeText(node, promoted) {
  const random = new Set(pointRerollPlan(node).map(p => p.key));
  const toks = [...String(node?.text ?? '').matchAll(/\[\[([a-z]+):([a-z0-9]+)\]\]/gi)].filter(m => promoted.has(m[2]));
  return toks.some(m => random.has(m[2]) || !FIRST_PILL_CALC_TYPES.has(m[1]))
    ? 'Nice, that is a live pill. Click it and it answers again, or click the text beside it to edit.'
    : 'Nice, that is a live pill. It recalculates by itself when its inputs change. Click it to edit the formula.';
}
// Trigger 4: a point whose text ENDS in a bare `word: number` (e.g. "Design mockups cost: 120") is a
// beginner reaching for a trackable field, but a colon in prose is not a property today, so nothing
// happens. Teach the door once. Pure `fieldNudgeKey` (Node-testable): the key must start with a letter
// and the value be a bare number at end, so prose ("Note: buy milk") and times ("12:30") never fire.
function fieldNudgeKey(text) {
  const m = /(?:^|\s)([a-z][\w-]*)\s*:\s*(-?\d+(?:\.\d+)?)\s*$/i.exec(String(text || ''));
  return m ? { key: m[1], val: m[2] } : null;
}
function maybeNudgeField(node) {
  if (!isGuided() || nudgeSeen('field')) return;
  const f = fieldNudgeKey(node.text);
  if (f) fireNudge('field', `Tip: to total or check ${f.key} later, add it as a number: click the + property beside this point, or type /prop:${f.key}=${f.val}.`);
}
// A division renders at 8 significant figures by default (91.666667), which is unusable on a
// printed roster. The precision is deliberate (a scientific result needs it) and the per-pill
// number format (decimals / prefix / suffix) already lives behind the pill, so rather than change
// the global default, teach that door ONCE, Guided-
// only, the first time a pill shows a long ugly decimal and the author has set no format. Pure predicate. (#1333)
function isLongDecimal(s) { const m = /\.(\d{4,})$/.exec(String(s == null ? '' : s)); return !!m; }
function maybeNudgeDecimals(display) {
  if (!isGuided() || nudgeSeen('decimals')) return;
  if (isLongDecimal(display)) fireNudge('decimals', 'Tip: to round this number, click the pill and set Decimal places (you can also add a $, %, or unit there).');
}
// The paint's half of the decimals tip (#1584). A paint that just put pills on screen calls this; the
// renderer only noted the long decimal (_longDecimalShown). Consumes the note either way.
function sayLongDecimalShown() {
  const d = _longDecimalShown;
  _longDecimalShown = null;
  if (d) maybeNudgeDecimals(d);
}
// Beside the teach-once toast above, a PERSISTENT one-click door: on a point whose text ends in `key: number`, a "+ property" chip promotes it to a real {prop} in place — no syntax, no menu
// hunt. Guided-only (a fluent user who knows {prop k: v} does not need it); a no-op when the shape does not fit.
function maybeAddFieldAffordance(node, row) {
  if (!isGuided()) return;
  const f = fieldNudgeKey(node.text);
  if (!f) return;
  const b = document.createElement('span');
  b.className = 'addrow-affordance';
  b.setAttribute('role', 'button');
  b.setAttribute('tabindex', '-1');
  const aria = `Make ${f.key} a number property you can total or check`;
  b.setAttribute('aria-label', aria);
  b.title = aria;
  b.textContent = '+ property';
  const convert = () => {
    if (!fieldNudgeKey(node.text)) return;   // re-check: text may have changed since render
    node.text = node.text.replace(/((?:^|\s))([a-z][\w-]*)\s*:\s*(-?\d+(?:\.\d+)?)\s*$/i, '$1{prop $2: $3}');
    promoteLoadedShorthand(node); buildIndex(root, null); markDirty(); render();
    flashHint(`${f.key} is now a number you can total or check.`);
  };
  // Caret invariant (#1278): mousedown preventDefault+stopPropagation so the press never enters edit or
  // drops the caret; the click does the work; Enter/Space is the keyboard twin.
  b.addEventListener('mousedown', e => { e.preventDefault(); e.stopPropagation(); });
  b.addEventListener('click', e => { e.stopPropagation(); convert(); });
  b.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); convert(); } });
  row.appendChild(b);
}
// A hand-typed `[[Name]]` that resolveTypedLinks could NOT turn into a link (no point by that
// name, or two points share it) leaves the text literal. Point once at the `[[` picker, which
// disambiguates by id. Guided-only, once-ever, like the other nudges — the guard lives here so
// the exitEdit call site stays dumb (mirrors maybeNudgeField).
function maybeNudgeTypedLink(title) {
  if (!isGuided() || nudgeSeen('typedlink')) return;
  fireNudge('typedlink', `Tip: to link to "${title}", type [[ and pick the point from the menu.`);
}
let _autosaveDeferred = false;   // an autosave was requested before reconcile finished
// The localStorage crash-buffer write. With OPFS as the durable store, hitting the
// localStorage cap is no longer data-loss — OPFS still holds the work — so the warning
// is softened (and skipped entirely when OPFS is present). Takes a prebuilt payload to
// avoid re-serializing the tree (scheduleAutosave builds it once for all three sinks).
// Which storage warning applies, and is there a durable copy at all. Pure + DOM-free. (#1113)
//
// The two-tier fallback works: localStorage blocked alone survives (OPFS covers it); OPFS blocked
// alone survives (localStorage covers it). Work is lost only when BOTH fail, which is the
// private-window / restricted-profile case.
//
// In that state the message must not blame SIZE ("This document is too large") when the real
// cause is storage being blocked, and unsavedToDisk() must not trust `hasOPFS`, which is a PRESENCE
// check (`navigator.storage && navigator.storage.getDirectory`) -- true in a private window and on
// file://, where getDirectory() throws.
//
// `quota` distinguishes a real QuotaExceededError from any other throw (SecurityError, a blocked
// profile). Returns null when nothing is wrong.
function storageAdvice({ lsFailed = false, quota = false, opfsOk = false, workspaceFile: backed = false, oversize = false } = {}) {
  if (backed) return null;                       // the folder file is the durable copy
  if (lsFailed && !opfsOk) {
    return quota
      ? { level: 'hard', durable: false, why: 'quota',
          message: 'This document is too large for browser auto-backup. Your work is safe in memory, but save to a file to keep it. (Auto-backup paused.)' }
      : { level: 'hard', durable: false, why: 'blocked',
          message: 'This browser is blocking storage, so your work is only in memory and will be lost if you reload. Save to a file to keep it. (Private browsing and blocked-cookie settings do this.)' };
  }
  if (lsFailed) return null;                            // OPFS is covering it; no loss risk
  if (oversize && !opfsOk) {
    return { level: 'soft', durable: true, why: 'nearing-quota',
             message: 'This document is getting large; auto-backup may stop soon. Save it to a file to be safe.' };
  }
  return null;
}

// Two same-origin tabs in browser mode share ONE autosave slot, so the last writer wins and the
// other tab's document would silently vanish on reload (presence only notices the SAME document).
// Pure: is the slot's current value a DIFFERENT document another tab wrote while this page was open?
// `mine` is the payload this tab last wrote (an unchanged slot is ours, whatever doc it holds), and
// `since` is when this page loaded (a previous session's copy predates it and was restored, not lost).
function isForeignAutosave(cur, mine, docId, since) {
  if (!cur || cur === mine || !docId) return false;
  try { const d = JSON.parse(cur); return !!(d && d.root && d.root.docId && d.root.docId !== docId && d.savedAt > since); }
  catch (_) { return false; }
}
let _lastSlotWrite = null, _foreignSlotNoticed = false;
// An Open can replace the document with a copy carrying the same id. A rolling
// snapshot is local to this document only if the previous slot was ours too.
let _ownSlot = false;
// The store is shared across tabs. A matching document id alone cannot authorize
// a write: another tab may have opened a copy. Unknown owners require Save As.
let restoreOwner = uid();
function resetRestoreOwner() {
  restoreOwner = uid();
  _ownSlot = false;
}
// Before overwriting another tab's document, keep it as this document's restore point (the
// adoptDocWithRestorePoint precedent: rekeyed, so File > Restore earlier version finds it). Both
// sinks call this: the slot, and OPFS, which is the only durable copy past the slot's ceiling (#1840).
// shortcut: fire-and-forget like the rolling snapshot; a closing tab may outrun the stash.
// #1843: this replaces THIS document's own restore point. Deliberate while restore points are one per
// document and reachable only from the document on screen: filed under its own docId, or skipped while
// its tab is open, the other document is lost once that tab closes clean. Per-document slots lift it.
function keepForeignAutosave(cur) {
  stashPayloadAsPrev(rekeyPayloadDocId(cur, root.docId), root.docId).then(ok => {
    if (ok && _foreignSlotNoticed) return;
    _foreignSlotNoticed = true;
    flashHint(ok ? 'Another tab is saving a different document in this browser. Its latest copy is kept: File menu, Restore earlier version.'
      : 'Another tab is saving a different document in this browser, and its copy could not be kept; storage may be full. Save one of them to a file.');
  });
}

function writeLocalAutosave(payload) {
  if (payload == null) payload = withFoldedActive(() => JSON.stringify({ root, focusedId: zoomRoot.id, fileName, showDone, showNotes, verbosity, forcedTheme, fullWidth, accentId, agendaView, agendaShowRunning, agendaShowDone, agendaOverdueOnly, agendaSort, agendaFolderScope, ganttNamesW, savedAt: Date.now(), standaloneKey, folderKey, fileModified: (fileBinding.folderHandle ? _wsKnownModified : 0) }));
  try {
    // UXP-147: roll the OUTGOING value into the prev-snapshot slot before overwriting it, throttled
    // so the snapshot trails by ~SNAPSHOT_EVERY_MS. Skipped past the soft limit (two big copies would
    // hasten the localStorage ceiling; the folder tier covers those users), and only when there IS a
    // prior value to preserve. Best-effort: a failure here must never block the live autosave.
    if (payload.length <= STORAGE_SOFT_LIMIT) {
      const now = Date.now();
      if (now - _lastSnapshotAt >= SNAPSHOT_EVERY_MS) {
        const prev = localStorage.getItem(AUTOSAVE_KEY);
        // Stash the outgoing value under ITS OWN docId in the per-doc map, so switching docs never
        // loses this doc's restore point. Key by the outgoing snapshot's docId (not the live root —
        // they match here, but the snapshot is the source of truth for what is being preserved).
        if (prev && prev !== payload) {
          // Throttle on ATTEMPT, not success: when the stash can't complete (a full store, a
          // pre-docId payload), advancing only on success would collapse the 5-minute interval and
          // re-run the multi-MB parse+evict+stringify on EVERY autosave, guaranteed wasted (#733).
          _lastSnapshotAt = now;
          try {
            const outId = JSON.parse(prev)?.root?.docId;
            if (outId) {
              // Budget the prev store STRICTLY against the headroom under the live payload — the
              // live setItem below must never throw because restore points hog the quota (#733).
              const budget = Math.max(0, LS_TOTAL_BUDGET - payload.length);
              // The store is shared by every same-origin tab (#846), so the read-modify-write runs
              // under the cross-tab lock (see withPrevStoreLock). THIS caller is synchronous (the
              // autosave tick and the pagehide flush) and cannot await, so the RMW is queued
              // fire-and-forget with the READ taken INSIDE the lock — it merges over whatever
              // another tab wrote last instead of clobbering it. Best-effort by design: a closing
              // tab may outrun the queued write, and the rolling snapshot is a throttled nicety;
              // the live AUTOSAVE_KEY write below stays synchronous.
              const owner = _ownSlot && prev === _lastSlotWrite && outId === root.docId ? restoreOwner : null;
              withPrevStoreLock(() => {
                const store = readPrevVersions();
                store[outId] = { prev, at: now, owner };
                localStorage.setItem(AUTOSAVE_PREV_KEY, JSON.stringify(evictPrevVersions(store, PREV_KEEP_DOCS, Math.min(PREV_BYTE_CAP, budget), true)));
              });
            }
          } catch (_) {}
        }
      }
    }
    const cur = localStorage.getItem(AUTOSAVE_KEY);
    if (isForeignAutosave(cur, _lastSlotWrite, root.docId, performance.timeOrigin)) keepForeignAutosave(cur);
    localStorage.setItem(AUTOSAVE_KEY, payload);
    _lastSlotWrite = payload;
    _ownSlot = true;
    if (!opfsOk && payload.length > STORAGE_SOFT_LIMIT) {   // #1113: capability, not presence
      showStorageWarn('soft', 'This document is getting large; auto-backup may stop soon. Save it to a file to be safe.');
    } else if (storageWarnState) {
      storageWarnState = null; hideStorageWarn(); // back under the limit (or OPFS covers it)
    }
  } catch(e) {
    autosaveDisabled = true; // this sink is unusable (full, or blocked); stop thrashing it
    // A QuotaExceededError and a SecurityError are different failures with different
    // remedies. Only a real loss risk when no
    // other durable sink exists -- and that question is answered by capability, not presence. (#1113)
    const quota = !!(e && (e.name === 'QuotaExceededError' || e.code === 22 || e.name === 'NS_ERROR_DOM_QUOTA_REACHED'));
    _lastLsQuota = quota;
    const advice = storageAdvice({ lsFailed: true, quota, opfsOk, workspaceFile: !!fileBinding.folderHandle });
    if (advice) showStorageWarn(advice.level, advice.message);
  }
}

// Returns the savedAt epoch-ms from the localStorage autosave, or 0 if absent/unreadable.
// Used by reopenWorkspaceDoc to compare against file.lastModified for the newer-wins rule.
function lastAutosaveSavedAt() {
  try { const d = JSON.parse(localStorage.getItem(AUTOSAVE_KEY) || '{}'); return typeof d.savedAt === 'number' ? d.savedAt : 0; }
  catch (_) { return 0; }
}
// (#746) The workspace file's lastModified as we recorded it (_wsKnownModified) at the moment
// of this autosave — a FILESYSTEM-clock value, comparable like-for-like against the on-disk
// file.lastModified at boot. 0 when the autosave predates this field or the doc had no folder
// file. Distinct from lastAutosaveSavedAt (a wall-clock stamp), which cross-device sync skew
// can make incomparable with a filesystem mtime.
function lastAutosaveFileModified() {
  try { const d = JSON.parse(localStorage.getItem(AUTOSAVE_KEY) || '{}'); return typeof d.fileModified === 'number' ? d.fileModified : 0; }
  catch (_) { return 0; }
}

// C1: a self-contained export inlines its outline in #pl-embedded-doc. When that
// island is non-empty this file is a shared snapshot, so it wins over any localStorage
// autosave (a recipient must see exactly what was sent — never a stale local doc).
// The app shell ships the island empty, so the live editor is untouched.
let loadedFromEmbed = false;
let embedRestoreFailed = false;   // an embed was present but wouldn't parse (#449) — surfaced at boot
(function restoreEmbeddedDoc() {
  const el = document.getElementById('pl-embedded-doc');
  const opml = el && el.textContent ? el.textContent.trim() : '';
  if (!opml) return;   // no embed → a normal doc, nothing to restore or report
  // An embed IS present: a corrupt/unparseable one must NOT boot as a silent blank doc —
  // the recipient of a shared snapshot would think the sender sent an empty file (#449).
  // Record the failure; the boot rAF (where the toast infra is ready) surfaces it.
  try {
    const parsed = fromOpml(opml);
    if (!parsed) { embedRestoreFailed = true; return; }
    root = parsed;
    ensureDocId(root);
    loadedFromEmbed = true;
    documentEdits.saved();
  } catch(_) { embedRestoreFailed = true; }
})();

// Apply a parsed autosave payload (root + view prefs) to the live app. Shared by the
// synchronous localStorage boot restore and the async OPFS boot reconcile.
function applyAutosaveData(data) {
  if (!data || !data.root) return false;
  // WAVE-3 HARD-11: the autosave restore sets root from a raw JSON tree, bypassing fromOpml's depth
  // clamp — a tampered localStorage with a pathologically deep tree would overflow the first render/
  // serialize. Reject it (the caller falls back to the Examples doc), so a corrupt blob can't brick boot.
  if (treeDepthExceeds(data.root)) return false;
  root = data.root;
  root.appearance = normalizeAppearance(root.appearance); // #464: a pre-feature autosave has none; guarantee the {tags,props} shape
  root.calendar = normalizeCalendar(root.calendar); // #527: same hole as appearance — a tampered/stale autosave calendar must re-validate here or every date-chip render throws
  if (root.units) root.units = normalizeUnits(root.units) || undefined; // #875: same re-validate for a tampered/stale autosave units table
  normalizeCalendarBindings(root); // #653: guarantee {calendars, gamelog} shape + re-validate each named calendar (a pre-feature or tampered autosave has none / could be broken)
  root.inboxes = normalizeInboxSlots(root.inboxes); // #1582: the same slot list the OPML reader produces, empty slots kept in place
  migrateNodePrefixes(root);
  migrateDocFootnotes(root);   // lift legacy per-node footnotes into the doc store (Phase A)
  applyDocSeed();              // #1243: seed the session RNG from this doc's seed (or Math.random if none)
  buildIndex(root, null); resetDocCaches();
  zoomRoot.restore(data.focusedId);
  if (data.fileName) {
    fileName = data.fileName;
    renderFileName();
    updateTitle();
  }
  if (typeof data.showDone === 'boolean') {
    showDone = data.showDone;
    syncShowBtn('btn-done', 'Done points', showDone);
  }
  if (typeof data.showNotes === 'boolean') { showNotes = data.showNotes; syncNotesBtn(); }
  syncRollLogLabel();   // the third per-document toggle, synced here like its two siblings above (#1405)
  if (VERBOSITY_TIERS.includes(data.verbosity)) { verbosity = data.verbosity; syncVerbosityClass(); }   // the 3-position dial: restore the saved tier + sync the body class
  // New: a single active view. Migrate the legacy additive agendaBars (timeline/calendar
  // could both be open) into the one-at-a-time model: timeline wins, else calendar→month.
  if (data.agendaView === 'week' || data.agendaView === 'month' || data.agendaView === 'timeline' || data.agendaView === '') {
    agendaView = data.agendaView;
  } else if (data.agendaBars && typeof data.agendaBars === 'object') {
    agendaView = data.agendaBars.timeline ? 'timeline' : data.agendaBars.calendar ? 'month' : '';
  }
  if (typeof data.agendaShowRunning === 'boolean') agendaShowRunning = data.agendaShowRunning;
  if (typeof data.agendaShowDone === 'boolean') agendaShowDone = data.agendaShowDone;
  if (typeof data.agendaOverdueOnly === 'boolean') agendaOverdueOnly = data.agendaOverdueOnly;
  if (data.agendaSort === 'date' || data.agendaSort === 'priority') agendaSort = data.agendaSort;   // UXP-132
  if (typeof data.agendaFolderScope === 'boolean') agendaFolderScope = data.agendaFolderScope;      // #1099
  if (typeof data.ganttNamesW === 'number' && data.ganttNamesW > 0) ganttNamesW = clampGanttNamesW(data.ganttNamesW);
  if (data.accentId && ACCENT_PRESETS.some(p => p.id === data.accentId)) accentId = data.accentId;
  if (data.forcedTheme !== undefined) forcedTheme = data.forcedTheme;
  applyTheme();
  if (typeof data.fullWidth === 'boolean') { fullWidth = data.fullWidth; applyWidth(); }
  documentEdits.saved(); // restored state is "clean" relative to disk
  // Backfill a legacy (pre-ensureDocId) autosave. The scheduleAutosave IS needed: the restore
  // sets dirty=false and a read-only session never markDirty()s, so nothing else would persist
  // the assigned docId and every boot would mint a new identity (breaking the per-docId
  // earlier-version snapshots + cross-doc links). Safe mid-hydration: the _opfsReconciled boot
  // gate defers the actual write until reconcile completes (adoptDoc's "normalization #2" idiom).
  if (!root.docId) { ensureDocId(root); scheduleAutosave(); }
  return true;
}

// The lookup id and the original file identity can differ after Open or New.
function earlierVersionForCurrentDoc() {
  try {
    if (!root || !root.docId) return null;
    const entry = readPrevVersions()[root.docId];
    if (!entry || typeof entry.prev !== 'string') return null;
    const d = JSON.parse(entry.prev);
    if (!d || !d.root) return null;
    // Defensive: the stored snapshot's own docId must still match (a corrupt/mis-keyed entry is skipped).
    if (!d.root.docId || d.root.docId !== root.docId) return null;
    // Legacy snapshots cannot prove ownership. Prefer a fresh Save picker.
    d.sameDocument = entry.owner === restoreOwner && !('replacedDocId' in d);
    return d;
  } catch (_) { return null; }
}
function hasEarlierVersion() { return earlierVersionForCurrentDoc() !== null; }

// Only a version known to belong to this document can keep its save target.
async function restoreEarlierVersion() {
  const original = root, target = fileBinding.handle, generation = documentEdits.generation;
  const data = earlierVersionForCurrentDoc();   // UXP-165: only this document's snapshot
  if (!data) { flashHint('No earlier version to restore'); return false; }
  if (unsavedToDisk() && !await openConfirmDialog({
    title: 'Restore earlier version?',
    message: 'This replaces the current document with the last auto-saved snapshot. Changes not saved to a file will be replaced.',
    confirmLabel: 'Restore', cancelLabel: 'Keep current',
  })) return false;
  if (root !== original || fileBinding.handle !== target || documentEdits.generation !== generation) return false;
  try {
    if (treeDepthExceeds(data.root)) { flashError('Could not read the earlier version'); return false; }
    const outgoing = capturePayloadOf(root);
    if (!outgoing) { flashError('Could not keep a copy of the current document'); return false; }
    if (data.sameDocument) {
      // A snapshot from before a rename must not rename the live file back.
      data.fileName = fileName;
    } else {
      if (data.replacedDocId) data.root.docId = data.replacedDocId;
      retireFileReopen();
      const inFolder = fileBinding.folderHandle || pendingDir;   // read before the change
      fileBinding.release();
      standaloneKey = folderKey = null;
      clearLastFileHandle();
      if (inFolder) teardownWorkspace();
      resetRestoreOwner();
    }
    if (!applyAutosaveData(data)) { flashError('Could not read the earlier version'); return false; }
    // The restore swaps `root` as adoptDoc does, so the history and selection recorded against the
    // replaced tree go too: a stale text entry would write its old text into the restored point (#1522).
    undoStack.length = 0; redoStack.length = 0; removedPills.clear();
    pointSelection.clear();
    // Keep the reverse restore under the incoming key, even across a copied id.
    // Suppress the next autosave rotation so it cannot overwrite that provenance.
    _lastSnapshotAt = Date.now();
    const reverse = data.sameDocument ? outgoing : rekeyPayloadDocId(outgoing, root.docId);
    const kept = stashPayloadAsPrev(reverse, root.docId, data.sameDocument);
    updateFmStatus();
    markDirty();
    render();
    flashHint(await kept ? 'Restored the earlier version' : 'Restored, but could not keep a copy of the replaced document.');
    return true;
  } catch (_) { flashError('Could not read the earlier version'); return false; }
}

// UXP-126 first-run Examples state. DECLARED here, ABOVE the boot restore, because the restore
// path reads it: applyAutosaveData's legacy-docId backfill calls scheduleAutosave(), which checks
// _showingExamples. Declared any later, that read is a TDZ ReferenceError, swallowed by
// restoreAutosave's catch, so a docId-less autosave would silently boot as the Examples doc (#854).
// The examples logic itself (startBlankOutline / maybeShowFirstRun)
// stays below with FIRST_RUN_EXAMPLES; only the flag declarations are hoisted.
let _showingExamples = false;
_blankInviteReady = true;   // ALL state syncBlankInvite reads now exists; boot renders before this line no-op
let _adoptingExamples = false;   // true only during the examples adoptDoc, so adoptDoc doesn't self-clear the flag
let _restoredFromAutosave = false;   // UXP-126: did boot load a real doc from localStorage?
// WHY a boot restore failed, and what the user can do about it. Pure + Node-testable. (#1136)
//
// Every restore failure ends at the welcome document, whose examples banner ("These are live
// examples to explore") is the OPPOSITE of a warning, so each failure must be named. Same rule as
// the embed path (#449, embedRestoreFailed): every boot losing-copy path flashes, honestly (#845).
//
// Four reasons, four remedies, because a blocked profile and a truncated blob are not the same
// problem (the braceAttemptReason house rule: name the fix, not just the miss).
const RESTORE_FAIL_MSG = {
  blocked: 'Could not read your saved work: this browser is blocking storage for this page. '
    + 'Private windows and locked-down profiles do this. Your previous document is still on disk if you saved one, and File then Open will load it.',
  corrupt: 'Your saved work could not be read: the stored copy is incomplete or damaged. '
    + 'It has not been deleted. Export or open a saved file before typing, because editing here replaces it.',
  deep: 'Your saved work could not be opened: it is nested too deeply to load safely. '
    + 'It has not been deleted. Open your last saved file instead, or share it so the nesting can be flattened.',
};
function restoreFailMessage(reason) { return RESTORE_FAIL_MSG[reason] || null; }

let autosaveRestoreFailed = null;   // #1136: 'blocked' | 'corrupt' | 'deep' - surfaced at boot
(function restoreAutosave() {
  if (loadedFromEmbed) return; // a shared snapshot is authoritative over local autosave
  let raw;
  try {
    raw = localStorage.getItem(AUTOSAVE_KEY);
  } catch(_) { autosaveRestoreFailed = 'blocked'; return; }   // #1136: a blocked profile, not "no autosave"
  if (!raw) return;                                            // genuinely fresh: stay silent
  let data;
  try { data = JSON.parse(raw); } catch(_) { autosaveRestoreFailed = 'corrupt'; return; }
  // applyAutosaveData returns false for a missing root AND for a tree past MAX_OPML_DEPTH. Those are
  // different problems with different remedies, so separate them here rather than at the catch.
  if (!data || !data.root) { autosaveRestoreFailed = 'corrupt'; return; }
  if (treeDepthExceeds(data.root)) { autosaveRestoreFailed = 'deep'; return; }
  if (applyAutosaveData(data)) {
    _restoredFromAutosave = true;
    standaloneKey = data.standaloneKey || null;
    folderKey = data.folderKey || null;
    _lastSlotWrite = raw;
    _ownSlot = true;
  }
  else autosaveRestoreFailed = 'corrupt';
})();

// UXP-126: first-run Examples. On a genuinely-fresh boot (no restored autosave, not a snapshot,
// no workspace to reopen) a newcomer would see one empty bullet + three sigils they have no reason
// to trust. Instead, open a read-only-feeling Examples doc of LIVE pills (authored as plain {…}
// source that promotes via promoteLoadedShorthand in adoptDoc, like the solo-rpg demos), plus a
// "Start a blank document" door. It never silently becomes the user's saved doc: `_showingExamples`
// suppresses autosave until they edit (markDirty clears the flag) or hit Start blank. Reachable
// again afterward from the File menu.
const FIRST_RUN_EXAMPLES = `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0"><head><title>Poke this document</title></head><body>
<outline text="# Poke this document">
  <outline text="Every point here is ordinary text. Some of them also total a list, hold a range instead of a fake number, or pick something at random."/>
  <outline text="Click this: {2d6}"/>
  <outline text="It rolled. Click it again. New answer, and the document keeps it until you ask again."/>
  <outline text="That capsule is called a pill. You make one by typing braces: put \`{2d6}\` in any point, click away, and it comes alive. Everything below is the same trick wearing different clothes."/>
  <outline text="One more, a different shape: heads or tails is {heads | tails}. Click it until it agrees with you."/>
  <outline text="A long weekend, held to its budget">
    <outline text="The plan{prop budget: 400}. Spent {= sum(cost)}, {= budget - sum(cost)} left." _props="[{&quot;key&quot;: &quot;check&quot;, &quot;val&quot;: &quot;sum(cost) &lt;= budget&quot;}]">
      <outline text="Train there and back {prop cost: 120}"/>
      <outline text="Two nights at the coast {prop cost: 180}"/>
      <outline text="Food, plus one dinner that is not sensible {prop cost: 90}"/>
    </outline>
    <outline text="Push on it. Click the 180 chip, make it 260, save. The totals follow, and the quiet tick on the plan point flips to a flag."/>
    <outline text="That tick is a check. It holds the plan to \`sum(cost) &lt;= budget\` so you stop re-adding the list in your head every time one number moves."/>
    <outline text="Add your own expense under the plan, any cost you like. Nothing to update; the plan already counted it."/>
    <outline text="These are ordinary points. Drag them, re-nest them with Tab, or type \`/base\` on the plan to see the same expenses as a table. Same points either way."/>
  </outline>
  <outline text="The album, without a fake deadline">
    <outline text="Eight songs left to mix, maybe fourteen if the old demos count. Do not pick a number; keep the range: {8 to 14}"/>
    <outline text="Each song takes an evening, sometimes four: {2 to 4}"/>
    <outline text="So &quot;when will it be done&quot; honestly comes to {(8 to 14) * (2 to 4)} evenings. Click it a few times. The middle wobbles; the spread does not."/>
    <outline text="That is an estimate. Ranges add and multiply like numbers, so what you do not know gets totaled instead of rounded away."/>
  </outline>
  <outline text="The number you keep retyping">
    <outline text="{rate := 85} is the hourly rate you have punched into a phone calculator all year. Now it has a name."/>
    <outline text="Below its name it just works: a light week is {= rate * 12}, a real month closer to {= rate * 30}."/>
    <outline text="Click the little pencil on the rate pill, make 85 into 100, save. Every figure follows. Raise your rate once, not in nine places."/>
    <outline text="Names work for lists too. The house dinner rotation lives here now:"/>
    <outline text="[[grammar:tg1]]" _grammar="[{&quot;key&quot;: &quot;tg1&quot;, &quot;def&quot;: &quot;weeknight: soup and good bread | eggs on toast | the pasta that always works | whatever the freezer says&quot;, &quot;origin&quot;: &quot;weeknight&quot;, &quot;result&quot;: &quot;eggs on toast&quot;}]"/>
    <outline text="So any point can ask. Tonight: {weeknight}. Tomorrow: {weeknight}. Click either; they answer on their own."/>
  </outline>
  <outline text="For when you are stuck">
    <outline text="A stalled side project keeps a pile of questions, {count: #openq} of them so far. Here is the pile:">
      <outline text="Who is this actually for? #openq"/>
      <outline text="What is the smallest version that could ship? #openq"/>
      <outline text="What am I avoiding because it sounds boring? #openq"/>
      <outline text="What did the last attempt get right? #openq"/>
    </outline>
    <outline text="Do not reread the pile. Ask it: {roll: #openq}"/>
    <outline text="Click until one stings, then go answer that one. It draws live from the points above; add a fifth question carrying the same mark and it joins the pool, and the count above follows."/>
    <outline text="When choosing is the problem, deal instead: {shuffle: write one bad paragraph on purpose | reread the last part that worked | explain it out loud to nobody | delete something you are protecting}"/>
    <outline text="That one is a deck: it will not repeat until it has dealt everything once, which is the fairness you want from advice."/>
    <outline text="And the question under the pile, tonight, yes or no: {oracle: even}"/>
  </outline>
  <outline text="Make it yours">
    <outline text="This tour is ordinary points. Rewrite it, reorder it, or delete the whole thing whenever you like."/>
    <outline text="The \`?\` button, bottom right, is the cheat sheet for everything you just met; the \`@\` menu builds any pill with you; a structure you like can be saved as a template and stamped again later."/>
    <outline text="Points can link to each other, too: type \`[[\` and pick one, and every point shows what links back to it. The search bar takes \`has:backlink\` and \`is:orphan\` when you want to find the loose ends."/>
    <outline text="For a running start, the File menu's &quot;Templates &amp; examples&quot; drops in a live starter: a project tracker, a decision helper, a trip planner, and, from the game table Pointliner was born at, oracles and character sheets that play along."/>
    <outline text="Now start a point about the thing actually on your mind, and put one brace in it."/>
  </outline>
</outline>
</body></opml>`;

// "Start from an example" gallery (#565). The turnkey solo-RPG content lives in guide/solo-rpg/ (eleven
// worked demos), outside the app. These embedded
// starters are the front door: each is a self-contained OPML (plain {…} source that promotes
// to live pills on load, exactly like FIRST_RUN_EXAMPLES) whose first child is a `# heading`
// subtree, so the gallery clones + appends it additively via insertStarterSubtree. Kept
// to a small flagship set to respect the single-file constraint; the rest live in guide/solo-rpg/
// and are linked, not embedded. Each uses ONLY shipped syntax — no new pill, no new delimiter.
const STARTERS = [
  { id: 'project-tracker',
    name: 'Project planner',
    desc: 'Tasks that tally into a progress bar, costs that total against a budget check, and a live watch that flags any date you have let slip.',
    opml: `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0"><head><title>Repair Café day</title></head><body>
<outline text="# Repair Café day">
  <outline text="Planning a community repair afternoon: volunteers fix what people bring, instead of binning it. The panel up top reads the plan and the budget below it, live. Every {…} is a live pill.">
    <outline text="Open tasks left: {count: is:todo}"/>
    <outline text="Overdue right now: {= count(&quot;is:todo is:overdue&quot;, document)}"/>
    <outline text="Still on time?" _props="[{&quot;key&quot;:&quot;check&quot;,&quot;val&quot;:&quot;count(\\&quot;is:todo is:overdue\\&quot;, document) == 0&quot;}]"/>
    <outline text="Event day: {date due: today+21}"/>
  </outline>
  <outline text="## The plan [/]">
    <outline text="- [x] Confirm the hall booking"/>
    <outline text="- [ ] Recruit six fixers {date due: today+3}"/>
    <outline text="- [ ] Order spare parts and fuses {date due: today+7}"/>
    <outline text="- [ ] Print and post flyers {date due: today+12}"/>
    <outline text="- [ ] Line up the tea rota {date due: today+10}"/>
    <outline text="- [ ] Brief the fixers on safety {date due: today+14}"/>
    <outline text="- [ ] Set up tables the night before {date due: today+18}"/>
    <outline text="- [ ] Send the thank-you notes {date due: today+21}"/>
  </outline>
  <outline text="## Budget">
    <outline text="Spent so far: {= sum(cost)} of {budget := 350}" _props="[{&quot;key&quot;:&quot;check&quot;,&quot;val&quot;:&quot;sum(cost) &lt;= budget&quot;}]">
      <outline text="Hall hire {prop cost: 60} #paid"/>
      <outline text="Public liability insurance {prop cost: 85} #paid"/>
      <outline text="Flyers and posters {prop cost: 30}"/>
      <outline text="Spare parts and fuses {prop cost: 40}"/>
      <outline text="Tea, coffee and biscuits {prop cost: 45}"/>
      <outline text="Volunteer badges {prop cost: 20}"/>
    </outline>
    <outline text="Already paid out: {= sum(&quot;#paid&quot;, cost, document)} of the {budget} budget."/>
  </outline>
  <outline text="## Honest estimates">
    <outline text="Setup time on the day: about {2 to 4} hours."/>
    <outline text="Turnout, on past years: somewhere near {30 to 70} visitors."/>
  </outline>
  <outline text="## How to run it">
    <outline text="Tick a task off and the progress bar on the heading moves. Give a task a due date and the watch up top counts anything you have let slip; the safe badge stays green until a date passes, then flips. Put a cost on a line and the budget total adds it up against your cap; tag the ones you have already paid and the paid total keeps itself."/>
    <outline text="Nothing here is new syntax: the counts and the overdue watch are live searches, the budget is a sum with a check, and the estimates are low-to-high ranges the sheet samples."/>
  </outline>
</outline>
</body></opml>`,
  },
  { id: 'campaign-oracle',
    name: 'Campaign oracle',
    desc: 'Roll on your own document: your NPCs and threads become the tables.',
    opml: `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0"><head><title>Campaign oracle</title></head><body>
<outline text="# Campaign oracle">
  <outline text="The one thing no other tool does: the random table IS your own campaign. Keep your cast and open threads as ordinary points, then let a pill draw from them. Every {…} is live, click it to re-roll. Add a point to a list and it joins the pool automatically.">
    <outline text="&gt; New here? Type a point, then Tab to nest it under the one above. That is how these lists are built."/>
  </outline>
  <outline text="## Your cast">
    <outline text="Mara the smuggler, owes everyone #npc"/>
    <outline text="Rusty the innkeep, hears everything #npc"/>
    <outline text="Sergeant Voss, a guard on the take #npc"/>
    <outline text="Sister Present, asks too many questions #npc"/>
  </outline>
  <outline text="## Open threads">
    <outline text="The torn letter no one will explain #thread"/>
    <outline text="The caravan that never arrived #thread"/>
    <outline text="A debt the merchant is hiding #thread"/>
  </outline>
  <outline text="## Draw from your world (click any pill)">
    <outline text="Who walks into the scene? {roll: #npc}"/>
    <outline text="A yes/no oracle for the in-between, an even call with shades: {Yes, and 1 | Yes 6 | Yes, but 3 | No, but 3 | No 6 | No, and 1}"/>
  </outline>
  <outline text="## When the campaign spans many documents">
    <outline text="Keep each session or region in its own document, connect the folder, and advance a plot thread drawn from every document at once: {roll folder: #thread}"/>
    <outline text="This one reaches past the current page, so every open thread in the whole campaign is in the pool, not only the three above."/>
  </outline>
  <outline text="## How it works">
    <outline text="A roll pill takes a normal search and picks one random point that matches it. The cast above is tagged with the npc label and the threads with the thread label, so a roll aimed at either draws from that list. Add a fifth NPC above and the next roll can land on it, no setup. Add the word folder to a roll and it draws from every connected document, not only this one, which is how the thread draw reaches your whole campaign."/>
    <outline text="Nothing here is new syntax: a roll is just a search, the folder roll is that same search widened to the folder, and the yes/no oracle is a weighted list. Edit any list by clicking the text next to a pill; delete a line you do not want and keep the rest."/>
  </outline>
</outline>
</body></opml>`,
  },
  { id: 'reading-log',
    name: 'Reading log',
    desc: 'Your shelf as data: a roll to pick the next book, live counts, all-time page and rating totals, and a by-year total you keep with a year tag.',
    opml: `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0"><head><title>Reading log</title></head><body>
<outline text="# Reading log">
  <outline text="Your shelf, as something that counts itself. Roll for what to read next, keep the finished pile with its pages and ratings, and let this year total itself separately from all-time. Every {…} is a live pill."/>
  <outline text="## Up next">
    <outline text="Can't decide? Let the shelf pick: {roll: #toread}"/>
    <outline text="Waiting on the shelf: {count: #toread}"/>
  </outline>
  <outline text="## The shelf (tag a book to-read and the pick learns it)">
    <outline text="The Dispossessed, Ursula K. Le Guin #toread"/>
    <outline text="Piranesi, Susanna Clarke #toread"/>
    <outline text="The Name of the Rose, Umberto Eco #toread"/>
    <outline text="The Fifth Season, N. K. Jemisin #toread"/>
    <outline text="Babel, R. F. Kuang #toread"/>
  </outline>
  <outline text="## This year">
    <outline text="Finished this year: {count: #2026} books, {= sum(&quot;#2026&quot;, pages, document)} pages."/>
    <outline text="On track: {= count(&quot;#2026&quot;, document)} of my 30-book goal."/>
  </outline>
  <outline text="## Finished">
    <outline text="Read all-time: {= sum(pages)} pages, rated {= avg(rating)} on average.">
      <outline text="- [x] The Left Hand of Darkness {prop pages: 304} {prop rating: 5} #2026"/>
      <outline text="- [x] Klara and the Sun {prop pages: 320} {prop rating: 4} #2026"/>
      <outline text="- [x] The Fifth Head of Cerberus {prop pages: 250} {prop rating: 4} #2026"/>
      <outline text="- [x] Annihilation {prop pages: 195} {prop rating: 3} #2025"/>
      <outline text="- [x] The Hobbit {prop pages: 310} {prop rating: 4} #2025"/>
    </outline>
  </outline>
  <outline text="## How to run it">
    <outline text="Add a book you want to read and tag it to-read; the pick above can land on it. When you finish one, move it under Finished, give it a page count and a rating, and tag it with the year. The all-time totals add every finished book, while the this-year lines only total the books you tag with the year, so each year adds up separately as you tag it (tag next year&apos;s reads with the new year and add a line for it)."/>
    <outline text="Nothing here is new syntax: the pick is a roll on a tag, the counts are live searches, and the totals are sums and an average pointed at a property."/>
  </outline>
</outline>
</body></opml>`,
  },
  // The prose/research seat. Surfaces the two prose LEAD
  // features (#1196): {roll: #tag} pointed at your own open
  // questions (a thinking prompt, not an RPG oracle) and WRITTEN footnotes carrying a source (the
  // "citation"). The instructional lines say "tag" without a literal #, or the count/roll would pick
  // up the how-to text as data (reading-log's idiom). Only shipped syntax: {roll:}, {count:}, [^key].
  { id: 'research-notes',
    name: 'Research notes',
    desc: 'Draw a live question from your own open ones, and keep every claim beside its source with a footnote.',
    opml: `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0"><head><title>Research notes</title></head><body>
<outline text="# Research notes">
  <outline text="Your reading and your open questions in one live document. Draw a question when you are stuck, keep every claim next to its source, and let the notes count themselves. Every {…} is a live pill."/>
  <outline text="## Stuck? Ask your own document">
    <outline text="Draw an open question to sit with: {roll: #openq}"/>
    <outline text="Still open: {count: #openq}"/>
  </outline>
  <outline text="## Open questions (tag a question and the draw learns it)">
    <outline text="Did print culture cause the shift in guild records, or only record it? #openq"/>
    <outline text="Whose voices does the 1911 reform leave out? #openq"/>
    <outline text="Is the archive a place here, or an argument? #openq"/>
    <outline text="What changes if the 1911 dating is wrong? #openq"/>
  </outline>
  <outline text="## Claims and their sources (the check goes green when every claim is cited)" _props="[{&quot;key&quot;:&quot;check&quot;,&quot;val&quot;:&quot;count(\\&quot;#claim -has:footnote\\&quot;) == 0&quot;}]">
    <outline text="Guild records were centralized under the Crown in 1911. [^ives19] #claim" _footnotes="[{&quot;key&quot;:&quot;ives19&quot;,&quot;text&quot;:&quot;Ives, Administrative Reform in the Late Empire (2019), p. 42.&quot;}]"/>
    <outline text="The reorganization follows the print boom, it does not precede it. [^chen21] #claim" _footnotes="[{&quot;key&quot;:&quot;chen21&quot;,&quot;text&quot;:&quot;Chen, The Print Boom Reconsidered (2021), ch. 3.&quot;}]"/>
    <outline text="Sources on file: {count: #source}"/>
  </outline>
  <outline text="## Sources (tag a reference and the count keeps up)">
    <outline text="Ives, Administrative Reform in the Late Empire (2019) #source"/>
    <outline text="Chen, The Print Boom Reconsidered (2021) #source"/>
  </outline>
  <outline text="## How to run it">
    <outline text="Add a question and tag it the way the others are tagged: the draw above can land on it. Write a claim, then add a footnote from the @ menu (choose Footnote) to keep its source attached to the sentence, not in a separate file. Tag each reference the same way and the count keeps itself."/>
    <outline text="Citing the same source twice? You do not need to retype it. Type @ and choose Cite footnote to reuse one you already wrote, or open the File menu, choose Footnotes, and copy a footnote's link to paste wherever you cite it again."/>
    <outline text="Nothing here is new syntax: the draw is a roll on a tag, the counts are searches, and a footnote is the @ menu's Footnote."/>
  </outline>
</outline>
</body></opml>`,
  },
  { id: 'life-dashboard',
    name: 'My week',
    desc: 'A page you reopen every morning: the today list mirrored up top, live task counts, a habit nudge, and dated errands.',
    opml: `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0"><head><title>My week</title></head><body>
<outline text="# My week">
  <outline text="The page you reopen every morning. Today's list is mirrored right at the top, so it is the first thing you see; the counts and the rest of the week sit below it. Every {…} is a live pill.">
    <outline text="Today at a glance:"/>
    <outline text="[[#today|]]"/>
    <outline text="Open right now: {count: is:todo} to do, {count: due:today} due today."/>
  </outline>
  <outline text="## Today" _id="today">
    <outline text="- [ ] Call the landlord about the leak {date due: today}"/>
    <outline text="- [ ] Pick up the prescription {date due: today}"/>
    <outline text="- [ ] Send the Q3 invoice {date due: today}"/>
    <outline text="- [x] Move the laundry over"/>
  </outline>
  <outline text="## Habits (tag one as a habit and the nudge learns it)">
    <outline text="One small win, picked for me: {roll: #habit}"/>
    <outline text="Stretch for five minutes #habit"/>
    <outline text="Read ten pages #habit"/>
    <outline text="Walk after lunch #habit"/>
    <outline text="No screens for the first hour #habit"/>
  </outline>
  <outline text="## This week [%]">
    <outline text="- [ ] Book the dentist {date due: today+2}"/>
    <outline text="- [ ] Draft the team update {date due: today+5}"/>
    <outline text="- [ ] Return the library books {date due: today+1}"/>
    <outline text="- [x] Pay the credit card"/>
    <outline text="- [ ] Plan the weekend trip {date due: today+4}"/>
  </outline>
  <outline text="## Errands (no date, just when you get to them)">
    <outline text="- [ ] Replace the kitchen bulb"/>
    <outline text="- [ ] Drop off the charity bag"/>
    <outline text="- [ ] Back up the laptop"/>
    <outline text="- [ ] Cancel the unused subscription"/>
  </outline>
  <outline text="## How to run it">
    <outline text="Keep everything for today under the Today heading; the mirror at the top shows it live, so ticking a task off there updates both places at once. The counts are ordinary searches, so they see the whole page including anything you add. The agenda button on the toolbar lays every dated errand on a timeline."/>
    <outline text="Nothing here is new syntax: the top block is a live embed of the Today section, the counts are live searches, and the nudge is a roll on a tag."/>
  </outline>
</outline>
</body></opml>`,
  },
  { id: 'character-sheet',
    name: 'Living character sheet',
    desc: 'Stats are variables, hit points and defense derive themselves, and two live checks flag an overloaded pack and a downed character.',
    opml: `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0"><head><title>Living character sheet</title></head><body>
<outline text="# Living character sheet">
  <outline text="A character whose numbers compute themselves. Stats are variables, the derived rows read them, the pack totals its own contents, and two checks flag trouble: an overloaded pack and a character at zero hit points. Every {…} is a live pill."/>
  <outline text="## Doran Ashfell, mountain warden">
    <outline text="A weathered warden of the high passes. Change a number below and watch every row that depends on it move."/>
    <outline text="## Core stats (edit these)">
      <outline text="Level: {level := 4}"/>
      <outline text="Might: {might := 3}"/>
      <outline text="Grace: {grace := 2}"/>
      <outline text="Wits: {wits := 2}"/>
    </outline>
    <outline text="## Derived numbers (these compute themselves)">
      <outline text="Max hit points, eight per level plus might: {= level * 8 + might}"/>
      <outline text="Defense, ten plus grace: {= 10 + grace}"/>
      <outline text="Proficiency, half your level rounded up: {= ceil(level / 2)}"/>
    </outline>
    <outline text="## Health">
      <outline text="Current hit points: {hp := 35}"/>
      <outline text="Still standing? {hp} of {= level * 8 + might} (the chip turns red at zero)" _props="[{&quot;key&quot;:&quot;check&quot;,&quot;val&quot;:&quot;hp &gt; 0&quot;}]"/>
      <outline text="Take a wound: edit the Current hit points value above down to 0, and the Still standing chip flips red."/>
    </outline>
    <outline text="## Rolls that read the sheet">
      <outline text="Axe attack (2d6 plus might): {2d6+might}"/>
      <outline text="Climb a rockface (2d6 plus grace): {2d6+grace}"/>
      <outline text="Read the land (2d6 plus wits): {2d6+wits}"/>
    </outline>
    <outline text="## Pack (the total adds itself; carry your might times five or under)">
      <outline text="Carried load: {= sum(weight)} of {= might * 5} (the chip stays green while you are at or under the limit)" _props="[{&quot;key&quot;:&quot;check&quot;,&quot;val&quot;:&quot;sum(weight) &lt;= might * 5&quot;}]">
        <outline text="Bearded axe {prop weight: 4}"/>
        <outline text="Climbing rope and irons {prop weight: 2}"/>
        <outline text="Waterskin {prop weight: 1}"/>
        <outline text="Furs and bedroll {prop weight: 3}"/>
        <outline text="Rations, four days {prop weight: 2}"/>
        <outline text="Signal horn {prop weight: 1}"/>
      </outline>
      <outline text="To see the check flip, add another item to the pack list above (a new line beside the others, like Iron cook pot at weight 3). The load crosses your limit and the chip turns red."/>
    </outline>
  </outline>
  <outline text="## How to run it">
    <outline text="Change a stat and the sheet moves: raise Might and both your max hit points and your carry limit go up at once. The pack total adds its own contents and the check flips red when you are over your limit. Take a wound by lowering the hit points, and the Still standing check flips red at zero."/>
    <outline text="Nothing here is new syntax: stats are variables, the derived rows are math that reads them, the pack total adds up the weights, and each rule is a check on a point."/>
  </outline>
</outline>
</body></opml>`,
  },
  { id: 'decision-helper',
    name: 'Decision helper',
    desc: 'Weigh a real call: tally your pros against your cons, cost it with honest uncertainty, and mirror your verdict up top.',
    opml: `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0"><head><title>Car decision</title></head><body>
<outline text="# Car decision: replace the 2011 Civic, or not">
  <outline text="A page for a real decision. Tally the pros against the cons, cost each option with a range instead of a fake-precise number, and keep your current verdict mirrored at the top so it is the first thing you see. Every {…} is a live pill."/>
  <outline text="## The call">
    <outline text="Out-the-door budget: {budget := 21000}."/>
    <outline text="Where I am leaning right now:"/>
    <outline text="[[#theverdict|]]"/>
  </outline>
  <outline text="## Option A: 2018 Subaru Outback">
    <outline text="Pros minus cons: {= count(pro) - count(con)} (positive leans buy)">
      <outline text="AWD handles the winter pass without chains {prop pro: 1}"/>
      <outline text="Cargo bay swallows the dog crate and camping bins {prop pro: 1}"/>
      <outline text="One owner, clean history {prop pro: 1}"/>
      <outline text="Thirstier than the Civic {prop con: 1}"/>
      <outline text="19,500 sits at the top of what I want to spend {prop con: 1}"/>
    </outline>
    <outline text="3-year cost estimate: {acost := (18900 to 19500) + (1800 to 5200) + (3900 to 4500) + (5400 to 6600)}"/>
    <outline text="Likely {= percentile(acost, 50)}, my 90 percent safe number {= percentile(acost, 90)}."/>
    <outline text="Odds the 3-year total tops 33k: {= chanceover(acost, 33000)}"/>
  </outline>
  <outline text="## The money, honestly">
    <outline text="The Outback tallies best and its 90 percent safe cost is what I would budget for. Leaning Outback, pending the mechanic inspection." _id="theverdict"/>
  </outline>
  <outline text="## How to run it">
    <outline text="Tag a line as a pro or a con and each option's tally updates itself. Under an option, add a cost line with a range like eighteen hundred to five thousand; the likely total, the safe number, and the odds of overrun recompute. Write your verdict once at the bottom and it mirrors to the top."/>
    <outline text="Nothing here is new syntax: the tally counts your pros and cons, the ranges sample themselves, the safe number is the ninetieth percentile of the totals you typed, and the verdict up top is a live embed of the line below."/>
  </outline>
</outline>
</body></opml>`,
  },
  { id: 'series-bible',
    name: 'Series bible',
    desc: 'A living reference for a novel: rich character pages, roll the cast for a spark, and mirror a character into a scene.',
    opml: `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0"><head><title>Series bible</title></head><body>
<outline text="# Series bible: The Salt Ledger cycle">
  <outline text="A living reference. One page per character, one per place, one per open thread. Keep the pages honest and the draft can lean on them. Every {…} is a live pill."/>
  <outline text="## Cast">
    <outline text="Sereth Vale, cartographer, once a salt-smuggler out of Greywharbor #character" _id="sereth">
      <outline text="trait: reads a coastline the way other people read a face"/>
      <outline text="debt: her name sits in the Salt Ledger; the Guild owns a cargo she sank"/>
      <outline text="wants: the Ledger burned before anyone reads page nine"/>
    </outline>
    <outline text="Marn Oakhollow, hearth-keeper at the Drowned Lamp #character">
      <outline text="debt: deserted the Fen Watch; his discharge papers are a forgery"/>
    </outline>
    <outline text="Lady Ysolde Crane, spymistress who holds favors like coin #character">
      <outline text="debt: owes Sereth one true favor from the winter of the wreck"/>
    </outline>
    <outline text="Bramwell Tind, temple courier bonded to a truth-bell #character">
      <outline text="trait: the bell rings when he lies, so he has stopped lying"/>
    </outline>
  </outline>
  <outline text="## Open threads">
    <outline text="The Salt Ledger, the guild debt-book has gone missing #thread"/>
    <outline text="The Silent Bell, the temple bells stopped at midwinter, all but one #thread"/>
    <outline text="Open threads right now: {count: #thread}"/>
  </outline>
  <outline text="## When I am stuck">
    <outline text="Pull a face from the cast: {roll: #character}"/>
    <outline text="Draw a thread to tug: {shuffle: The Salt Ledger changes hands | The Silent Bell rings twice | Ysolde calls in her favor | Marn's papers are questioned | Bram is asked to lie}"/>
  </outline>
  <outline text="## Scene planner">
    <outline text="Scene 12, the Ledger changes hands, dockside at low tide">
      <outline text="who is here:"/>
      <outline text="[[#sereth|]]"/>
      <outline text="beat: Sereth is offered page nine and cannot tell if the seller has read it"/>
    </outline>
  </outline>
  <outline text="## How to run it">
    <outline text="Give each character their own page: tag the bullet as a character and hang their traits, debts, and wants underneath as you learn them. The stuck-day roll picks a whole page at random, so a new face joins the moment you add it. To pin a character into a scene, drop an empty-label link to their page; the scene card shows their current traits and updates itself when you edit the page."/>
    <outline text="Nothing here is new syntax: the picker is a roll on a tag, the scene block is a live embed, and the thread number is a count."/>
  </outline>
</outline>
</body></opml>`,
  },
  { id: 'meal-planner',
    name: 'Weekly meal planner',
    desc: 'A real week of dinners that count themselves down, a use-it-first list, and a grocery total against your budget.',
    opml: `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0"><head><title>Weekly meal planner</title></head><body>
<outline text="# Weekly meal planner">
  <outline text="Week of the 3rd. Two of us plus the kid. The counts at the top read the week below them and tick down as you fill nights in. Every {…} is a live pill.">
    <outline text="Cooking budget this week: {budget := 120}"/>
    <outline text="Nights still needing a plan: {count: #open}"/>
    <outline text="Nights left to cook: {count: #dinner -is:done}"/>
    <outline text="Ingredients to use before they turn: {count: #usefirst}"/>
    <outline text="Grocery spend so far this week: {= sum(&quot;#thisweek&quot;, cost, document)} of {budget}" _props="[{&quot;key&quot;:&quot;check&quot;,&quot;val&quot;:&quot;sum(\\&quot;#thisweek\\&quot;, cost, document) &lt;= budget&quot;}]"/>
  </outline>
  <outline text="## Use it first">
    <outline text="Half a bag of baby spinach, going limp #usefirst"/>
    <outline text="One head of broccoli, a few days left #usefirst"/>
    <outline text="Cremini mushrooms, opened Tuesday #usefirst"/>
  </outline>
  <outline text="## The week">
    <outline text="- [x] Mon: Sheet-pan chicken thighs with the broccoli #dinner"/>
    <outline text="- [x] Tue: Chicken tacos from Monday leftovers, uses the cilantro #dinner"/>
    <outline text="- [ ] Wed: Pantry garlic pasta, someone is home late so keep it fast #dinner"/>
    <outline text="- [ ] Thu: Salmon from the freezer with rice and the spinach #dinner"/>
    <outline text="- [ ] Fri: No plan yet, kid has practice so we eat late #dinner #open"/>
    <outline text="- [ ] Sat: No plan yet #dinner #open"/>
    <outline text="- [ ] Sun: Big-batch turkey chili, covers Monday lunch too #dinner"/>
  </outline>
  <outline text="## Stuck? Pull one">
    <outline text="When a night is blank, roll one of our own go-to dinners: {roll: #idea}"/>
  </outline>
  <outline text="## Our go-to dinners">
    <outline text="Stir-fry with whatever veg is left plus rice #idea"/>
    <outline text="Breakfast for dinner: eggs, toast, fruit #idea"/>
    <outline text="Black bean quesadillas #idea"/>
    <outline text="Pesto pasta with peas #idea"/>
    <outline text="Grilled cheese and tomato soup #idea"/>
  </outline>
  <outline text="## Grocery list">
    <outline text="Chicken thighs, family pack #thisweek {prop cost: 9}"/>
    <outline text="Ground turkey, two pounds #thisweek {prop cost: 8}"/>
    <outline text="Salmon fillets, on sale #thisweek {prop cost: 12}"/>
    <outline text="Rice, five-pound bag #thisweek {prop cost: 6}"/>
    <outline text="Tortillas #thisweek {prop cost: 4}"/>
    <outline text="Eggs, dozen #thisweek {prop cost: 4}"/>
    <outline text="Cheese block #thisweek {prop cost: 6}"/>
  </outline>
  <outline text="## How to run it">
    <outline text="Slot a meal on each night and tag it as a dinner. Leave a night open by tagging it open, and the count at the top ticks down as you fill them in."/>
    <outline text="Nothing here is new syntax: the picker is a roll on a tag, the counts are filtered tallies, and the totals add themselves up."/>
  </outline>
</outline>
</body></opml>`,
  },
  { id: 'home-inventory',
    name: 'Home inventory',
    desc: 'What you own by room, totaled against your coverage cap with live per-room and per-category values.',
    opml: `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0"><head><title>Home inventory</title></head><body>
<outline text="# Home inventory">
  <outline text="What you own, valued for insurance. Each thing is a point that totals against your coverage, watches a jewelry sub-limit, and breaks down by room and category. Click a pill to run it."/>
  <outline text="## Your belongings (each line is a point, so it totals and searches)">
    <outline text="Total on record: {= sum(value)} of {cap := 25000} covered [^cap]" _props="[{&quot;key&quot;:&quot;check&quot;,&quot;val&quot;:&quot;sum(value) &lt;= cap&quot;}]" _footnotes="[{&quot;key&quot;:&quot;cap&quot;,&quot;text&quot;:&quot;Contents coverage on my renters policy. Raise it here if I add a big-ticket item.&quot;}]">
      <outline text="Television #livingroom #electronics {prop value: 900}"/>
      <outline text="Sound system #livingroom #electronics {prop value: 600}"/>
      <outline text="Sofa #livingroom #furniture {prop value: 1200}"/>
      <outline text="Wedding ring #bedroom #jewelry {prop value: 4200}"/>
      <outline text="Watch #bedroom #jewelry {prop value: 2600}"/>
      <outline text="Necklace #bedroom #jewelry {prop value: 1500}"/>
      <outline text="Bed frame #bedroom #furniture {prop value: 800}"/>
      <outline text="Laptop #office #electronics {prop value: 1400}"/>
      <outline text="Monitor #office #electronics {prop value: 500}"/>
      <outline text="Desk #office #furniture {prop value: 350}"/>
      <outline text="Espresso machine #kitchen #kitchengear {prop value: 650}"/>
      <outline text="Stand mixer #kitchen #kitchengear {prop value: 400}"/>
      <outline text="Refrigerator #kitchen #kitchengear {prop value: 1100}"/>
      <outline text="Power drill set #garage #tools {prop value: 300}"/>
      <outline text="Lawn mower #garage #tools {prop value: 550}"/>
      <outline text="Mountain bike #garage #outdoors {prop value: 1200}"/>
      <outline text="Camping gear #garage #outdoors {prop value: 800}"/>
    </outline>
  </outline>
  <outline text="## Sub-limits and categories">
    <outline text="Jewelry on record: {= sum(&quot;#jewelry&quot;, value, document)}, across {count: #jewelry} pieces [^sublimit]" _props="[{&quot;key&quot;:&quot;check&quot;,&quot;val&quot;:&quot;sum(\\&quot;#jewelry\\&quot;, value, document) &lt;= 1500&quot;}]" _footnotes="[{&quot;key&quot;:&quot;sublimit&quot;,&quot;text&quot;:&quot;Most policies cap jewelry and watches at a low sub-limit unless scheduled. This flags when I am over it.&quot;}]"/>
    <outline text="Electronics on record: {= sum(&quot;#electronics&quot;, value, document)}"/>
    <outline text="Tools on record: {= sum(&quot;#tools&quot;, value, document)}"/>
  </outline>
  <outline text="## By room">
    <outline text="Living room: {= sum(&quot;#livingroom&quot;, value, document)}"/>
    <outline text="Bedroom: {= sum(&quot;#bedroom&quot;, value, document)}"/>
    <outline text="Office: {= sum(&quot;#office&quot;, value, document)}"/>
    <outline text="Kitchen: {= sum(&quot;#kitchen&quot;, value, document)}"/>
    <outline text="Garage: {= sum(&quot;#garage&quot;, value, document)}"/>
  </outline>
  <outline text="## How to run it">
    <outline text="Add an item to the full record, tag it with its room and its category, and give it a value; the grand total, the category sub-limits, and the room breakdown all pick it up. The coverage check flips red if your total passes the cap, and the jewelry line has its own sub-limit check, since most policies cap jewelry low unless you schedule it separately. That one ships red on purpose, to show what an over-limit looks like."/>
    <outline text="Nothing here is new syntax: the total is a sum with a check, and the sub-limits and room breakdowns are the same sum pointed at a tag."/>
  </outline>
</outline>
</body></opml>`,
  },
  { id: 'household-budget',
    name: 'Household budget',
    desc: 'A month of spending tagged by category, with live per-category totals and a monthly cap check.',
    opml: `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0"><head><title>Household budget</title></head><body>
<outline text="# Household budget">
  <outline text="This month at a glance, then the spending below it, tagged by month and category. The totals point at a tag instead of a child list, so they see every expense wherever it sits. Every {…} is a live pill.">
    <outline text="Monthly cap: {cap := 800}"/>
    <outline text="Spent this month: {= sum(&quot;#august&quot;, cost, document)} of {cap}"/>
    <outline text="Left to spend: {= cap - sum(&quot;#august&quot;, cost, document)}"/>
    <outline text="Still within the cap?" _props="[{&quot;key&quot;:&quot;check&quot;,&quot;val&quot;:&quot;sum(\\&quot;#august\\&quot;, cost, document) &lt;= cap&quot;}]"/>
    <outline text="Where it is going this month:">
      <outline text="Groceries: {= sum(&quot;#groceries&quot;, cost, document)}"/>
      <outline text="Utilities: {= sum(&quot;#utilities&quot;, cost, document)}"/>
      <outline text="Kids: {= sum(&quot;#kids&quot;, cost, document)}"/>
      <outline text="Health and transport: {= sum(&quot;#health&quot;, cost, document) + sum(&quot;#transport&quot;, cost, document)}"/>
    </outline>
  </outline>
  <outline text="## Groceries">
    <outline text="Aldi weekly shop #august #groceries {prop cost: 92.4}"/>
    <outline text="Costco run, bulk diapers and paper towels #august #groceries {prop cost: 118.75}"/>
    <outline text="Saturday farmers market produce #august #groceries {prop cost: 34.2}"/>
    <outline text="Midweek milk and bread top-up #august #groceries {prop cost: 21.6}"/>
  </outline>
  <outline text="## Utilities">
    <outline text="Electric bill #august #utilities {prop cost: 96}"/>
    <outline text="Water and sewer #august #utilities {prop cost: 48.3}"/>
    <outline text="Home internet #august #utilities {prop cost: 65}"/>
  </outline>
  <outline text="## Kids">
    <outline text="School supplies, backpack and notebooks #august #kids {prop cost: 54.99}"/>
    <outline text="Fall soccer registration #august #kids {prop cost: 75}"/>
    <outline text="Pediatric dentist copay #august #kids {prop cost: 40}"/>
  </outline>
  <outline text="## Health and transport">
    <outline text="Pharmacy, allergy refill #august #health {prop cost: 27.5}"/>
    <outline text="Gas fill-up for the commute #august #transport {prop cost: 44.8}"/>
  </outline>
  <outline text="## How to run it">
    <outline text="Add an expense under its category, write its amount as a cost, then tag it with the month it belongs to and the category it falls under. The month total and the category total both pick it up on their own."/>
    <outline text="Nothing here is new syntax: the totals are ordinary sums pointed at a tag instead of at a child list, the cap is a plain variable, and the red flag is a check comparing the two."/>
  </outline>
</outline>
</body></opml>`,
  },
  { id: 'freelance-costing',
    name: 'Freelance costing',
    desc: 'Cost a job by the hour against your quote, flag the moment it goes over, and price the next one from an honest estimate.',
    opml: `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0"><head><title>Client work</title></head><body>
<outline text="# Client work: Meridian Roasters">
  <outline text="Cafe rebrand: logo, guidelines, a 3-page site, one coffee-bag label. Kickoff early June, deadline mid August. Every {…} is a live pill."/>
  <outline text="## The deal">
    <outline text="My rate this job: {rate := 65} an hour [^rate]" _footnotes="[{&quot;key&quot;:&quot;rate&quot;,&quot;text&quot;:&quot;From my 2026 rate card, revised January. Branding tier, half-day minimum.&quot;}]"/>
    <outline text="What I quoted: {quote := 2600}, which buys about {= quote / rate} hours."/>
  </outline>
  <outline text="## Hours logged so far">
    <outline text="Logged: {= sum(&quot;#task&quot;, hours, document)} hrs, billed at {= sum(&quot;#task&quot;, hours, document) * rate}"/>
    <outline text="Am I still inside the quote?" _props="[{&quot;key&quot;:&quot;check&quot;,&quot;val&quot;:&quot;sum(\\&quot;#task\\&quot;, hours, document) * rate &lt;= quote&quot;}]"/>
    <outline text="Headroom left: {= quote - (sum(&quot;#task&quot;, hours, document) * rate)} of the quote."/>
    <outline text="Logo concepts, 3 routes #task {prop hours: 9}"/>
    <outline text="Brand guidelines PDF, 8 pages #task {prop hours: 6}"/>
    <outline text="Web mockups: home, menu, about #task {prop hours: 7}"/>
    <outline text="Coffee-bag label, front and back #task {prop hours: 4}"/>
    <outline text="Revisions, round one #task {prop hours: 3}"/>
  </outline>
  <outline text="## Next quote: Ridgeline Tea, rough">
    <outline text="Total hours if I take it: {estq := (8 to 14) + (4 to 7) + (5 to 9) + (2 to 5)}"/>
    <outline text="My 90 percent safe number: {= round(percentile(estq, 90))} hrs; odds it runs past 25 hrs: {= round(chanceover(estq, 25))}%"/>
    <outline text="So I would quote near {= round(percentile(estq, 90) * rate)}, not the midpoint. The tail is where I lose money."/>
    <outline text="Logo concepts, 3 routes: about {8 to 14} hrs"/>
    <outline text="Brand mini-guide, 4 pages: about {4 to 7} hrs"/>
    <outline text="Two web mockups: about {5 to 9} hrs"/>
    <outline text="Packaging, one tea box: about {2 to 5} hrs"/>
  </outline>
  <outline text="## Across all your jobs">
    <outline text="Keep each job in its own document and the same total can span every one of them at once:"/>
    <outline text="Hours logged across every job: {= sum(&quot;#task&quot;, hours, folder)}"/>
    <outline text="Right now that is just this job. Connect a folder from the File menu and keep each client in its own document; the folder total then reaches them all, so you can see where your week is going across every client instead of one job at a time. Without a folder it quietly totals this document alone."/>
  </outline>
  <outline text="## How to run it">
    <outline text="Add a task under Hours logged and give it the hours you worked; the total and the billed figure add themselves up. The rate lives in one place at the top; change it once and every money line follows. The health badge sits green while you have headroom and flips red the hour the job goes over the quote. For the next job, list the tasks with an hours range each; the 90 percent safe number and the odds of overrun read straight off the total. To see every client at once, keep each job in its own document in a connected folder: the across-all-jobs total widens the same sum to the whole folder."/>
    <outline text="Nothing here is new syntax: the rate is a variable, the totals are a sum times that variable, the flag is a check, and the range is a low-to-high estimate the sheet samples."/>
  </outline>
</outline>
</body></opml>`,
  },
  { id: 'game-workbench',
    name: 'Game design workbench',
    desc: 'Prototype a card game: dice pools you can peek the true odds on, a draw deck, a name forge, and a card set that tallies itself.',
    opml: `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0"><head><title>Emberwake Workbench</title></head><body>
<outline text="# Emberwake Workbench">
  <outline text="A two-summoner duel in progress. Bind creatures, spend their Focus rolling d10s. A die of 7 or higher is a success; land at least the spell Cost in successes and it resolves. Every {…} is a live pill."/>
  <outline text="## Resolution bench">
    <outline text="Cast test, a Focus-5 pool: {5d10&gt;=7}"/>
    <outline text="Right-click that pool and choose Show distribution to see how often five dice clear a 3-cost before you lock the number in."/>
    <outline text="Big summon, a Focus-7 pool: {7d10&gt;=7}"/>
    <outline text="Ember burst damage, explodes on a 6: {2d6!}"/>
    <outline text="A clash: both summoners empty a Focus-5 pool at once, and the lead in successes decides it: {clash := 5d10&gt;=7 vs 5d10&gt;=7}"/>
    <outline text="Wounds carried to the loser, the margin never below zero: {= max(clash, 0)}"/>
    <outline text="Click the clash to roll both pools together and freeze them; the number it leaves is the winner's lead, so anywhere you name it in a calculation, the wounds or the check scale with how decisively the duel went."/>
  </outline>
  <outline text="## Opening hand">
    <outline text="Deal a 5-card test hand: {shuffle 5: Cinderfang Wyrm | Hollow Warden | Frostbound Revenant | Ashborn Sprite | Radiant Seraph | Gloamroot Toad | Stormcrash Djinn | Pale Widow}"/>
  </outline>
  <outline text="## Card name forge">
    <outline text="{rule element: ember | frost | gloam | storm | radiant}"/>
    <outline text="{rule beast: Wyrm | Warden | Revenant | Sprite | Seraph}"/>
    <outline text="New card seed: {{Cinder|Ash|Bram|Pale|Storm}{fang|root|wing|crash|born}} the {element} {beast}"/>
  </outline>
  <outline text="## Prototype card set" _id="prototypecards">
    <outline text="Pull a random card to test its pool: {roll: #card}"/>
    <outline text="Cards in the set: {count: #card}"/>
    <outline text="Average Focus across the set: {= avg(&quot;#card&quot;, focus, document)}"/>
    <outline text="Cards costing 4 or more: {= count(&quot;#card cost:&gt;=4&quot;, document)}"/>
    <outline text="Cinderfang Wyrm #card {prop cost: 4} {prop focus: 5}"/>
    <outline text="Hollow Warden #card {prop cost: 2} {prop focus: 3}"/>
    <outline text="Frostbound Revenant #card {prop cost: 3} {prop focus: 4}"/>
    <outline text="Ashborn Sprite #card {prop cost: 1} {prop focus: 2}"/>
    <outline text="Radiant Seraph #card {prop cost: 5} {prop focus: 6}"/>
    <outline text="Gloamroot Toad #card {prop cost: 2} {prop focus: 2}"/>
  </outline>
  <outline text="## Session log">
    <outline text="Today's card set, mirrored live so it updates as I tune costs:"/>
    <outline text="[[#prototypecards|]]"/>
  </outline>
  <outline text="## How to run it">
    <outline text="Add a card in the prototype set, tag it as a card, and give it a cost and a focus: the count, the average, and the random test-draw all pick it up. To feel a spell's true odds, right-click a dice pool and choose Show distribution to see the odds over a thousand trials."/>
    <outline text="Sharing a build to playtest? Open the File menu, choose Random seed, and pick a number. Every copy of this file opened on that seed rolls the same, so two playtesters draw the same opening hand and see the same duel, and you can compare notes on the exact same game. Leave the seed off for fresh randomness each time."/>
    <outline text="Nothing here is new syntax: the hand is a deck you draw without repeats, the spotlight is a roll on your card tag, the name forge is a two-rule grammar, and the numbers add themselves up."/>
  </outline>
</outline>
</body></opml>`,
  },
  { id: 'flashcards',
    name: 'Study and flashcards',
    desc: 'Draw flashcards without repeats, roll a topic to review at random, and watch your syllabus count how many topics you have mastered.',
    opml: `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0"><head><title>Study and flashcards</title></head><body>
<outline text="# Study and flashcards">
  <outline text="A study page that keeps score. Draw cards without repeats, let it pick a topic to review, and mark a topic done when it sticks: the mastery line up top counts how far you have got. Every {…} is a live pill."/>
  <outline text="## Mastery so far">
    <outline text="Mastered: {count: #topic is:done} of {count: #topic} topics."/>
    <outline text="Still to master: {count: #topic -is:done}."/>
  </outline>
  <outline text="## Review next">
    <outline text="Not sure where to start? Study this now: {roll: #topic}"/>
  </outline>
  <outline text="## Flashcards (draw one, it will not repeat until the deck is used up)">
    <outline text="Next card: {shuffle: How many chambers does the heart have? (four) | Which valve sits between the left atrium and ventricle? (the mitral valve) | What vessel carries blood from the heart to the lungs? (the pulmonary artery) | Where does the SA node sit? (the right atrium) | What are the layers of a vessel wall? (intima, media, adventitia) | Which side of the heart pumps to the body? (the left) | What does the coronary artery supply? (the heart muscle itself) | In the fetus, what bypasses the lungs? (the ductus arteriosus)}"/>
  </outline>
  <outline text="## Syllabus [/] (tag a line as a topic and check it off when it sticks)">
    <outline text="- [x] Heart chambers #topic"/>
    <outline text="- [x] Heart valves #topic"/>
    <outline text="- [x] Great vessels #topic"/>
    <outline text="- [ ] Coronary arteries #topic"/>
    <outline text="- [ ] Conduction system #topic"/>
    <outline text="- [ ] Circulation, systemic and pulmonary #topic"/>
    <outline text="- [ ] Vessel wall layers #topic"/>
    <outline text="- [ ] Fetal circulation #topic"/>
  </outline>
  <outline text="## How to run it">
    <outline text="Write a card as a question with its answer in brackets, and the deck deals them one at a time without repeating. Tag each syllabus line as a topic; the review pick lands on one at random, and checking a topic off moves the mastery count. Add your own subject by replacing the cards and the syllabus with yours."/>
    <outline text="Nothing here is new syntax: the deck is a shuffle that draws without repeats, the review pick is a roll on a tag, and the mastery numbers are live searches over your checked and unchecked topics."/>
  </outline>
</outline>
</body></opml>`,
  },
];

// (_showingExamples / _adoptingExamples are declared above the boot restore — see the
// hoist note beside restoreAutosave, #854.)
function startBlankOutline() {
  _showingExamples = false;
  hideExamplesBanner();
  adoptDoc(mkRoot());
  flashHint('New blank document');   // UXP-185: document, not the banned document-sense "outline"
}
// Load the Welcome tour AS the whole document: one explicit pick in the Welcome chooser ("Poke a
// live example"), plus the safety fallback below. Pristine and non-persisting
// (_showingExamples), with the Start-blank banner beside it. Returns false if the embedded OPML
// will not parse, so a caller can fall back rather than land the user on nothing.
function showExamplesDoc() {
  try {
    const parsed = fromOpml(FIRST_RUN_EXAMPLES);
    if (!parsed) return false;
    _adoptingExamples = true;
    _showingExamples = true;                      // set BEFORE adoptDoc so its scheduleAutosave is suppressed
    adoptDoc(parsed, { fileName: 'unsaved' });   // promotes the {…} to live pills; markClean inside
    _adoptingExamples = false;
    showExamplesBanner();                        // UXP-126: the Start-blank door beside the examples
    return true;
  } catch (_) { _adoptingExamples = false; _showingExamples = false; return false; }
}
function maybeShowFirstRun() {
  // Fresh boot = nothing restored synchronously (no autosave) and not a snapshot. A STORED
  // workspace/single-file is reopened async by the reopen IIFEs below; if one exists it will
  // adoptDoc a real doc, clear _showingExamples and close the chooser, so the welcome shows only
  // until (and unless) a stored doc rehydrates. Do NOT gate on `hasWorkspace` — that is the FSA
  // *capability*, not a connected folder, and would suppress the welcome on every Chromium browser.
  if (_restoredFromAutosave || loadedFromEmbed) return;   // returning user / snapshot
  // A brand-new user opens on a blank document with the Welcome chooser over it, so the first act is
  // picking a domain you recognize rather than reading a forced demo. (#1192/#1193)
  //
  // _showingExamples stays TRUE over that blank document, and it is load-bearing three ways: it is
  // the "pristine, do not persist" gate (scheduleAutosave bails), it suppresses the boot rAF's
  // focus-the-first-point so the caret cannot sit in the document behind the modal, and it keeps
  // the blank-canvas invite off the surface the chooser already owns. EVERY exit from the chooser
  // clears it (dismissWelcome, startBlankOutline, adoptDoc, and the starter picks), so the moment
  // the user acts, the resulting document is theirs and autosaves.
  // The chooser opens FIRST, before the blank document is adopted, and that order is load-bearing:
  // mkRoot carries docId null, so adoptDoc mints one and calls scheduleAutosave, and _welcomeOpen
  // has to already be up for that gate to catch it.
  //
  // _welcomeOpen (set by openStarterGallery, cleared by closeIo on every exit) is what holds BOTH
  // halves of "pristine": scheduleAutosave bails while it is up, so a first run nobody touched never
  // becomes a saved document, and the boot rAF skips focusing the point BEHIND the modal.
  //
  // It deliberately does NOT reuse _showingExamples. That flag means "the tour document is on
  // screen", and markDirty clears it on ANY mutation by design, including the internal ones that
  // building a blank document performs (render mints the first empty point through createChildModel,
  // and the following render blurs it through commitActiveEdit). It would be false by the end of
  // boot, the caret would land behind the modal, and Escape (whose listener lives on the overlay)
  // would do nothing.
  try {
    openStarterGallery({ welcome: true });
    adoptDoc(mkRoot(), { fileName: 'unsaved', keepWelcome: true });
  } catch (_) {
    // Never strand a first-run user on a blank screen with no door: fall back to the pre-chooser
    // path (the tour as the document, with its Start-blank banner).
    closeIo();
    showExamplesDoc();
  }
}

// Append OPML subtree(s) additively: a non-destructive append-and-zoom that never
// adoptDoc's (that would replace the whole document). It appends the subtree(s) (#565/#518)
// so the user can explore the live pills, then delete them when done. Undo-able, and it zooms to the
// FIRST inserted tree so it's obvious where it landed. Returns false if the OPML won't parse or
// carries no points. `opts.all` appends EVERY top-level point (the "Import points" door, where a
// shared file has many); the starter gallery passes {all:false} to take just the one `# heading`
// root. `opts.announce` surfaces a malformed/empty message — ON for user input (Import), OFF for the
// trusted embedded starters (a bad embedded starter must no-op silently, never toast).
function appendOpmlSubtrees(opml, label, opts = {}) {
  let tops, srcFootnotes = [];
  if (opts.trees) {
    // Pre-parsed point trees (a Markdown import), skipping the OPML round-trip so legacy
    // per-node footnotes survive to be lifted below (toOpml does not emit them). (#1265)
    tops = opts.trees;
  } else {
    let parsed;
    try { parsed = fromOpml(opml); }
    catch (_) { if (opts.announce) flashError('That does not look like a Pointliner .opml file.'); return false; }
    tops = (parsed && parsed.children) || [];
    srcFootnotes = (parsed && parsed.footnotes) || [];   // #1787: the file's head store
  }
  const pick = opts.all ? tops : tops.slice(0, 1);
  if (!pick.length) { if (opts.announce) flashHint('No points found to import.'); return false; }
  if (activeContentId != null) {   // blur a mid-edit point first (a render-time blur must not clobber it)
    const el = document.querySelector(`.node-content[data-id="${activeContentId}"][data-editing]`);
    if (el) el.blur();
  }
  // (#1265) A vault import already carries fresh mkNode ids and cross-section [[#id]] links wired
  // to them; cloning would re-id each top-level section separately and orphan the links BETWEEN them,
  // so noClone appends the trees as-is (ids are unique, no collision to fix).
  const clones = opts.noClone ? pick : pick.map(deepCloneNodeNewIds);
  pushUndo();   // exactly once: one undo reverts the whole import together
  // #1875: a blank document's empty point holds nothing, so the appended tree replaces it instead of
  // sitting under a stray empty bullet. docIsBlank, so any typed text or doc config keeps it.
  if (docIsBlank(root)) root.children = [];
  for (const cl of clones) root.children.push(cl);
  // The OPML source carries typed {…} shorthand ({roll:}, {2d6}, {level := 3}); fromOpml does
  // NOT promote it (only adoptDoc's load path does, via promoteLoadedShorthand). Promote each
  // inserted subtree here or its pills render as raw source. Run AFTER every append so a name
  // declared in one imported subtree resolves for a reference in another, and so doc-wide names
  // resolve against the full tree. Idempotent: a live pill is already a brace-free [[type:key]]
  // token, so re-walking already-promoted content is a no-op.
  for (const cl of clones) promoteLoadedShorthand(cl);
  // Phase A: an inserted subtree's legacy per-node footnotes merge into the LIVE doc store, and its
  // [^key] markers remap to fresh store ids — so a starter/import's footnotes join this document's
  // footnote set (and never collide with an existing [^1]).
  if (!Array.isArray(root.footnotes)) root.footnotes = [];
  for (const cl of clones) migrateFootnotesToStore(cl, root.footnotes);
  carryFootnotes(clones, srcFootnotes, root.footnotes, fnId);   // #1787
  buildIndex(root, null);
  markDirty();
  render();
  // #1875: a starter lands on its rendered title (row cursor), not its raw `# ` source in edit mode
  if (opts.all) focusNode(clones[0].id); else moveRowCursor(clones[0].id);
  const total = clones.reduce((n, cl) => n + countPoints(cl), 0);
  const successMessage = opts.successMessage || (opts.all
    ? `Imported ${ptsLabel(total)} from "${label}". Undo removes it in one step.`
    : starterReadySay(label, total));
  if (opts.successError) flashError(successMessage);
  else flashHint(successMessage);
  return true;
}
// #1875: the toast after a starter pick. The user chose it as their starting point, so it is not
// framed as a demo to delete. Pure.
function starterReadySay(label, total) {
  return `"${label}" is ready (${ptsLabel(total)}). Every pill in it is live: click one to see it work.`;
}
// The starter gallery's additive insert (#565): one `# heading` root subtree, and no toast on a
// malformed embedded starter (announce off). Delegates so there is ONE promote/undo/focus path.
function insertStarterSubtree(opml, label) {
  return appendOpmlSubtrees(opml, label, { all: false });
}

// The "Import points" door (#518). Bring the points from another Pointliner .opml file (or pasted
// .opml text) INTO the current document, appended and live, without replacing anything (File → Open
// REPLACES the document; this ADDS to it). Built on appendOpmlSubtrees (the additive insert the
// starter gallery uses), so imported {…} pills promote to live exactly like a loaded document.
// Data-only and inside the plugin gate: fromOpml never runs code, and only the body points
// (parsed.children) are read — the imported file's own packs/calendar/templates in its head are
// ignored, so an import can never inject a data pack. One plain file input serves both the
// File-System-Access and the download tiers (import keeps no file handle), like importDataPacks.
const IMPORT_ICON = { fa: 'fa-solid fa-file-import', fb: '📥' };
function openImportDialog() {
  const _shell = openDialogShell({
    icon: IMPORT_ICON, title: 'Import points', guideId: 'import',
    ariaLabel: 'Import points from a file or pasted text',
  });
  const intro = document.createElement('p');
  intro.className = 'io-lede';
  intro.textContent = 'Bring points into this document from a Pointliner .opml file, a Markdown (.md) file, a spreadsheet (paste from Excel or Sheets, or a .csv), or a BibTeX (.bib) bibliography. A spreadsheet comes in as a section of rows with each number column ready to total. A .bib comes in as a section of references, each citation kept as a footnote. Pick several Markdown files at once and each becomes a section, with the links between them wired up live. They are added below what you have now, live and editable, and you can undo in one step. Nothing here is replaced.';
  ioCard.appendChild(intro);

  // Both paths route here. Clear the pristine first-run gate exactly as a starter pick does (#1192),
  // or an import over the untouched welcome document would never autosave. announce:true surfaces a
  // malformed/empty file (this is user input, unlike the trusted embedded starters).
  // The FORMAT is sniffed, not asked. OPML (our own file) imports as
  // OPML; anything else is parsed as Markdown (markdownToPoints -> a temp root -> toOpml -> the same
  // appendOpmlSubtrees, so promote/undo/guard/footnote-lift are all reused). A vendor-neutral format,
  // never a per-product importer. (#1265)
  const doImport = (text, label) => {
    if (typeof _showingExamples !== 'undefined' && _showingExamples) { _showingExamples = false; hideExamplesBanner(); }
    let ok, skippedNote = '', tblDelim;
    if (/^\s*(<\?xml|<opml\b)/i.test(text)) {
      ok = appendOpmlSubtrees(text, label, { all: true, announce: true });
    } else if (sniffBibtex(text)) {
      // A .bib database: each entry becomes a point whose [^key] footnote holds the citation. (#1265)
      // Sniffed BEFORE the table on purpose: one field per line is rectangular under a comma split, so
      // sniffDelimited would claim a .bib and land every citation as a spreadsheet row.
      const { points, skipped } = bibToPoints(text);
      if (!points.length) { flashError('Nothing to import: no references found in that BibTeX file.'); return false; }
      if (skipped.length) skippedNote = ` (${skipped.join(', ')} simplified)`;
      ok = appendOpmlSubtrees(null, label, {
        all: true, announce: true, trees: points,
        successMessage: `Imported ${points[0].children.length} reference${points[0].children.length === 1 ? '' : 's'}${skippedNote}. Each citation is a footnote: open File then Footnotes to see them all. Undo removes it in one step.`,
      });
    } else if ((tblDelim = sniffDelimited(text))) {
      // A pasted/opened spreadsheet (#1296): rows become points with number columns as properties,
      // under one heading so the + Total door can total a column. Rides the same append path.
      const { points } = tableToPoints(text, tblDelim);
      if (!points.length) { flashError('Nothing to import: no rows found in that table.'); return false; }
      ok = appendOpmlSubtrees(null, label, {
        all: true, announce: true, trees: points,
        successMessage: 'Imported the table. Open the section and click + Total to sum a number column. Undo removes it in one step.',
      });
    } else {
      const { points, skipped } = markdownToPoints(text);
      if (!points.length) { flashError('Nothing to import: no points found in that Markdown.'); return false; }
      if (skipped.length) skippedNote = ` (${skipped.join(', ')} simplified)`;
      // pass the trees straight through so their footnotes survive to the doc store (see appendOpmlSubtrees)
      ok = appendOpmlSubtrees(null, label, {
        all: true, announce: true, trees: points,
        successMessage: `Imported from Markdown${skippedNote}. Undo removes it in one step.`,
      });
    }
    if (ok) closeIo();
    return ok;
  };

  // Import several Markdown files at once as ONE linked document (#1265). Each file becomes a top-
  // level section and [[wikilinks]] between them come in live (a note vault keeps its cross-references).
  const doVaultImport = (files, failures = []) => {
    const md = files.filter(f => /\.(md|markdown)$/i.test(f.name));
    if (!md.length) { flashError('Select Markdown (.md) files to import as a linked set.'); return false; }
    if (typeof _showingExamples !== 'undefined' && _showingExamples) { _showingExamples = false; hideExamplesBanner(); }
    const { points, skipped } = markdownVaultToPoints(md);
    const failureNote = failures.length ? ` Could not read: ${failures.map(f => f.name).join(', ')}.` : '';
    if (!points.length) { flashError(`Nothing to import: those files have no points.${failureNote}`); return false; }
    const what = `${md.length} Markdown file${md.length === 1 ? '' : 's'}`;
    const ok = appendOpmlSubtrees(null, what, {
      all: true, announce: true, trees: points, noClone: true,
      successMessage: `Imported ${what} with their links resolved${skipped.length ? ` (${skipped.join(', ')} simplified)` : ''}. Undo removes it in one step.${failureNote}`,
      successError: failures.length > 0,
    });
    if (ok) closeIo();
    return ok;
  };

  // ── from a file ──
  const fileField = document.createElement('div'); fileField.className = 'io-field';
  const fileBtn = document.createElement('button'); fileBtn.type = 'button'; fileBtn.className = 'io-btn';
  fileBtn.dataset.first = '1';
  const fbIc = document.createElement('span'); fbIc.setAttribute('aria-hidden', 'true'); setIcon(fbIc, { fa: 'fa-solid fa-folder-open', fb: '↑' });
  const fbLbl = document.createElement('span'); fbLbl.textContent = 'Choose a file';
  fileBtn.append(fbIc, fbLbl);
  fileBtn.setAttribute('aria-label', 'Choose an .opml, Markdown, .csv, or BibTeX .bib file to import points from; pick several Markdown files to bring them in as linked sections');
  fileBtn.addEventListener('click', () => {
    const inp = document.createElement('input'); inp.type = 'file'; inp.multiple = true;
    inp.accept = '.opml,text/x-opml,application/xml,text/xml,.md,.markdown,text/markdown,.csv,.tsv,text/csv,text/tab-separated-values,.bib,.bibtex,text/x-bibtex,application/x-bibtex';
    inp.addEventListener('change', () => {
      const files = [...(inp.files || [])]; if (!files.length) return;
      // several files -> a linked vault (each a section, wikilinks resolved); one file -> the sniffed path
      if (files.length > 1) {
        const read = (file) => new Promise(resolve => {
          const r = new FileReader();
          r.onload = () => resolve({ ok: true, name: file.name, text: String(r.result || '') });
          r.onerror = () => resolve({ ok: false, name: file.name });
          r.readAsText(file);
        });
        Promise.all(files.map(read)).then(results => {
          const failures = results.filter(r => !r.ok);
          const readable = results.filter(r => r.ok).map(({ name, text }) => ({ name, text }));
          if (failures.length && !readable.length) {
            flashError(`Could not read any selected Markdown files: ${failures.map(f => f.name).join(', ')}.`);
            return;
          }
          doVaultImport(readable, failures);
        });
        return;
      }
      const reader = new FileReader();
      reader.onerror = () => flashError(`Could not read "${files[0].name}". Try choosing the file again.`);
      reader.onload = () => doImport(String(reader.result || ''), files[0].name);
      reader.readAsText(files[0]);
    });
    inp.click();
  });
  fileField.appendChild(fileBtn);
  ioCard.appendChild(fileField);

  // ── or paste ──
  const pasteField = document.createElement('div'); pasteField.className = 'io-field'; pasteField.style.marginTop = '10px';
  const pasteLbl = document.createElement('label'); pasteLbl.textContent = 'Or paste an .opml file, Markdown, spreadsheet rows, or BibTeX entries';
  const ta = document.createElement('textarea'); ta.className = 'io-mono'; ta.rows = 5;
  ta.placeholder = '<opml>…</opml>   #·Markdown   Item⇥Cost  (paste from a sheet)   or   @article{…}'; ta.spellcheck = false; ta.autocomplete = 'off';
  const _tid = 'io-import-paste'; ta.id = _tid; pasteLbl.setAttribute('for', _tid);
  pasteField.append(pasteLbl, ta);
  ioCard.appendChild(pasteField);

  _shell.mountFooter([
    { key: 'close', role: 'dismiss', label: 'Close' },
    { key: 'add', role: 'commit', label: 'Add pasted points', onClick: () => {
        const txt = ta.value.trim();
        if (!txt) { ta.focus(); flashHint('Paste an .opml file first, or choose a file above.'); return; }
        doImport(txt, 'pasted points');
      } },
  ]);
  requestAnimationFrame(() => fileBtn.focus());
}

// The "Start from an example" gallery (#565). A picker over the embedded STARTERS (each inserts
// its subtree additively via insertStarterSubtree) plus a link to the full worked-examples set
// online. Reuses the openTemplatePicker component shape (io-card head + pick rows + footer) so it
// looks and keyboard-behaves like every other picker. The link is the sanctioned egress that
// already exists as the File menu's "Full guide online" row.
const STARTER_ICON = { fa: 'fa-solid fa-dice-d20', fb: '🎲' };
// The six starters the Welcome chooser leads with. Everyday domains a stranger
// recognizes on sight (IA-3: speak in problems, not in features). The LEAD row is entirely
// everyday, so RPG framing does not set the tone for someone here to plan dinner. The origin is
// NOT removed or down-weighted in the gallery; it still shows in "More templates" directly under
// this row (IA-8's ratio is unchanged; this is ordering only). (#1192/#1214)
// Research-notes is here so the prose/research audience meets its own lead features ({roll:#tag}
// on their notes + written footnotes) in the first-run path. (#1196)
// The lead row opens with the money/decision/sources starters, since the compute half (costing,
// decisions, sources, plans) is what convinces a non-game first-timer. Still zero origin starters
// here (the #1214 rule); games keep their own labelled group below. (#1283)
const WELCOME_QUICK_PICKS = ['freelance-costing', 'decision-helper', 'research-notes', 'project-tracker', 'life-dashboard', 'meal-planner'];
// var (hoisted, #854's rule): closeIo and adoptDoc are declared thousands of lines ABOVE this and
// both run during the boot restore, before this line is reached. A `let` would put them in the TDZ
// and crash the restore; a hoisted var reads `undefined` (falsy) until first-run sets it.
var _welcomeOpen = false;
function openStarterGallery(opts = {}) {
  const welcome = !!opts.welcome;   // #1192: the first-run front door, same card and same rows
  closeFileMenu();
  ioCard.innerHTML = '';
  _welcomeOpen = welcome;
  // Welcome mode (#1192) is a wider, grid + sectioned card; the class scopes those CSS rules
  // so the menu gallery and the pack editor's own .tpl-list are untouched.
  ioCard.classList.toggle('welcome', welcome);

  const title = welcome ? 'Welcome to Pointliner' : 'Templates & examples';
  ioCard.appendChild(dialogHead({ icon: STARTER_ICON, title }));

  const intro = document.createElement('p');
  intro.className = 'io-lede';
  // The identity line. Two facts and an instruction, no pitch (§3c): what the app is, what
  // to do next, and that the file is yours. The ownership line carries the whole safety story:
  // it saves itself, you own the file, and earlier versions are kept so you can roll back. (#1192, #1268)
  intro.textContent = welcome
    ? 'Notes that compute. Pick a starting point close to what you are here to do, or start blank. Your file, offline, no account. It saves itself as you type, and keeps earlier versions you can roll back to.'
    : 'Drop a ready-made, fully live example into this document. Click any pill inside it to play, then delete it when you are done.';
  ioCard.appendChild(intro);

  const tlist = document.createElement('div'); tlist.className = 'tpl-list';
  // One row builder for all three kinds of pick (a starter, blank, the tour) so they keyboard-behave
  // identically and every row carries an accessible name (P3). `into` is the container the pick lands
  // in: the flat list in menu mode, or a specific grid/group in the sectioned welcome layout.
  const addPick = (name, desc, aria, onPick, into = tlist) => {
    const pick = document.createElement('button');
    pick.className = 'tpl-pick'; pick.type = 'button';
    // align-items:stretch (not flex-start): in a column flex, flex-start sizes each child to its
    // max-content width, so a long description would grow past the button's right edge. Stretch
    // bounds both children to the button width, so the name ellipsizes and the description wraps.
    // justify-content:flex-start (#1214): the base .tpl-pick rule sets space-between (correct for the
    // flat-list ROW layout), which on this COLUMN card would leave a gap between title and a
    // description shorter than its grid row-mate's. Packing from the top puts the slack below.
    pick.style.cssText = 'display:flex;flex-direction:column;justify-content:flex-start;align-items:stretch;gap:2px;width:100%';
    pick.setAttribute('aria-label', aria);
    const nm = document.createElement('span'); nm.className = 'tpl-name'; nm.textContent = name;
    const ds = document.createElement('span');
    ds.style.cssText = 'font-size:var(--fs-sm);color:var(--muted);line-height:1.4;font-weight:400;white-space:normal;overflow-wrap:anywhere';
    ds.textContent = desc;
    pick.append(nm, ds);
    pick.addEventListener('click', onPick);
    into.appendChild(pick);
    return pick;
  };
  // A starter pick clears the pristine first-run gate BEFORE inserting. insertStarterSubtree appends
  // to the CURRENT root rather than adopting a new document, so nothing downstream would clear
  // _showingExamples and the domain the user just chose would never autosave (#1192). Same for the
  // gallery opened from the File menu during the tour.
  const pickStarter = st => { _showingExamples = false; hideExamplesBanner(); closeIo(); insertStarterSubtree(st.opml, st.name); };

  if (welcome) {
    // A wider card with three labelled, grid-laid groups, with the two structural doors
    // (blank / tour) set apart from the templates. A group = an eyebrow
    // header + a responsive grid (2-col desktop, 1-col mobile via CSS). Returns the grid to fill. (#1192)
    const addGroup = label => {
      const h = document.createElement('div'); h.className = 'tpl-group-head'; h.textContent = label;
      const g = document.createElement('div'); g.className = 'tpl-grid';
      tlist.append(h, g);
      return g;
    };
    // The two structural doors, set apart from the templates so a user who wants to just start writing
    // or take the tour finds them at a glance. FIRST, above the templates (#1874): below them they sat
    // past the card's bottom edge on every common laptop screen. Blank keeps the invitation.
    const doors = addGroup('Start here');
    addPick('Start with a blank document', 'An empty page. Write a point, press Enter for the next one.',
      'Start with a blank document', () => { closeIo(); startBlankOutline(); }, doors);
    addPick('Poke a live example', 'The guided tour of what a point can do, as a document you can play with.',
      'Open the Welcome tour as a live example', () => { closeIo(); showExamplesDoc(); }, doors);
    const quick = WELCOME_QUICK_PICKS.map(id => STARTERS.find(s => s.id === id)).filter(Boolean);
    const popular = addGroup('Popular');
    quick.forEach(st => addPick(st.name, st.desc, `Insert the ${st.name} example`, () => pickStarter(st), popular));
    // The rest is grouped BY LIFE-AREA (not one flat "More templates"), so a work/money or creative
    // person scans straight to their starter instead of digging a flat list. (#1241)
    // Popular stays the everyday lead (IA-8/#1214: no origin sets
    // the tone there); the origins live under "Creative & games", a minority of the whole gallery.
    const placed = new Set(WELCOME_QUICK_PICKS);
    const CHOOSER_GROUPS = [
      ['Money & work', ['household-budget', 'home-inventory', 'freelance-costing', 'decision-helper']],
      ['Creative & games', ['series-bible', 'game-workbench', 'campaign-oracle', 'character-sheet']],
    ];
    for (const [label, ids] of CHOOSER_GROUPS) {
      const g = addGroup(label);
      for (const id of ids) {
        const st = STARTERS.find(s => s.id === id);
        if (st && !placed.has(id)) { addPick(st.name, st.desc, `Insert the ${st.name} example`, () => pickStarter(st), g); placed.add(id); }
      }
    }
    // Safety net: any starter not in Popular or a named group still shows — a new starter is never dropped.
    const leftover = STARTERS.filter(st => !placed.has(st.id));
    if (leftover.length) { const moreG = addGroup('More'); leftover.forEach(st => addPick(st.name, st.desc, `Insert the ${st.name} example`, () => pickStarter(st), moreG)); }
  } else {
    // Menu mode: the plain gallery, one flat list in the gallery's own order, unchanged.
    STARTERS.forEach(st => addPick(st.name, st.desc, `Insert the ${st.name} example`, () => pickStarter(st)));
  }
  ioCard.appendChild(tlist);

  const more = document.createElement('a');
  more.href = 'https://github.com/zntznt/pointliner/tree/main/guide/solo-rpg';
  more.target = '_blank'; more.rel = 'noopener';
  more.style.cssText = 'display:block;font-size:var(--fs-sm);color:var(--muted);margin:12px 0 2px;line-height:1.5;text-decoration:none';
  // The link goes to guide/solo-rpg/ (solo-RPG worked examples only), so the copy must not
  // promise non-RPG content that isn't there, and must frame it as ONE specialized corner for
  // enthusiasts, not the app's identity: name solo-RPG plainly, no jargon roll-call. (#1214)
  more.textContent = 'Going deeper with solo tabletop RPGs? See the in-depth worked examples ↗';
  ioCard.appendChild(more);

  const foot = document.createElement('div'); foot.className = 'io-foot';
  const closeBtn = document.createElement('button'); closeBtn.className = 'io-btn'; closeBtn.textContent = 'Close';
  // §3c: the welcome is an invitation, never a gate. Escape and the backdrop route through the session,
  // so pointing all three dismissals at the same handler means none of them can become a wall.
  const dismiss = welcome ? dismissWelcome : closeIo;
  closeBtn.addEventListener('click', dismiss);
  foot.append(closeBtn); ioCard.appendChild(foot);

  dialogSession.open(dismiss);
  ioCard.setAttribute('aria-label', title);
  requestAnimationFrame(() => { (ioCard.querySelector('.tpl-pick') || closeBtn).focus(); });
}
// Dismissing the Welcome chooser is a real exit (#1192), not a deferral (§3c). Clear the pristine
// gate so the blank document becomes the user's own (and starts autosaving), repaint so the
// blank-canvas invite offers the tour and the gallery again (P2), and put the caret in the first
// point so they can simply start writing. Desktop only, matching the boot focus rule: on touch,
// focusing a contenteditable throws the soft keyboard over half the screen unasked.
function dismissWelcome() {
  closeIo();   // clears _welcomeOpen, so the blank document is the user's from here and autosaves
  render();    // repaints, and syncBlankInvite now offers the tour and the gallery again (P2)
  if (!IS_TOUCH && flatRows.length) focusNode(flatRows[0].node.id);
}
maybeShowFirstRun();

migrateNodePrefixes(root);
migrateDocFootnotes(root);   // lift legacy per-node footnotes into the doc store (Phase A)
applyDocSeed();              // #1243: seed the session RNG from this doc's seed (or Math.random if none)
buildIndex(root, null); resetDocCaches();
ensureDocId(root);
syncVerbosityClass();   // #586: paint the default (guided) verbosity class at boot — a fresh boot has no
                        // autosave-restore call, so without this body carries no v-* class.
syncRollLogLabel();     // #1405: root.rollLog is per-DOCUMENT, and the toolbar toggle is always
                        // visible, so it must be derived at boot rather than left at its markup
                        // default.
render();
updateTitle();
refreshIcons();
// UXP-126's Start-blank door now belongs to showExamplesDoc, the one path that puts the tour on
// screen. It must NOT fire for the #1192 blank first-run: there the chooser is the door, and an
// "these are live examples" banner over a blank document would be describing nothing.
// Platform-correct the search box's shortcut chip on load. The HTML hardcodes ⌘F;
// on Windows/Linux it must read Ctrl+F. (openFileMenu also fixes it, but the search
// chip is visible immediately, before the File menu is ever opened.)
{ const sk = document.getElementById('search-key'); if (sk) sk.textContent = fmtKey('F'); }

// OPFS boot reconcile: localStorage gave us an instant first paint above. OPFS is the
// durable store, so a beat later read it and, if it holds a STRICTLY NEWER copy than
// what localStorage restored, swap that in (the durable copy wins). Also migrate the
// existing localStorage autosave into OPFS the first time (so nobody's current work is
// stranded in localStorage). Skipped for folder-backed / embedded docs (own source of
// truth), and guarded on !dirty so it never clobbers edits made before it resolves.
const opfsReconciled = (async function reconcileOpfsOnBoot() {
  if (!hasOPFS || loadedFromEmbed || fileBinding.folderHandle) { _opfsReconciled = true; return; }
  // Capture the doc as restored from localStorage (or empty). If the user somehow typed
  // in the few ms before this async read resolves, root will differ and we won't clobber
  // their edit with the OPFS copy. Autosave is held (scheduleAutosave gate) until below.
  const beforeReconcile = JSON.stringify(root.children || []);
  try {
    const opfs = await readOpfsAutosave();
    const localSavedAt = lastAutosaveSavedAt();   // ms, from the localStorage copy (0 if none)
    if (opfs && opfs.text) {
      let data; try { data = JSON.parse(opfs.text); } catch (_) { data = null; }
      const opfsSavedAt = (data && typeof data.savedAt === 'number') ? data.savedAt : 0;
      const userTypedSinceBoot = JSON.stringify(root.children || []) !== beforeReconcile;
      // OPFS (the durable store) wins when it is at least as new as the localStorage copy
      // (>= so a wiped localStorage at 0 still loses to a real OPFS copy) and the user
      // hasn't already typed something new since boot.
      if (data && data.root && opfsSavedAt >= localSavedAt && opfsSavedAt > 0 && !userTypedSinceBoot) {
        if (applyAutosaveData(data)) { standaloneKey = data.standaloneKey || null; folderKey = data.folderKey || null; }
        // Boot showed the Examples doc + banner from an empty localStorage; the OPFS copy is
        // the user's REAL doc. applyAutosaveData (unlike adoptDoc) doesn't clear the first-run state,
        // so the "these are live examples" banner would float over the restored doc AND the
        // _showingExamples gate would keep autosave suppressed. Clear it exactly as adoptDoc does. (#563)
        if (_showingExamples) { _showingExamples = false; hideExamplesBanner(); }
        if (_welcomeOpen) closeIo();   // #1192: nor may the first-run Welcome chooser outlive the real doc
        render(); refreshIcons();
      }
    } else if (localSavedAt > 0) {
      // No OPFS copy yet but localStorage has work → seed OPFS (first-run migration).
      const raw = localStorage.getItem(AUTOSAVE_KEY);
      if (raw) await writeOpfsAutosave(raw);
    }
  } catch (_) { /* OPFS hiccup → localStorage copy stands; no loss */ }
  finally {
    _opfsReconciled = true;                 // autosave may now run
    if (_autosaveDeferred) { _autosaveDeferred = false; scheduleAutosave(); }
  }
})();
const bootReconciled = opfsReconciled.then(handleUrlAppend);   // #465: ?append= / share_target lands AFTER the reconcile, which may swap in the OPFS copy and would erase it

requestAnimationFrame(() => {
  // A shared snapshot (C1) opens in DISPLAY mode: the recipient should see the rendered,
  // re-rollable doc — not get dropped into edit-mode-on-point-1 (which unfolds pills to
  // raw shorthand). It is also read-into-memory, not saved-to-disk, so say so once (P4)
  // — edits-then-reload data loss is never silent.
  // The autosave twin of the embed message below. Same rule (#845: every boot losing-copy
  // path flashes, honestly), same place, so a failed restore never arrives dressed as a tour. (#1136)
  if (autosaveRestoreFailed) flashError(restoreFailMessage(autosaveRestoreFailed));
  if (embedRestoreFailed) {
    // A shared snapshot was embedded but couldn't be parsed — tell the recipient it was
    // corrupt, not empty (#449). We fall through to whatever doc did load (Examples/blank).
    flashError('This shared snapshot appears to be corrupt and could not be opened. Ask the sender to export and share it again.');
  }
  if (loadedFromEmbed) {
    flashHint('Opened a shared snapshot. Edits stay in this browser; export again to save a copy.');
    showSnapshotBanner();   // UXP-102: a persistent, dismissible banner outlasts the boot flash
    return;
  }
  // The first-run Welcome tour is the same read-first situation as a snapshot: opening it
  // in edit-mode-on-point-1 renders the masthead as raw "# Welcome to Pointliner" instead of
  // the composed H1, and unfolds its pills. Open it in DISPLAY mode; click-anywhere-to-edit
  // gives "start typing immediately" back with one click. (#402)
  if (_showingExamples) return;
  // Same rule for the Welcome chooser (#1192). The caret must not land in the document BEHIND the
  // modal: it takes focus off the overlay that owns the Escape and Tab handlers, which is what
  // makes a dismissible dialog dismissible. openStarterGallery focuses its first pick instead.
  if (_welcomeOpen) return;
  // Otherwise focus the first node so the user can start typing immediately.
  // Desktop only: on touch, focusing a contenteditable pops the soft keyboard over
  // half the screen before the user has seen the document. They tap when ready.
  // A RESTORED document is the same read-first situation as a snapshot (#827):
  // dropping into edit-mode-on-point-1 renders its first point as raw markdown and unfolds
  // its pills. Open restored docs in display mode
  // (click-anywhere-to-edit is one click away); keep the caret only when the restored doc
  // is effectively blank (one empty point — e.g. New then reload), where typing is the
  // only sensible next act. A fresh no-autosave boot (Examples failed / blank fallback)
  // still focuses, so the new-doc experience is unchanged.
  const blankDoc = flatRows.length === 1 && !(flatRows[0].node.text || '').trim() && !(flatRows[0].node.children || []).length;
  if (flatRows.length > 0 && !IS_TOUCH && (!_restoredFromAutosave || blankDoc)) focusNode(flatRows[0].node.id);
});

// Reopen on load (Phase 1, steps 3–5a): if a workspace folder was connected in a previous
// session, rehydrate it from IndexedDB and either silently reopen the doc (granted) or
// surface the 'Reconnect folder' affordance (needs a gesture). The shared snapshot (C1)
// is authoritative and skips this entirely. A moved/deleted folder is forgotten.
// Newer-wins rule: if the folder file is as new or newer than the localStorage autosave,
// the folder copy wins; otherwise the local copy (which may hold post-degrade edits) is
// kept, the write target is rebound, and when the file lacks that copy the doc is marked unsaved so
// the normal debounce writes it (a tab switch flushes it first, too).
if (hasWorkspace) (async function reopenStoredWorkspace() {
  if (loadedFromEmbed) return;                  // a shared snapshot is authoritative
  try {
    const stored = await idbGet(WORKSPACE_KEY);
    if (!stored || !stored.dir) return;         // no stored workspace (or pre-#5a format → re-connect)
    const { dir, name } = stored;
    const id = stored.id || uid();
    if (!stored.id) await idbSet(WORKSPACE_KEY, { dir, name, id });   // connected before folders had a mark
    const perm = await dir.queryPermission({ mode: 'readwrite' });   // no gesture needed
    await opfsReconciled;   // finish restoring before either automatic or manual reconnect
    folderId = id;
    if (perm === 'granted') {
      // This async reopen (#1208) resolves AFTER first-run put a blank doc (+ the Welcome chooser)
      // on screen, and reopenWorkspaceDoc → adoptDoc replaces `root` wholesale and wipes the undo
      // stack, so words typed into that blank canvas in the meantime would vanish. The folder doc is still
      // authoritative for a RETURNING user (you connected this folder), but the fresh typing must be
      // recoverable — the same "never silent, never unrecoverable" doctrine as every other losing-copy
      // path here (#729/#845). Capture BEFORE the adopt; stash AFTER, rekeyed to the doc now on screen
      // so File → Restore earlier version surfaces it (the newFile/reopenWorkspaceDoc unknownIdentity
      // precedent). docIsBlank, not `dirty`: a pristine first-run canvas has nothing to lose.
      // #1785: only a first-run canvas holds "text you just started"; a returning user's restored
      // document is the folder doc itself, which reopenWorkspaceDoc already reconciled.
      const typedId = root && root.docId;
      const firstRunTyped = !_restoredFromAutosave && !docIsBlank(root) ? capturePayloadOf(root) : null;
      workspaceDir = dir; await reopenWorkspaceDoc(dir, name);
      if (firstRunTyped && typedId !== root.docId) {
        const rekeyed = rekeyPayloadDocId(firstRunTyped, root.docId);   // root.docId is now the folder doc's
        const stashed = rekeyed && await stashPayloadAsPrev(rekeyed, root.docId);
        flashHint(stashed
          ? 'Reopened your connected folder. The text you just started is kept: File menu, Restore earlier version.'
          : 'Reopened your connected folder. The text you just started could not be kept as a restore point; storage may be full.');
      }
      await restoreOpenTabs(dir);    // rehydrate the saved tab list (drops vanished files, P4)
    }
    else { pendingDir = dir; showReconnectBanner(); }   // needs a gesture: surface a one-click Reconnect banner (P4 — not silent)
  } catch (_) { try { await idbDel(WORKSPACE_KEY); } catch (_) {} workspaceDir = null; }
  renderWorkspaceAffordance();
  refreshWorkspaceIndex();           // CF-1: build the index from the reopened folder (no-op when none)
  renderDocTabs();
  // After the doc is on screen (#745), repair any duplicate-docId collision (a file copied on disk),
  // then re-index. Deferred so the prompt never precedes the first render; no-ops when no dupes.
  if (workspaceDir) reconcileDuplicateDocIds(workspaceDir).then(() => refreshWorkspaceIndex());
})();

// UXP-127: reopen the last STANDALONE file (the single-file tier's twin of reopenStoredWorkspace).
// Only runs when no folder is being reopened and no snapshot loaded — a detached file open. If the
// stored handle's permission is still granted, rebind silently so Ctrl+S writes back; if it needs a
// gesture, surface a one-click Reopen banner (P4, not silent). A moved/renamed file is forgotten.
if (hasFSA) (async function reopenStoredFile() {
  const generation = reopenGeneration;
  const current = () => generation === reopenGeneration && !fileBinding.handle && !fileBinding.folderHandle && !workspaceDir && !pendingDir;
  if (loadedFromEmbed || workspaceDir || pendingDir) return;   // a folder tier is handling reopen
  try {
    await bootReconciled;
    if (!current()) return;
    const stored = await idbGet(LASTFILE_KEY);
    if (!stored?.handle) return;
    const matches = () => current() && fileName === stored.name && standaloneKey && standaloneKey === stored.standaloneKey;
    if (!matches()) return;
    const perm = await stored.handle.queryPermission({ mode: 'readwrite' });
    if (!matches()) return;
    if (perm === 'granted') await bindReopenedFile(stored.handle, matches);
    else { pendingFile = stored.handle; showReopenFileBanner(stored.name); }
  } catch (_) { /* A failed lookup must not erase a newer binding in another tab. */ }
})();

// PWA: register the service worker so the HOSTED copy is installable + offline-cached.
// Strictly optional and self-disabling — the app is a self-contained index.html and never
// depends on the SW. Guards keep it inert (and silent) when it can't or shouldn't run:
//   • file:// (a downloaded index.html opened from disk) — SW can't register there anyway,
//     but we also skip so there's no console noise; the page already runs fully offline.
//   • non-secure context, or no SW support.
//   • any registration error (e.g. the companion service-worker.js isn't deployed) is
//     swallowed, so a copy hosted somewhere without these files still works untouched.
(function registerPWA() {
  try {
    if (!('serviceWorker' in navigator)) return;
    if (location.protocol === 'file:') return;           // disk copy: nothing to register
    if (!window.isSecureContext) return;                 // SW needs https (or localhost)
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./service-worker.js').catch(() => {});
    });
  } catch (_) { /* never let PWA wiring affect the app */ }
})();

// UXP-128: an in-app Install door. The manifest declares an installable standalone app, but the
// only browser door is the address-bar icon most users miss. Capture beforeinstallprompt (fires
// only on an eligible, not-yet-installed Chromium page over https), reveal the File-menu "Install"
// row, and prompt() on click. Fully inert/silent on file:// and where the event never fires (the
// row stays hidden), so the download-and-run identity is untouched. A real <button> is fine here:
// it is not tied to the contenteditable caret, and it is keyboard-operable + aria-labeled.
(function wireInstall() {
  try {
    if (location.protocol === 'file:') return;   // disk copy: no install
    let deferred = null;
    const btn = document.getElementById('btn-install');
    const show = on => { if (btn) { btn.hidden = !on; btn.style.display = on ? '' : 'none'; } };
    // never offer it once already installed / running standalone
    const installed = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
    if (installed()) return;
    window.addEventListener('beforeinstallprompt', e => {
      e.preventDefault();       // keep the browser's mini-infobar from auto-showing; we own the door
      deferred = e; show(true);
    });
    window.addEventListener('appinstalled', () => { deferred = null; show(false); });
    if (btn) btn.addEventListener('click', async () => {
      if (!deferred) return;
      const ev = deferred; deferred = null; show(false);   // single-use: the prompt can't be reused
      try { await ev.prompt(); await ev.userChoice; } catch (_) {}
    });
  } catch (_) { /* never let install wiring affect the app */ }
})();

// One-time touch onboarding (D4): teach the press-hold menu + drag-to-nest gestures the
// first run on a touch device. Deferred so it lands after the initial render, not amid boot.
setTimeout(maybeShowTouchHint, 900);
