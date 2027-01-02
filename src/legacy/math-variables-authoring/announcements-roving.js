
// Write a short message into the polite live region so screen readers hear
// value changes (re-rolls) without focus moving. Cleared-then-set so repeating
// the same text still announces.
function announce(msg) {
  const el = document.getElementById('a11y-live');
  if (!el) return;
  el.textContent = '';
  requestAnimationFrame(() => { el.textContent = msg; });
}

// UXP-241: which of an overlay's two rendered strings is the honest thing to announce. The graph
// and the timeline both headline a live count in .graph-count, and both rewrite it on a toggle
// without moving focus — so the number the toggle exists to change goes unspoken. The count line
// wins; when a filter empties the panel that line is blank and the empty state's title is the
// truthful answer ("No dated points here yet"), not silence.
function overlayCountMessage(countText, emptyTitle) {
  const t = (countText || '').trim() || (emptyTitle || '').trim();
  return t || null;
}

// Read the RENDERED strings back rather than recomputing the count, so the announcement can never
// drift from what is on screen. Both overlays share .graph-count / .graph-empty-title, so one
// helper serves both; both renders are synchronous, so the nodes exist by the time we read them.
function announceOverlayCount(panel) {
  const msg = overlayCountMessage(panel.querySelector('.graph-count')?.textContent,
                                  panel.querySelector('.graph-empty-title')?.textContent);
  if (msg) announce(msg);
}

// UXP-240: where a roving-tabindex group's focus goes for a navigation key. Shared by the graph
// and the timeline so the two overlays cannot drift apart.
//
// `groupStarts` is the ASCENDING list of indices that begin a group — the timeline's months. Pass
// none and the paging keys decline, which is how the graph opts out of PageUp/PageDown and lets
// them scroll the panel natively instead.
//
// Ends CLAMP rather than wrap, matching the calendar grid and the legend. null = no move (an
// unhandled key, or already at the clamp), so callers branch on null the way they do everywhere.
function roveIndex(key, i, count, groupStarts = []) {
  if (!Number.isInteger(i) || i < 0 || !Number.isInteger(count) || count <= 0 || i >= count) return null;
  const clamp = n => Math.max(0, Math.min(count - 1, n));
  let to;
  if (key === 'ArrowDown' || key === 'ArrowRight') to = clamp(i + 1);
  else if (key === 'ArrowUp' || key === 'ArrowLeft') to = clamp(i - 1);
  else if (key === 'Home') to = 0;
  else if (key === 'End') to = count - 1;
  else if (key === 'PageDown' || key === 'PageUp') {
    const starts = (groupStarts || []).filter(n => Number.isInteger(n) && n >= 0 && n < count);
    if (!starts.length) return null;
    // the group this index sits in, then its NEIGHBOUR — strictly adjacent, the same "page a month"
    // step the calendar grid makes. Deliberately not the "first press goes to the top of this
    // group, second press goes to the previous group" variant: that makes one key mean two things
    // depending on where you already are, and §3's PageUp/PageDown already means exactly one month.
    // No neighbour in that direction declines, rather than clamping onto the current group's start
    // (which on PageDown in the last group would move focus BACKWARD).
    let g = 0;
    for (let k = 0; k < starts.length; k++) if (starts[k] <= i) g = k;
    const ng = g + (key === 'PageDown' ? 1 : -1);
    if (ng < 0 || ng >= starts.length) return null;
    to = starts[ng];
  } else return null;
  return to === i ? null : to;
}

// Swap the group's single tab stop onto `to` and focus it. Both overlays share it.
function roveTo(from, to) {
  if (!to || to === from) return;
  from?.setAttribute('tabindex', '-1');
  to.setAttribute('tabindex', '0');
  to.focus();
}

function hideSlashMenu() {
  const state = slashState;
  if (state?.grid) return state.close();
  state?.content?.removeAttribute('aria-activedescendant');
  state?.content?.removeAttribute('aria-controls');
  slashMenu.classList.remove('on');
  leanSlashTip?.classList.remove('on');
  _leanSlashSaid = null;
  slashState = null;
}
