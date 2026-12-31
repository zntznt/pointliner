
// The one owner of the zoom: the point the page is opened on, null at home. Not DOM focus, not the row cursor.
const zoomRoot = (() => {
  let at = null;
  return {
    get id() { return at; },
    to(id) { at = id; },   // as given: undo sets it before the index is rebuilt, and render() goes home if the point is gone
    home() { at = null; },
    restore(id) { at = id && nodeById(id) ? id : null; },   // a remembered place, if the point is still there
  };
})();
let showDone  = true;   // #827 owner decision: completed points stay visible (struck through) by default; a persisted preference in the autosave payload still wins on restore
let showNotes = true;   // global notes visibility (the header toggle); hidden notes leave a .note-ind mark
// The verbosity dial — a 3-POSITION control (guided → standard → lean), cycled by ⌘⇧. or set
// directly from the File-menu Guidance card. Tiers strip progressively more guidance (ux.md dial
// table), never features:
//   guided (default): everything shown — the teaching layer is on (hints, search legend, tooltips).
//   standard: "I know the commands, stop explaining, keep the conveniences" — the teaching TEXT is off
//     (empty-state hints, search legend, pill tooltips) but the / @ menus render + pencils reveal on hover.
//   lean: the keyboard canvas — ALSO blinds the / @ menus (typed blind, keydown still routes) + hides the
//     hover pencils. The top bar is invariant ACROSS TIERS (changing tier never moves the toolbar); WHICH
//     optional feature buttons show is a separate, user-chosen preference (the File-menu toolbar chooser).
// Persisted in the autosave payload. The body carries a `v-<tier>` class so CSS can target each tier.
const VERBOSITY_TIERS = ['guided', 'standard', 'lean'];
let verbosity = 'guided';
function isLean() { return verbosity === 'lean'; }
function isGuided() { return verbosity === 'guided'; }
function isStandardOrLean() { return verbosity !== 'guided'; }   // the tiers that strip the teaching text
let searchQuery = '';
let searchQueryLC = '';        // lowercased once, reused per node during a search
let searchTerms = [];          // parseSearchQuery(searchQuery) — parsed once per applySearch
let searchMatchSet = null;     // ids whose subtree (incl self) contains a match

// ─── virtualization state ──────────────────────────────────────────────────────
let IND = computeIndent();  // px indent per depth level (responsive — tighter on phones)
function computeIndent() { return window.innerWidth <= 560 ? 16 : 24; }
// Touch devices have no hover, so hover-revealed affordances need touch fallbacks.
const IS_TOUCH = matchMedia('(hover:none) and (pointer:coarse)').matches;
let bulletLongPressed = false;  // set by a bullet long-press so the trailing click won't also zoom
let _zoomToastShown = false;    // #823: the first bullet-click zoom of a session explains itself, once
const EST_ROW = 30;    // height estimate for not-yet-measured rows
const OVERSCAN = 10;   // extra rows rendered above/below the viewport
let flatRows  = [];    // ordered visible rows: { node, depth, parent, searchCtx?, highlight? }
let flatIndex = new Map();   // node id → index in flatRows
let rowTops   = [];    // cumulative top offset of each row (length flatRows.length+1)
let _vlParkedIdx = null;  // row index of the edited row while it sits OUTSIDE the window (parked)
let totalHeight = 0;
const heightCache = new Map(); // node id → measured px height
let vlist = null, vTop = null, vBot = null;
let winStart = 0, winEnd = -1;
let printing = false;   // paper has no scroll: the window is every row while true
