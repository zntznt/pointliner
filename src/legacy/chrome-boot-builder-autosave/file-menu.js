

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
  status.textContent = fmStatusLine({ fileName: docLocation.name, route: currentSaveRoute(), folder: !!fileBinding.folderHandle, dirty: documentEdits.dirty, saveKey: fmtKey('S') });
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
