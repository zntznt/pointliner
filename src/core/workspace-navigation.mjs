// Add `name` to the tab list if absent (no duplicates — a file is one tab). Returns a
// NEW list (pure); callers assign + persist. Order: append (newly opened goes last).
function tabAdd(tabs, name) {
  if (!name) return tabs.slice();
  return tabs.includes(name) ? tabs.slice() : [...tabs, name];
}

// Close `name`. Returns { tabs, nextActive } where nextActive is the filename to switch
// to IF the closed tab was the active one (else null — no switch needed). Picks the
// neighbor at the same index (the tab that slid into its place), falling back to the new
// last tab, or null when the strip is now empty. Pure.
function tabClose(tabs, name, active) {
  const i = tabs.indexOf(name);
  if (i < 0) return { tabs: tabs.slice(), nextActive: null };
  const next = tabs.filter(t => t !== name);
  if (name !== active) return { tabs: next, nextActive: null };   // closed a background tab
  if (!next.length) return { tabs: next, nextActive: null };      // closed the last tab
  const pick = next[Math.min(i, next.length - 1)];                // the tab now at that slot
  return { tabs: next, nextActive: pick };
}

// #1514: which tab the STRIP's focus lands on after `name` closes -- the tab that slid into its
// slot, else the new last one, else null (nothing left to focus; the strip is gone). Same rule
// `tabClose` uses to pick `nextActive`, but applied whether or not the closed tab was the active
// one: `nextActive` answers "which document do we switch to", which is null for a background tab,
// and focus still has to go somewhere. Pure.
function tabFocusAfterClose(tabs, name) {
  const i = tabs.indexOf(name);
  if (i < 0) return null;
  const next = tabs.filter(t => t !== name);
  return next.length ? next[Math.min(i, next.length - 1)] : null;
}

// #1514 (P4): closing a tab is a state change with no visual echo for a keyboard user -- the strip
// just has one fewer chip. `display` is the displayName, not the filename. Pure.
function tabCloseSay(display, remaining) {
  const left = remaining === 1 ? '1 document open' : remaining + ' documents open';
  return 'Closed ' + display + '. ' + (remaining ? left + '.' : 'No documents open.');
}

// The filename `dir` steps away from `active` in the tab order, wrapping. dir = +1 next,
// -1 previous. Returns null when there are fewer than 2 tabs (nothing to cycle to). Pure.
function tabCycle(tabs, active, dir) {
  if (tabs.length < 2) return null;
  const i = tabs.indexOf(active);
  if (i < 0) return tabs[0];
  return tabs[(i + dir + tabs.length) % tabs.length];
}

// Pure: the File-menu affordance state machine. Precedence — the capability gate wins
// first, then a live connection (split by whether the current doc is folder-backed:
// 'connected' = Save writes here; 'connected-detached' = folder connected but this doc
// isn't in it, Finding 8), then a rehydrated-but-unpermissioned handle, else the offer
// to connect. (Node-testable; no DOM.)
function workspaceAffordance({ hasWorkspace, connected, pending, backed }) {
  if (!hasWorkspace) return 'invite';
  if (connected) return backed ? 'connected' : 'connected-detached';
  if (pending) return 'reconnect';
  return 'connect';
}
export { tabAdd, tabClose, tabFocusAfterClose, tabCloseSay, tabCycle, workspaceAffordance };
