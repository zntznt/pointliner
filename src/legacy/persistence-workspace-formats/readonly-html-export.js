
// ─── #1282: read-only shareable web page ───
// A STATIC page: every pill frozen to its shown value (the flattenArtifacts the Markdown export uses),
// a check shown as its verdict, no script. Pure string builders, except readonlyThemeCss.
function checkVerdictHtml(v) {
  if (v === 'pass')  return ' <span class="ro-chk ro-pass" title="check passes">✓</span>';
  if (v === 'fail')  return ' <span class="ro-chk ro-fail" title="check fails">✗</span>';
  if (v === 'error') return ' <span class="ro-chk ro-err" title="check cannot be evaluated">⚠</span>';
  return '';
}
// Nothing on the page can be pressed: the app's markup, minus its controls and what they would say.
function readonlyStatic(html) {
  return html.replace(/<button\b[\s\S]*?<\/button>|<span class="md-task-pad"[^>]*><\/span>/g, '')
    .replace(/<[a-z][^>]*>/g, (tag) => {
      if (tag.startsWith('<span class="brace-attempt')) return '<span>';
      if (tag.includes(' role="button"')) tag = tag.replace(/ (?:role|title|aria-label|aria-expanded)="[^"]*"/g, '');
      if (tag.startsWith('<input ')) tag = tag.replace('<input ', '<input disabled ');
      if (tag.startsWith('<a href="#')) tag = tag.replace(' target="_blank" rel="noopener"', '');
      return tag.replace(/ (?:contenteditable|tabindex|data-(?!color=|agg=)[a-z0-9-]+)="[^"]*"/g, '');
    });
}
// A base as the app draws it: roles, number formats, alignment and footer. Dates stay as written,
// because "3d overdue" stops being true the day after the page is saved.
function baseReadonlyHtml(node, varMap, link) {
  const model = mtModelRead(node), tblfm = extractTblfm(node.text), last = mtLastDataRow(node, model);
  const kinds = mtColRoles(node) || [], roles = kinds.map(r => r === 'date' ? null : r);
  const cls = model.aligns.map((a, c) => ({ center: ' mt-a-center', right: ' mt-a-right' })[effectiveAlign(a, roles[c], colIsNumeric(model.rows, c, last))] || (kinds[c] === 'date' ? ' ro-date' : ''));
  const cell = (r, c) => mtCellHtml(node, link(flattenArtifacts(model.rows[r][c] || '', node, varMap)), c, roles);
  let h = '<div class="md-table-static"><div class="mt-scroll"><table class="md-table"><tr>';
  cls.forEach((k, c) => { h += `<th class="mt-cell mt-headcell${k}">${cell(0, c)}</th>`; });
  h += '</tr>';
  for (let r = 1; r < model.rows.length; r++) {
    h += r > last ? '<tr class="mt-total-row">' : '<tr>';
    cls.forEach((k, c) => {
      const agg = r > last ? aggKindLabel(mtColAggKind(tblfm, c + 1)) : '';
      h += `<td class="mt-cell${k}${agg ? ` mt-total-cell" data-agg="${escQ(agg)}` : ''}">${cell(r, c)}</td>`;
    });
    h += '</tr>';
  }
  return h + '</table></div></div>';
}
// Siblings, with each run of bullets or numbers as one real list. Numbers count past whatever interrupts them.
function readonlyPoints(nodes, varMap, hide) {
  let out = '', open = '', n = 0;
  for (const c of nodes || []) {
    if (c.noexport) continue;
    const type = deriveTypeFromText(c.text) || c.type || 'ul';
    const want = type === 'ul' || type === 'ol' ? type : '';
    if (want !== open) {
      if (open) out += `</${open}>`;
      if (want) out += want === 'ol' && n ? `<ol class="ro-list" start="${n + 1}">` : `<${want} class="ro-list">`;
      open = want;
    }
    if (want === 'ol') n++;
    out += nodeToReadonlyHtml(c, varMap, hide, want ? 'li' : 'div');
  }
  return open ? out + `</${open}>` : out;
}
function nodeToReadonlyHtml(node, varMap, hide, el = 'div') {
  if (!node || node.noexport) return '';
  const type = deriveTypeFromText(node.text) || node.type || 'ul';
  // The Markdown export's two steps (pills → values, wiki-links → [label](#id)), then mdToHtml.
  // frozenTokenText gives the result without its recipe for a `para`, so every type is viewed as one.
  const proseView = node.type === 'para' ? node : { ...node, type: 'para' };
  // Only a point that is on this page can be linked to; any other target is just its words.
  const roLink = (t, d, id) => (!d || d === (root.docId || '')) && nodeById(id) && !hide?.has(id) ? mdLinkOut(t, id, '') : t;
  const link = (t) => stripUnwrittenFnRefs(linkText(t, 0, roLink, undefined, hide), root.footnotes);
  const flat = link(flattenArtifacts(type === 'ol' ? textForDisplay(node) : node.text, proseView, varMap, true));
  // #1493: the app's own reader, so the page and the screen agree on where the code starts.
  let inner;
  if (type === 'code') {
    const cb = codeBlockSource(node);
    inner = '<pre class="ro-code"><code' + (cb.lang ? ' class="language-' + escQ(cb.lang) + '"' : '') + '>'
          + mdToHtml(cb.body, true) + '</code></pre>';
  } else if (type === 'base') inner = baseReadonlyHtml(node, varMap, link);
  else {
    const { keyword, priority, body } = parseTodo(flat);
    inner = keyword ? todoLineHtml(keyword, priority, body) : mdToHtml(flat, false);
  }
  const chk = checkExprOf(node);
  if (chk) inner = inner.replace(/(<\/h[1-6]>)?$/, checkVerdictHtml(evalCheck(node, varMap)) + '$1');   // beside a heading's words, not under them
  if (node.note) inner += '<div class="node-note">' + mdToHtml(link(node.note)) + '</div>';
  const props = (node.props || []).filter(p => { const k = (p.key || '').trim().toLowerCase(); return k !== CHECK_KEY && !TIMESTAMP_KEYS.has(k); });
  if (props.length) inner += '<div class="props-area">' + props.map(p => `<span class="prop-chip"><span class="prop-key">${escHtml(p.key)}</span><span class="prop-val">${mdInline(link(String(p.val ?? '')))}</span></span>`).join(' ') + '</div>';
  let kids = readonlyPoints(node.children, varMap, hide);
  if (kids) kids = '<div class="ro-kids">' + kids + '</div>';
  return `<${el} class="ro-pt nt-${type}" id="${escQ(node.id)}">` + readonlyStatic(inner) + kids + `</${el}>`;
}
// The markers become links to the notes under the page, and each note links back to its first marker.
function readonlyFootnotes(body, rootNode) {
  const order = footnoteOrder(rootNode), used = new Set();
  const text = body.replace(/<sup class="fn-ref">\[(\d+)\]<\/sup>/g, (_, n) => {
    const first = !used.has(n); used.add(n);
    return `<sup class="fn-ref"${first ? ` id="ref-${n}"` : ''}><a href="#note-${n}" aria-label="Footnote ${n}">${n}</a></sup>`;
  });
  let notes = '';
  for (const [id, n] of order) {
    const fn = used.has(String(n)) && (rootNode.footnotes || []).find(f => f.id === id);
    if (fn) notes += `<li id="note-${n}" value="${n}">${readonlyStatic(mdToHtml(linkText(fn.text, 0, undefined, undefined, noexportIds(root))))} <a href="#ref-${n}" aria-label="Back to the text">↩</a></li>`;
  }
  return notes ? text + '<ol class="ro-notes">' + notes + '</ol>' : text;
}
// A page title: the first heading point's cleaned text, else a neutral fallback (there is no doc-name
// primitive; the first H is what a reader sees at the top anyway). Pure.
function readonlyDocTitle(rootNode) {
  for (const n of (rootNode?.children || [])) if (/^h[1-6]$/.test(deriveTypeFromText(n.text) || '')) return auditTitle(n.text);
  return 'Shared document';
}
// Only the page's own layout. Type, colour, tables and every inline mark come from the app's
// stylesheet (readonlyThemeCss), so a restyle there reaches the page without a second copy here.
const RO_EXPORT_CSS =
  'body{margin:0;padding:0;min-height:0}' +
  '.ro-doc{max-width:720px;margin:0 auto;padding:48px 24px 24px}.ro-doc>.ro-pt:first-child{padding-top:0}' +
  '.ro-list{padding-left:var(--ind)}ul.ro-list{list-style:disc}li.ro-pt::marker{color:var(--bullet);font-variant-numeric:tabular-nums}' +
  '.ro-pt{margin:4px 0}.ro-list+.ro-pt,.ro-pt+.ro-list{margin-top:12px}.ro-pt>.md-h{margin:0 0 4px}.nt-para>.ro-kids,.nt-todo>.ro-kids,.nt-quote>.ro-kids{margin-left:var(--ind)}' +
  '.ro-code{font-family:var(--mono);font-size:var(--em-sm);line-height:1.5;margin:8px 0;padding:10px 16px;background:var(--cbg);border:1px solid var(--bdr);border-radius:var(--r-md);overflow-x:auto;white-space:pre}' +
  '.ro-code code{background:none;padding:0;font-size:inherit}' +
  '.ro-doc a[href]:hover{text-decoration:underline}.ro-doc :target{background:var(--hl)}' +
  '.md-table-static{margin:8px 0}.ro-doc .mt-total-row>*{border-top:1px solid var(--bdr-ui);border-bottom:0}' +
  '.ro-doc :is(.hashtag,.prop-chip,.todo-state,.todo-prio,.fn-ref,.md-task-check,.node-note){cursor:auto;user-select:auto}' +
  '.ro-doc :is(.node-note,.props-area){padding-inline:0}.ro-date{white-space:nowrap}' +
  '@media(max-width:560px){.ro-doc .mt-cell:first-child{min-width:132px}}' +
  '.ro-chk{font-weight:700}.ro-pass{color:var(--ok)}.ro-fail{color:var(--bad)}.ro-err{color:var(--warn)}.ro-empty{color:var(--muted)}' +
  '.ro-notes{margin-top:32px;padding:12px 0 0 var(--ind);border-top:1px solid var(--bdr);font-size:var(--em-md);color:var(--muted)}' +
  '.ro-foot{max-width:720px;margin:0 auto;padding:12px 24px 32px;color:var(--muted);font-size:var(--fs-sm)}' +
  '@page{margin:18mm 16mm}@media print{.ro-doc,.ro-foot{max-width:none;padding-inline:0}tr,blockquote,pre{break-inside:avoid}.md-h{break-after:avoid}}';
