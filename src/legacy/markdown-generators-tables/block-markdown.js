
const UL_RE = /^\s*[-*+]\s+(.*)$/;
const OL_RE = /^\s*\d+\.\s+(.*)$/;
// TASK_RE is defined with the task-checkbox grammar block (search "single source of truth")
const DD_RE = /^:\s+(.*)$/;               // definition-list "  : definition"
const ATX_RE = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;       // ATX heading "## Text", trailing #'s optional
const HR_RE  = /^ {0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/;       // thematic break --- *** ___
const FENCE_RE = /^ {0,3}(`{3,}|~{3,})\s*([\w+-]*)\s*$/;  // fenced code ```lang
const BQ_RE  = /^ {0,3}>\s?(.*)$/;                        // blockquote "> text"
const SPOILER_RE = /^ {0,3}>!\s?(.*)$/;                   // spoiler ">! hidden" (a blockquote-row extension; MUST be tested before BQ_RE, which also matches ">!" with "!" as content)

// One <li>; task-list items (`- [ ] foo`) render a clickable checkbox. taskNo is
// a running counter so a click can map back to the Nth task line in node.text.
function renderListItem(inner, taskNo) {
  const tm = inner.match(TASK_RE);
  if (tm) {
    const checked = tm[1].toLowerCase() === 'x';
    // The .md-task-pad span is the checkbox's TOUCH hit extender (#439): a native
    // <input type=checkbox> renders no ::before/::after, so the invisible-overlay idiom
    // (bullet, pill pencils) needs a real sibling element. display:none except under
    // hover:none, where it overlays the checkbox zone at ~40px; it carries the same
    // data-task so the mousedown toggle path treats it exactly like the box itself.
    // The box takes the to-do's text as its accessible name, or a screen-reader user meets identical
    // unnamed checkboxes (#1572). stripInlineMd, so the name is the words rather than their markdown; the fallback matters
    // because an empty `- [ ] ` line is a real thing a person types before writing the task.
    const taskName = stripInlineMd(tm[2] || '').replace(/\s+/g, ' ').trim();
    return `<li class="md-task"><span class="md-task-pad" data-task="${taskNo.n}" aria-hidden="true"></span><input type="checkbox" class="md-task-check" contenteditable="false" aria-label="${escQ(taskName || 'To-do')}" data-task="${taskNo.n++}"${checked?' checked':''}><span class="md-task-text">${mdInline(tm[2] || '')}</span></li>`;
  }
  return `<li>${mdInline(inner)}</li>`;
}

// Per-line block markdown → HTML. Each line is classified independently so a single
// node (especially a multi-line `para`) can mix headings, blockquotes, code fences,
// thematic breaks, lists and paragraphs — i.e. markdown works on every line, not just
// the node's first. `isCode` short-circuits to a raw preformatted code node.
function mdToHtml(raw, isCode) {
  if (isCode) return (raw || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  const lines = (raw || '').split('\n');
  const out = [];
  let para = [];
  const taskNo = { n: 0 };
  const flush = () => { if (para.length) { out.push(para.join('<br>')); para = []; } };
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    // fenced code block: ```lang … ``` (or ~~~). Body is escaped, not markdown-parsed.
    const fm = line.match(FENCE_RE);
    if (fm) {
      flush();
      const ch = fm[1][0], len = fm[1].length, lang = fm[2];
      const close = new RegExp('^ {0,3}\\' + ch + '{' + len + ',}\\s*$');
      const body = []; i++;
      while (i < lines.length && !close.test(lines[i])) { body.push(lines[i]); i++; }
      if (i < lines.length) i++; // consume the closing fence
      const esc = body.join('\n').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
      out.push(`<pre class="md-code"><code${lang ? ` class="language-${escQ(lang)}"` : ''}>${esc}</code></pre>`);
      continue;
    }
    // ATX heading: # … ###### (space required after the #'s)
    const hm = line.match(ATX_RE);
    if (hm) { flush(); const lvl = hm[1].length; out.push(`<h${lvl} class="md-h">${mdInline(hm[2])}</h${lvl}>`); i++; continue; }
    // thematic break: --- *** ___
    if (HR_RE.test(line)) { flush(); out.push('<hr class="md-hr">'); i++; continue; }
    // spoiler: group consecutive ">! " lines into one hidden block. MUST come before
    // the blockquote branch, because BQ_RE also matches ">!" (with "!" as the content).
    // Blurred + click/keyboard reveal in display; plain editable ">! text" in edit mode.
    if (SPOILER_RE.test(line)) {
      flush();
      const q = [];
      while (i < lines.length && SPOILER_RE.test(lines[i])) { q.push(lines[i].match(SPOILER_RE)[1]); i++; }
      out.push(`<div class="md-spoiler" role="button" ${INLINE_CTL} aria-expanded="false" aria-label="Hidden text, activate to reveal">${q.map(mdInline).join('<br>')}</div>`);
      continue;
    }
    // blockquote: group consecutive "> " lines into one <blockquote> (spoiler ">!" lines
    // excluded so a spoiler following a quote is not swallowed into the <blockquote>)
    if (BQ_RE.test(line)) {
      flush();
      const q = [];
      while (i < lines.length && BQ_RE.test(lines[i]) && !SPOILER_RE.test(lines[i])) { q.push(lines[i].match(BQ_RE)[1]); i++; }
      out.push(`<blockquote class="md-bq">${q.map(mdInline).join('<br>')}</blockquote>`);
      continue;
    }
    const isUl = UL_RE.test(line);
    const isOl = !isUl && OL_RE.test(line);
    // GFM pipe table: a non-blank header line whose very next line is a delimiter row
    // with the same cell count. List markers win (checked first), matching GFM.
    const isTable = !isUl && !isOl && line.trim() !== ''
      && mtSplitRow(line).length === tableDelimCells(lines[i + 1]);
    // definition list: a term line immediately followed by one or more ": def" lines
    const isDefTerm = !isUl && !isOl && !isTable && line.trim() !== '' && !DD_RE.test(line) && i+1 < lines.length && DD_RE.test(lines[i+1]);
    if (isUl || isOl) {
      flush();
      const re = isUl ? UL_RE : OL_RE, tag = isUl ? 'ul' : 'ol';
      const items = [];
      let m, hasTask = false;
      while (i < lines.length && (m = lines[i].match(re))) {
        const inner = m[1];
        if (isUl && TASK_RE.test(inner)) hasTask = true;
        items.push(renderListItem(inner, taskNo)); i++;
      }
      out.push(`<${tag} class="md-list${hasTask?' md-tasklist':''}">${items.join('')}</${tag}>`);
    } else if (isTable) {
      // Consume the grid (header + delimiter + body rows) plus an optional trailing
      // #+TBLFM: recipe line. The recipe is computed + hidden in renderStaticTable;
      // node.text is never touched, so edit mode still shows the full raw markdown.
      flush();
      const start = i;
      i += 2;                                                              // header + delimiter
      while (i < lines.length && lines[i].trim() !== '' && lines[i].includes('|')) i++;
      if (i < lines.length && /^[ \t]*#\+TBLFM:/i.test(lines[i])) i++;     // optional recipe
      out.push(renderStaticTable(lines.slice(start, i).join('\n'), start, i));
    } else if (isDefTerm) {
      flush();
      let dl = `<dt>${mdInline(line)}</dt>`; i++;
      let dm;
      while (i < lines.length && (dm = lines[i].match(DD_RE))) { dl += `<dd>${mdInline(dm[1])}</dd>`; i++; }
      out.push(`<dl class="md-dl">${dl}</dl>`);
    } else {
      para.push(mdInline(line)); i++;
    }
  }
  flush();
  return out.join('');
}

// One sniff, twenty replaces: every transform below requires one of these — a char-anywhere
// trigger (` [ = * ~ + ^) or a line-anchored marker (`- `, `1. `, `: `). If the sniff misses,
// every replace is a no-op, so plain text (most of an outline) returns unchanged after ONE scan
// instead of twenty. stripMd sits in the search hot path (one call per node per text term) and
// on every title/export path, so this is a broad win, not a search-only one. If a NEW transform
// is added below, its trigger must join this sniff or it silently stops applying to plain text.
const MD_SNIFF = /[`\[=*~^+]|^\s*(?:-\s|\d+\.\s|:\s)/m;
function stripMd(text) {
  const t = text || '';
  if (!MD_SNIFF.test(t)) return t;
  return t
    .replace(/`([^`\n]+)`/g,'$1')
    .replace(/!\[([^\]]*)\]\([^)]+\)/g,'$1')
    .replace(/\[([^\]]*)\]\([^)]+\)/g,'$1')
    .replace(/\[\^[^\]]+\]/g,'')
    .replace(/\[\[dice:[a-z0-9]+\]\]/gi,'🎲')
    .replace(/\[\[markov:[a-z0-9]+\]\]/gi,'⛓')
    .replace(/\[\[math:[a-z0-9]+\]\]/gi,'🖩')
    .replace(/\[\[var:[a-z0-9]+\]\]/gi,'$')
    .replace(/\[\[grammar:[a-z0-9]+\]\]/gi,'❖')
    .replace(/==([^=\n]+?)==/g,'$1')
    .replace(/\*\*\*([\s\S]*?)\*\*\*/g,'$1')
    .replace(/\*\*([\s\S]*?)\*\*/g,'$1')
    .replace(/\*([\s\S]*?)\*/g,'$1')
    .replace(/~~([\s\S]*?)~~/g,'$1')
    .replace(/\+\+([\s\S]*?)\+\+/g,'$1')
    .replace(/~(?!~)([^~\s]+?)~/g,'$1')
    .replace(/\^([^\^\s]+?)\^/g,'$1')
    .replace(TASK_STRIP_G,'')   // strip list+task marker; an empty `- [ ]` strips clean (no leftover [ ])
    .replace(/^\s*\d+\.\s+/gm,'')
    .replace(/^:\s+/gm,'');
}
