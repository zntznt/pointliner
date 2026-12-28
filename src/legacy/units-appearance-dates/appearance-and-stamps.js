
// ─── outline constraints / lint (F2) ─────────────────────────────────────────
// A point may carry a reserved `check` PROPERTY whose value is an evalMath boolean
// assertion spanning the point + its direct children — "these child costs sum to ≤
// budget", "these weights total 100%", "every child has a score". Zero new authoring
// syntax: `check` is a reserved property key (like `start`/`due`); the value reuses
// evalMath + the B1 child aggregation (sum/avg/count). The point shows a pass/fail/
// error chip and `is:failing` surfaces every violation doc-wide. Pure + Node-testable.
const CHECK_KEY = 'check';

// Reserved property holding a point's alternate names (comma-separated) so the
// link picker + unlinked-reference detection find it under more than its canonical
// title. Like `check`/dates: hidden from the generic Properties editor, merged
// back on save, round-trips through `_props`. Zero new sidecar/syntax. (aliasesOf
// / nodeNames live beside textForDisplay.)
const ALIAS_KEY = 'aliases';

// Reserved property holding a recurrence phrase for a dated to-do (#462). Same model as
// check/dates: hidden from the generic Properties editor, merged back on save, round-trips
// through `_props`, no new sidecar. Parsed by parseRepeat; on the task flipping to done its
// due/start roll forward by nextOccurrence and it re-opens. (rollForwardRepeat, below.)
const REPEAT_KEY = 'repeat';

// ─── per-name appearance config (#464) — pure display, keyed by name ────────────
// root.appearance = { tags: {tagname → colorName}, props: {propKey → iconName} }. Display only,
// no node.text change; round-trips as the <_appearance> head element like savedSearches. A tag
// gets an on-brand swatch color; a property key gets an FA icon from the bundled subset. Names
// are lowercased to match how tags/props are keyed. Stores the swatch/icon NAME (theme-portable).
// The tag palette mirrors the nine accent hues, in the accent picker's order.
const APPEARANCE_COLORS = ['blue', 'purple', 'green', 'teal', 'orange', 'red', 'pink', 'indigo', 'oxblood'];
// Retired swatch names map to the nearest accent hue on load, so existing tag colors survive the
// palette change (gray has no accent equivalent, so a gray tag drops to its default color).
const APPEARANCE_COLOR_ALIAS = { amber: 'orange', violet: 'purple' };
// Curated FA icon shortlist — ONLY glyphs already in the embedded subset (no CDN / no rebuild).
// More property icons. ONLY glyphs already in the embedded FA subset (verified against
// FA_GLYPHS below), so no CDN and no font rebuild; each is distinct enough to avoid a look-alike
// cluster (e.g. no second calendar/check glyph beside the ones already present). Keep this a flat
// string-only literal: a test parses it by splitting on commas, so no inline comments inside it.
const APPEARANCE_ICONS = ['fa-tag', 'fa-dollar-sign', 'fa-calendar-day', 'fa-inbox', 'fa-book',
  'fa-circle-check', 'fa-clipboard-check', 'fa-calculator', 'fa-image', 'fa-folder-open',
  'fa-pen', 'fa-dice-d20', 'fa-circle-nodes', 'fa-link',
  'fa-star', 'fa-heart', 'fa-shield', 'fa-droplet', 'fa-skull', 'fa-hourglass-half',
  'fa-triangle-exclamation', 'fa-list-check', 'fa-bars-progress', 'fa-file-lines', 'fa-code',
  'fa-magnifying-glass'];
