

// ═════════════════════ DOMAIN: Document model & caches ═════════════════════
// Before any document or workspace UI renders, keep a detached shell for Shareable HTML.
// A reopened share already contains an outline. Never retain it in the export template.
const shareableShell = document.documentElement.cloneNode(true);
shareableShell.querySelector('#pl-embedded-doc').replaceChildren();

// ─── doc-cache registry ──────────────────────────────────────────────────────
// Every cross-node cache in the file registers here, so resetDocCaches() AND the invalidation test
// in tests/test.mjs DERIVE their coverage instead of enumerating it by hand. That is the cure for
// the drift class this replaced: the old convention needed three unconnected manual edits per new
// cache (a marker comment, the resetDocCaches list, the test's collector list), and by cache 11 the
// docs said "nine", the markers counted to eleven, and number 9 was skipped. A structure cannot
// drift from itself.
//
// Declared HERE, above the first cache site (~line 3400): registration calls run at top level in
// file order, so the registry must exist before any of them. Two entry kinds:
//   read  — zero-arg probe returning the cached value (an identity-comparable object). Present →
//           the derived test auto-covers this cache (same generation: identical object; after a
//           resetDocCaches() bump: fresh object). Every generation-checked cache should carry one.
//   reset — called by resetDocCaches(); for the explicit-clear Maps (the doc-swap family).
// Every registered name must also appear at its cache site as a `// doc-cache: <name>` marker —
// the parity test holds the two in set-equality, so an unregistered cache fails CI.
const DOC_CACHES = [];
function regDocCache(name, entry) { DOC_CACHES.push({ name, ...entry }); return entry; }
function docCaches() { return DOC_CACHES; }   // test hook: a function declaration, so load-cores can harvest the registry
// makeDocCache(name, compute) — the sanctioned door for a NEW whole-tree cache: the standard
// dual-mode collector (an explicit rootNode bypasses the cache — that is what makes it testable
// over a plain tree; no-arg reads the live document, cached per _varsVer generation) with the
// registry entry built in, so cache twelve is auto-covered by the derived test the day it lands.
// Tenants include collectPropKeys, collectSequences, collectTags and collectLinks (#1839). The rest stay
// bespoke-but-registered for load-bearing quirks: knownStates and collectCallables hand their rootNode to
// another cached collector, and the factory always passes an explicit root, which would bypass that cache.
function makeDocCache(name, compute) {
  const slot = { ver: -1, val: null };
  const fn = (rootNode) => {
    if (rootNode !== undefined) return compute(rootNode);
    if (slot.ver !== _varsVer) { slot.val = compute(root); slot.ver = _varsVer; }
    return slot.val;
  };
  regDocCache(name, { read: () => fn() });
  return fn;
}

// ─── model ───────────────────────────────────────────────────────────────────

