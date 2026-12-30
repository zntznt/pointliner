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
  fitDialogViewport(fileMenu, true);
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
  // Drop any armed caret-return on close. Escape saves the target across close;
  // keeping it for every close would let a later reopen + Escape yank the
  // caret back into a point you'd long moved on from. (#506)
  chromeReturn = null;
}
// A row that ACTS and opens nothing (the exports) hands the caret back the way Escape does,
// instead of leaving it on the File button the menu was opened from. (#1705)
function closeFileMenuToCaret() { const back = chromeReturn; closeFileMenu(); chromeReturn = back; restoreChromeReturn(); }
// keyboard path added ALONGSIDE the pointer path. Per ux-discipline §7.1 the file
// menu is a settings *dialog*, not a menu — rows are buttons; arrow-roving is a
// convenience on top, not menu semantics.
// offsetParent leaves out both capability-hidden and filtered rows, across all sections.
const fmRows = '.cmd-item:not(#fm-levels-row), #fm-levels .lvl-btn';
const fmItems = () => [...fileMenu.querySelectorAll(fmRows)].filter(el => el.offsetParent !== null);
const fmNavBtns = () => [...fileMenu.querySelectorAll('.guide-nav-btn')];
// Only the plain <div> rows get role=button; the two external-link <a> rows keep
// their native link semantics (a SR announces "opens in new window") and the native
// <button> (Install) keeps its own role. tabindex=-1 on all of them so arrow-roving owns
// the tab order (they're reachable by arrows/Tab-wrap, not the page tab sequence).
fileMenu.querySelectorAll(fmRows).forEach(it => {
  if (it.tagName === 'DIV' && !it.hasAttribute('role')) it.setAttribute('role', 'button');   // preserve radio/checkbox roles on the settings cards
  it.setAttribute('tabindex', '-1');
});
// Three focus zones: the search input, the category nav, and the visible action rows. (#603)
// Arrows move within a zone and cross between them (search ↕ nav/rows; nav → rows); Tab wraps the
// whole dialog (aria-modal contract); Enter/Space activates. Added ALONGSIDE the
// pointer path — rows keep their own click handlers, so the caret invariant is untouched.
fileMenu.addEventListener('keydown', e => {
  const search = document.getElementById('fm-search');
  const active = document.activeElement;
  const onSearch = active === search;
  if (onSearch && isImeKey(e)) { e.stopPropagation(); return; }
  const onNav = !!active?.classList?.contains('guide-nav-btn');
  const rows = fmItems();
  const navBtns = fmNavBtns();

  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    if (onSearch && search.value) { search.value = ''; fmApplySearch(''); return; }   // first Escape clears a query
    closeFileMenuToCaret(); return;
  }
  if (e.key === 'Tab') {   // trap: search → guidance, Close → nav → every control in the pane, as laid out → search
    e.preventDefault();
    const inPane = [...fileMenu.querySelectorAll('#file-name, .acc-swatch, ' + fmRows)].filter(el => el.offsetParent !== null);
    const order = [search, ...fileMenu.querySelectorAll('#fm-tier-ind, #fm-close'), ...navBtns, ...inPane].filter(Boolean);
    const d = e.shiftKey ? -1 : 1, at = order.indexOf(active), i = at < 0 && d < 0 ? 0 : at;   // from the panel itself: the first, or the last
    order[(i + d + order.length) % order.length]?.focus();
    return;
  }
  if (onNav && ['Enter', ' ', 'ArrowRight'].includes(e.key)) {
    e.preventDefault();
    fmShowCategory(active.dataset.cat, true);   // Like a pointer pick, clear any filter before looking for the first action.
    const item = fmItems().find(el => el.closest('.fm-cat')?.dataset.cat === active.dataset.cat
      && !el.matches(':disabled, .is-disabled, [aria-disabled="true"]'));
    item?.focus();
    announce(active.textContent.trim());
    return;
  }
  if (e.key === 'Enter' || e.key === ' ') {
    if (onSearch && e.key === ' ') return;   // typing space in the search box is a space, not an activate
    e.preventDefault();
    if (onSearch && rows[0]?.matches('.lvl-btn')) { rows[0].focus(); return; }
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
      if (next) { fmShowCategory(next.dataset.cat, true); next.focus(); }        // switch category live as you arrow
      else if (d < 0) search?.focus();                 // up past the first category → search
      return;
    }
    const i = rows.indexOf(active);
    if (i < 0) { rows[0]?.focus(); return; }
    if (i + d < 0) { search?.focus(); return; }         // up past the first row → search
    rows[(i + d) % rows.length]?.focus();
    return;
  }
  if (e.key === 'ArrowLeft' && !onNav && !onSearch) {                                            // pane → active nav
    e.preventDefault();
    const cat = active.closest('.fm-cat')?.dataset.cat || fmActiveCat;
    fileMenu.querySelector(`.guide-nav-btn[data-cat="${cat}"]`)?.focus(); return;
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
  const id = pointEdit.id;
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