// A valid hashtag name: `[\w-]+` segments joined by `/` (mirrors the mdInline / collectTags
// grammar, incl. the #827 first-segment-needs-a-letter rule — a bare number like "1" could
// never render as a #tag). Used to reject a color on a name that could never render. Pure.
function isValidTagName(name) {
  return /^(?=[\d_-]*[a-zA-Z])[\w-]+(?:\/[\w-]+)*$/.test(String(name || '').replace(/^#/, ''));
}
// The swatch color for a tag, or null. Hierarchical like tag search: a color set on `thread`
// also colors `thread/torn-letter` (the nearest configured ancestor wins). Pure.
function tagColorOf(name, appearance = root?.appearance) {
  const tags = appearance?.tags;
  if (!tags) return null;
  let key = String(name || '').replace(/^#/, '').toLowerCase();
  while (key) {
    const c = tags[key];
    if (APPEARANCE_COLORS.includes(c)) return c;
    const cut = key.lastIndexOf('/');
    if (cut < 0) break;
    key = key.slice(0, cut);   // walk up the tag hierarchy
  }
  return null;
}
// The FA icon configured for a property key, or null. Pure.
function propIconOf(key, appearance = root?.appearance) {
  const i = appearance?.props?.[String(key || '').trim().toLowerCase()];
  return APPEARANCE_ICONS.includes(i) ? i : null;
}
// Set (or, with a falsy value, clear) a tag color / prop icon on the appearance config. Mutates
// and normalizes the key. Pure-ish (mutates the passed appearance object); the caller markDirty()s.
function setTagColor(appearance, name, color) {
  const k = String(name || '').replace(/^#/, '').toLowerCase();
  if (!k) return appearance;
  appearance.tags = appearance.tags || {};
  if (color == null || color === '') delete appearance.tags[k];         // explicit clear
  else if (APPEARANCE_COLORS.includes(color)) appearance.tags[k] = color; // set a known swatch; an unknown one is a no-op
  return appearance;
}
function setPropIcon(appearance, key, icon) {
  const k = String(key || '').trim().toLowerCase();
  if (!k) return appearance;
  appearance.props = appearance.props || {};
  if (icon == null || icon === '') delete appearance.props[k];        // explicit clear
  else if (APPEARANCE_ICONS.includes(icon)) appearance.props[k] = icon; // set a known icon; an unknown one is a no-op
  return appearance;
}
// Load-time validator: keep only well-shaped {tags, props} of name→known-value. Never throws.
function normalizeAppearance(a) {
  const out = { tags: {}, props: {} };
  if (a && typeof a === 'object') {
    for (const [k, v] of Object.entries(a.tags || {})) { const c = APPEARANCE_COLOR_ALIAS[v] || v; if (APPEARANCE_COLORS.includes(c)) out.tags[String(k).toLowerCase()] = c; }
    for (const [k, v] of Object.entries(a.props || {})) if (APPEARANCE_ICONS.includes(v)) out.props[String(k).toLowerCase()] = v;
  }
  return out;
}

// Reserved timestamp properties (#467): `created` is stamped once when a point first gets
// text; `edited` is re-stamped whenever the point's OWN text/note changes (the exitEdit
// commit chokepoint — NOT structural moves, NOT a child changing). Both hold a local ISO
// datetime to the minute (YYYY-MM-DDTHH:MM). These are the FIRST app-MAINTAINED props (not
// user-authored), so they are hidden from the generic Properties editor, cannot be forged via
// a typed {prop …}, and a point with neither is "unknown" (never epoch 0). Round-trip via _props.
const CREATED_KEY = 'created', EDITED_KEY = 'edited';
const TIMESTAMP_KEYS = new Set([CREATED_KEY, EDITED_KEY]);
// A local wall-clock ISO datetime to the minute. `d` is injectable for tests.
function nowStamp(d = new Date()) {
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
// Parse a stored timestamp to epoch-ms for sorting/compare, or null if absent/unparseable
// (an unknown timestamp is NOT 0 — callers treat null as "sorts last / never recently-edited").
function parseStamp(val) {
  if (!val) return null;
  const ms = Date.parse(String(val).trim());
  return Number.isFinite(ms) ? ms : null;
}
// This point's `created` / `edited` timestamp epoch-ms, or null. (timestampOf(node, key))
function timestampOf(node, key) {
  const p = (node?.props || []).find(x => (x.key || '').trim().toLowerCase() === key);
  return p ? parseStamp(p.val) : null;
}
// The window `is:recently-edited` matches: the last 48 hours. `recentEditNow` is a seam so
// the search core reads one clock (and tests can stub it via _recentEditNowOverride).
const RECENT_EDIT_MS = 48 * 60 * 60 * 1000;
let _recentEditNowOverride = null;
function recentEditNow() { return _recentEditNowOverride ?? Date.now(); }
