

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
