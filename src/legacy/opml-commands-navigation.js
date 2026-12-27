

// ═══════════════════ DOMAIN: OPML, commands & navigation ═══════════════════
// ─── OPML ─────────────────────────────────────────────────────────────────────

// Doc-level config rides the <head> as underscore-prefixed custom ELEMENTS
// (savedSearches/templates/inbox). One serialize + one parse helper keep the three
// in lockstep (F6): an array serializes as JSON, a scalar (inbox id) as plain text,
// and both skip emission when empty. headJSONArray reads an array element back with
// a per-item validator; scalar elements read directly via textContent.
function headEl(tag, value) {
  if (Array.isArray(value)) return value.length ? `\n    <${tag}>${ex(JSON.stringify(value))}</${tag}>` : '';
  return value ? `\n    <${tag}>${ex(String(value))}</${tag}>` : '';
}
function headJSONArray(doc, tag, valid, drop) {
  try {
    const a = JSON.parse(doc.querySelector('head > ' + tag)?.textContent || '[]');
    const kept = Array.isArray(a) ? (valid ? a.filter(valid) : a) : [];
    if (drop && (!Array.isArray(a) || kept.length < a.length)) drop(tag);
    return kept;
  } catch (_) { if (drop) drop(tag); return []; }
}

// #1842: the OPML format this build writes. A cached older build (the service worker serves one on a
// slow network) reads a newer file, so the file says which format it is and the older build can warn.
// Bump it when a build adds an attribute or head element, or changes the shape of an existing one.
const OPML_FORMAT = 1;
// What this build reads (or migrates) by name. Any other `_` attribute or head element was written by
// a newer build, so it is kept verbatim and written back rather than dropped on the next save.
const OPML_KNOWN_ATTRS = new Set(['text', '_type', '_id', '_note', '_italic', '_underline', '_checked', '_collapsed', '_folded', '_cards', '_noexport',
  '_footnotes', '_dice', '_markov', '_rolltable', '_math', '_vars', '_grammar', '_est', '_seq', '_query', '_props',
  '_colw', '_baserows', '_view', '_colrole', '_colfmt', '_qbase', '_varbase', '_varrefs']);
const OPML_KNOWN_HEAD = new Set(['title', 'dateModified', '_footnotes', '_savedSearches', '_templates', '_inboxes', '_inbox', '_plugins', '_appearance',
  '_calendar', '_calendars', '_gamelog', '_units', '_docid', '_seed', '_journal', '_rolllog', '_allowwebimages', '_format']);
const OPML_EXTRA_NAME = /^_[A-Za-z0-9_.-]+$/;   // a name safe to write back raw (it was read from XML, or from a stored autosave)
// Pure: the [name, value] pairs this build does not know, as an object, or null when there are none.
function opmlExtras(pairs, known) {
  let out = null;
  for (const [k, v] of pairs) if (OPML_EXTRA_NAME.test(k) && !known.has(k)) (out ||= {})[k] = v;
  return out;
}
// #1834/#1842: what a load could not keep, as one message (or null). `report` is fromOpml's loadReport:
// { dropped: [{ attr, point }], newer }. A point attribute is counted per point; a head element once.
function opmlLoadMessage(report) {
  if (!report) return null;
  const counts = new Map();
  for (const d of report.dropped || []) counts.set(d.attr, (counts.get(d.attr) || 0) + (d.point ? 1 : 0));
  const parts = [];
  if (report.newer) parts.push('This file was saved by a newer version of Pointliner. Reload the page to update before editing, or its newer settings may be lost.');
  if (counts.size) parts.push('Some saved data in this file could not be read and does not show here: '
    + [...counts].map(([a, n]) => n ? `${a} on ${n} point${n === 1 ? '' : 's'}` : a).join(', ') + '. Keep a copy of the original file.');
  return parts.length ? parts.join(' ') : null;
}
function toOpml(r) {
  // Perf shape (measured 56-72 ms at 50k before, on the autosave/folder-flush path): emit LINES
  // into one accumulator and join once, instead of nested children.map().join() intermediates per
  // level; build attrs by direct concat instead of a 24-slot array + filter + join per node. The
  // attribute ORDER and every condition are unchanged — the golden pin in tests/test.mjs holds the
  // output byte-identical, and byte drift here is data-format drift for every existing OPML file.
  const out = [];
  const pads = [];
  const padOf = d => pads[d] || (pads[d] = '  '.repeat(d));
  function nx(n, d) {
    const pad = padOf(d);
    let attrs = `text="${ex(n.text)}"`;
    if (n.type && n.type !== 'ul') attrs += ` _type="${ex(n.type)}"`;   // read back unchecked from a file, so escaped like every other attr
    if (n.checked)   attrs += ` _checked="true"`;
    if (n.collapsed) attrs += ` _collapsed="true"`;
    if (n.folded)    attrs += ` _folded="true"`;               // paragraph collapsed to its first line
    if (n.cards)     attrs += ` _cards="true"`;                // #955: children shown as a corkboard when zoomed in
    if (n.noexport)  attrs += ` _noexport="true"`;             // #954: skipped by the lossy markdown/text export
    // footnotes moved to the doc-level store (r.footnotes, head <_footnotes>); a point holds only
    // [^id] markers in its text now. Per-node _footnotes is retired from emit; a legacy file's
    // per-node footnotes lift into the store on load (migrateFootnotesToStore).
    if (n.dice?.length)      attrs += ` _dice="${ex(JSON.stringify(n.dice))}"`;
    if (n.markov?.length)    attrs += ` _markov="${ex(JSON.stringify(n.markov))}"`;
    if (n.math?.length)      attrs += ` _math="${ex(JSON.stringify(n.math))}"`;
    if (n.vars?.length)      attrs += ` _vars="${ex(JSON.stringify(n.vars))}"`;
    if (n.grammar?.length)   attrs += ` _grammar="${ex(JSON.stringify(n.grammar))}"`;
    if (n.est?.length)       attrs += ` _est="${ex(JSON.stringify(n.est))}"`;
    if (n.seq?.length)       attrs += ` _seq="${ex(JSON.stringify(n.seq))}"`;
    if (n.query?.length)     attrs += ` _query="${ex(JSON.stringify(n.query))}"`;
    if (n.note)              attrs += ` _note="${ex(n.note)}"`;
    if (n.props?.length)     attrs += ` _props="${ex(JSON.stringify(n.props))}"`;
    if (n.colW?.some(w => w != null))    attrs += ` _colw="${ex(JSON.stringify(n.colW))}"`;      // base column widths (px|null)
    if (n.qbase)             attrs += ` _qbase="${ex(JSON.stringify(n.qbase))}"`;
    if (n.varbase)           attrs += ` _varbase="${ex(JSON.stringify(n.varbase))}"`;            // query-base config (QP-2)
    if (n.colRole?.some(x => x != null)) attrs += ` _colrole="${ex(JSON.stringify(n.colRole))}"`; // column display roles (FR-1)
    if (n.colFmt?.some(x => x != null))  attrs += ` _colfmt="${ex(JSON.stringify(n.colFmt))}"`;   // per-column number formats (ε)
    if (n.view)              attrs += ` _view="${ex(JSON.stringify(n.view))}"`;                  // base view config (BV-1)
    if (Number.isFinite(n.baseRows) && n.baseRows > 0) attrs += ` _baserows="${n.baseRows}"`;    // inline row cap
    // #1842: attributes a newer build wrote, kept verbatim. Never one this build just emitted: a
    // duplicate attribute makes the whole file unreadable.
    if (n.xattrs) for (const k in n.xattrs) if (OPML_EXTRA_NAME.test(k) && !attrs.includes(` ${k}="`)) attrs += ` ${k}="${ex(String(n.xattrs[k]))}"`;
    attrs += ` _id="${ex(n.id)}"`;
    if (!n.children.length) { out.push(`${pad}<outline ${attrs}/>`); return; }
    out.push(`${pad}<outline ${attrs}>`);
    for (const c of n.children) nx(c, d + 1);
    out.push(`${pad}</outline>`);
  }
  // doc-level config in the head, each via the shared headEl serializer (F6)
  // #464: emit <_appearance> only when it holds at least one mapping (mirrors headEl's empty-skip)
  const appHas = r.appearance && (Object.keys(r.appearance.tags || {}).length || Object.keys(r.appearance.props || {}).length);
  // <_journal> must be JSON like the other object elements: headEl's String() arm would write
  // "[object Object]", which the parse side drops, reverting the journal to defaults on save/load (#613).
  // Emit only when non-default (the _appearance/_calendar empty-skip), so a plain doc stays clean.
  const journalHas = r.journal && (r.journal.mode !== 'append' || r.journal.targetId != null);
  const rollLogHas = r.rollLog && (r.rollLog.on || r.rollLog.targetId != null);   // #918: the roll-log config
  // #653: the extra named calendars + the game-log binding. Emit only when present so a
  // single-calendar (or no-calendar) doc stays byte-identical — the empty-skip discipline.
  const calsHas = r.calendars && Object.keys(r.calendars).length;
  const gamelogHas = r.gamelog && r.gamelog.targetId != null;
  const unitsHas = r.units && typeof r.units === 'object' && Object.keys(r.units).length;   // #875: declared units only, built-ins never serialized
  const headCfg = headEl('_footnotes', r.footnotes) + headEl('_savedSearches', r.savedSearches) + headEl('_templates', r.templates) + headEl('_inboxes', normalizeInboxSlots(r.inboxes)) + headEl('_plugins', r.plugins) + (appHas ? headEl('_appearance', JSON.stringify(r.appearance)) : '') + (r.calendar ? headEl('_calendar', JSON.stringify(r.calendar)) : '') + (calsHas ? headEl('_calendars', JSON.stringify(r.calendars)) : '') + (gamelogHas ? headEl('_gamelog', JSON.stringify(r.gamelog)) : '') + (unitsHas ? headEl('_units', JSON.stringify(r.units)) : '') + headEl('_docid', r.docId) + (r.seed != null ? headEl('_seed', String(r.seed >>> 0)) : '') + (journalHas ? headEl('_journal', JSON.stringify(r.journal)) : '') + (rollLogHas ? headEl('_rolllog', JSON.stringify(r.rollLog)) : '') + (r.allowWebImages ? headEl('_allowwebimages', '1') : '')   // #1325: per-doc web-image opt-in
    + headEl('_format', String(OPML_FORMAT));   // #1842: which build's format this is (fromOpml warns when it is newer than its own)
  // #1842: head elements a newer build wrote, kept verbatim (never a tag already emitted above).
  const headXtra = Object.entries(r.xhead || {}).filter(([t]) => OPML_EXTRA_NAME.test(t) && !headCfg.includes(`<${t}>`)).map(([t, v]) => headEl(t, String(v))).join('');
  return `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0">
  <head>
    <title>${ex(r.text||'Pointliner')}</title>${headCfg}${headXtra}
  </head>
  <body>
${(r.children.forEach(c=>nx(c,2)), out.join('\n'))}
  </body>
</opml>`;
}

// A root-shaped COPY with every `noexport` subtree removed, for the one serializer whose output
// is a shared artifact rather than a save: exportSelfContainedHtml. #954 gave the flag to the
// markdown/text exports, which skip inside their own emit walks; the HTML export embeds raw OPML,
// so it needs the tree pruned before toOpml ever sees it.
//
// A COPY, and pruning rather than an option on toOpml, both deliberately. toOpml has eleven
// callers and ten of them are SAVES (safeWriteOpml, the file-handle write, the workspace copy,
// the crash buffer) that must keep every point; a `skipNoexport` flag would put silent data loss
// one wrong argument away from all of them. The input tree is never mutated, because the save
// paths run on that same live object.
//
// Shallow per node ({...n}) so the sidecar arrays are shared by reference: toOpml only reads them
// (JSON.stringify), so a deep copy would buy nothing and cost a full traversal of every artifact.
//
// The doc-level footnote store rides in the head, so a footnote cited ONLY by excluded points
// is dropped here (#1698); one no point cites at all (an orphan) is not about the
// exclusion and stays, so a document with nothing excluded serializes exactly as before.
function pruneNoexport(r) {
  const keep = n => n.noexport ? null : { ...n, children: (n.children || []).map(keep).filter(Boolean) };
  const p = { ...r, children: (r.children || []).map(keep).filter(Boolean) };
  if (Array.isArray(r.footnotes)) {
    const cited = t => new Set(footnoteReport(t).filter(f => f.refCount).map(f => f.id));
    const before = cited(r), after = cited(p);
    p.footnotes = r.footnotes.filter(f => !before.has(f.id) || after.has(f.id));
  }
  return p;
}

