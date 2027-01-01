function closeIo(place) {
  if (ioCard.classList.contains('builder-open')) { closeBuilderWindow(); return; }
  const ret = dialogSession.close();
  ioCard.classList.remove('guide-open');
  ioCard.classList.remove('welcome');          // #1523: prevent leak across dialogs (as with the aria pair below)
  ioCard.innerHTML = '';
  ioCard.removeAttribute('aria-label');
  ioCard.removeAttribute('aria-labelledby');   // UXP-181: prevent leak across dialogs
  _welcomeOpen = false;   // #1192: whatever closed it, the Welcome chooser is no longer on the card
  setTimeout(replayTip, 300);
  setTimeout(maybeShowTouchHint, 900);   // #1880: a touch tip deferred by this dialog lands now, over the outline
  if (!ret) return;
  try { focusReturnTarget(liveReturnTarget(ret, returnTwin), place); } catch (_) {}
  // #1705: a commit that renders AFTER closing detaches the target again; follow it one frame on.
  requestAnimationFrame(() => {
    if (document.activeElement === document.body) try { focusReturnTarget(liveReturnTarget(ret, returnTwin), place); } catch (_) {}
  });
}
// Focus rebuilds point HTML at offset 0. Restore the Link endpoint or default to the end.
function focusReturnTarget(el, place) {
  const had = document.activeElement === el;
  el.focus();
  if (had || !el.classList.contains('node-content') || !el.dataset.editing) return;
  const node = nodeById(el.dataset.id);
  if (node?.type === 'base') return;
  try { setCaretByOffset(el, caretRestoreOffset(place?.node && place.node === node ? place.offset : null, editableText(el).length)); } catch (_) {}
}
// #1705: the element a dialog captured on open is stale by the time a COMMIT closes it, because the
// commit re-rendered (render() for a point, refreshTable() for a base widget) and replaced it with a
// twin. Focusing the detached original does nothing and the caret ends on <body>; dismiss never
// re-renders, so only a commit needs this. Pure: `find`
// maps a detached element to its live twin, or null, and a target with no twin is left as it was.
function liveReturnTarget(el, find) {
  if (!el || el.isConnected !== false) return el;
  return find(el) || el;
}
// The DOM half: a point by its data-id, a base control by the stable key refreshTable already uses.
function returnTwin(el) {
  if (el.classList.contains('node-content') && el.dataset.id)
    return document.querySelector(`.node-content[data-id="${CSS.escape(el.dataset.id)}"]`);
  const host = el.closest('.md-table-host[data-id]');
  const sel = host && baseRefocusSelector(baseFocusDescriptor(el));
  return sel ? document.querySelector(`.md-table-host[data-id="${CSS.escape(host.dataset.id)}"] ${sel}`) : null;
}
// Close the builder window after a nested dialog submits. Clears builder state, ioCard, and the overlay scrim.
function closeBuilderWindow() {
  builderState = null;
  dialogSession.closeForm();
  _builderFormDrafts = {};
  _builderFormCmd = null;
  const ic = document.getElementById('io-card');
  if (ic) { ic.classList.remove('builder-open'); ic.innerHTML = ''; ic.removeAttribute('aria-label'); }
  syncBuilderBtn();
  // Put the caret back where it stood. openBuilder already calls armChromeReturn(), which captures
  // the node id and caret offset while the caret is still live; without this, closeIo's plain
  // focus() on the return target re-enters edit with the caret at offset 0, so continuing to type PREPENDS.
  //
  // It has to WIN over that plain focus rather than run alongside it: closeIo is synchronous and
  // restoreChromeReturn defers to a requestAnimationFrame, so both firing means the caret lands at
  // 0 first and is corrected a frame later — a visible jump, and the wrong answer to anything that
  // reads the caret in between. Suppress the plain focus when we are restoring. The file menu sets
  // the same precedent: it restores INSTEAD of focusing, not in addition to.
  if (restoreChromeReturn()) dialogSession.dropReturn();
  closeIo();
}
// A window's card takes a click on a blank part of it (tabindex=-1), and the page keys with it. A list that
// scrolls inside takes them instead while it has the click; left on, the mark would cost it its Tab stop.
function keepPageKeys(e, card) {
  for (let el = e.target; el && el !== card; el = el.parentElement) {
    if (el.matches('input, textarea, select, [contenteditable="true"]')) return;   // a field focuses itself
    if (!(el.scrollHeight > el.clientHeight && /auto|scroll/.test(getComputedStyle(el).overflowY))) continue;
    if (el.hasAttribute('tabindex')) return;
    const tab = k => {   // to the stop beside it, by hand: Firefox steps from here straight out of the window
      if (k.key !== 'Tab' || k.target !== el || k.defaultPrevented || isImeKey(k)) return;
      const stops = [...card.querySelectorAll(FOCUSABLE_SEL)].filter(s => s.getClientRects().length);
      const after = s => el.compareDocumentPosition(s) & Node.DOCUMENT_POSITION_FOLLOWING;
      const to = k.shiftKey ? stops.filter(s => !after(s)).at(-1) || stops.at(-1) : stops.find(after) || stops[0];
      if (to) { k.preventDefault(); k.stopPropagation(); to.focus(); }
    };
    const drop = () => { el.removeAttribute('tabindex'); el.classList.remove('scroll-hold'); el.removeEventListener('keydown', tab); };
    el.tabIndex = -1; el.classList.add('scroll-hold');
    el.addEventListener('blur', drop, { once: true }); el.addEventListener('keydown', tab);
    setTimeout(() => { if (document.activeElement !== el) drop(); });   // a control in it was clicked instead
    return;
  }
}
ioBack.addEventListener('mousedown', e => {
  if (e.target === ioBack) { e.preventDefault(); dialogSession.cancel(); return; }
  keepPageKeys(e, ioCard);
});
// Focus trap: Tab cycles within the dialog, never escaping to background content.
// Escape: universal cancel for ANY open io-card dialog (P1-3 outward-resolve order).
// Routed through the session so every dialog gets Esc-to-close for free.
ioBack.addEventListener('keydown', e => {
  if (e.defaultPrevented || isImeKey(e)) return;
  if (e.key === 'Escape') {
    if (dialogSession.isOpen()) { e.preventDefault(); e.target === ioCard && ioCard.classList.contains('builder-open') ? builderStepBack() : dialogSession.cancel(); }
    return;
  }
  if (e.key !== 'Tab') return;
  const focusable = [...ioCard.querySelectorAll(FOCUSABLE_SEL)].filter(el =>
    el.getClientRects().length && (el.matches('summary') || !el.closest('details:not([open])')));
  if (!focusable.length) return;
  const first = focusable[0], last = focusable[focusable.length - 1];
  if (e.shiftKey) {
    if (document.activeElement === first || document.activeElement === ioCard) { e.preventDefault(); last.focus(); }
  } else {
    if (document.activeElement === last) { e.preventDefault(); first.focus(); }
  }
});
