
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
