// ─── #1240 guided authoring: "Add another like this" — the pure shape core ────
// Reading a starter is easy; authoring one means typing the brace language.
// The fix (guidance/guided-authoring-proposal.md) infers a list row's TEMPLATE from its siblings so the
// Builder can offer a values-only form (fill values, we write the braces). This half is DOM-free +
// Node-tested — the shape inference and the row builder — the risky, testable heart of the feature.
//
// Tags live as literal `#tag` in node.text; props live in node.props as {key, val} (a `{date due:}`
// lands as a prop whose val is an ISO date, a number as a numeric string). These mirrors of the app's
// own tag/state rules keep the core self-contained (a leading ALL-CAPS #WORD is the status marker, never
// a content tag — same shape as LEAD_WORD_RE; the optional `states` set makes it exact when a caller has one).
// Intentionally MORE lenient than collectTags' TAG_RE (which needs a letter, so it skips a bare `#2026`):
// a row must re-apply whatever makes it behave like its siblings, and search/sum match `#2026` by text
// even though the render index skips it (that is how the reading-log this-year total works). The `[`
// exclusion keeps `[#A]` priority markers and `[[#id]]` links out of the tag set.
const ROW_TAG_RE = /(?<![a-zA-Z0-9\[])#([\w-]+(?:\/[\w-]+)*)/g;
const ROW_LEAD_STATE_RE = /^\s*#([A-Z][A-Z0-9_-]*)(?=[\s\[]|$)/;                   // mirror LEAD_WORD_RE
const ROW_CHECKBOX_RE = /^\s*(?:[-*+] )?\[[ xX/\-]\]/;                             // - [ ] / [x] / [/] / [-]
const ROW_ISODATE_RE = /^\d{4}-\d{2}-\d{2}$/;
function rowLeadState(text, states) {
  const m = ROW_LEAD_STATE_RE.exec(String(text || ''));
  if (!m) return null;
  return (!states || states.has(m[1])) ? m[1] : null;   // a leading #WORD counts as state iff states is absent or lists it
}
function rowContentTags(text, states) {
  const lead = rowLeadState(text, states);
  const out = []; let m; ROW_TAG_RE.lastIndex = 0;
  while ((m = ROW_TAG_RE.exec(String(text || '')))) if (m[1] !== lead) out.push(m[1]);
  return out;
}
function rowIsTodo(text, states) {
  return ROW_CHECKBOX_RE.test(String(text || '')) || rowLeadState(text, states) != null;
}
function inferPropType(vals) {
  const v = (vals || []).map(x => String(x == null ? '' : x).trim()).filter(x => x !== '');
  if (!v.length) return 'text';
  if (v.every(x => ROW_ISODATE_RE.test(x))) return 'date';
  if (v.every(x => readNumber(x) !== null || propExprValue(x) !== null)) return 'number';   // #1317: a formula column ("60*3.50") is numeric; #1666: so is an h:mm one
  return 'text';
}
// Keys that are never a USER COLUMN, so they can neither become one nor make a row look like data.
// `created`/`edited` are the app's own bookkeeping, stamped on every point, so they would pass the
// "on every row" test and become columns a + Add form asks a user to fill in. (#1281)
// `check` likewise holds an ASSERTION about the section ("am I still inside the quote?"), not a value
// of a row; left in, its health-badge row survives the commentary filter and then fails the every-row
// test for the real columns, leaving the section doorless. (#1428)
const SHAPE_SKIP_KEYS = new Set([CREATED_KEY, EDITED_KEY, 'check']);
function dataPropKeys(n) {
  return ((n && n.props) || []).filter(p => p && p.key
    && !SHAPE_SKIP_KEYS.has((p.key || '').trim().toLowerCase())).map(p => p.key);
}
// inferRowShape(siblings, states?) → { sharedTags:[...], props:[{key,type}], todo } | null. A tag/prop is
// part of the shape only when it is on EVERY row (the reliable template; a one-off is not the shape). Type
// is guessed from the values across rows. Returns null with under 2 rows or when nothing is shared.
function inferRowShape(siblings, states) {
  // A PLACEHOLDER row is not a data row. Pressing Enter after the last item leaves an empty
  // point, and because a key only counts as a column when EVERY row carries it (below), that one
  // blank row would take the whole shape to null and every door with it. A row with no text and no
  // properties carries no information either way, so dropping it cannot change a shape that was real. (#1281)
  //
  // Neither is a COMMENTARY row. Every starter we ship writes a section with the total or the note on
  // top and the list beneath:
  //     ## Habits
  //       One small win, picked for me: {grammar …}   ← no tags, no data props, no checkbox
  //       Stretch for five minutes #habit
  //       Read ten pages #habit
  // The rule is a KIND test, not a tolerance (#1428). A row carrying no tags, no data props and no checkbox says nothing about the
  // shape in either direction, so dropping it cannot invent a shape that was not already there.
  const rows = (siblings || []).filter(n => n && typeof n.text === 'string'
    && (rowContentTags(n.text, states).length || dataPropKeys(n).length || rowIsTodo(n.text, states)));
  if (rows.length < 2) return null;
  const tagSets = rows.map(n => new Set(rowContentTags(n.text, states)));
  const sharedTags = [...tagSets[0]].filter(t => tagSets.every(s => s.has(t)));
  const vals = new Map();   // prop key → the value seen on each row (one entry per row that carries it)
  for (const n of rows) {
    const here = new Map();
    for (const k of dataPropKeys(n)) if (!here.has(k)) {
      const raw = String((n.props.find(p => p && p.key === k) || {}).val ?? '');
      const ev = propExprValue(raw, rowPropVars(n));   // #1656: a row formula (gal * ppg) types as its number
      here.set(k, ev !== null ? String(ev) : raw);
    }
    for (const [k, v] of here) { if (!vals.has(k)) vals.set(k, []); vals.get(k).push(v); }
  }
  const props = [];
  for (const [key, vs] of vals) {
    const type = inferPropType(vs);
    if (vs.length === rows.length) props.push({ key, type });
    // A ticket's parts and labour lines each carry their own number, so neither is on EVERY
    // row. A number on 2+ rows is a column (the same 2+ this function
    // already asks of rows; sum() skips a row without it); a text key stays every-row, so a stray note
    // never becomes a field. (#1658)
    else if (type === 'number' && vs.length >= 2) props.push({ key, type, sparse: true });
  }
  const todo = rows.every(n => rowIsTodo(n.text, states));
  if (!sharedTags.length && !props.length && !todo) return null;
  return { sharedTags, props, todo };
}
// #1797: the spreadsheet user's first list, "Rent 1200 / Food 300 / Bus pass 60". Each line ends in a
// plain number, a column the engine cannot read until it is a property, so inferRowShape sees nothing.
// Every non-blank row (2+) must be a label then a number readNumber accepts, with no property or pill
// yet: a half-converted list belongs to the shape doors. Pure; [{ node, label, num }] or null.
function bareNumberRows(siblings, owner = null) {
  if (owner && !bareTotalKey(owner, '')) return null;
  const rows = (siblings || []).filter(n => n && String(n.text || '').trim());
  if (rows.length < 2 || siblings.some(n => n && (dataPropKeys(n).length || n.math?.length))) return null;
  const out = [];
  for (const n of rows) {
    const m = /^(.*\S)\s+(\S+)$/.exec(n.text.trim());
    if (!m || /\[\[|[{}]/.test(n.text) || readNumber(m[2]) === null) return null;
    out.push({ node: n, label: m[1].replace(/\s*:$/, ''), num: m[2] });
  }
  return out;
}
// No aggregate: offer a new total. One direct column: repair it. Ambiguous or stale: never guess.
function bareColumnKey(key) {
  return /^[A-Za-z_]\w*$/.test(key || '') && !SHAPE_SKIP_KEYS.has(key.toLowerCase())
    && !/^(?:due|start|aliases|repeat)$/i.test(key);
}
function bareTotalKey(node, fallback = 'amount') {
  const math = node?.math || [], text = node?.text || '';
  const tokens = [...text.matchAll(/\[\[math:([a-z0-9]+)\]\]/gi)];
  if (tokens.length !== math.length || /\{\s*=/.test(text)) return null;
  const live = new Set(tokens.map(t => t[1]));
  let key;
  for (const m of math) {
    if (!m || !live.delete(m.key) || typeof m.expr !== 'string') return null;
    if (!/\b(?:sum|avg|min|max|count)\s*\(/i.test(m.expr)) continue;
    const match = /^\s*(sum|avg|min|max)\s*\(\s*([A-Za-z_]\w*)\s*(?:,\s*(children|1)\s*)?\)\s*$/i.exec(m.expr);
    if (!match || !bareColumnKey(match[2])) return null;
    if (match[3] === '1' && /^(min|max)$/i.test(match[1])) return null;
    if (key && key.toLowerCase() !== match[2].toLowerCase()) return null;
    key ||= match[2];
  }
  return key || fallback;
}

function totalBareRows(node, key, beforeWrite) {
  const target = bareTotalKey(node, ''), rows = bareNumberRows(node?.children);
  if (!rows || !bareColumnKey(key) || target === null || (target && key !== target)) return false;
  if (beforeWrite) beforeWrite();
  for (const r of rows) {
    r.node.text = r.label;
    r.node.props = [...(r.node.props || []), { key, val: r.num }];
  }
  if (!target) node.text = node.text.trimEnd() + ' {= sum(' + key + ')}';
  return true;
}
// Which list a point's menu offers to show as a table view: the point's own list (it is the heading),
// else the list it sits in (it is a row), the way /addrow works from either. {list, cols} or null. Pure.
function tableViewListFor(node, parent, states) {
  for (const list of [node, parent]) { const sp = list && listTableSpec(list, states); if (sp) return { list, cols: sp.cols }; }
  return null;
}
// table-view-proposal.md slice 1: the columns a list's "+ Table view" shows (Name, then each property
// column the row shape found, in its order), or null when the door does not apply: no property column
// (a table of titles is the outline itself), or the list already holds its own table view. Pure.
function listTableSpec(list, states) {
  const kids = (list && list.children) || [];
  if (kids.some(k => k && k.qbase && k.qbase.scope === 'siblings')) return null;
  const shape = inferRowShape(kids, states);
  if (!shape || !shape.props.length) return null;
  return { cols: [{ name: 'Name', field: 'title' }, ...shape.props.map(p => ({ name: p.key, field: p.key }))] };
}
// buildRow(shape, values, textValue) → the bullet text a filled form produces, in the authored order the
// starters use: [todo prefix] text [content tags] [props]. Dates emit `{date KEY: v}`, everything else
// `{prop KEY: v}`. Pure string assembly — no DOM, no promotion (the caller inserts this into a point).
function buildRow(shape, values, textValue) {
  const text = String(textValue == null ? '' : textValue).trim();
  if (!shape) return text;
  const vals = values || {};
  let s = (shape.todo ? '- [ ] ' : '') + text;
  for (const t of (shape.sharedTags || [])) s += ' #' + t;
  for (const p of (shape.props || [])) {
    const v = String(vals[p.key] == null ? '' : vals[p.key]).trim();
    if (p.sparse && !v) continue;   // #1658: a labour line leaves the parts column out, as its siblings do
    s += p.type === 'date' ? ` {date ${p.key}: ${v}}` : ` {prop ${p.key}: ${v}}`;
  }
  return s;
}

// #1240 phase 2: the STRUCTURED path. When a list's rows are PAGES (they have their own children — a
// series-bible character with trait/debt/wants, a scene), a flat row can't reproduce them, so "+ Add"
// STAMPS a fresh copy instead. The structure comes from the richest sibling as an implicit template,
// blanked to a scaffold: the title keeps only its tags (drops the specific name), a "label: value" child
// keeps its label and blanks the value, everything else empties. Pure; the clone/insert is the DOM half.
function _descCount(n) { let c = 0; for (const k of (n && n.children) || []) c += 1 + _descCount(k); return c; }
function richestStructuredSibling(children) {
  let best = null, bestN = 0;
  for (const c of (children || [])) {
    if (!c || !c.children || !c.children.length) continue;    // a "page" has children of its own
    if (/^\s*#{1,6}\s/.test(String(c.text || ''))) continue;  // a markdown-heading child is a SECTION, not a list-item page
    const n = _descCount(c);
    if (n > bestN) { bestN = n; best = c; }
  }
  return best;                                                 // null → the list is flat (or sections), use the values form / no door
}
function blankScaffoldText(text, isRoot) {
  const t = String(text == null ? '' : text);
  if (isRoot) return rowContentTags(t).map(x => '#' + x).join(' ');   // keep the tags, drop the specific name
  const m = t.match(/^\s*([^{[:\n]{1,40}:)/);                          // a "label:" prefix (trait:, debt:, who is here:)
  return m ? m[1] + ' ' : '';                                          // keep the label, blank the value; else empty
}
function blankScaffoldNode(node, isRoot) {
  node.text = blankScaffoldText(node.text, isRoot);
  // a blanked scaffold references no pills/props — clear the sidecars the cloned template carried
  for (const k of ['props', 'dice', 'markov', 'math', 'vars', 'grammar', 'est', 'rolltable', 'query', 'footnotes', 'seq']) if (Array.isArray(node[k])) node[k] = [];
  node.checked = false;
  for (const c of (node.children || [])) blankScaffoldNode(c, false);
  return node;
}

// #1240 phase 3: "Add a card" to a {shuffle:}/deck pill. A deck lives in node.grammar as a record
// { mode, items } (mode ∈ shuffle/cycle/once/stopping); adding a card appends to `items`, which round-trips
// to the `{shuffle: a | b | c}` shorthand on edit/export. Pure helpers; the append + form are the DOM half.
const DECK_MODES = ['shuffle', 'cycle', 'once', 'stopping'];
function findDeckRecord(node) {
  return ((node && node.grammar) || []).find(g => g && DECK_MODES.includes(g.mode) && Array.isArray(g.items)) || null;
}
function deckCardText(card, answer) {
  const clean = s => String(s == null ? '' : s).replace(/[|{}]/g, ' ').replace(/\s+/g, ' ').trim();  // | { } would break the deck
  const c = clean(card), a = clean(answer);
  return a ? c + ' (' + a + ')' : c;
}

// #1240 the DOM half (phase 1): a focused "Add another" dialog. Opened for a shaped list (a heading whose
// children share a template), it shows a values-only form — a description field plus one field per shared
// prop — and on submit assembles the row via buildRow and inserts it as a PROMOTED point (so its tags and
// {prop}/{date} pills go live and the totals move). Reuses the io-card modal + the .builder-form field
// styles; it is dialog-class per the verbosity plan (shown on explicit invoke at any tier, adding no
// at-rest chrome). The visible "+ Add" affordance (phase 1b) and a /-verb call straight into this; here it
// is reachable via openAddRowForm(headingId) for the live-drive. No new syntax — buildRow emits existing forms.
function rowNoun(contextNode, shape) {
  // The DISPLAYED text (pills resolved, markers gone), never node.text, or a `{= sum(honey)}` on the
  // heading leaks a raw `[[math:…]]` token into the dialog title, toast and aria-label. (#1658, #1526)
  let t = contextNode ? displayText(contextNode) : '';
  t = t.replace(ROW_TAG_RE, '').replace(/\s*\[[\/%xX \-]\]\s*$/, '').trim();
  if (t) return t;
  const tags = (shape && shape.sharedTags) || [];
  return tags.length ? tags[tags.length - 1] : 'item';
}
function createPromotedRow(parentNode, text, focus = true) {
  if (!parentNode) return null;
  pushUndo();                             // one Ctrl/Cmd+Z takes the new point away
  const n = mkNode(text);                 // canonical fresh point carrying the built shorthand text
  parentNode.children.push(n);            // append to the end of the shaped list
  promoteInlineShorthand(n);              // {prop}/{date} → live props (tags stay as #text); mirrors the load path
  buildIndex(root, null);                 // re-index so searches/rollups see the new point (like stampTemplate)
  markDirty();
  render();
  if (focus) focusNode(n.id);
  return n;
}
// #1240 phase 2 DOM half: stamp a blank scaffold of a structured sibling under its heading. Clones the
// implicit template (deepCloneNodeNewIds — new ids, internal [[#id|]] links remapped), blanks it to a
// fill-in scaffold, appends it, and lands the caret on the new title. Reuses the same insert path as
// createPromotedRow / stampTemplate.
function stampScaffold(headingNode, template) {
  if (!headingNode || !template) return null;
  const clone = deepCloneNodeNewIds(template);   // fresh ids + link remap (the #1233 clone fix)
  blankScaffoldNode(clone, true);
  headingNode.children.push(clone);
  promoteInlineShorthand(clone);                 // blanked text carries no pills; kept for parity/safety
  buildIndex(root, null);
  markDirty();
  render();
  focusNode(clone.id);
  return clone;
}
// Built on openInsertDialog (the shared dialog shell, UXP-247) so it inherits the draft-save, focus,
// escape/backdrop and button-order discipline every dialog shares — never a hand-rolled shell.
// ── #1438 / UXP-329: the keyboard route to "add a row like these" ────────────────────────────
// DOM-free. The "+ Add" door is mouse-only (every affordance is tabindex="-1" with no keydown
// path), so the keyboard route is a `/` command, as the guided-authoring proposal specified.
//
// From the caret, which list does "add another" mean? Two positions, one answer each:
//   - the caret is ON the container (a heading or bullet whose children are the list) -> that node
//   - the caret is on a ROW inside the list                                           -> its parent
// Returns the node to add to, or null when neither is a list (the caller then says why -- P4).
// The SHAPE check is deliberately not repeated here: openAddRowForm already infers it and flashes
// its own reason, and a second copy of that gate is the divergence trap.
function addRowTarget(node, parent) {
  if (node && (node.children || []).length >= 2) return node;   // on the container itself
  if (parent && (parent.children || []).length >= 2) return parent;   // on one of its rows
  return null;
}

function openAddRowForm(contextNodeId) {
  const ctx = nodeById(contextNodeId);
  if (!ctx) return;
  const shape = inferRowShape(ctx.children || [], knownStates(root));
  if (!shape) { flashHint('These points do not share a shape to copy yet'); return; }
  const noun = rowNoun(ctx, shape);
  const ph = t => t === 'number' ? 'a number' : (t === 'date' ? 'YYYY-MM-DD or today+3' : '');
  const fields = [{ key: '__text', label: 'Description', required: true }];
  for (const p of shape.props) fields.push({ key: p.key, label: p.key.charAt(0).toUpperCase() + p.key.slice(1), placeholder: ph(p.type) });
  openInsertDialog({
    icon: { fa: 'fa-solid fa-plus', fb: '＋' },
    title: 'Add to “' + noun + '”',
    draftKey: 'addrow:' + contextNodeId,
    submitLabel: 'Add',
    fields,
    onSubmit: vals => {
      const propVals = {};
      for (const p of shape.props) propVals[p.key] = String(vals[p.key] || '').trim();
      const rowText = buildRow(shape, propVals, String(vals.__text || '').trim());
      if (createPromotedRow(ctx, rowText)) flashHint('Added to ' + noun);   // openInsertDialog closes itself after onSubmit
    },
  });
}
// #1240 phase 1b: the VISIBLE front door. On a heading whose children share a shape, append a "+ Add"
// convenience that opens the values-only dialog — so a non-syntax user grows the list by pointing, never
// typing tags. The edit-pencil gating lives in CSS (.addrow-affordance; Lean hides it at rest, keyboard
// focus reveals it, always clickable); the tooltip is Guided-only; the caret is never stolen (mousedown
// preventDefault + a keyboard path alongside, P3-3). A Guided-only once-ever nudge points at it (#519).
// The doors are built ONCE, while a row is being built (buildRow's `!opts.searchCtx` line), and
// a text commit never rebuilds a row — exitEdit repaints `.node-content` innerHTML and repaintComputed
// Dependents does the same for its worklist, but the affordances live on the ROW, outside both. So a
// commit must refresh them explicitly, or a freshly typed priced list shows no `+ Total`. (#1281)
//
// WHICH rows a commit on `node` can change, as a pure rule (no DOM, no globals — the caller supplies
// the parent). The point itself, because its own `+ property` / `+ Card` doors read its own text; and
// its PARENT, because the parent's `+ Add` / `+ Total` / `+ Check` / `+ Variance` all read the shape
// inferred across its children, which this commit just altered. Deduped and null-safe so a point at
// the top level returns one id rather than a hole.
function affordanceDirtyIds(node, parent) {
  const out = [];
  for (const n of [node, parent]) if (n && n.id && !out.includes(n.id)) out.push(n.id);
  return out;
}

// The DOM half. Everything buildRow puts on a point OUTSIDE `.node-content` goes stale after a commit,
// because the only incremental repaints are `content.innerHTML = renderContentHTML(node)` in exitEdit
// and the same line in repaintComputedDependents:
//
//   .props-area         the property chips, due dates included (#1373). The brace is consumed into
//                       node.props, so without this the typed text vanishes and nothing replaces it.
//   .addrow-affordance  the + Add / + Total / + Check / + Variance doors — #1281.
//
// Rebuilt from the node in the same order buildRow uses, so one point cannot render two ways. Clears
// each piece first: a second commit would otherwise append the chips and the `+ Total` twice.
// Silently does nothing for a row that is not mounted (virtualization) — it will be built the normal
// way when it next mounts, which is the existing path and needs no help.
function refreshRowChrome(nodeId) {
  const node = nodeById(nodeId);
  if (!node) return;
  const div = document.querySelector(`.node[data-id="${CSS.escape(nodeId)}"]`);
  const row = div && div.querySelector(':scope > .node-row');
  if (!row) return;
  for (const el of row.querySelectorAll(':scope > .props-area, :scope > .addrow-affordance')) el.remove();
  if (hasVisibleProps(node)) row.appendChild(buildPropsArea(node));   // #494: timestamp-only props render nothing
  maybeAddRowAffordance(node, row); maybeAddFieldAffordance(node, row); maybeAddCardAffordance(node, row);
}

// May a door WRITE onto `node`? Not onto the document root: the top-level view renders no
// title for it, so + Total would write a sum into text nobody sees (P4). A
// zoomed point shows its text as the masthead, and a row shows its own, so only the root is out. (#1658)
function doorWritesShow(node, rootNode = root) {
  return !!node && node !== rootNode;
}