let root      = mkRoot();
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
const documentEdits = (() => {
  let dirty = false, generation = 0;
  return Object.freeze({
    get dirty() { return dirty; },
    get generation() { return generation; },
    // Even while dirty, each edit invalidates in-flight saves and cached calculations.
    edit() {
      dirty = true; generation++;
      _varsVer++;
    },
    saved() { dirty = false; },
    // The file lacks edits already counted.
    missingFromFile() { dirty = true; },
  });
})();
let _savePending = false;   // #1268: a debounced autosave is scheduled but not yet written ("Saving…")
let _lastSavedAt = 0;       // #1268: epoch-ms of the last completed autosave write, for the "Saved <time>" chip
// Save uses handle. Only a folder target also receives autosaves.
const fileBinding = (() => {
  let fileHandle = null, workspaceFile = null;
  return Object.freeze({
    get handle() { return fileHandle; },
    get folderHandle() { return workspaceFile; },
    standalone(h) { fileHandle = h; workspaceFile = null; },
    folder(h) { fileHandle = workspaceFile = h; },
    release() { fileHandle = workspaceFile = null; },
    leaveFolder() { workspaceFile = null; },
  });
})();
// docId travels with the outline. These marks identify the file it came from:
// a copy can have the same name and docId without being safe to overwrite.
const docLocation = (() => {
  let name = 'unsaved', directory = null, pending = null;
  let folderId = null, folderKey = null, standaloneKey = null;
  let folderRevision = 0;
  const folderListeners = new Set();
  function folderChanged() {
    folderRevision++;
    for (const listener of folderListeners) listener();
  }
  const ensureFolderId = () => folderId ||= uid();
  const keyFor = value => ensureFolderId() + '/' + value;
  return Object.freeze({
    get name() { return name; },
    get directory() { return directory; },
    onFolderChange(listener) { folderListeners.add(listener); },
    get folderRevision() { return folderRevision; },
    get pending() { return pending; },
    get standaloneKey() { return standaloneKey; },
    get folderKey() { return folderKey; },
    keyFor, ensureFolderId,
    adopt(value, inFolder) {
      name = value;
      standaloneKey = null;
      folderKey = inFolder ? keyFor(value) : null;
    },
    rename(value) { name = value; },
    folderFile(value) { name = value; folderKey = keyFor(value); },
    restoreKeys(data) {
      standaloneKey = data.standaloneKey || null;
      folderKey = data.folderKey || null;
    },
    clearKeys() { standaloneKey = folderKey = null; },
    markStandalone() { return standaloneKey = uid(); },
    leaveFolderFile() { folderKey = null; },
    connect(dir, id = uid()) { directory = dir; pending = null; folderId = id; folderChanged(); },
    resume(dir) { directory = dir; pending = null; folderChanged(); },
    awaitPermission(dir, id = folderId) { pending = dir; directory = null; folderId = id; folderChanged(); },
    unavailable() { directory = null; folderChanged(); },
    disconnect() { directory = pending = null; folderId = folderKey = null; folderChanged(); },
  });
})();
let undoStack = [];
let redoStack = [];
const nodeMap   = new Map(); // id → node
const parentMap = new Map(); // id → parent node (null for root)
// The one owner of the picked points, their anchor and the row cursor. State only: drawing, speech and focus
// stay with its callers. Not the zoom, DOM focus or the text caret.
const pointSelection = (() => {
  const picked = new Set();   // in the order they were picked; it never leaves, ids() hands out a copy
  let anchor = null, cursor = null;
  return {
    get size() { return picked.size; },
    has: id => picked.has(id),   // asked for every row drawn
    ids: () => [...picked],
    get anchor() { return anchor; },
    get cursor() { return cursor; },
    clear() { picked.clear(); anchor = cursor = null; },
    cursorTo(id) { picked.clear(); anchor = cursor = id; },
    toggle(id) {   // the anchor taken out hands over to the last point picked
      if (!picked.delete(id)) { picked.add(id); anchor = id; }
      else if (anchor === id) anchor = [...picked].at(-1) ?? null;
    },
    rangeTo(id, rows, index) {   // the cursor stays; with no anchor on screen, `id` joins and becomes it
      const a = anchor ? index.get(anchor) : null, b = index.get(id);
      if (a == null || b == null) { picked.add(id); anchor = id; return; }
      picked.clear();
      for (let i = Math.min(a, b); i <= Math.max(a, b); i++) picked.add(rows[i].node.id);
    },
    extendTo(id, from) { anchor ||= from; cursor = id; },   // Shift+Arrow, before rangeTo
  };
})();
let nodeClipboard = null;

function mkRoot() {
  return { id: uid(), text: '', note: '', type: 'ul', children: [], checked: false, collapsed: false, footnotes: [], dice: [], markov: [], math: [], vars: [], grammar: [], est: [], savedSearches: [], templates: [], inboxes: [], plugins: [], docId: null, seed: null, journal: { mode: 'append', targetId: null }, rollLog: { on: false, targetId: null }, appearance: { tags: {}, props: {} }, calendar: null, calendars: {}, gamelog: null, allowWebImages: false };
}
function uid() { return Math.random().toString(36).slice(2, 10); }
function ensureDocId(root, gen) {
  if (!gen) gen = uid;
  if (!root.docId) root.docId = gen();
  return root.docId;
}
function mkNode(text = '', type = 'ul') {
  return { id: uid(), text, note: '', type, checked: false, children: [], collapsed: false, folded: false, footnotes: [], dice: [], markov: [], math: [], vars: [], grammar: [], est: [], seq: [], props: [], query: [], baseRows: null };
}
// type that a new Enter-sibling should inherit
function inheritedType(type) {
  // headings, dividers and tables don't propagate to a new sibling — a new
  // point under a table should be a plain bullet, not another table widget.
  // To-dos and quotes don't propagate BY TYPE either: their continuation is
  // text-driven (continuationPrefix writes the markdown; the type then derives).
  return ['h1','h2','h3','h4','h5','h6','divider','base','todo','quote'].includes(type) ? 'ul' : type;
}

