
// Escape a plain-text segment for edit mode, wrapping each top-level {…} that
// would promote to a pill (or was unfolded from an existing artifact) in a
// .gr-src span so it reads as editable grammar text.
// unfoldedSet: optional Set of {sh} strings from the current unfold session —
// always highlighted even if classifyBraceBody says it would not promote (e.g. {color} when
// the rule isn't defined yet in this document).
function highlightGrammarText(str, unfoldedSet, onArtifact) {
  let out = '', run = '', i = 0;
  const rules = collectRules(), vars = collectVars();
  const codeSpans = codeSpanRanges(str);   // a `{2d6}` inside inline code is literal, not grammar-styled (matches promote)
  const flush = () => { if (run) { out += escHtml(run); run = ''; } };
  while (i < str.length) {
    if (str[i] === '{' && !inCodeSpan(codeSpans, i)) {
      const j = matchBrace(str, i);
      if (j > i) {
        const brace = str.slice(i, j + 1);
        const cls = (unfoldedSet && unfoldedSet.has(brace)) ? 'artifact'
          : classifyBraceBody(str.slice(i + 1, j), rules, vars);
        if (cls === 'artifact') onArtifact?.(brace);
        if (cls !== 'literal') {
          flush();
          // NO caret anchor after a .gr-src span (unlike atomic pills below). The span
          // is editable text; an anchor here interacts with checkInlineHighlight's
          // re-render to make the reference UNDELETABLE on the picker-apply path
          // (Backspace eats the ZWSP, the re-render regenerates it — a no-op loop).
          // The style-bleed this leaves unsolved is tracked as UXP-28.
          // 'invalid' = an attempted formula that will NOT promote — marked gr-bad so
          // the user can tell a typo from intended literal text (UXP-6).
          out += cls === 'artifact'
            ? `<span class="gr-src">${escHtml(brace)}</span>`
            : `<span class="gr-src gr-bad" title="Not recognized, so it stays plain text">${escHtml(brace)}</span>`;
          i = j + 1; continue;
        }
      }
    }
    run += str[i++];
  }
  flush();
  return out;
}

// A sentinel placed right after each ATOMIC pill span (contenteditable=false) in
// edit mode — and only those; see the .gr-src note in highlightGrammarText for why
// editable spans must NOT get one. anchorEditInlines() resolves each sentinel: when
// the next thing is another element or the end of the content (i.e. NO following
// text node), it becomes a ZWSP caret anchor — a text node the caret can render
// inside, so the caret is visible right after a trailing atomic pill. When a text
// node already follows, the sentinel is dropped (that text node is the caret's
// landing spot; no extra dead arrow-stop). Pure.
const EDIT_ANCHOR = '\x00';
function anchorEditInlines(html) {
  return html.replace(/\x00(?=<|$)/g, ZWSP).replace(/\x00/g, '');
}
// #1935: true when nothing but ZWSP caret anchors lies between `offset` and the edge of `text`
// that Backspace (back) or Delete would reach. Pure.
function zwspOnlyToward(text, offset, back) {
  const s = back ? text.slice(0, offset) : text.slice(offset);
  return !s.replace(new RegExp(ZWSP, 'g'), '');
}
// The atomic pill chip the collapsed caret sits against, looking past ZWSP anchors, or null.
function pillChipBeside(content, back) {
  const sel = window.getSelection();
  if (!sel?.isCollapsed || !sel.rangeCount || !content.contains(sel.anchorNode)) return null;
  const n = sel.anchorNode, step = x => back ? x.previousSibling : x.nextSibling;
  let sib;
  if (n.nodeType === Node.TEXT_NODE) { if (!zwspOnlyToward(n.data, sel.anchorOffset, back)) return null; sib = step(n); }
  else sib = n.childNodes[back ? sel.anchorOffset - 1 : sel.anchorOffset];
  while (sib?.nodeType === Node.TEXT_NODE && zwspOnlyToward(sib.data, 0, false)) sib = step(sib);
  return sib?.nodeType === Node.ELEMENT_NODE && sib.matches('[data-token]') ? sib : null;
}

// Build the innerHTML for a node in edit mode: plain text segments are HTML-escaped
// (with {…} grammar styled), [[TYPE:KEY]] tokens for artifacts that have no inline
// form render as contenteditable=false pill spans (edited via the pencil/dialog);
// inline-able artifacts are unfolded to {…} text by enterEdit before this runs.
function editModeHTML(node) {
  const TOKEN_RE = /(\[\[(dice|markov|math|var|grammar|seq|est|query):([a-z0-9]+)\]\])/gi;
  // Build a set of shorthands that were unfolded from existing artifacts — always
  // styled as .gr-src even if classifyBraceBody says it would not promote (e.g. {color} when
  // the rule isn't currently defined in the document).
  const unfolded = _unfoldData.get(node);
  const unfoldedSet = unfolded?.length ? new Set(unfolded.map(u => u.sh)) : null;
  let html = '', last = 0, m;
  TOKEN_RE.lastIndex = 0;
  while ((m = TOKEN_RE.exec(node.text)) !== null) {
    if (m.index > last) html += highlightGrammarText(node.text.slice(last, m.index), unfoldedSet);
    const [, raw, type, key] = m;
    let pill;
    if (type === 'dice')    pill = renderDicePill(key, node.dice?.find(d => d.key === key));
    else if (type === 'markov')    pill = renderMarkovPill(key, node.markov?.find(d => d.key === key));
    else if (type === 'math')      pill = renderMathPill(key, node.math?.find(d => d.key === key));
    else if (type === 'est')       pill = renderEstPill(key, node.est?.find(d => d.key === key));
    else if (type === 'grammar')   pill = renderGrammarPill(key, node.grammar?.find(d => d.key === key));
    else if (type === 'seq')       pill = renderSeqPill(key, node.seq?.find(d => d.key === key));
    else if (type === 'query')     pill = renderQueryPill(key, node.query?.find(d => d.key === key));
    else                           pill = renderVarPill(key, node.vars?.find(d => d.key === key));
    html += `<span contenteditable="false" data-token="${escQ(raw)}">${pillWithRole(pill)}</span>${EDIT_ANCHOR}`;
    last = m.index + m[0].length;
  }
  if (last < node.text.length) html += highlightGrammarText(node.text.slice(last), unfoldedSet);
  return anchorEditInlines(html);
}
