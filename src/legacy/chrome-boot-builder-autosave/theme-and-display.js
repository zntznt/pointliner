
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