// Block types that store their markdown prefix in node.text
const BLOCK_PREFIX_MAP = { h1: '# ', h2: '## ', h3: '### ', h4: '#### ', h5: '##### ', h6: '###### ', quote: '> ', code: '```' };

// Which block prefix the TEXT actually carries, longest first (#1463). node.type is a DERIVED HINT
// (architecture rule 3) and goes stale while a `/` trigger sits at the line start, so applyBlockCmd
// reads the old prefix off the text, never BLOCK_PREFIX_MAP[node.type].
// Longest-first matters: '## ' must not be answered as '# ' + '# '.
function textBlockPrefix(text) {
  const t = String(text == null ? '' : text);
  let best = '';
  for (const p of Object.values(BLOCK_PREFIX_MAP)) if (t.startsWith(p) && p.length > best.length) best = p;
  return best;
}

function deriveTypeFromText(text) {
  if (!text) return null;
  if (text.startsWith('###### ')) return 'h6';
  if (text.startsWith('##### '))  return 'h5';
  if (text.startsWith('#### '))   return 'h4';
  if (text.startsWith('### ')) return 'h3';
  if (text.startsWith('## '))  return 'h2';
  if (text.startsWith('# '))   return 'h1';
  if (text.startsWith('> '))   return 'quote';
  if (text.startsWith('```'))  return 'code';
  // divider: first line is a thematic break (---/***/___ — HR_RE, the same rule
  // mdToHtml renders <hr> from). Markdown-first (UXP-26): the break lives in the
  // text; any lines below it are the divider's hover-reveal section label. Note
  // the order ABOVE matters only for prefixes — a break can't collide with them.
  if (HR_RE.test(text.split('\n', 1)[0])) return 'divider';
  // to-do: task form (`- [ ]` first line) or state-keyword form — any state of
  // any sequence (default TODO/NEXT/… or user-declared), markdown-first.
  // The type is a derived hint here exactly like headings — the markdown renders.
  if (TASK_FIRST_RE.test(text) || parseTodo(text).keyword) return 'todo';
  // ol: first line matches OL_RE (any N. marks list-ness; UXP-25)
  if (OL_RE.test(text.split('\n', 1)[0])) return 'ol';
  return null;
}

// Re-derive BOTH derived hints (type AND checked) from node.text, the single source of truth.
// Every path that restores/replaces node.text must call this (undo/redo applyEntry, exitZoomEdit):
// a stale `checked` makes isVisible hide the row with Show-Done off. Matches exitEdit's fallback.
function rederiveFromText(node) {
  if (!node) return;
  // A paragraph is an explicit mode, never a derived hint: markdown on its first line
  // (`# `, `> `, `- [ ]`) styles the prose via mdToHtml without changing what the point
  // IS — the same guard as checkMdBlockPrefix and exitEdit. Only explicit doors leave para.
  const t = node.type === 'para' ? null : deriveTypeFromText(node.text);
  if (t) node.type = t;
  else if (node.type in BLOCK_PREFIX_MAP || node.type === 'todo' || node.type === 'divider' || node.type === 'ol') node.type = 'ul';
  if (node.type !== 'para') node.folded = false;   // the fold is para-only; clear it when the text derives another type
  if (node.type === 'base') node.cards = false;   // #955: a base is its own widget, never a corkboard
  node.checked = todoDoneFromText(node.text);
}