// The app's own rules, fonts and palette, cut down to what `body` uses. The dark palette is for
// screens only, so paper gets dark ink; the reader's setting picks the theme, not the author's.
function readonlyThemeCss(body) {
  const page = new DOMParser().parseFromString('<main class="ro-doc node-content">' + body + '</main>', 'text/html');
  const pick = (rules) => {
    let css = '';
    for (const r of rules) {
      if (r instanceof CSSFontFaceRule) css += r.cssText;
      else if (r instanceof CSSMediaRule) {
        const inner = /print/.test(r.conditionText) ? '' : pick(r.cssRules);
        if (inner) css += '@media ' + (/scheme/.test(r.conditionText) ? 'screen and ' : '') + r.conditionText + '{' + inner + '}';
      } else if (r instanceof CSSStyleRule) {
        // a pseudo-element is never matched, so test what it hangs from
        try { if (page.querySelector(r.selectorText.replace(/(^|[\s,>+~(])::[\w-]+/g, '$1*').replace(/::[\w-]+/g, ''))) css += r.cssText; } catch (_) { /* a selector only the live app can hold */ }
      }
    }
    return css;
  };
  const accent = ACCENT_PRESETS.find(p => p.id === accentId) || ACCENT_PRESETS[0];
  return pick(document.querySelector('style:not([id])').sheet.cssRules) +
    `:root{--acc:${accent.light}}@media screen and (prefers-color-scheme:dark){:root{--acc:${accent.dark}}}`;
}
// #1890: the shared page opens OUTSIDE the app, where the app's CSP does not reach. Its own policy
// runs no script even if an escape is ever missed, and loads web images only when the document opted in (#1325).
function readonlyExportCsp(allowWebImages) {
  return "default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data: blob:" + (allowWebImages ? ' https:' : '') + "; base-uri 'none'; form-action 'none'";
}
function docToReadonlyHtml(rootNode, themeCss = () => '') {
  const varMap = collectVars(rootNode);
  const title = escHtml(readonlyDocTitle(rootNode));
  const hide = noexportIds(root);   // #1698: a link to an excluded point never prints its title (live root, as in toMarkdown)
  const body = readonlyFootnotes(readonlyPoints(rootNode?.children, varMap, hide), rootNode);
  return '<!DOCTYPE html>\n<html lang="en"><head><meta charset="utf-8">' +
    '<meta http-equiv="Content-Security-Policy" content="' + readonlyExportCsp(!!rootNode?.allowWebImages) + '">' +
    '<meta name="referrer" content="no-referrer">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<title>' + title + '</title><style>' + themeCss(body) + RO_EXPORT_CSS + '</style></head>' +
    '<body><main class="ro-doc node-content">' + (body || '<p class="ro-empty">This document has no points to share.</p>') + '</main>' +
    '<footer class="ro-foot">A read-only copy shared from Pointliner. Numbers, rolls and checks show the values they had when it was saved.</footer></body></html>';
}
