
// #1740: a note is written as plain continuation lines, so a note line shaped like structure (a list
// item, heading, quote, fence, rule, footnote definition, or the [key: value] property line) re-imported
// as that structure. Such a line takes a CommonMark backslash escape, which also reads right in any
// renderer; a line already starting with `\` takes one too, so the unescape is the exact inverse.
const MD_NOTE_STRUCT = /^(?:[-*+]\s|\d+[.)]\s|#{1,6}\s|>|```|~~~|\[\^[^\]]+\]:\s|\[[^\]:]+: (?:[^\]\\]|\\.)*\]$|\\)/;
function mdNoteLineOut(l) {
  const t = l.trimStart();
  if (!t) return l + '\\';   // #1844: a blank line would end the point, so it is written as a lone `\` (a hard break)
  if (!MD_NOTE_STRUCT.test(t) && !HR_RE.test(t)) return l;
  const lead = l.slice(0, l.length - t.length);
  // CommonMark escapes punctuation only, so an ordered marker escapes its `.`/`)` (`1\.`), not the digit
  return lead + (/^\d/.test(t) ? t.replace(/^(\d+)/, '$1\\') : '\\' + t);
}
// Strips the escape only where mdNoteLineOut would have added it, so a foreign file's own escapes stay.
function mdNoteLineIn(l) {
  const u = l.replace(/^( *)\\/, '$1').replace(/^( *\d+)\\(?=[.)])/, '$1');
  return u !== l && mdNoteLineOut(u) === l ? u : l;
}
// #1844: leading whitespace on a point's own lines is not indentation, but Markdown reads it as such
// (or trims it after a list marker), so it is written as character references, which render as the
// spaces they stand for. A rest already opening with that shape takes a `\`, so the decode is exact.
function mdLeadOut(l) {
  const lead = l.match(/^[ \t]*/)[0], rest = l.slice(lead.length);
  return lead.replace(/ /g, '&#32;').replace(/\t/g, '&#9;') + (/^\\*&#(?:32|9);/.test(rest) ? '\\' : '') + rest;
}
function mdLeadIn(l) {
  const lead = l.match(/^(?:&#(?:32|9);)*/)[0], rest = l.slice(lead.length);
  return lead.replace(/&#32;/g, ' ').replace(/&#9;/g, '\t') + (/^\\+&#(?:32|9);/.test(rest) ? rest.slice(1) : rest);
}
// #1844: a property value holding `]`, `·` or a line break would end or split the [k: v · k: v] line,
// so those and `\` itself take a backslash escape (a line break is `\n`). mdPropsIn is the inverse.
const MD_PROP_LINE = /^\[([^\]:]+: (?:[^\]\\]|\\.)*)\]$/;
function mdPropValOut(v) { return String(v).replace(/[\\\]·]/g, '\\$&').replace(/\n/g, '\\n'); }
function mdPropsIn(line) {
  const m = MD_PROP_LINE.exec(line);
  if (!m) return null;
  const s = m[1], parts = [''];
  for (let k = 0; k < s.length; k++) {
    if (s[k] === '\\' && '\\]·n'.includes(s[k + 1] || ' ')) { parts[parts.length - 1] += s[k + 1] === 'n' ? '\n' : s[k + 1]; k++; }
    else if (s.startsWith(' · ', k)) { parts.push(''); k += 2; }
    else parts[parts.length - 1] += s[k];
  }
  return parts.map(kv => { const k = kv.indexOf(': '); return { key: kv.slice(0, k), val: kv.slice(k + 2) }; });
}

// Markdown export: a nested bullet list mirroring the outline, 2 spaces per level.
//
// BLANK LINES ARE LOAD-BEARING. Without a `\n\n` between blocks, CommonMark silently merges blocks
// that were separate on screen: para+para becomes one <p>, a footnote definition after a paragraph
// becomes a lazy continuation (so `[^1]: …` prints literally AND the reference is left undefined),
// a para after a quote is swallowed into the <blockquote>, and a
// table cannot start on a continuation line at all.
//
// The rule cannot be a uniform "blank line between blocks", because A BLANK LINE BETWEEN TWO LIST
// ITEMS MAKES THE LIST LOOSE — every <li> then gets wrapped in <p>, which changes the render of an
// ordinary outline. So the types split in two:
//   block-level (blank line before): headings, para, quote, base, and a footnote-definition run
//   list items  (never separated from each other): ul, ol, todo, code, divider
// Separating a FOLLOWING list item from a block is what `lastWasBlock` buys; testing only `isBlock`
// would leave `- item` glued to the paragraph above it.
function toMarkdown(rootNode) {
  const varMap = collectVars();
  const out = [];
  let lastWasBlock = false;
  const fnStore = (rootNode && rootNode.footnotes) || [];   // Phase A: doc-level footnote store
  const fnOrder = footnoteOrder(rootNode);                  // id -> document-order number
  const fnEmitted = new Set();                              // a reused footnote defines once, at first reference
  // #1111: markdown KEEPS the link layer. `mdLinkOut` is pure; resolving a foreign docId to its
  // file name needs workspaceIndex, so that lookup lives here, at the impure call site.
  const docFileOf = (docId) => {
    if (!docId || docId === (root.docId || '')) return '';
    const nm = workspaceIndex?.nameByDocId?.get(docId);
    return (nm ? String(nm).replace(/\.opml$/i, '') : docId) + '.md';
  };
  const mdLink = (text, docId, id) => mdLinkOut(text, id, docFileOf(docId));
  // #1698: never print an excluded point's title. From the LIVE root, not rootNode: linkText resolves
  // titles in the open document, and a selection export passes only the selected points.
  const hide = noexportIds(root);
  const lt = (str) => linkText(str, 0, mdLink, undefined, hide);
  // never a leading blank line, and never two in a row
  const sep = () => { if (out.length && out[out.length - 1] !== '') out.push(''); };
  function emit(node, depth, ordinal) {
    if (node.noexport) return;   // #954: a point flagged exclude-from-export drops it AND its subtree (scaffolding stays out of the prose snapshot)
    const indent = '  '.repeat(depth);
    // Derived, not declared: textForDisplay strips a `> ` prefix via its own deriveTypeFromText
    // fallback REGARDLESS of node.type (the #420 guard, so foreign OPML with no _type still labels
    // correctly), and mdToHtml's blockquote branch tests BQ_RE against the raw line and never reads
    // node.type either. Keying it on node.type === 'quote' would drop the `>` from every para
    // holding a blockquote, which the app draws as <blockquote class="md-bq">.
    const isQuote = node.type === 'quote' || deriveTypeFromText(node.text) === 'quote';
    const hLvlPre = { h1:1, h2:2, h3:3, h4:4, h5:5, h6:6 }[node.type];
    // UXP-235: a bare block emits no list marker, so its children have no list item to nest inside
    // and flatten up one level (verified against a real CommonMark implementation: a paragraph with
    // a bullet child renders <p> then a TOP-LEVEL <ul>, a sibling rather than a descendant).
    // Markdown's only native container is a list item, so a para or quote WITH children takes a
    // marker and becomes one. Childless prose stays bare, which is the common case and the whole
    // reason the bare branch exists.
    //
    // HEADINGS ARE DELIBERATELY EXCLUDED, and this is a decision rather than an oversight:
    // `## Section` followed by a list IS the idiomatic Markdown for a section containing a list,
    // the heading level already encodes the hierarchy, and `- ## Section` would look broken in
    // every renderer. A pin holds this so nobody re-opens it as a gap.
    const hasKids = !!(node.children || []).length;
    // A code block joins para/quote here for the same reason they are here (#1493). A fence is a
    // block, so childless it stands on its own; WITH children it takes a list marker, because a
    // list item is Markdown's only native container and its children would otherwise flatten up
    // one level.
    const bareBlock = !!hLvlPre || ((node.type === 'para' || isQuote || node.type === 'code') && !hasKids);
    // A para-with-children is a LIST ITEM now, so it must not count as a block for the blank-line
    // policy — separating it from its own children would make the list loose and wrap every
    // sibling item in <p>.
    const isBlock = bareBlock || node.type === 'base';
    if (isBlock || lastWasBlock) sep();
    if (node.type === 'base') {
      // a table node's text is already a markdown table — emit it as its own block
      // Exports resolve node links to legible text (#806): the same
      // linkText displayText already uses (label → live title → workspace-index title → bare
      // id), never the raw [[#hexid|]] token.
      const body = lt(flattenArtifacts(baseExportText(node), node, varMap));
      body.split('\n').forEach(l => out.push(indent + l));
    } else if (node.type === 'divider') {
      out.push(`${indent}- ---`);
      const dlabel = lt(textForDisplay(node));
      if (dlabel) out.push(`${indent}  ${dlabel.replace(/\n/g, ' ')}`);
    } else {
      // To-dos carry their own markdown (`- [ ]` marker / Org keyword) in node.text —
      // export it verbatim instead of synthesizing a marker from type+checked.
      const isTodo = node.type === 'todo';
      // UXP-237: strip markers for notes that were never written, AFTER the flatten/link chain
      // (markers are plain text and pass through it untouched, so this is the one uniform point).
      let body = renumberFnMarkers(stripUnwrittenFnRefs(lt(flattenArtifacts(isTodo ? node.text : textForDisplay(node), node, varMap, true)), fnStore), fnOrder); // #806: links → titles; #925f: para pills → result-only; Phase A: store + document-order numbers
      const hLvl = hLvlPre;
      // EVERY line, not just the first: a multi-line quote otherwise relies on lazy continuation to
      // stay one <blockquote>, which the blank-line policy above is specifically breaking.
      if (isQuote) body = body.split('\n').map(l => `> ${l}`).join('\n');
      // A real fenced block, keeping its line breaks and its language (#1493).
      else if (node.type === 'code') {
        // The SOURCE, deliberately bypassing the flatten/link/footnote chain above: a code block is
        // literal text, so its pills, links and markers are content rather than things to resolve.
        const cb = codeBlockSource(node);
        body = cb.fence + cb.lang + '\n' + cb.body + '\n' + cb.fence;   // #1738: the point's own fence
      }
      const lines = body.split('\n');
      if (bareBlock) {
        // headings, and CHILDLESS paragraphs and quotes, export without a list marker; headings get
        // their #'s. Bare is correct at every depth for a quote the same way it is for a para:
        // inside a list the `>` lands on the parent item's content column, which reads as a
        // blockquote nested in that item. A quote WITH children falls to the branch below and emits
        // `- > text` — a list item wrapping a blockquote, which is the only way Markdown can hold a
        // subtree under a quotation.
        // #1844: a heading's later lines follow a hard break (`\`), as a list item's do, or they import
        // as a paragraph under it; a paragraph's later lines take the note escapes, so a blank or
        // structure-shaped line stays inside it. Leading whitespace is never read as indentation.
        const prefix = hLvl ? '#'.repeat(hLvl) + ' ' : '';
        const prose = !isQuote && node.type !== 'code';
        const hb = (k) => (hLvl && k < lines.length - 1) ? '\\' : '';
        out.push(`${indent}${prefix}${prose ? mdLeadOut(lines[0]) : lines[0]}${hb(0)}`);
        for (let i = 1; i < lines.length; i++) out.push(`${indent}${!prose ? lines[i] : mdLeadOut(hLvl ? lines[i] : mdNoteLineOut(lines[i]))}${hb(i)}`);
      } else {
        const ownMarker = isTodo && isTaskFirst(body); // task form: the text IS the list item
        const marker = node.type === 'ol' ? `${ordinal}.` : '-';
        // #1701: a CommonMark hard break (`\`) ends every line but the last, so the item's own lines
        // stay distinct from its note (plain continuation lines below) and re-import as its text.
        // A quote keeps `> ` per line and a fence is literal, so neither takes one.
        const brk = (k) => (k < lines.length - 1 && !isQuote && node.type !== 'code') ? '\\' : '';
        const lo = (l) => (isQuote || node.type === 'code') ? l : mdLeadOut(l);   // #1844
        out.push(ownMarker ? `${indent}${lines[0]}${brk(0)}` : `${indent}${marker} ${lo(lines[0])}${brk(0)}`);
        for (let i = 1; i < lines.length; i++) out.push(`${indent}  ${lo(lines[i])}${brk(i)}`);
      }
    }
    // the point's note: plain continuation lines indented under the item
    // The note, the property line, the divider label and the footnote definition all take the
    // link chain too, or a link written in any of them ships as a literal [[#id]] (#1111).
    if (node.note) lt(node.note).split('\n').forEach(l => out.push(`${indent}  ${mdNoteLineOut(l)}`));   // #1740
    // per-node properties as a single continuation line
    // App-maintained timestamps stay out of the lossy exports (#813); OPML keeps them.
    const exProps = (node.props || []).filter(p => !TIMESTAMP_KEYS.has((p.key || '').trim().toLowerCase()));
    if (exProps.length) out.push(`${indent}  [${exProps.map(p => `${p.key}: ${mdPropValOut(lt(p.val))}`).join(' · ')}]`);   // #1844
    lastWasBlock = isBlock;
    // Footnote definitions in reference order, indented under the node. The run is its OWN block:
    // without the blank line it is a lazy continuation of the paragraph above, so `[^1]: …` prints
    // as literal text and the reference it defines is left undefined.
    const fnLines = [];
    getFnRefs(node.text).forEach(id => {
      if (fnEmitted.has(id)) return;   // Phase A: a reused footnote defines once (doc store), at first reference
      const fn = fnStore.find(f => f.id === id);
      if (fn && fn.text.trim()) { fnEmitted.add(id); fnLines.push(`${indent}  [^${fnOrder.get(id)}]: ${lt(fn.text.replace(/\n+/g, ' ').trim())}`); }
    });
    if (fnLines.length) { sep(); out.push(...fnLines); lastWasBlock = true; }
    let olN = 0;
    for (const c of node.children) emit(c, depth + 1, c.type === 'ol' ? ++olN : 0);
  }
  let olN = 0;
  for (const c of rootNode.children) emit(c, 0, c.type === 'ol' ? ++olN : 0);
  return out.join('\n') + '\n';
}

// Parse Markdown into an array of top-level point nodes (#1265). THE INVERSE of toMarkdown. Headings
// nest by their `#` LEVEL (sections); lists / paras / quotes nest by indentation RELATIVE to their
// section's first-content indent, so BOTH our own indented export and a flat foreign file (Obsidian,
// Logseq, plain .md) map to the same tree. Foreign extras (frontmatter, tables, wikilinks, raw HTML)
// are kept as text and never crash. Pure + Node-testable; the round-trip pin (import(export(tree))
// reproduces the tree) is the spec. Footnote definitions attach to the first point that references
// them (the doc store lifts + remaps them on insert). Returns { points, skipped } — skipped names what
// was simplified, for the import toast (the UXP-237 "do the lossy thing and SAY SO" discipline).
function markdownToPoints(md) {
  const lines = String(md ?? '').replace(/\r\n?/g, '\n').split('\n');
  const rootKids = [];
  const sections = [{ level: 0, kids: rootKids }];   // level-0 root sentinel + open headings
  const skipped = new Set();
  let base = null;      // spaces-indent of the current section's first content line
  let listStack = [];   // {rel, node} within the current section (list nesting)
  let para = null;      // the paragraph node currently accumulating consecutive lines
  const fnDefs = [];    // {key, text} footnote definitions, attached at the end
  let tail = null;      // #1701 {node, ind}: the point the last line opened, until a blank line
  const indentOf = (s) => s.length - s.replace(/^ +/, '').length;
  // #1844: drops a container's indent (a tab counts two columns) and keeps the rest verbatim, tabs included
  const dropCols = (s, n) => { let k = 0; for (let col = 0; k < s.length && col < n && (s[k] === ' ' || s[k] === '\t'); k++) col += s[k] === '\t' ? 2 : 1; return s.slice(k); };
  // #1701/#1844: a line ending in a hard break (`\`) continues on the next line, for an item and a heading alike
  const joinBreaks = (s) => { while (s.endsWith('\\') && i + 1 < lines.length && lines[i + 1].trim()) s = s.slice(0, -1) + '\n' + mdLeadIn(lines[++i].trim()); return s; };
  const newSection = () => { base = null; listStack = []; para = null; };
  const attach = (ind, node) => {
    para = null; tail = { node, ind };
    if (base === null) base = ind;
    const rel = Math.max(0, ind - base);
    while (listStack.length && listStack[listStack.length - 1].rel >= rel) listStack.pop();
    (listStack.length ? listStack[listStack.length - 1].node.children : sections[sections.length - 1].kids).push(node);
    listStack.push({ rel, node });
  };

  let i = 0;
  // a YAML frontmatter block at the very top is dropped (v1)
  if ((lines[0] || '').trim() === '---') {
    let j = 1; while (j < lines.length && lines[j].trim() !== '---') j++;
    if (j < lines.length) { skipped.add('frontmatter'); i = j + 1; }
  }

  for (; i < lines.length; i++) {
    const raw = lines[i].replace(/^[ \t]+/, m => m.replace(/\t/g, '  '));   // #1844: only indentation tabs widen
    const ind = indentOf(raw);
    const t = raw.trim();
    if (t === '') { para = null; tail = null; continue; }

    const fence = t.match(/^(`{3,}|~{3,})/);      // fenced code -> one code point holding the block
    if (fence) {
      const buf = [lines[i]];
      // #1738: only the same character, at least as long, closes it (CommonMark), so a ```` fence keeps its inner ```
      const close = new RegExp('^\\' + fence[1][0] + '{' + fence[1].length + ',}$');
      let j = i + 1;
      for (; j < lines.length; j++) { buf.push(lines[j]); if (close.test(lines[j].trim())) break; }
      i = j;
      // #1701: a fence inside a list item sits at the item's content column; that indent is the
      // container's, not the code's, so it comes off every line (fences included).
      attach(ind, mkNode(buf.map(l => dropCols(l, ind)).join('\n'), 'code'));
      continue;
    }
    const h = t.match(/^(#{1,6})\s+(.*)$/);       // ATX heading -> a section (nest by level)
    // #1701: a heading indented INSIDE an open list item belongs to that item (our export writes a
    // heading under a bullet that way), so it nests like an item instead of opening a top-level section
    // that would swallow the siblings after it. A heading at the section's own column still sections.
    if (h && base !== null && listStack.length && ind - base > listStack[0].rel) {
      attach(ind, mkNode(`${'#'.repeat(h[1].length)} ${joinBreaks(h[2].trim())}`, `h${h[1].length}`));
      continue;
    }
    if (h) {
      para = null;
      const level = h[1].length;
      while (sections.length > 1 && sections[sections.length - 1].level >= level) sections.pop();
      const node = mkNode(`${'#'.repeat(level)} ${joinBreaks(h[2].trim())}`, `h${level}`);
      sections[sections.length - 1].kids.push(node);
      sections.push({ level, kids: node.children });
      newSection();
      tail = { node, ind };
      continue;
    }
    if (HR_RE.test(t)) { attach(ind, mkNode(t, 'divider')); continue; }   // thematic break -> divider
    const fd = t.match(/^\[\^([^\]]+)\]:\s+(.*)$/);                       // footnote definition
    if (fd) { fnDefs.push({ key: fd[1], text: fd[2].trim() }); para = null; continue; }
    const li = t.match(/^([-*+]|\d+[.)])(?:\s+(.*))?$/);                 // list item (bullet/ordered/task)
    // #1739: a bare marker (the trim ate `- `) is an empty item, but (CommonMark) never interrupts a paragraph
    if (li && (li[2] !== undefined || !para)) {
      const rest = joinBreaks(mdLeadIn(li[2] ?? ''));   // #1701: hard break = the item's next line
      if (HR_RE.test(rest)) attach(ind, mkNode(rest, 'divider'));         // `- ---` is our exported divider
      else if (/^\[[ xX]\](\s|$)/.test(rest)) attach(ind, mkNode(`- ${rest}${rest.length === 3 ? ' ' : ''}`, 'todo'));   // a task keeps its box; #1739 an empty one is `- [ ] `
      else attach(ind, mkNode(rest, /^\d/.test(li[1]) ? 'ol' : 'ul'));
      continue;
    }
    const bq = t.startsWith('> ') || t === '>';
    // #1844: a `>` line straight under a quote point, on its own or its content column, continues it
    // (CommonMark reads consecutive `>` lines as one blockquote; toMarkdown writes one per line)
    if (bq && tail && tail.node.text.startsWith('>') && !tail.noted && (ind === tail.ind || ind === tail.ind + 2)) {
      tail.node.text += '\n' + t.replace(/^> ?/, ''); continue;
    }
    if (bq) { attach(ind, mkNode(t, 'quote')); continue; }   // blockquote
    // #1701: a plain line straight under a point (no blank line) on its content column is that point's
    // continuation, which toMarkdown writes for the note and, last, the [key: value · ...] property line.
    if (tail && ind >= tail.ind + 2) {
      const pm = mdPropsIn(t);   // #1844
      if (pm) { tail.node.props = pm; tail = null; }
      else { tail.node.note = (tail.noted ? tail.node.note + '\n' : '') + mdNoteLineIn(dropCols(lines[i], tail.ind + 2)); tail.noted = true; }   // #1740; #1844 an empty first line counts
      para = null;
      continue;
    }
    if (para) para.text += '\n' + mdNoteLineIn(mdLeadIn(t));            // paragraph: coalesce lines (#1844: the escapes toMarkdown wrote)
    else { const node = mkNode(mdLeadIn(t), 'para'); attach(ind, node); para = node; }
  }

  for (const def of fnDefs) {   // attach each def to EVERY point that references it, so a source cited
    const re = new RegExp('\\[\\^' + def.key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\]');   // more than once
    let found = false;          // stays written at each site (the legacy per-node shape can't reuse one
    (function walk(kids) { for (const n of kids) { if (re.test(n.text)) { (n.footnotes ||= []).push({ key: def.key, text: def.text }); found = true; } walk(n.children); } })(rootKids);   // store id across points, so it duplicates; the manager can dedupe)
    if (!found) skipped.add('footnotes');
  }
  return { points: rootKids, skipped: [...skipped] };
}

// Resolve Obsidian-style [[wikilinks]] against a name->id map (names lowercased, #1265). A plain
// [[Page]] becomes an internal link [[#id|Page]]; [[Page|alias]] -> [[#id|alias]]; an embed ![[Page]]
// -> a live mirror [[#id|]]. An unresolved name stays literal text (no target to point at). A
// [[Page#heading]] links the page; the sub-heading anchor is dropped in v1.
function resolveWikilinks(text, nameToId) {
  return String(text || '').replace(/(!?)\[\[([^\]\n]+)\]\]/g, (whole, bang, inner) => {
    let name = inner, alias = null;
    const pipe = inner.indexOf('|'); if (pipe >= 0) { name = inner.slice(0, pipe); alias = inner.slice(pipe + 1).trim(); }
    const hash = name.indexOf('#'); if (hash >= 0) name = name.slice(0, hash);
    const id = nameToId.get(name.trim().toLowerCase());
    if (!id) return whole;
    return bang ? `[[#${id}|]]` : `[[#${id}|${alias || name.trim()}]]`;
  });
}