// Text shown in rendered (non-edit) view — block prefix stripped. Also strips a
// leading task marker (`- [ ] `) and/or Org keyword (`TODO [#A] `) so breadcrumbs
// and search show clean text. NOT used by the main render (mdToHtml gets raw text)
// nor by todo exports (toMarkdown/toPlainText keep the marker from node.text).
function textForDisplay(node) {
  let t = node.text;
  const prefix = BLOCK_PREFIX_MAP[node.type];
  if (prefix && t.startsWith(prefix)) return t.slice(prefix.length);
  // Labels must agree with the RENDER, which derives from the text (mdToHtml never
  // reads the flag). A doc whose OPML carried no _type (foreign tools, the embedded
  // Examples) leaves node.type at the default, so trusting the flag alone would show raw
  // "## Advanced" in breadcrumbs and tree pickers. Derive and strip with full parity (#420).
  const derived = BLOCK_PREFIX_MAP[deriveTypeFromText(t)];
  if (derived && t.startsWith(derived)) return t.slice(derived.length);
  // divider: show the label only — the break line is the "prefix" here
  if (node.type === 'divider' && HR_RE.test(t.split('\n', 1)[0])) {
    return t.split('\n').slice(1).join('\n').trim();
  }
  // ol: strip the N. list prefix; the ordinal is display-computed from position (UXP-25)
  if (node.type === 'ol') {
    const m = t.match(/^\s*\d+\.\s+([\s\S]*)/);
    if (m) return m[1];
  }
  t = t.replace(TASK_STRIP_RE, '');
  const pt = parseTodo(t);
  if (pt.keyword) t = pt.body;
  return t;
}

// Render `[[…]]` link tokens in a title to legible PLAIN TEXT for the no-pill,
// display-only sinks — breadcrumbs and the "Linked from" panel — where a bare #id
// is noise. NOT used by textForDisplay itself: that function also builds the
// workspace `titles` index (buildWorkspaceIndex), which must stay raw — resolving
// a link there would mean resolving against the very index being built. So this is
// a thin display wrapper, applied only at the sinks.
// A token resolves to: its label (`[[#id|Foo]]` → Foo), else the target point's
// title (`[[#id]]`/`[[#id|]]` → the live title, same-doc via nodeById, cross-doc
// via the workspace index), else the bare id. `depth` guards recursion: a bare
// link reads its target's title one level deep, and any link inside that title
// collapses to its label-or-id without re-resolving, so an A↔B cycle can't loop.
// `emit(text, docId, id)` decides what the resolved token BECOMES (#1111). The default returns the
// text alone, which is every on-screen sink's behaviour. The Markdown export passes an emit that
// writes a real markdown link, so the link LAYER survives a file that leaves the app (product-identity.md §3b).
// Injected rather than forked: all the resolution rules
// (caption, depth, same-doc, cross-doc, unresolvable) live here once. Note `emit` is deliberately
// NOT applied to the depth > 0 arm - that is a link inside a title being read for its words, not a
// link occupying a slot in the exported sentence.
const LINK_RESOLVE_DEPTH = 2;   // #1402: see the terminal branch below
const LINK_HIDDEN_TEXT = 'a point not in this export';   // #1698: an excluded target, named in an export
// `homeDocId` is the document the STRING came from, and it decides what a BARE `[[#id]]`
// means. Omitted, it is the open document, which is right for every same-doc caller. It is wrong
// for a title read out of `workspaceIndex.titles`: those ids belong to THAT document (#1528; the
// same rule as the graph's `nearbyTitleOf`, #1110).
// A QUALIFIED `[[doc#id]]` names its own document.
// `hide` (#1698): ids in the OPEN document whose title an export must not print (noexportIds). Only
// a caption-less link reads the title, so an explicit label still wins; the recursion carries it.
function linkText(str, depth = 0, emit, homeDocId, hide) {
  if (!str || str.indexOf('[[') === -1) return str;
  const out = emit || ((text) => text);
  const home = homeDocId == null ? (root.docId || '') : homeDocId;
  WLINK_RE.lastIndex = 0;
  return str.replace(WLINK_RE, (_, docId, id, label) => {
    if (label) return out(label, docId || '', id);             // explicit caption wins
    // Two bounds (#1402):
    //   * the budget is 2, not 1, so a title that itself holds a link resolves ("Ecological
    //     rationality argued in Gigerenzer 1996"), which is the reported case and the only nesting
    //     that occurs in practice. Measured: at 1 the reporter's document leaks an id; at 2 it
    //     resolves fully; a third level is a title inside a title inside a title.
    //   * past the budget the reference is DROPPED, never printed as an id. This is the one place
    //     stripping is right: it is the terminal of a recursion that has
    //     already carried two levels of names, and it is what makes an A↔B title cycle finite.
    if (depth > LINK_RESOLVE_DEPTH) return '';
    const owner = docId || home;                               // #1528: a bare id belongs to the string's home doc
    if (owner === (root.docId || '')) {                        // the OPEN document: live title
      if (hide && hide.has(id)) return out(LINK_HIDDEN_TEXT, docId || '', id);
      const tn = nodeById(id);
      if (tn) return out(linkText(textForDisplay(tn), depth + 1, undefined, owner, hide) || id, docId || '', id);
    } else {                                                   // another document: workspace index
      const title = workspaceIndex?.titles?.get(owner)?.get(id);
      if (title) return out(linkText(title, depth + 1, undefined, owner, hide) || id, docId, id);
    }
    return out(id, docId || '', id);                           // unresolvable → bare id (better than the raw token)
  });
}