// #1698: the ids of every point inside an excluded subtree. The prose exports resolve a link with an
// empty label to its target's live TITLE, so a kept point linking to an excluded one would print the
// excluded title; linkText takes this set and names such a target neutrally instead.
function noexportIds(rootNode) {
  const ids = new Set();
  const all = n => { ids.add(n.id); (n.children || []).forEach(all); };
  (function walk(n) { for (const c of (n.children || [])) c.noexport ? all(c) : walk(c); })(rootNode || {});
  return ids;
}

// What a shared copy loses to those exclusions, so the person exporting learns it BEFORE they hand
// the file over. Diffs the two trees through the collectors that already exist — collectVars and
// collectLinks each take an explicit rootNode and bypass their _varsVer cache when given one — so
// no new traversal is written and no cache is polluted with a pruned-tree answer.
//
// Why this is needed at all: the GUIDE's own first example of what to exclude is "variable
// declarations". Markdown and text get away with that because they resolve pills to VALUES before
// writing, so a frozen 100 survives. The HTML export ships the live tree and re-resolves on open,
// so pruning a declaration changes what a KEPT point computes. Honoring the flag without saying so
// would trade a privacy leak for a correctness break, on the flag's own documented main use.
//
// The copy is phrased "any point using them", true whether or not such a point exists, which is
// what lets this stay a two-collector diff instead of a reference scan.
function exportExclusionImpact(full, pruned) {
  let excluded = 0;
  const size = n => 1 + (n.children || []).reduce((s, c) => s + size(c), 0);
  (function walk(n) {
    for (const c of (n.children || [])) { if (c.noexport) excluded += size(c); else walk(c); }
  })(full);
  if (!excluded) return { excluded: 0, lostVars: [], lostRules: [], lostSeqs: [], lostFootnotes: 0, newBroken: 0 };
  const gone = (a, b) => Object.keys(a).filter(k => !(k in b));
  // Variables and rules fail LOUDLY in the copy (the .brace-attempt cue). A sequence degrades
  // QUIETLY instead: a kept point whose leading #BLOCKED keyword no longer belongs to any
  // sequence just renders as ordinary text, with no badge and no cue. The toast builds one merged LIST
  // carrying a kind word per item, so this is a third item type, not a third clause. The quiet
  // degradation is the reason it belongs there most: it is the one you would never notice.
  const lostVars  = gone(collectVars(full),  collectVars(pruned));
  const lostRules = gone(collectRules(full), collectRules(pruned));
  // collectSequences returns an ARRAY of records, not a name-keyed map, so this diffs on name.
  const seqNames = t => new Set(collectSequences(t).map(s => String(s.name || '').toLowerCase()).filter(Boolean));
  const afterSeq = seqNames(pruned);
  const lostSeqs = [...seqNames(full)].filter(n => !afterSeq.has(n));
  const brokenCount = t => (collectLinks(t).broken || []).length;   // broken is an ARRAY of target ids
  const lostFootnotes = ((full.footnotes || []).length) - ((pruned.footnotes || []).length);   // #1698: pruneNoexport drops these
  return { excluded, lostVars, lostRules, lostSeqs, lostFootnotes, newBroken: Math.max(0, brokenCount(pruned) - brokenCount(full)) };
}

// Encode newlines/tabs/CRs as numeric character references — XML attribute-value
// normalization collapses literal whitespace (incl. \t and \r) to spaces on re-parse,
// but numeric character references survive intact. Also strip the characters XML 1.0
// forbids outright (even as char refs): C0 controls, U+FFFE/U+FFFF, and LONE surrogate
// halves — leaving one in produces a file DOMParser rejects on reload (the whole
// document becomes unloadable). A surrogate that is part of a valid pair (emoji,
// astral-plane text) is legal XML and must survive, so the lone-half pattern guards
// with lookaround instead of stripping the whole \uD800-\uDFFF block.
// One test, eight replaces: every escape below triggers on a char in this class (\t \n \r are
// inside x00-x1F). Attribute values are mostly plain — node ids ALWAYS are — so the miss path
// (one scan, input returned as-is) is the common one. Same discipline as MD_SNIFF: a new escape
// must add its trigger here or it silently stops applying to plain values (the golden toOpml pin
// is where that failure surfaces).
const EX_SNIFF = /[\x00-\x1F&"<>\uD800-\uDFFF\uFFFE\uFFFF]/;
function ex(s){
  const t = s || '';
  if (!EX_SNIFF.test(t)) return t;
  return t
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF]/g,'')
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g,'')
    .replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
    .replace(/\n/g,'&#10;').replace(/\t/g,'&#9;').replace(/\r/g,'&#13;');
}