// The markdown form a resolved link takes in an exported .md (#1111).
//
// `[Caption](#id)` over the wikilink form `[[Caption]]`, measured against markdown-it (CommonMark): a prose export
// exists to read well to someone who does NOT have Pointliner, and `[[Caption]]` renders as literal
// bracket junk in every strict renderer (the exact failure UXP-237 removed for footnote markers).
// `[Caption](#id)` is real CommonMark, renders as a link in GitHub and every other renderer, and
// carries the id, so the link graph is reconstructable from the file.
//
// The cross-doc form keeps its document: `[Caption](notes.md#id)`, so a reader can tell which
// document a reference points at.
// `docFile` is resolved by the CALLER (it needs workspaceIndex.nameByDocId) and is '' for same-doc,
// which keeps this a pure string function - the same split #1110 used for graph labels.
function mdLinkOut(text, id, docFile) {
  const label = String(text ?? '').replace(/([[\]])/g, '\\$1');   // a ] would close the link early
  return `[${label}](${docFile || ''}#${id})`;
}
// Strip hashtag tokens from a title/snippet shown as a link CAPTION or backlink row (#943).
// A point's title and its #tags share one line, so a live-title link caption or a backlink row
// otherwise drags the target's tags along ("Atomic notes #zettelkasten/principle"). This is a
// display-only strip applied at the caption sinks — NOT in textForDisplay/displayText, which feed
// SEARCH matching (a plain-word search for a tagged word must still match). Mirrors the mdInline /
// collectTags hashtag rule (nested tags via /), then collapses the whitespace it leaves behind.
const CAPTION_TAG_RE = /(?<![a-zA-Z0-9])#(?=[\d_-]*[a-zA-Z])[\w-]+(?:\/[\w-]+)*/g;
function stripCaptionTags(s) {
  // Never look INSIDE a [[…]] token: `[[#vt8cabxe]]` has an id that matches the hashtag
  // rule exactly (#1402), the same hazard collectTags' tagScanText guards. Splitting on a capturing
  // group keeps the tokens as odd-indexed chunks, which pass through untouched.
  return String(s ?? '')
    .split(/(\[\[[^\]]*\]\])/)
    .map((chunk, i) => (i % 2 ? chunk : chunk.replace(CAPTION_TAG_RE, '')))
    .join('')
    .replace(/\s{2,}/g, ' ').trim();
}

// Title for a no-pill display sink: textForDisplay (prefixes/markers stripped) with
// ARTIFACT tokens flattened to their shown value ([[dice:KEY]] → "2d6 = 8", etc.) and
// link tokens resolved to legible text. Use this for breadcrumbs / "Linked from".
// flattenArtifacts is the same resolver displayText uses for backlink/search labels —
// without it a colon-form artifact token (which linkText's #-only regex doesn't touch)
// leaks raw into the crumb's text/title/aria (the CLAUDE.md "never user-visible" invariant).
function displayTitle(node) {
  return linkText(flattenArtifacts(textForDisplay(node), node, varMapAt(node))); // positional vars
}

// A point's text as it READS on screen — markdown, pill, and {…} syntax resolved
// away to the displayed values, not the raw source. Block prefix stripped
// (textForDisplay), every artifact [[type:key]] pill frozen to its shown value
// (flattenArtifacts), and inline markdown markers removed (stripInlineMd). Used by
// the backlinks panel (row labels) and unlinked-reference matching, so only
// DISPLAYED text is matched/shown — never `**`, `{2d6}`, or pill `[[…]]` syntax.
// `opts.forMatch` controls how LINK tokens (`[[#id|label]]`) are treated:
//   • default (display): links resolve to their caption/title via linkText — legible
//     labels for the panel rows.
//   • forMatch: link + footnote tokens are STRIPPED, not resolved — a name appearing
//     only inside an existing link is already linked, so it must not count as an
//     unlinked reference (and a footnote marker `[^k]` is never displayed prose).
// Pure-ish: flattenArtifacts/linkText read sidecars + the live title/var maps, the
// same reads the render already does.
// Measured (#953): varMapAt is a per-node cache that a generation bump clears, so warming it
// across a whole document costs ~540ms at 5k points — and collectUnlinkedRefs calls displayText on
// every node, which is why the first click into a point in a big document stalled for ~620ms on
// main. Every artifact flattenArtifacts can resolve is spelled with a `[` or a `{`: the
// [[type:key]] pill tokens, the [/] and [%] cookies, the [o n/m] clocks, and {meter:…}. With
// neither character present the map is never read, so it never needs building. Same shape as the
// MD_SNIFF / EX_SNIFF guards: prove cheaply that no expensive work can fire, then skip it.
const ART_SNIFF = /[\[{]/;
const EMPTY_VARMAP = {};
// `opts.homeDocId` (#1528): the document `node` lives in, for a FOREIGN node. It only reaches
// linkText, and only the display branch: a bare `[[#id]]` in a foreign title is same-document to
// THAT document, so without it the id is looked up in the open one. Omitted = the open document,
// which is every same-doc caller. The `varMap: {}` beside it is the same idea one lane over.
function displayText(node, { forMatch = false, varMap, homeDocId } = {}) {
  let t = textForDisplay(node) || '';
  t = flattenArtifacts(t, node, varMap || (ART_SNIFF.test(t) ? varMapAt(node) : EMPTY_VARMAP));  // dice/grammar/math/etc → shown value (positional)
  t = forMatch
    ? t.replace(/\[\[[^\]]*\]\]/g, ' ').replace(/\[\^[^\]]*\]/g, ' ')  // drop link + footnote tokens
    : linkText(t, 0, undefined, homeDocId);                            // resolve links to legible text, in THEIR document
  return stripInlineMd(t).replace(/\s+/g, ' ').trim();
}

// A point's alternate names — the reserved `aliases` property, comma-split, trimmed,
// empties dropped. The shared helper that broadens link-picker + unlinked-reference
// matching beyond the canonical title. Pure; no DOM. (ALIAS_KEY defined near CHECK_KEY.)
function aliasesOf(node) {
  const p = (node?.props || []).find(x => (x.key || '').trim().toLowerCase() === ALIAS_KEY);
  if (!p) return [];
  return String(p.val || '').split(',').map(s => s.trim()).filter(Boolean);
}

// Every name a point answers to: canonical title first, then aliases (deduped
// case-insensitively, non-empty). Used by linkCandidates + collectUnlinkedRefs.
// A point's title and its #tags share one line, so the RAW title text carries
// the tag (e.g. "Emergence beats hierarchy #zettelkasten/principle"). A note doesn't "answer
// to" its own hashtag — that's metadata, not identity — so strip it here (stripCaptionTags,
// the #943 caption rule) before the name is used to find/create a link: real prose never
// contains the tag text, so a tagged name would match nothing (and linkifyMention would no-op).
function nodeNames(node) {
  const out = [];
  const t = stripCaptionTags(linkText(textForDisplay(node) || ''));   // #1402: a title holding a link answers to its RESOLVED name, which is what prose would contain
  if (t) out.push(t);
  for (const raw of aliasesOf(node)) {
    const a = stripCaptionTags(raw);
    if (a && !out.some(x => x.toLowerCase() === a.toLowerCase())) out.push(a);
  }
  return out;
}