// Max ingestion nesting. Well beyond any real document (deep outlines are a handful
// of levels), well under the point (measured, see po) where the recursive walkers (toOpml/collectVars/render)
// overflow. A file past this is corrupt or hostile, not a document to load half of.
const MAX_OPML_DEPTH = 1000;
// ITERATIVE depth check (a stack, so it can't itself overflow on the deep tree it's testing) — the
// defensive twin of the po() clamp for the autosave-restore path, which sets root from a raw JSON
// blob and bypasses fromOpml. Returns true if any branch is deeper than MAX_OPML_DEPTH.
function treeDepthExceeds(node, max = MAX_OPML_DEPTH) {
  const stack = [[node, 1]];
  while (stack.length) {
    const [n, d] = stack.pop();
    if (d > max) return true;
    for (const c of (n && n.children) || []) stack.push([c, d + 1]);
  }
  return false;
}
// Parse an underscore-prefixed sidecar attribute as an ARRAY of records, defaulting to
// [] on a missing attr, malformed JSON, OR valid-but-non-array JSON (#448). Every sidecar
// (dice/markov/math/vars/grammar/est/seq/query/props/…) is an array the render path calls
// .find/.map on, so a non-array here would throw downstream — the guard belongs at parse.
// Every record read through here is keyed by a string `key` (the [[type:key]] token it backs), so a
// record that is null, not an object, or keyless is dropped too: the collectors and pill renderers
// read `.key` off every entry, and one `[null]` in a shared file would throw out of render().
// #1834: `drop(name)` hears about whatever was left out, so the load can say so.
function arrAttr(el, name, drop) {
  const raw = el.getAttribute(name);
  if (!raw) return [];   // #1889: most points carry few sidecars; skip parsing '[]' a dozen times each
  try {
    const v = JSON.parse(raw);
    const kept = Array.isArray(v) ? v.filter(r => r && typeof r === 'object' && typeof r.key === 'string') : [];
    if (drop && (!Array.isArray(v) || kept.length < v.length)) drop(name);
    return kept;
  }
  catch (_) { if (drop) drop(name); return []; }
}
// #1889: an element's attributes read in ONE pass; fromOpml's ~30 lookups per point then hit a Map,
// not the DOM. Same contract as Element.getAttribute (null when absent); `pairs` feeds opmlExtras.
function opmlAttrs(el) {
  const pairs = Array.from(el.attributes, a => [a.name, a.value]);
  const m = new Map(pairs);
  return { pairs, getAttribute: name => m.has(name) ? m.get(name) : null };
}
// #1889: did DOMParser fail? Checked where engines put the <parsererror>, not by searching the whole
// tree: Firefox makes it the root; Chromium makes it the root's first child, or html > body > first
// child when nothing parsed. Measured in Chromium; looking at the root alone misses every Chromium error.
function xmlParseFailed(doc) {
  const r = doc.documentElement, isErr = e => !!e && e.localName === 'parsererror';
  if (!r || isErr(r)) return true;
  const first = r.firstElementChild;
  return isErr(first) || (!!first && first.localName === 'body' && isErr(first.firstElementChild));
}
function fromOpml(xml) {
  const doc = new DOMParser().parseFromString(xml,'application/xml');
  if (xmlParseFailed(doc)) throw new Error('Invalid OPML');
  // Dedup _id at ingestion. A hand-edited / concatenated / buggy-exporter
  // OPML can carry two outlines with the same _id; buildIndex's nodeMap.set is last-wins, so one id
  // resolves to a single node while render() paints two rows — a ghost row you can see but whose
  // clicks/edits/drops resolve to the OTHER node, then autosave persists the corrupted tree. Reassign
  // a duplicate to a fresh uid() so the index stays 1:1. No-op for a clean doc.
  const seenIds = new Set();
  // An id with a quote, backslash or control char cannot sit in the `[data-id="…"]` selectors the app
  // builds raw, and never comes from uid(), so it is reassigned like a duplicate.
  const freshId = (raw) => { let id = raw && !/["\\\x00-\x1f]/.test(raw) ? raw : uid(); if (seenIds.has(id)) id = uid(); seenIds.add(id); return id; };
  // #1834: every sidecar a load leaves out is reported, never silently dropped (adoptDoc says so).
  const report = { dropped: [], newer: false };
  const dropHead = tag => report.dropped.push({ attr: tag, point: false });
  function po(node, depth = 0) {
    const el = opmlAttrs(node);
    // Clamp ingestion nesting. The recursive tree-walkers downstream
    // (toOpml / collectVars / collectRules / render) overflow the stack, so the clamp is set LOWER —
    // at MAX_OPML_DEPTH (1000, see its declaration) — well under that crash point.
    // The crash point is NOT a fixed number; do not replace it with a single one. Measured 2026-07
    // by binary search on a pure chain against the real toOpml, ONE FRESH PAGE PER CONFIGURATION
    // (several in one page warms the JIT and corrupts the comparison): within one build, burning 0 / 200 / 1000 caller frames all give
    // 6400, and 3000 frames gives 3200 — a 2x swing from call depth alone, reproducible in both
    // orders. A second environment (Chromium headless shell, macOS arm64) measured 4876, inside
    // that range. Real callers reach these walkers from render, autosave and export, at
    // different depths each time, so no single figure describes the ceiling.
    // So the clamp is 1000 because it is CONSERVATIVE BY DESIGN — comfortably under the lowest
    // ceiling anyone has observed — not because the ceiling was measured once and divided.
    // (JSON.stringify and treeDepthExceeds itself never overflowed to depth 200000: the guard is
    // iterative by design, so it can always measure a tree too deep for the walkers to serialize.)
    // Without it a pathological or hostile OPML/HTML would load into memory and then crash on the next
    // serialize or render, and re-crash on every reopen. A real document is never this deep; reject at
    // import (callers already catch fromOpml throws and flashError), so the deep tree never enters memory.
    if (depth > MAX_OPML_DEPTH) throw new Error('Document nesting is too deep (over ' + MAX_OPML_DEPTH + ' levels)');
    const typeAttr = el.getAttribute('_type');
    const raw = typeAttr || 'ul';
    const drop = attr => report.dropped.push({ attr, point: true });
    const n = {
      id: freshId(el.getAttribute('_id')),
      text: el.getAttribute('text') || '',
      note: el.getAttribute('_note') || '',
      type: raw === 'text' ? 'ul' : raw,
      // legacy whole-node emphasis flags — read for the UXP-27 load migration
      // (migrateNodePrefixes folds them into the text), never written back
      italic: el.getAttribute('_italic') === 'true',
      underline: el.getAttribute('_underline') === 'true',
      checked: el.getAttribute('_checked') === 'true',
      collapsed: el.getAttribute('_collapsed') === 'true',
      folded: el.getAttribute('_folded') === 'true',
      cards: el.getAttribute('_cards') === 'true',   // #955 corkboard: a per-point display choice, like _folded
      noexport: el.getAttribute('_noexport') === 'true',   // #954
      // Every sidecar is an ARRAY of records; downstream code calls .find/.map on it. A
      // corrupt/hostile .opml can carry valid JSON that isn't an array (_dice="{}"), which
      // would make renderContentHTML throw. arrAttr guards ALL of them uniformly (#448).
      footnotes: arrAttr(el, '_footnotes', drop),
      dice:      arrAttr(el, '_dice', drop),
      markov:    arrAttr(el, '_markov', drop),
      // legacy roll tables: still read (migrateRolltables folds them into grammar
      // records on load — see migrateNodePrefixes), never written back
      rolltable: arrAttr(el, '_rolltable', drop),
      math:      arrAttr(el, '_math', drop),
      vars:      arrAttr(el, '_vars', drop),
      grammar:   arrAttr(el, '_grammar', drop),
      est:       arrAttr(el, '_est', drop),
      seq:       arrAttr(el, '_seq', drop),
      query:     arrAttr(el, '_query', drop),
      props:     arrAttr(el, '_props', drop),
      children: Array.from(node.children).filter(c=>c.tagName==='outline').map(c=>po(c, depth + 1)),
    };
    // Base column widths (px|null): only attach when present, so non-bases stay clean.
    const colwAttr = el.getAttribute('_colw');
    if (colwAttr) { try { const a = JSON.parse(colwAttr); if (Array.isArray(a)) n.colW = a; else drop('_colw'); } catch(_) { drop('_colw'); } }
    const brAttr = el.getAttribute('_baserows');
    if (brAttr) { const v = parseInt(brAttr, 10); if (Number.isFinite(v) && v > 0) n.baseRows = v; }
    const vwAttr = el.getAttribute('_view');
    if (vwAttr) { try { const o = JSON.parse(vwAttr); if (o && ((o.kind === 'board' && Number.isInteger(o.groupBy)) || o.kind === 'cards' || (o.kind === 'calendar' && Number.isInteger(o.dateBy)))) n.view = o; else drop('_view'); } catch(_) { drop('_view'); } }
    const crAttr = el.getAttribute('_colrole');
    if (crAttr) { try { const a = JSON.parse(crAttr); if (Array.isArray(a)) n.colRole = a; else drop('_colrole'); } catch(_) { drop('_colrole'); } }
    // Per-column number formats (ε): {decimals?,prefix?,suffix?}|null per column. Attach only when present.
    const cfAttr = el.getAttribute('_colfmt');
    if (cfAttr) { try { const a = JSON.parse(cfAttr); if (Array.isArray(a)) n.colFmt = a; else drop('_colfmt'); } catch(_) { drop('_colfmt'); } }
    const qbAttr = el.getAttribute('_qbase');
    if (qbAttr) { try { const o = JSON.parse(qbAttr); if (o && typeof o.expr === 'string' && Array.isArray(o.cols)) n.qbase = o; else drop('_qbase'); } catch(_) { drop('_qbase'); } }
    const vbAttr = el.getAttribute('_varbase');
    if (vbAttr) { try { const o = JSON.parse(vbAttr); if (o && typeof o === 'object' && !Array.isArray(o) && (o.name === undefined || typeof o.name === 'string')) n.varbase = o; else drop('_varbase'); } catch(_) { drop('_varbase'); } }
    // Legacy migration: convert old [[varref:KEY]] tokens to display-only [[var:KEY]] records
    const legacyVarrefs = el.getAttribute('_varrefs');
    if (legacyVarrefs) {
      try {
        const vrs = JSON.parse(legacyVarrefs);
        for (const vr of vrs) {
          n.vars.push({ key: vr.key, name: vr.name, expr: '' });
          n.text = n.text.replace(`[[varref:${vr.key}]]`, `[[var:${vr.key}]]`);
        }
      } catch(_) { drop('_varrefs'); }
    }
    // #1842: attributes a newer build wrote ride along verbatim, so this build's next save keeps them.
    const xattrs = opmlExtras(el.pairs, OPML_KNOWN_ATTRS);
    if (xattrs) n.xattrs = xattrs;
    // Markdown-first: a point saved WITHOUT an explicit _type (a plain 'ul') derives its block type
    // from its own text on load, exactly as typing that text live does (rederiveFromText's contract:
    // "every path that replaces node.text must re-derive"). toOpml only omits _type for the 'ul'
    // default, so an explicit type (para, todo, h2, quote, code, base, …) is always honored here.
    // Without this, an OPML authored as `- [ ] task` / `## Heading` (a starter, a hand-written or
    // foreign file) loads as a bare bullet whose checkbox does not behave like a real to-do.
    if (typeAttr == null) {
      const dt = deriveTypeFromText(n.text);
      if (dt) { n.type = dt; if (dt === 'todo') n.checked = todoDoneFromText(n.text); }
    }
    return n;
  }
  const body = doc.querySelector('body');
  const title = doc.querySelector('head > title')?.textContent || '';
  // Doc-level footnote store (r.footnotes = [{id, text}]). Points reference entries via [^id]
  // markers. A legacy file has no head store and per-node _footnotes attrs instead; those lift
  // into the store on load (migrateFootnotesToStore), so this is empty for legacy files.
  const footnotes = headJSONArray(doc, '_footnotes', f => f && typeof f.id === 'string' && typeof f.text === 'string', dropHead);
  const savedSearches = headJSONArray(doc, '_savedSearches', s => typeof s === 'string', dropHead);
  const templates     = headJSONArray(doc, '_templates', t => t && typeof t.name === 'string' && t.node, dropHead);
  // Multi-inbox: an ordered list of up to 10 point ids (slot N = inboxes[N-1]), empty slots kept in
  // place (#1582), or the legacy single <_inbox> pointer migrated into slot 1.
  const inboxes = inboxSlotsFromHead(doc);
  const journalRaw    = doc.querySelector('head > _journal')?.textContent?.trim();
  const journal       = (() => { try { const j = JSON.parse(journalRaw || 'null'); if (j && typeof j.mode === 'string') return j; if (journalRaw) dropHead('_journal'); return { mode: 'append', targetId: null }; } catch(_) { dropHead('_journal'); return { mode: 'append', targetId: null }; } })();
  // #918: the roll-log config — { on, targetId }. Validated to booleans/string-or-null so a
  // tampered <_rolllog> can never inject a bad shape; default off, so a legacy doc loads unchanged.
  const rollLogRaw    = doc.querySelector('head > _rolllog')?.textContent?.trim();
  const rollLog       = (() => { try { const j = JSON.parse(rollLogRaw || 'null'); return (j && typeof j === 'object') ? { on: !!j.on, targetId: typeof j.targetId === 'string' ? j.targetId : null } : { on: false, targetId: null }; } catch(_) { dropHead('_rolllog'); return { on: false, targetId: null }; } })();
  const docId         = doc.querySelector('head > _docid')?.textContent?.trim() || null;
  // #1325: the per-document web-image opt-in. Absent/anything-but-1 = off (the private default).
  const allowWebImages = doc.querySelector('head > _allowwebimages')?.textContent?.trim() === '1';
  // #1243: the document session seed (a 32-bit uint) or null. Null/blank/garbage keeps the doc on
  // Math.random (default behavior); a valid seed makes dice/deck/roll draws reproducible.
  const seed          = (() => { const s = doc.querySelector('head > _seed')?.textContent?.trim(); if (!s) return null; const n = parseInt(s, 10); return Number.isFinite(n) ? (n >>> 0) : null; })();
  // data packs (plugins): the validator drops shape-invalid packs (no string id);
  // bad rules/vars inside a kept pack are neutralized defensively at collect time.
  const plugins       = headJSONArray(doc, '_plugins', validPluginPack, dropHead);
  // #464: appearance config — validated to known swatch/icon names, never throws
  const appearanceRaw = doc.querySelector('head > _appearance')?.textContent?.trim();
  const appearance    = (() => { try { return normalizeAppearance(JSON.parse(appearanceRaw || 'null')); } catch(_) { dropHead('_appearance'); return { tags: {}, props: {} }; } })();
  // #527: the custom calendar (or null). normalizeCalendar IS the load-time validator — it returns
  // null on anything malformed, so a hostile or half-written <_calendar> can never activate a
  // broken calendar (the whole date layer just stays Gregorian).
  const calendarRaw   = doc.querySelector('head > _calendar')?.textContent?.trim();
  const calendar      = (() => { try { const c = normalizeCalendar(JSON.parse(calendarRaw || 'null')); if (calendarRaw && !c) dropHead('_calendar'); return c; } catch(_) { dropHead('_calendar'); return null; } })();
  // #653: extra named calendars (each re-validated through normalizeCalendar; a broken one drops,
  // never activates) + the game-log binding. Both default empty, so a legacy doc loads unchanged.
  const calendarsRaw  = doc.querySelector('head > _calendars')?.textContent?.trim();
  const calendars     = (() => { try {
      const raw = JSON.parse(calendarsRaw || 'null'); if (!raw || typeof raw !== 'object') return {};
      const out = {}; for (const k of Object.keys(raw)) { const c = normalizeCalendar(raw[k]); if (c) out[k] = c; else dropHead('_calendars'); } return out;
    } catch(_) { dropHead('_calendars'); return {}; } })();
  const gamelogRaw    = doc.querySelector('head > _gamelog')?.textContent?.trim();
  const gamelog       = (() => { try {
      const g = JSON.parse(gamelogRaw || 'null');
      return (g && typeof g === 'object' && typeof g.targetId === 'string') ? { targetId: g.targetId, calendarId: typeof g.calendarId === 'string' ? g.calendarId : null, cursor: Number.isSafeInteger(g.cursor) ? g.cursor : null } : null;
    } catch(_) { dropHead('_gamelog'); return null; } })();
  // #875 declared units: the doc's own convert() table, re-validated on load (a tampered
  // <_units> drops to null, never injects a NaN/negative ratio). Default undefined, so a
  // legacy doc loads unchanged and convert() still works off the built-ins.
  const unitsRaw      = doc.querySelector('head > _units')?.textContent?.trim();
  const units         = (() => { try { const u = normalizeUnits(JSON.parse(unitsRaw || 'null')) || undefined; if (unitsRaw && !u) dropHead('_units'); return u; } catch(_) { dropHead('_units'); return undefined; } })();
  // #1842: a file from a newer build says so, and its unknown head elements ride along verbatim.
  report.newer = (parseInt(doc.querySelector('head > _format')?.textContent, 10) || 0) > OPML_FORMAT;
  const xhead = opmlExtras(Array.from(doc.querySelector('head')?.children || [], h => [h.tagName, h.textContent]), OPML_KNOWN_HEAD);
  const r = { id: uid(), text: title, note: '', type: 'ul', checked: false, collapsed: false, footnotes, savedSearches, templates, inboxes, plugins, appearance, calendar, calendars, gamelog, units, docId, seed, journal, rollLog, allowWebImages,
    ...(xhead ? { xhead } : {}),
    children: body ? Array.from(body.children).filter(c=>c.tagName==='outline').map(c=>po(c, 0)) : [] };
  Object.defineProperty(r, 'loadReport', { value: report });   // not enumerable: never rides an autosave or a save
  return r;
}

// ─── commands (unified) ───────────────────────────────────────────────────────

// Point-level commands — change WHAT THIS POINT IS. Triggered by "/".
const BLOCK_CMDS = [
  // Lists — the everyday blocks, shown first
  { id:'ul',      icon:'•',    fa:'fa-solid fa-list-ul',       keys:['list','bullet'], label:'Bullet',     desc:'Plain bullet point, the default block.', ex:'- text', section:'Lists', turn:true },
  { id:'ol',      icon:'1.',   fa:'fa-solid fa-list-ol',       keys:['number','ordered'], label:'Numbered',   desc:'Auto-numbered list; renumbers itself.',   ex:'1. text', section:'Lists', turn:true },
  { id:'todo',    icon:'☐',    fa:'fa-regular fa-square-check', keys:['task','tick'], label:'To-do',     desc:'Checkbox you can tick off.',              ex:'- [ ] text', section:'Lists', turn:true },
  // Headings
  { id:'h1',      icon:'H1',   fa:'',                          keys:['title'], label:'Heading 1',  desc:'Largest section heading.',                ex:'# text', section:'Headings', turn:true },
  { id:'h2',      icon:'H2',   fa:'',                          label:'Heading 2',  desc:'Medium sub-section heading.',             ex:'## text', section:'Headings', turn:true },
  { id:'h3',      icon:'H3',   fa:'',                          label:'Heading 3',  desc:'Smallest heading.',                       ex:'### text', section:'Headings', turn:true },
  // Blocks
  { id:'para',    icon:'¶',    fa:'fa-solid fa-paragraph',     keys:['prose','text','writing'], label:'Paragraph',  desc:'Prose block where Enter makes a line break and Shift+Enter starts a new point.', ex:'text\nmore text', section:'Blocks', turn:true },
  { id:'code',    icon:'</>',  fa:'fa-solid fa-code',          keys:['pre','monospace','snippet'], label:'Code block', desc:'Monospaced code block. Shift+Enter adds lines and Enter exits to a new point.',     ex:'```', section:'Blocks', turn:true },
  { id:'divider', icon:'—',    fa:'fa-solid fa-minus',         keys:['hr','rule','line','separator','break'], label:'Divider',    desc:'Horizontal rule between sections.',       ex:'---', section:'Blocks', turn:true },
  { id:'quote',   icon:'❝',    fa:'fa-solid fa-quote-right',   keys:['blockquote','callout','cite'], label:'Quote',      desc:'Indented blockquote for callouts.',       ex:'> text', section:'Blocks', turn:true },
  { id:'secret',  icon:'🙈',   fa:'fa-solid fa-eye-slash',     keys:['spoiler','hide','blur','hidden'], label:'Secret',     desc:'Hide a line behind a blur until you click or press it to reveal. Good for spoilers or a surprise you do not want to see yet.', ex:'>! hidden text', section:'Blocks' },
  { id:'base',    icon:'▦',    fa:'fa-solid fa-table-cells',   keys:['database','grid','board','kanban','cards','calendar','spreadsheet'], label:'Base',       desc:'A structured table with editable cells, alignment, Calculate and formulas. View it as a table, board, cards, or calendar. Type /base:3x4 for that size, or /base for a 3x3.', ex:'/base:3x4', section:'Blocks' },
  { id:'querybase', icon:'\u{1F50D}', fa:'fa-solid fa-magnifying-glass', label:'Query base', desc:'A base whose rows come from a live search. Columns show each matching point, a property, or a per-point formula, and the rows update as the document changes.', ex:'/querybase', section:'Blocks' },
  { id:'template',icon:'⧉',    fa:'fa-solid fa-stamp',         keys:['stamp','insert'], label:'Template',   desc:'Stamp a saved subtree here. Type /template:name to stamp it directly, or /template for the picker. Save one from a point’s bullet menu.', ex:'/template:weekly review', section:'Blocks' },
  { id:'savetemplate',icon:'⧉',fa:'fa-solid fa-stamp',         label:'Save template',desc:'Save this point and its children as a reusable template. Type /savetemplate:name to save it inline, then stamp copies later with /template:name.', ex:'/savetemplate:weekly review', section:'Blocks' },
  { id:'due',     icon:'📅',   fa:'fa-solid fa-calendar-day',  keys:['date','deadline','when','remind'], label:'Schedule',   desc:'Set a start and/or due date on this point. Type /due:tomorrow to set it inline, or bare /due to open the Schedule dialog. Shows in the Agenda.', ex:'/due:tomorrow · /start:2026-07-01', section:'Organize' },
  // The KEYBOARD half of the "+ Add" door: same capability, same form, reachable without a mouse (#1438).
  { id:'addrow',  icon:'＋',   fa:'fa-solid fa-plus',            keys:['add','another','row','item','entry','like','same','more'], label:'Add another',  desc:'Add a point shaped like the ones around it: fill the values, and the tags and properties are written for you. Works from the list itself or from any row in it. Same form as the + Add door.', ex:'/addrow', section:'Organize' },
  { id:'check',   icon:'✓',    fa:'fa-solid fa-clipboard-check',  keys:['constraint','assert','lint','validate','budget','prose','words'], label:'Check',      desc:'A pass/fail constraint over this point and its children. Point it at numbers (sum(cost) ≤ budget) or at your own words and structure (count("#claim -has:footnote") == 0 flags a claim with no source; words(subtree) ≥ 500). Type /check:expr inline, or /check for the dialog. Find violations with is:failing.', ex:'/check:sum(cost) <= budget', section:'Organize' },
  { id:'alias',   icon:'🏷',   fa:'fa-solid fa-signature',           keys:['aka','synonym'], label:'Aliases',    desc:'Alternate names so links and mentions find this point under more than its title. Type /alias:a, b to set them inline, or /alias for the dialog.', ex:'/alias:wyrm, drake', section:'Organize' },
  { id:'prop',    icon:'▤',    fa:'fa-solid fa-tag',          keys:['property','field','attribute','meta'], label:'Property',   desc:'Set a key:value property on this point, shown as a chip and searchable with key:value. Type /prop:owner=zeo to set it inline, or /prop to fill in the blanks, or bare for the full editor.', ex:'/prop:owner=zeo', section:'Organize' },
  { id:'note',    icon:'≡',    fa:'fa-regular fa-file-lines',           label:'Note',       desc:'Add a plain-text note under this point for context that does not belong on the line. Opens the note editor right below the point, no dialog.', ex:'/note', section:'Organize' },
  { id:'refile',  icon:'⇄',    fa:'fa-solid fa-arrow-right-arrow-left', keys:['move'], label:'Refile', desc:'Move this point and its children under another point. Type /refile:title to move it there directly (or /refile:top to lift it out), or /refile to pick from a tree.', ex:'/refile:Inbox · /refile:top', section:'Organize' },
  { id:'journal', icon:'📖',  fa:'fa-solid fa-book',  keys:['daily','diary','today','log'], label:'Journal',    desc:'Open or create today\'s journal entry. Set a home point via the bullet menu.', ex:'/journal', section:'Organize' },
  { id:'reroll',  icon:'🎲',  fa:'fa-solid fa-dice-d20', keys:['roll','again','all','dice','redraw','resample'], label:'Re-roll this point', desc:'Roll every random pill in this point again at once: dice, picks, tables, decks, estimates. One undo puts them all back, and the roll log files them together.', ex:'/reroll', section:'Organize' },
  { id:'variables', icon:'$', fa:'fa-solid fa-dollar-sign', label:'Variables panel', desc:'Open the Variables panel: every variable in the document with its live value.', ex:'/variables', section:'Organize' },
  { id:'builder', icon:'▤', fa:'fa-solid fa-square-plus', keys:['commands','palette','browse','insert','build','menu'], label:'All commands', desc:'Open All commands: search and insert any point command, generator, or pill from one place. Also on the toolbar and Ctrl/Cmd+K.', ex:'/builder', section:'Organize' },
  { id:'units', icon:'⚖', fa:'fa-solid fa-scale-balanced', keys:['unit','convert','define','custom','measure'], label:'Custom units', desc:'Define your own units (coins, tokens, anything), then convert with {= convert(x, from, to)} or @convert. Built-in length, area, mass, volume and time units already work.', ex:'/units', section:'Organize' },
];

// State entries for the / menu, generated per sequence (default + declared) so a
// user-defined sequence's states are applied exactly like #TODO/#NEXT — one section
// per sequence, sequence→state in a single §7.1 picker pass. Also typeable: just
// write `#KEYWORD ` at the start of the line. The four built-in states keep their
// distinctive icons; other states get active/done icons by their side of the |.
// First sequence claiming a keyword owns it (the MVP collision rule), so entries
// are deduped by keyword. Rebuilt on _varsVer (declaring a sequence is an edit).
const DEFAULT_STATE_ICONS = {
  TODO:    { icon:'☐', fa:'fa-regular fa-square' },
  NEXT:    { icon:'→', fa:'fa-solid fa-angles-right' },
  WAITING: { icon:'⏳', fa:'fa-solid fa-hourglass-half' },
  DONE:    { icon:'✓', fa:'fa-solid fa-square-check' },
};
let _stateCmdsCacheVer = -1, _stateCmdsCached = null; // doc-cache: stateCmds — bespoke (no rootNode override; reads live state via allSequences()), registered read only (see DOC_CACHES)
regDocCache('stateCmds', { read: () => stateCmds() });
function stateCmds() {
  if (_stateCmdsCacheVer === _varsVer && _stateCmdsCached) return _stateCmdsCached;
  const out = [], seen = new Set();
  for (const sq of allSequences()) {
    sq.states.forEach((st, i) => {
      if (seen.has(st)) return; // first sequence claiming a keyword owns it
      seen.add(st);
      const done = i >= sq.doneFrom;
      const ic = DEFAULT_STATE_ICONS[st] ||
        (done ? { icon:'✓', fa:'fa-solid fa-square-check' } : { icon:'○', fa:'fa-regular fa-circle' });
      out.push({
        id: 'state:' + st, icon: ic.icon, fa: ic.fa, label: st,
        desc: done ? 'Mark as done (hides unless show-done).' : `Set the ${sq.name} state.`,
        ex: '#' + st + ' text',
        section: sq.name + ' state',
      });
    });
  }
  _stateCmdsCacheVer = _varsVer; _stateCmdsCached = out;
  return out;
}
// The / pool: static block commands + the per-sequence state entries.
// #1114: which row the slash menu pre-selects. Extracted from the menu updater because it is pure
// sub-logic inside a DOM function, and because a test that re-implements it proves nothing about
// the app.
//
// In order: a typed ":value" keeps its exact verb (so Enter applies it), an exact state word wins, then a
// command's own name (`@table` is Table, not Roll table). The second rule exists because blockCmdsPool() splices BLOCK_CMDS
// before stateCmds() and the checkbox command's id is literally `todo`, so `/TODO` would select a
// markdown checkbox while `/NEXT`, `/WAITING` and `/DONE` all select their state.
function slashActiveIdx(matches, matchWord, hasArg) {
  if (!matches || !matches.length) return 0;
  if (hasArg) { const i = matches.findIndex(c => c.id === matchWord); return i >= 0 ? i : 0; }
  const st = matches.findIndex(c => c.id === 'state:' + String(matchWord || '').toUpperCase());
  return st >= 0 ? st : Math.max(0, matches.findIndex(c => c.id === matchWord));
}

function blockCmdsPool() { return [...BLOCK_CMDS, ...stateCmds()]; }

// Inline inserts — drop a thing AT THE CARET. Triggered by "@".
// #520: the touch roll menu (V-1: §1 maps an overlay list to "menu"; "palette" is banned).
// Each entry inserts a ready-to-edit {…} template so a mid-scene
// roll never means hunting { and } on a soft keyboard. `ins` is EXISTING grammar syntax (dice,
// yes/no oracle, {roll:} query, alternation) — no new sigil, inside the closed P5 inventory — so
// each template promotes to a real pill on exit and rolls on tap like any hand-typed one. `caret`
// is how many chars to walk the caret back from the end so it lands on the part worth editing
// (0 = leave at the end, a complete valid roll you can commit as-is).
const ROLL_TEMPLATES = [
  { ins:'{2d6}',            label:'2d6',        caret:0 },
  { ins:'{1d20}',          label:'d20',        caret:0 },
  { ins:'{1d100}',         label:'d100',       caret:0 },
  { ins:'{oracle: likely}', label:'oracle',    caret:1 },   // caret lands after "likely" for a quick swap of the odds band
  { ins:'{roll: #tag}',     label:'roll on document', caret:1 },   // after "#tag" to type the real tag/query
  { ins:'{a | b}',          label:'either / or', caret:5 },   // back onto the first option "a"
];
// #1267: ready-to-use {…} recipes for the Builder's "Patterns" section. Each is a COMPLETE, already-
// working example a person LIFTS and then edits the values in ("lift a working line instead of authoring
// syntax cold"), so the syntax fear at speed evaporates. A `line` recipe drops one point; a `block`
// recipe drops a parent pill over two nested example rows so a rollup / roll / check computes a REAL
// result on arrival (never "no match yet" or 0). No new syntax: every recipe is shipped forms only, and
// `sel` is the substring the caret selects so the first value is ready to overtype.
const PATTERN_RECIPES = [
  { id:'pat-dice',    label:'Dice roll',            keys:['roll','2d6','d20','d100','damage','random'], desc:'A live dice roll; click the pill to re-roll.',                       line:'Damage {2d6}',                      sel:'2d6' },
  { id:'pat-contest', label:'Contested roll',       keys:['versus','vs','opposed','margin','attack','defend','contest'], desc:'Two rolls compared; the pill shows the winner and the margin.', line:'Attack {swing := 2d6+2 vs 2d6+1}',  sel:'2d6+2' },
  { id:'pat-oracle',  label:'Yes / no oracle',      keys:['ask','fate','maybe','likely','question'],   desc:'Ask a yes/no question at tunable odds; click to ask again.',         line:'Does it happen? {oracle: even}',    sel:'even' },
  { id:'pat-either',  label:'Either / or',          keys:['pick','choice','random','weather','table'], desc:'Pick one option at random; click to re-pick.',                       line:'Weather {clear | rain | fog}',      sel:'clear' },
  { id:'pat-track',   label:'Tracked value',        keys:['hp','health','counter','stat','variable'],  desc:'A named number you can edit or re-roll and reuse with {name}.',      line:'HP {hp := 10}',                     sel:'10' },
  { id:'pat-range',   label:'Estimate a range',     keys:['uncertain','guess','forecast','between','odds'], desc:'An uncertain value shown as a range with its curve.',          line:'Travel days {2 to 5}',              sel:'2 to 5' },
  { id:'pat-sum',     label:'Running total',        keys:['sum','rollup','total','gold','budget','add'], desc:'A live total of a property on the points nested under it.',
    block:{ parent:'Party gold {= sum(gold)}', rows:[ { text:'Ari', props:[{ key:'gold', val:'10' }] }, { text:'Bex', props:[{ key:'gold', val:'6' }] } ] }, sel:'gold' },
  { id:'pat-rollon',  label:'Roll on your own list', keys:['random','table','npc','pick','encounter'],  desc:'Roll a random one of the points you tag; click to re-roll.',
    block:{ parent:'Random NPC {roll: #npc}', rows:[ { text:'#npc Bandit' }, { text:'#npc Merchant' } ] }, sel:'#npc' },
  { id:'pat-scoped',  label:'Scoped total',         keys:['sum','query','month','filter','tagged','total'], desc:'A total of only the points that match a tag or search.',
    block:{ parent:'This month {= sum("#thismonth", cost)}', rows:[ { text:'#thismonth Groceries', props:[{ key:'cost', val:'40' }] }, { text:'#thismonth Fuel', props:[{ key:'cost', val:'25' }] } ] }, sel:'#thismonth' },
  { id:'pat-check',   label:'Pass / fail check',    keys:['check','budget','under','limit','verdict','pass','fail'], desc:'A green/red verdict that stays honest as the numbers change.',
    block:{ parent:'Under budget {= sum(cost)}', check:'sum(cost) <= 100', rows:[ { text:'Venue', props:[{ key:'cost', val:'60' }] }, { text:'Snacks', props:[{ key:'cost', val:'25' }] } ] }, sel:null },
];
const INSERT_CMDS = [
  // #915: the @ menu LEADS with the generative + computational pills — the app's headline (any point
  // can generate or compute). A curious @ opens on the thesis, not below the basic inserts. The
  // sections are named for the thesis words (Generate / Compute) so the door is self-labelling.
  // Generate — the generative pills
  { id:'dice',     icon:'🎲', fa:'fa-solid fa-dice-d20',     keys:['roll','d20','d100','d6','fudge','pool'], owns:'roll', label:'Dice roll',    desc:'Live dice; click the pill to re-roll.',      ex:'2d6+3 · 4d6kh3 · 4d6r1 · 2d6! · 4dF · 6d10>=7', section:'Generate' },
  { id:'markov',   icon:'⛓', fa:'fa-solid fa-route', keys:['chain'], label:'Markov chain', desc:'Weighted random walk; click to re-walk. Type {markov: a→b, b→c} to make one inline, or use the dialog to name it and call it as {name}.', ex:'{markov: a→b, b→c}', section:'Generate' },
  { id:'rolltable',icon:'🎯', fa:'fa-solid fa-table-list',  keys:['loot','treasure','encounter'], label:'Roll table',   desc:'A named weighted table built from one grammar rule. Click to re-roll. Type {rule loot: sword | shield 2} to make one inline, then call it as {loot}.',  ex:'{rule loot: sword | shield 2}',  section:'Generate' },
  { id:'rollpick', icon:'🔀', fa:'fa-solid fa-shuffle',     keys:['random','pick'], label:'Roll on your document', desc:'Pick a random point matching a search: your own document is the table, or the whole folder. Click to re-roll.', ex:'{roll: #npc} · {roll folder: #npc}', section:'Generate' },
  { id:'grammar',  icon:'❖', fa:'fa-solid fa-shuffle',     keys:['generate','name','npc','tracery','generator','rule'], label:'Grammar',      desc:'Recursive text generator; rules call rules, dice and math. Type {rule name: a | b} to declare one inline, or use the dialog for several rules at once.', ex:'{rule origin: a {color} {animal}}', section:'Generate' },
  { id:'deck',     icon:'🃏', fa:'fa-solid fa-clone',       keys:['draw','shuffle','cards','cycle'], label:'Deck', desc:'Draw without replacement (shuffle), or cycle through in order; click the pill to advance.', ex:'shuffle: a | b | c', section:'Generate' },
  { id:'oracle',   icon:'🔮', fa:'fa-solid fa-circle-question',                         keys:['yesno','yes','fate','ask','likely','even'], label:'Oracle (yes/no)', desc:'Ask a yes/no question at tunable odds; click to ask again. Type {oracle: likely} with any of certain, likely, even, unlikely, impossible, or a percentage like {oracle: 70}, or odds from your own state: a variable {oracle: chaos_odds} or a formula {oracle: {= 25 + chaos*5}}. Add + swing for a six-way answer with a twist.', ex:'{oracle: likely} · {oracle: 70} · {oracle: chaos_odds} · {oracle: even + swing}', section:'Generate' },
  // Compute — live numbers and values
  { id:'math',     icon:'=',  fa:'fa-solid fa-calculator',   keys:['calc','calculate','compute','sum','avg','average','words','formula','equation','format','currency','decimals','thousands','percent','money','budget'], label:'Math',         desc:'Live calculator; recomputes with variables. Also sum/avg/min/max/count over child properties, convert() between units (see @convert), and words() over the subtree.', ex:'sqrt(16) · 2*pi*r · sum(cost) · convert(10, km, mi)', section:'Compute' },
  { id:'var',      icon:'$',  fa:'fa-solid fa-dollar-sign', keys:['variable','value','let','define'], label:'Variable',     desc:'Declare a named value: a formula, or a random pick frozen until re-rolled. The operator is :=, so type {r := 5}. Reference it {name} anywhere. Pit two rolls (or a roll against a fixed target) with vs and the frozen margin feeds math: {hit := 2d6+str vs 2d6+def} or {check := 2d6 vs 15}, then {= hit > 0}.', ex:'{r := 5} · {beast := dragon | wyrm} · {hit := 2d6 vs 2d6} · {check := 2d6 vs 15}', section:'Compute' },
  { id:'est',      icon:'≈',  fa:'fa-solid fa-wave-square',  keys:['estimate','uncertain','range','montecarlo','probability','forecast','guess','format','currency','decimals','thousands','percent','money','budget'], label:'Estimate / uncertain', desc:'An uncertain value: a 90% range, normal/uniform, or a sum over child points. Shows mean ± range plus a curve. Click to re-sample. Type the range forms directly; the sum and avg roll-ups are built here in the dialog.', ex:'{5 to 10} · {normal(8,2)} · {uniform(1,6)}', section:'Compute' },
  // Trackers — state gauges (#951: lifted out of Insert so the clock/meter aren't below the fold)
  { id:'progress', icon:'◐',  fa:'fa-solid fa-bars-progress', keys:['tally','cookie','checklist','percent'], label:'Progress', desc:'Live tally of this point’s checkboxes and its direct sub-points. Type [%] instead for a percentage, or [/subtree] / [/2] to count deeper than the direct children.', ex:'[/]  ·  [%]  ·  [/subtree]', section:'Trackers' },
  { id:'clock',    icon:'◔',  fa:'fa-solid fa-clock', keys:['tension','segment','pie','timer'], label:'Clock', desc:'A tension clock in segments: click to advance, Shift+click to step back (press and hold on a touch screen). Or write [o /6] with the count empty to fill it from your checked sub-points. Edit the 6 for a bigger or smaller clock.', ex:'[o 0/6]  ·  [o /6]', section:'Trackers' },
  { id:'meter',    icon:'▰',  fa:'',   keys:['meter','bar','gauge','hp','health','goal','words','target'], label:'Meter', desc:'A bar showing a number against its maximum, for HP, spell slots or any gauge. Write literal numbers {meter: 8/12}, or read the point’s own properties {meter: hp/hpmax}, a fixed max {meter: hp/20}, or bare {meter: hp} for a percentage. Wrap a name in braces to read a declared variable instead, like {meter: {done}/{goal}}. Either side can be a live calculation, so {meter: words(subtree)/1000} is a writing goal that fills as you write. Add a style word for a row of icons: {meter: 5/5 hearts} (also dots, boxes, skulls, stars, shields, droplets).', ex:'{meter: 8/12}  ·  {meter: hp/hpmax}  ·  {meter: words(subtree)/1000}  ·  {meter: 5/5 hearts}', section:'Trackers' },
  { id:'action',   icon:'▸',  fa:'', keys:['action','apply','button','damage','spend','hp'], label:'Action button', desc:'A button that changes a stat when clicked, so a live playthrough can spend, take damage or reset without retyping. Write a stat name, an operator and an amount: {hp -= 1d6} rolls a fresh hit on each click, {gold += 50} adds, {hp = hpmax} refills. The amount is a live expression, so dice, stats and lists all work: {hp -= 1d6+str}, {gold += 2d6+10}, {hp -= 2|4|6}. It changes the nearest hp property (this point or a point above it), or a variable of that name. One click, one Undo.', ex:'{hp -= 1d6}  ·  {gold += 50}  ·  {hp = hpmax}  ·  {hp -= 1d6+str}', section:'Trackers' },
  // Insert — basic inline elements
  { id:'footnote', icon:'†',  fa:'fa-solid fa-superscript',  keys:['fn'], label:'Footnote', desc:'Superscript marker linked to a note below.',    ex:'[^ref]',        section:'Insert' },
  { id:'cite',     icon:'†',  fa:'fa-solid fa-superscript',  keys:['reuse','again','same','existing','citation'], label:'Cite footnote', desc:'Reference a footnote you already wrote, so one source can be cited more than once.', ex:'[^ref]', section:'Insert' },
  { id:'image',    icon:'🖼',  fa:'fa-regular fa-image',      keys:['img','picture','photo'], label:'Image',    desc:'Reference an image by its location (never stored in the file). A file beside your saved document shows at once; a web address is loaded only after you allow web images for the document, so your reading stays private by default.', ex:'![alt](photo.jpg)', section:'Insert' },
  { id:'link',     icon:'⌘',  fa:'fa-solid fa-link',         keys:['url','hyperlink'], label:'Link',     desc:'Hyperlink with custom display text.',           ex:'[text](url)',   section:'Insert' },
  { id:'table',    icon:'▦',  fa:'fa-solid fa-table-cells',  keys:['grid'], label:'Table',    desc:'Insert a static Markdown table at the caret.',  ex:'| a | b |',     section:'Insert' },
  // Organize — document-wide state sets and live searches
  { id:'sequence', icon:'⇶',  fa:'fa-solid fa-list-check',  keys:['state','status','workflow','kanban','stages'], label:'Sequence',     desc:'Declare a custom state set for points; states right of the | count as done. Add a second | for a held (blocked) band, like DOING | BLOCKED | SHIPPED. Type {seq Flow: BACKLOG DOING | SHIPPED} to declare one inline, then apply states via /.', ex:'{seq Flow: BACKLOG DOING | SHIPPED}', section:'Organize' },
  { id:'query', icon:'🔍',  fa:'fa-solid fa-magnifying-glass',  keys:['search','find','filter'], label:'Query',        desc:'A live embedded search: lists the points matching a search, updating as the document changes. Type {query: is:todo | due:week} to write one inline.', ex:'{query: is:todo}', section:'Organize' },
  { id:'count', icon:'🔢',  fa:'fa-solid fa-hashtag',  keys:['howmany','number','total','tag','occurrences'], label:'Count',        desc:'A live number: how many points match a search, updating as the document changes. The search can be a #tag, an is:todo flag, or any filter: {count: #idea} counts every point tagged #idea (how many times that theme comes up), {count: is:todo} counts open tasks. Type it inline.', ex:'{count: #idea} · {count: is:todo}', section:'Organize' },
  { id:'convert', icon:'⇄',  fa:'fa-solid fa-scale-balanced', keys:['unit','units','measure','km','mi','kg','lb','ml','minutes','area','acre'], label:'Convert units', desc:'Convert a value between units (length, area, mass, volume, time, or your own). Inserts a live {= convert()} pill. Define custom units with /units.', ex:'{= convert(10, km, mi)}', section:'Compute' },
];

// Inline formatting — decorate a SELECTION. Lives on the selection toolbar.
const FORMAT_CMDS = [
  { id:'bold',     icon:'B',   fa:'fa-solid fa-bold',          label:'Bold',          desc:'**bold**' },
  { id:'italic',   icon:'I',   fa:'fa-solid fa-italic',        label:'Italic',        desc:'*italic*' },
  { id:'uline',    icon:'U',   fa:'fa-solid fa-underline',     label:'Underline',     desc:'++underline++' },
  { id:'inlcode',  icon:'`',   fa:'fa-solid fa-code',          label:'Inline code',   desc:'`code`' },
  { id:'strike',   icon:'S',   fa:'fa-solid fa-strikethrough', label:'Strikethrough', desc:'~~strike~~' },
  { id:'mark',     icon:'H',   fa:'fa-solid fa-highlighter',   label:'Highlight',     desc:'==highlight==' },
];
// Ctrl/⌘ + letter → the FORMAT_CMDS id it wraps the selection with. The standard editor
// chords, routed through applyInlineFormat (the same wrap the selection toolbar uses), so
// they mint no syntax and inherit its cross-pill guard. Only the two universal ones (B, I)
// plus the app's own ++underline++ (U); we deliberately do not override ⌘E/⌘K/etc.
const FORMAT_SHORTCUTS = { b: 'bold', i: 'italic', u: 'uline' };

// ─── icons: Font Awesome (subset, embedded) with a unicode fallback ──────────
// The FA webfont is inlined in the <head> as a base64 woff2 subset, so it is
// always available offline — no CDN, no FOUT. Every glyph still carries a
// unicode fallback char (data-fb) as defence in case a class lacks a glyph;
// flip FA_OK to false to fall back to unicode everywhere.
const FA_OK = true;
const FA_GLYPHS = new Set(['fa-list-ul','fa-list-ol','fa-quote-right','fa-code','fa-minus','fa-table-cells','fa-link','fa-superscript','fa-bold','fa-italic','fa-underline','fa-strikethrough','fa-highlighter','fa-paragraph','fa-table-list','fa-image','fa-file-lines','fa-magnifying-glass-plus','fa-magnifying-glass','fa-arrow-up','fa-arrow-down','fa-arrow-down-wide-short','fa-trash-can','fa-plus','fa-folder-open','fa-floppy-disk','fa-file-export','fa-circle-half-stroke','fa-left-right','fa-moon','fa-sun','fa-keyboard','fa-angles-right','fa-hourglass-half','fa-inbox','fa-tag','fa-github','fa-calendar-day','fa-calendar-days','fa-pen','fa-dice-d20','fa-circle-nodes','fa-calculator','fa-dollar-sign','fa-shuffle','fa-list-check','fa-clone','fa-circle-check','fa-check','fa-square-check','fa-circle','fa-circle-question','fa-square','fa-book','fa-triangle-exclamation','fa-xmark','fa-arrow-right-arrow-left','fa-folder-plus','fa-folder-minus','fa-copy','fa-stamp','fa-bars-progress','fa-clipboard-check','fa-arrow-up-right-from-square','fa-heart','fa-skull','fa-star','fa-shield','fa-droplet','fa-scroll','fa-angles-down','fa-clock-rotate-left','fa-download','fa-eye-slash','fa-list','fa-fingerprint','fa-snowflake','fa-wave-square','fa-arrow-up-a-z','fa-hashtag','fa-wand-magic-sparkles','fa-box','fa-route','fa-clock','fa-square-plus','fa-scale-balanced','fa-timeline','fa-table-cells-large','fa-file-import','fa-signature','fa-link-slash','fa-outdent','fa-indent','fa-rotate-left']);
function paintIcon(el) {
  const fa = el.dataset.fa;
  // self-heal: an icon class missing from the embedded subset paints a blank box
  // (P4 silent failure) — fall back to the unicode glyph instead. FA_GLYPHS is
  // regenerated by the subset build (guidance/adding-an-artifact.md icon workflow).
  const known = fa && FA_GLYPHS.has(fa.split(' ').pop());
  if (FA_OK && known) el.innerHTML = `<i class="${fa}"></i>`;
  else el.textContent = el.dataset.fb ?? '';
}
// `spec` is either a unicode string (fallback only) or {fa, fb}
function setIcon(el, spec) {
  if (spec && typeof spec === 'object') { el.dataset.fa = spec.fa || ''; el.dataset.fb = spec.fb ?? ''; }
  else { el.dataset.fa = ''; el.dataset.fb = spec ?? ''; }
  paintIcon(el);
}
function refreshIcons() { document.querySelectorAll('[data-fb]').forEach(paintIcon); }

// build a unified cmd-item element
function mkCmdItem(icon, label, desc, onClick, active = false) {
  const div = document.createElement('div');
  div.className = 'cmd-item' + (active ? ' hi' : '');
  const ic = document.createElement('div');
  ic.className = 'cmd-icon' + (active ? ' accent' : '');
  setIcon(ic, icon);
  const info = document.createElement('div');
  info.className = 'cmd-info';
  // Escape at the sink: label/desc reach some callers unescaped from attacker-controlled
  // sidecar data (stateCmds' sq.name/sq.states, collectPillActions' d.expr/mk.name/… from a
  // malicious _seq/_dice). Every caller passes a plain string (icons use the `icon` param, not
  // HTML), so escaping here is idempotent and the single correct escape point for this sink.
  info.innerHTML = `<span class="cmd-label">${escHtml(label)}</span>${desc ? `<span class="cmd-desc">${escHtml(desc)}</span>` : ''}`;
  div.append(ic, info);
  div.addEventListener('mousedown', e => { e.preventDefault(); onClick(); });
  return div;
}

// ─── zoom / breadcrumb ───────────────────────────────────────────────────────

// Commit any in-progress edit (flush text + refold artifacts via exitEdit's blur
// path). Called centrally at the top of render() so no restructure/navigation can
// strand a node's unfolded {…} shorthand in node.text as raw text — the focus-
// preserving panels/controls (footer backlinks, bullets, collapse carets) suppress
// the blur that normally refolds, and a full render destroys the editing element.
// No-op if nothing is editing, or if the natural blur already fired (not
// [data-editing]). exitEdit for normal nodes does not call render(), so calling
// this from render() is not re-entrant.
function commitActiveEdit() {
  if (activeContentId == null) return;
  document.querySelector(`.node-content[data-id="${activeContentId}"][data-editing]`)?.blur();
}
// #1613: the storage key of "Remove unused points on zoom out" (File menu, Settings): whether the point
// render() mints for an empty zoom is removed on the way out. On by default. An app preference, so it
// lives in localStorage beside TOOLBAR_PREF_KEY and never reaches the file. Read once here, before the
// first render can need it; a blocked or malformed read leaves the default.
const ZOOM_CLEANUP_KEY = 'pl-zoom-cleanup';
// Pure: the stored string to the setting. Only an explicit 'off' turns it off, so a missing key, a
// private window or a value some later version wrote all land on the default.
function zoomCleanupFromStored(raw) { return raw !== 'off'; }
let zoomCleanup = true;
try { zoomCleanup = zoomCleanupFromStored(localStorage.getItem(ZOOM_CLEANUP_KEY)); } catch (_) { /* private mode: keep the default */ }
// #1613: which point leaving viewport `vp` removes, or null. Pure; `cleanup` is the reader's setting.
// Only render's own mark (never a point the reader made with Enter), and only the lone child.
// Emptiness is re-checked HERE rather than trusted from the mark, so a provisional point the reader
// typed into is a real point and stays; one they typed into and cleared again is empty and goes.
// Re-checked through isEmptyPoint, not a list kept here, so no content kind is missed (#1580).
// Asked with ignoreStamps, the rule the three fill doors use (#1596): typing and clearing leaves
// created/edited stamps behind, which show nothing (#1613). A note, a property, a child, a pill
// or a base is still content, so the point stays.
function provisionalToDrop(vp, cleanup) {
  if (!cleanup || !vp || !Array.isArray(vp.children) || vp.children.length !== 1) return null;
  const only = vp.children[0];
  if (!only || !only._provisional) return null;
  if (!isEmptyPoint(only, { ignoreStamps: true })) return null;
  return only;
}
// #1573: drop the point render() minted for an empty viewport, once that viewport is left, when
// provisionalToDrop says it goes.
function dropProvisionalChild(vpId) {
  const vp = vpId ? nodeById(vpId) : null;
  const only = provisionalToDrop(vp, zoomCleanup);
  if (!only) return;
  vp.children.length = 0;
  nodeMap.delete(only.id); parentMap.delete(only.id);
  markDirty();
}

// Where the first visible character of a point's text sits on screen, or null.
function firstCharRect(el) {
  if (!el) return null;
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), r = document.createRange();
  while (walk.nextNode()) {
    const at = walk.currentNode.data.search(/\S/);
    if (at < 0) continue;
    r.setStart(walk.currentNode, at); r.setEnd(walk.currentNode, at + 1);
    const b = r.getBoundingClientRect();
    if (b.height) return b.bottom > 0 && b.top < innerHeight ? b : null;
  }
  return null;
}
// The offset and scale that lay a title (its box, its first character) over the line it came from.
function glideFrom(from, to, box) {
  if (!from || !to || !box || !(from.height > 0) || !(to.height > 0)) return null;
  const s = Math.min(1, from.height / to.height);
  return { s, x: from.left - box.left - s * (to.left - box.left), y: from.top - box.top - s * (to.top - box.top) };
}
// The opened point's line becomes the title. No line on screen (a link, a search hit), no motion.
function glideTitle(from) {
  const te = document.querySelector('.zoom-title:not(.zoom-title-base)');
  if (!from || !te || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  fitZoomTitle(te);   // its final size, before measuring
  const g = glideFrom(from, firstCharRect(te), te.getBoundingClientRect());
  if (!g) return;
  te.style.setProperty('--glide', `translate(${g.x}px,${g.y}px) scale(${g.s})`);
  te.classList.add('zoom-glide');
  te.addEventListener('animationend', e => { if (e.target === te) te.classList.remove('zoom-glide'); });
}
function zoomInto(id, toWrite = false) {   // toWrite: a journal day, opened to add to it
  const from = firstCharRect(document.querySelector(`#outline .node-content[data-id="${CSS.escape(id)}"]`));
  zoomRoot.to(id); render();   // render() commits any active edit
  // Land focus IN the zoomed view (#816, UXP-210): the first child is where a keyboard user zooms to work.
  // Not by tap: that raises the keyboard over a page opened to be read. Esc works anyway.
  const vp = nodeById(id);
  if (!toWrite && IS_TOUCH && document.body.classList.contains('pointer-nav')) document.activeElement?.blur();
  else if (vp?.children?.length) focusNode(vp.children[0].id);
  else document.querySelector('.zoom-title')?.focus();
  // #953: that focus is the app's choice, so the strip it raises for the child starts down.
  hideBlPanel();
  glideTitle(from);
}
function zoomTo(id)   { zoomRoot.to(id); render(); }

// Fit the zoomed point's title inside its max height (--zoom-title-max). Shrink the font
// from the CSS start size (--zoom-title-size, 30px desktop / 22px mobile) down to the
// body-text floor; if it still overflows at the floor, the CSS max-height + overflow-y
// let it scroll. Runs on zoom, on title edit, and on resize (width changes the wrap).
const ZOOM_TITLE_MIN = 17;   // px floor = body text size; never smaller
function fitZoomTitle(el) {
  if (!el || !el.isConnected || el.classList.contains('zoom-title-base')) return;
  // Start from the size the CSS wants (reads the custom property, so the mobile 22px and
  // desktop 30px both work), then step down until it fits or hits the floor.
  const start = parseFloat(getComputedStyle(el).getPropertyValue('--zoom-title-size')) || 30;
  el.style.fontSize = start + 'px';
  // If it already fits at the start size, done.
  if (el.scrollHeight <= el.clientHeight) return;
  let size = start;
  while (size > ZOOM_TITLE_MIN && el.scrollHeight > el.clientHeight) {
    size = Math.max(ZOOM_TITLE_MIN, size - 1);
    el.style.fontSize = size + 'px';
  }
  // At the floor it may still overflow — CSS overflow-y:auto scrolls it within the cap.
}

// Follow a node link to (did, tid): zoom same-doc, switch+zoom cross-doc. The single
// home for both behaviors AND the P4 broken-link feedback — activating a link whose
// target is missing must SAY so (flashHint also reaches AT via #a11y-live), never
// fall through silently. Used by every link-follow path: the title + outline
// mousedown handlers (via followNodeLink, which reads the span's dataset), the
// Enter/Space keyboard path (via mousedown dispatch), and the follow-link-under-caret
// shortcut (which parses did/tid from the token text).
function followLinkTarget(did, tid) {
  if (did && did !== (root.docId || '')) {                    // cross-doc → switch doc, then zoom (CF-2)
    const name = workspaceIndex?.nameByDocId?.get(did);
    if (!name) { flashHint("That document isn't in this folder anymore."); return; }
    switchWorkspaceDoc(name).then(ok => {
      if (!ok) return;                                         // switch failed (already flashed its own error)
      if (nodeById(tid)) zoomInto(tid);
      else flashHint("That link's point no longer exists in the document.");
    });
  } else if (tid && nodeById(tid)) zoomInto(tid);             // same-doc, target present
  else flashHint("That link's target point no longer exists.");
}
function followNodeLink(lnk) { followLinkTarget(lnk.dataset.doc, lnk.dataset.target); }

// Copy a ready-to-paste link token for a node onto the clipboard. Always uses the
// empty-label form ([[#id|]]) — the empty label renders the target's live title,
// so nothing is lost, and we avoid dumping the node body into the label slot.
// Pasting/typing such a token into any node creates the link — no picker needed.
function copyNodeLink(id) {
  const node = nodeById(id);
  if (!node) return;
  // In a workspace, emit the portable cross-doc form so a paste into another doc links
  // across; in its home doc it resolves same-doc via the renderCrossLinkPill delegation (CF-2).
  const token = (workspaceDir && root.docId) ? `[[${root.docId}#${id}]]` : `[[#${id}]]`;   // #805: title reference, not a transclusion
  copyTextToClipboard(token, 'Link copied', clipboardFailMessage('link'));   // #1585: "Link copied" only when it was
}
// Minimal transient confirmation toast (no persistent chrome). Self-styled so it
// needs no CSS rule; respects the theme via custom properties.
//
// Pure: the one-element toast channel's priority rule (#391). An error OWNS the element until its
// dwell ends (now+4000), so a hint landing mid-dwell cannot silently replace it (P4-1); a new error
// always may. Clock passed in so the rule is pin-testable.
function toastGate(kind, now, holdUntil) {
  if (kind === 'error') return { paint: true, holdUntil: now + 4000 };
  return { paint: now >= holdUntil, holdUntil };
}
let _hintTimer = null;
let _errorHoldUntil = 0;  // epoch ms until which the shared toast element belongs to an error
let _pendingHint = null;  // the LAST hint deferred during an error dwell; replays after it
// UXP-116: the toast sits above any open bottom-docked panel, bottom-center rather than at the top,
// so it is always looked for in one place (P1). flashBottom returns the CSS length for `bottom`.
// How many pixels at the bottom of the viewport are already spoken for: the docked panels plus
// whichever touch bar is up. 0 on desktop with nothing open, so a caller that subtracts it is
// unchanged there. Extracted from flashBottom so the bullet popup can ask the SAME question — the
// two must not drift, since they are solving one collision at two surfaces.
// On touch mid-edit the edit bar is up (the quick bar is not), so quickBarHeight() is 0: both bars
// are in the sum, or a toast sits UNDER the edit bar (#659).
function bottomStackHeight() {
  const on = id => { const el = document.getElementById(id); return el?.classList.contains('on') ? el.offsetHeight : 0; };
  const docked = on('fn-panel') + on('bl-panel') + on('var-panel') + panelFloorPx(keyboardInset(), quickBarHeight()) + on('edit-bar');   // 0 when none open (#566: the bar is part of the stack)
  const sel = document.getElementById('node-sel-bar');   // floats above the dock, so it counts from its own top
  return sel?.classList.contains('on') ? Math.max(docked, innerHeight - sel.getBoundingClientRect().top) : docked;
}
// The y a popup must not cross: the viewport bottom, less the 8px margin, less whatever the docked
// panels, touch bars and on-screen keyboard already own. Every popup asks this ONE question (UXP-236).
function usableBottom() { return window.innerHeight - 8 - bottomStackHeight(); }
// How much of the layout viewport's bottom the on-screen keyboard covers. innerHeight does not shrink for it.
function keyboardInset() {
  const vv = window.visualViewport;
  return vv ? Math.max(0, window.innerHeight - vv.height - vv.offsetTop) : 0;
}
// Pure: where a w by h popup goes for an anchor box, inside a usable area. Under the anchor when it
// fits; else on the roomier side, cut to that room so it scrolls (#415). Never over the anchor.
function popupPlace(anchor, w, h, area, gap) {
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const top = clamp(anchor.top, area.top, area.bottom), bottom = clamp(anchor.bottom, area.top, area.bottom);
  const above = top - gap - area.top, below = area.bottom - bottom - gap;
  const up = h > below && above > below, room = Math.max(0, up ? above : below), fit = Math.min(h, room);
  return { left: clamp(anchor.left, area.left, Math.max(area.left, area.right - w)), top: up ? top - gap - fit : bottom + gap, cap: h > room ? room : null };
}
// Puts an already open popup under (or over) its anchor. The menus that open sideways or park at the
// bottom place themselves; everything that drops from a caret, a cell or a button comes through here.
function placePopup(el, anchor, gap = 4) {
  el.style.left = anchor.left + 'px'; el.style.top = (anchor.bottom + gap) + 'px';
  requestAnimationFrame(() => settlePopup(el, anchor, gap));
}
function settlePopup(el, anchor, gap) {
  el.style.left = '0px'; el.style.maxHeight = '';   // measure its natural size, not one the edge squeezed
  const p = popupPlace(anchor, el.offsetWidth, el.offsetHeight,
    { left: 8, right: window.innerWidth - 8, top: 8 + (window.visualViewport?.offsetTop || 0), bottom: usableBottom() }, gap);
  el.style.left = p.left + 'px'; el.style.top = p.top + 'px'; el.style.maxHeight = p.cap == null ? '' : p.cap + 'px';
}
function flashBottom() {
  const stack = bottomStackHeight();
  const safe = 'env(safe-area-inset-bottom)';
  return stack ? `calc(${stack + 20}px + ${safe})` : `calc(20px + ${safe})`;
}
// Pure: how far a message must rise to clear the line being typed on, stopping at the ceiling. 0 when clear.
function toastLift(toast, line, ceiling) {
  if (!line || toast.top >= line.bottom || toast.bottom <= line.top) return 0;
  return Math.max(0, Math.min(toast.bottom + 8 - line.top, toast.top - ceiling));
}
// Seats the message above the bottom bars and off the caret's line. Runs again while it shows, because
// the caret, the keyboard and the edit bar all move under it.
function placeToast() {
  const el = document.getElementById('flash-hint'), at = document.activeElement;
  if (!el) return;
  el.style.bottom = flashBottom(); el.style.marginBottom = '0px';
  const ceiling = Math.max(window.visualViewport?.offsetTop || 0, document.getElementById('toolbar').getBoundingClientRect().bottom);
  el.style.marginBottom = toastLift(el.getBoundingClientRect(), at?.isContentEditable ? caretRectIn(at) : null, ceiling) + 'px';
}
function reseatToast() { if (document.getElementById('flash-hint')?.style.opacity === '1') placeToast(); }
document.addEventListener('selectionchange', reseatToast);
for (const type of ['resize', 'scroll']) window.visualViewport?.addEventListener(type, reseatToast);
var _pendingTip = '';   // var: a boot-time hint can run before this line
function replayTip() { const t = _pendingTip; _pendingTip = ''; if (t) flashHint(t); }
function flashHint(msg, _replay) {
  const tip = String(msg).startsWith('Tip: ');
  if (tip && document.querySelector('#io-back.on,#graph-back.on,#timeline-back.on')) { _pendingTip = msg; return; }   // advice waits for the dialog to close
  if (!toastGate('hint', Date.now(), _errorHoldUntil).paint) {
    // An error owns the element (#391): don't repaint it mid-dwell. The hint reaches
    // assistive tech now; the LAST deferred hint replays visually after the dwell.
    _pendingHint = msg;
    announce(msg);
    return;
  }
  let el = document.getElementById('flash-hint');
  if (!el) {
    el = document.createElement('div');
    el.id = 'flash-hint';
    document.body.appendChild(el);
  }
  // Re-apply neutral styling every call so a prior flashError (which reddened the shared
  // element) doesn't leave later hints red.
  el.style.cssText = `position:fixed;bottom:${flashBottom()};left:50%;transform:translateX(-50%);z-index:${tip ? 789 : 800};`
    // #654: without width:max-content a centered fixed toast sized to ~50vw and wrapped a long hint
    // into a skinny column; size to content, clamped to the viewport so it never runs off-screen.
    + 'width:max-content;max-width:calc(100vw - 32px);'
    + 'background:var(--fg);color:var(--bg);font-size:var(--fs-md);padding:7px 14px;border-radius:var(--r-md);'
    + 'box-shadow:var(--sh-1);opacity:0;transition:opacity .15s;pointer-events:none';
  el.textContent = msg;
  placeToast();
  if (!_replay) announce(msg); // every toast also reaches assistive tech via the #a11y-live region (a replayed hint was already announced when it was deferred)
  requestAnimationFrame(() => { el.style.opacity = '1'; });
  clearTimeout(_hintTimer);
  // #655: a flat 1400ms fades an instructional hint before it can be read. Scale the dwell with the
  // message length (a floor of 1400ms for a short confirmation, ~3.4s for an 80-char hint), capped.
  _hintTimer = setTimeout(() => { el.style.opacity = '0'; }, hintDwell(msg));
}
// #655: how long a hint stays up, by message length. Floor 1400ms (a short "Saved" confirmation),
// ~35ms/char above ~23 chars, capped at 6s so a very long hint doesn't linger indefinitely. Pure.
function hintDwell(msg) {
  return Math.min(6000, Math.max(1400, 600 + String(msg || '').length * 35));
}

// Error toast: same #flash-hint element as flashHint, but red-tinted and longer-lived so a
// failure (couldn't open a doc, invalid file, save failed) is actually noticed. Restores neutral styling next time
// flashHint fires (both write the same element's cssText).
function flashError(msg) {
  let el = document.getElementById('flash-hint');
  if (!el) { flashHint(''); el = document.getElementById('flash-hint'); }
  el.style.cssText = `position:fixed;bottom:${flashBottom()};left:50%;transform:translateX(-50%);z-index:800;`
    + 'background:var(--bad);color:var(--bad-fg);font-size:var(--fs-md);padding:7px 14px;border-radius:var(--r-md);'
    + 'box-shadow:var(--sh-1);opacity:0;transition:opacity .15s;pointer-events:none;width:max-content;max-width:calc(100vw - 32px)';   // #654: size to content, not ~50vw
  el.textContent = msg;
  placeToast();
  announce(msg);
  requestAnimationFrame(() => { el.style.opacity = '1'; });
  _errorHoldUntil = toastGate('error', Date.now(), 0).holdUntil; // the dwell length lives in toastGate only
  clearTimeout(_hintTimer);
  _hintTimer = setTimeout(() => {
    el.style.opacity = '0';
    _errorHoldUntil = 0;
    // replay the last hint the error displaced (#391) — announced already, so paint-only
    if (_pendingHint) { const m = _pendingHint; _pendingHint = null; flashHint(m, true); }
  }, _errorHoldUntil - Date.now());
}

// One-time touch onboarding (D4): on touch there's no hover, so the bullet's press-hold
// menu and drag-to-nest gestures are invisible. Teach them once with a longer-lived toast
// the first time the app runs on a touch device. Persisted so it never nags again; a
// failed localStorage read just skips it (never blocks boot).
const TOUCH_HINT_KEY = 'pointliner_touchhint';
// #1880: due only on touch, only once, and only with no dialog over the outline. Under the first-run
// Welcome chooser the tip used to paint, time out before a pick, and still burn its key. Pure.
function touchHintDue(isTouch, seen, dialogOpen) { return !!isTouch && !seen && !dialogOpen; }
function maybeShowTouchHint() {
  let seen;
  try { seen = localStorage.getItem(TOUCH_HINT_KEY); } catch (_) { return; }
  if (!touchHintDue(IS_TOUCH, seen, dialogSession.isOpen())) return;   // closeIo retries it
  try { localStorage.setItem(TOUCH_HINT_KEY, '1'); } catch (_) {}
  // Route through flashHint, never hand-write the shared element (#660): flashHint consults
  // toastGate (an active error toast keeps its dwell), resets neutral styling, and scales the dwell with the message length (hintDwell caps at 6s, ample for
  // this instructional tip).
  flashHint('Tip: swipe a point right to indent, left to outdent. Press and hold a bullet for its menu, or drag it to move the point.');
}
// Confirmation-toast helpers (P4-3, UXP-12): every structural/destructive action
// announces what it touched via flashHint — counts include descendants, since a
// subtree op moves/destroys them too. Destructive toasts teach the undo route.
function ptsLabel(n) { return n === 1 ? '1 point' : `${n} points`; }
function countPoints(node) { let c = 1; for (const ch of node.children || []) c += countPoints(ch); return c; }

// #1536: BORROWED FOCUS IS RETURNED (P3). A textarea has to be focused to be selected, and removing
// the focused element drops focus to <body> -- which in a contenteditable outliner means the caret is
// gone, arrows do nothing and the next keystroke lands nowhere. This runs on exactly the paths where
// the clipboard API said no (an insecure context, a document that has lost focus, a denied
// permission), so the person least likely to have a working clipboard also lost their place. Measured
// in a real browser: with the write resolving, focus is back in the point 50ms after Copy link; with
// it rejecting, focus is on <body> and stays there. Restored on the failure path too, because that is
// the path this whole function IS.
//
// #1585: AND IT SAYS WHETHER IT WORKED. `execCommand('copy')` reports a refusal by RETURNING false
// (unsupported, disabled, no user activation) far more often than by throwing, so it returns the command's own answer (false on a throw) and announces
// nothing: the door reports, from this answer, through writeClipboard.
function fallbackCopy(text) {
  const prev = document.activeElement;
  // The caret is recorded as the app's own LOGICAL offset, not a DOM Range: borrowing focus blurs the
  // point, which refolds it and replaces the text node a Range would be anchored to (measured:
  // `isConnected` is false by the time the textarea is gone, and `addRange` then throws "the given
  // range isn't in document"). An offset survives the refold, which is why #814 uses one too.
  const isPoint = !!prev && prev.classList?.contains('node-content');
  let caret = isPoint ? getCaretOffset(prev) : null;
  const giveItBack = () => {
    if (!prev || prev === document.body || typeof prev.focus !== 'function' || !prev.isConnected) return;
    if (isPoint) caret = reopenedOffset(nodeById(prev.dataset.id), caret);   // the borrowed focus committed the point
    prev.focus();
    // and the caret WHERE it was: refocusing a contenteditable alone collapses to its start,
    // which moves the insertion point a copy was never supposed to touch.
    if (caret != null) { try { setCaretByOffset(prev, caret); } catch (_) {} }
  };
  let ok = false, ta = null;
  try {
    ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    ok = document.execCommand('copy') === true;
  } catch (_) { ok = false; }
  if (ta && ta.parentNode) ta.parentNode.removeChild(ta);   // removed even after a throw
  giveItBack();
  return ok;
}

// #1585: THE clipboard write, as a pure decision over injected parts so it runs in Node. Resolves
// true only when the text really reached the clipboard: the async API resolved, or it was missing or
// refused and the execCommand fallback answered exactly `true`. Every other outcome is false. It
// never rejects, so a door's `.then` is the whole story. With no API the fallback runs
// SYNCHRONOUSLY, still inside the user's gesture, which execCommand needs; a synchronous throw from
// the API falls back exactly like a rejection.
function clipboardWriteVia(text, api, execCopy) {
  const fallback = () => { try { return execCopy(text) === true; } catch (_) { return false; } };
  if (!api || typeof api.writeText !== 'function') return Promise.resolve(fallback());
  let pending;
  try { pending = api.writeText(text); } catch (_) { return Promise.resolve(fallback()); }
  return Promise.resolve(pending).then(() => true, () => fallback());
}
// The only place the app touches the system clipboard (a census in tests/test.mjs holds that).
function writeClipboard(text) { return clipboardWriteVia(String(text), navigator.clipboard, fallbackCopy); }

// #1585: what a refused clipboard write says, one sentence per door (#1500: one failure, one
// sentence), each naming a way forward that was driven before it was written down. `n` and `mod`
// are for the two point doors, whose points are still held for an in-app paste. Pure.
function clipboardFailMessage(door, n, mod) {
  const blocked = 'The browser blocked the clipboard';
  const them = n === 1 ? 'it' : 'them';
  switch (door) {
    case 'link':     return `${blocked}, so the link was not copied. To link to this point, type [[ in another point and pick it.`;
    case 'page':     return `${blocked}, so the page link was not copied. Copy it from the address bar instead.`;
    case 'footnote': return `${blocked}, so the footnote link was not copied. To cite it again, choose Cite footnote from the @ menu.`;
    case 'table':    return `${blocked}, so the table was not copied. To save it instead, select its point and choose Export .md.`;
    case 'cells':    return `${blocked}, so the cells were not copied. Click into a cell to select and copy its text by hand.`;
    case 'copy':     return `Copied ${ptsLabel(n)} for pasting inside Pointliner only. ${blocked}, so press Esc first, then paste ${them} here with ${mod}+V.`;
    case 'cut':      return `Cut ${ptsLabel(n)} for pasting inside Pointliner only. ${blocked}, so paste ${them} here with ${mod}+V, or press ${mod}+Z to undo.`;
  }
  return `${blocked}, so nothing was copied. Try again.`;
}
function zoomOut() {
  if (!zoomRoot.id) return;
  const path = pathTo(zoomRoot.id);
  zoomRoot.to((!path || path.length <= 2) ? null : (path[path.length-2].id === root.id ? null : path[path.length-2].id));
  render();
}

function renderBreadcrumb() {
  const bar = document.getElementById('breadcrumb-row');
  if (!zoomRoot.id) { bar.classList.remove('visible', 'inline'); bar.innerHTML = ''; return; }
  const path = pathTo(zoomRoot.id) || [];
  bar.innerHTML = ''; bar.classList.add('visible');
  const step = (label, fn) => {
    const s = document.createElement('span'); s.className = 'crumb-step';
    s.append(mkCrumb(label, fn), mkSep()); bar.appendChild(s); return s;
  };
  step('Home', () => zoomTo(null));
  const more = step('…', () => showFoldedCrumbs(bar));
  more.id = 'crumb-more'; more.hidden = true;
  more.firstChild.setAttribute('role', 'button'); more.firstChild.setAttribute('aria-haspopup', 'menu');
  path.slice(1,-1).forEach(a => step(crumbLabel(a), () => zoomTo(a.id)));
  const ce = mkCrumb(crumbLabel(path[path.length-1]), null); ce.classList.add('current'); bar.appendChild(ce);
  requestAnimationFrame(fitBreadcrumb);
}
// One line, between the save status and the search field. A long path folds into "…", oldest step
// first, then Home; last, the current title is cut. Only a window with no gap gives it a row.
function fitBreadcrumb() {
  const bar = document.getElementById('breadcrumb-row'), search = document.getElementById('search-wrap');
  if (!bar.classList.contains('visible') || search.matches(':focus-within')) return;   // the focused field is wider; refits when it narrows
  const seat = document.getElementById('save-status'), more = document.getElementById('crumb-more');
  const cur = bar.lastElementChild, steps = [...bar.querySelectorAll('.crumb-step:not(#crumb-more)')];
  const over = () => {
    const edge = !bar.classList.contains('inline') ? bar.getBoundingClientRect().right - parseFloat(getComputedStyle(bar).paddingRight)
      : getComputedStyle(search).position === 'absolute' ? search.getBoundingClientRect().left - 16 : bar.getBoundingClientRect().right;
    return Math.ceil(cur.getBoundingClientRect().right - edge - .5);
  };
  const fold = () => {
    cur.style.maxWidth = ''; more.hidden = true;
    steps.forEach(s => { s.hidden = false; });
    for (const s of [...steps.slice(1), steps[0]]) { if (over() <= 0) break; s.hidden = true; more.hidden = false; }
    const say = steps.filter(s => s.hidden).map(s => s.firstChild.textContent).join(' › ');
    more.firstChild.title = say; more.firstChild.setAttribute('aria-label', 'Hidden steps: ' + say);
    if (over() <= 0) return true;
    const w = cur.offsetWidth - over();
    cur.style.maxWidth = Math.max(w, 0) + 'px';
    return w >= 56;
  };
  if (seat.nextElementSibling !== bar) seat.after(bar);
  bar.classList.add('inline');
  if (fold()) return;
  bar.classList.remove('inline');
  document.getElementById('doc-tabs').after(bar);
  fold();
}
function showFoldedCrumbs(bar) {
  mtGuardPanelDismiss();   // opened by a click: its own tail must not dismiss it
  const panel = document.getElementById('mt-colpanel');
  panel.innerHTML = '';
  const { addItem } = mtMenuBuilder(panel);
  bar.querySelectorAll('.crumb-step[hidden]').forEach(s => addItem(s.firstChild.textContent, { onApply: () => s.firstChild.click() }));
  mtOpenMenu(panel, bar.querySelector('#crumb-more .crumb'));
}
// A base has no prose title (its text is the table markdown), so show a clean label
// rather than a row of pipes in the breadcrumb.
function crumbLabel(n) { return n && n.type === 'base' ? '▦ Base' : ((n && displayTitle(n)) || '(untitled)'); }
function mkCrumb(t, fn) {
  const s = document.createElement('span');
  s.className = 'crumb';
  s.textContent = t;
  s.title = t;
  s.setAttribute('aria-label', t);
  if (fn) {
    s.setAttribute('role', 'link');
    s.setAttribute('tabindex', '0');
    s.addEventListener('click', fn);
    s.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn(); } });
  }
  return s;
}
function mkSep() { const s=document.createElement('span'); s.className='crumb-sep'; s.textContent='›'; return s; }
