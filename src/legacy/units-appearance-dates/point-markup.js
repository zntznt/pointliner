

// start with so the format continues (a new to-do gets its `- [ ]`, a new quote
// its `> `). Keyword form continues with the same #keyword; #DONE restarts as
// #FIRST (the new task isn't done). '' = no aid — plain text, type markdown yourself.
function continuationPrefix(text, seqs = allSequences()) {
  const s = text == null ? '' : String(text);
  // resolve the keyword against the GIVEN sequences (not the doc-default set),
  // so the explicit-seqs form is a pure function of its arguments
  const km = s.match(LEAD_WORD_RE);
  const sq = km ? sequenceForKeyword(km[1], seqs) : null;
  // a done keyword restarts at its sequence's FIRST state (#DONE → #TODO)
  if (sq) return '#' + (keywordIsDone(km[1], seqs) ? sq.states[0] : km[1]) + ' ';
  if (TASK_FIRST_RE.test(s)) return '- [ ] ';
  if (OL_RE.test(s.split('\n', 1)[0])) return '1. ';
  if (s.startsWith('> ')) return '> ';
  return '';
}

// Legacy migration: a `_type="todo"` node from before the markdown-first refactor
// carried its to-do-ness in the type flag alone. Write the task marker into the
// text so the node is self-consistent (runs once per load via migrateNodePrefixes).
function migrateTodoText(text, checked) {
  const s = text == null ? '' : String(text);
  if (parseTodo(s).keyword || TASK_FIRST_RE.test(s)) return s;
  return (checked ? '- [x] ' : '- [ ] ') + s;
}

// Render a whole-node code block (node.type === 'code'). The text is `\`\`\`` +
// content; this strips an optional language token on the opening line and an
// optional closing `\`\`\`` fence, so a pasted ```lang … ``` block renders cleanly
// instead of showing the literal language tag and trailing fence.
function codeNodeHTML(node) {
  // Tokens back to the source the user typed (#1463 A4). A code block is LITERAL text, so the thing
  // to show is the authored `{2d6}` — not the opaque `[[dice:rm224ex2]]` the model stores, which is
  // an internal name that means nothing to a reader and cannot be typed back. Reuses #1467's pure
  // core rather than growing a second
  // unfolder: `node.text` is untouched, so converting away still restores the pill with its frozen
  // roll.
  const { lang, body } = codeBlockSource(node);
  const esc = body.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  return `<pre class="md-code"><code${lang ? ` class="language-${escQ(lang)}"` : ''}>${esc}</code></pre>`;
}

// The code-block reader, as a pure core, because THREE surfaces need it (#1493).
// Input is the text with its leading ``` already dropped (textForDisplay's job); output separates an
// optional language token on line 1 from the body, and drops an optional closing fence.
//
// The ONE reading of a code block: its SOURCE, fence and language stripped. Every surface that shows
// a code block calls this, so the screen, the Markdown export and the web page cannot show three
// different strings for one literal block. A code block is
// literal text (#1463 A4), so resolving its pills to values would contradict the block's own meaning; and
// keeping the source means an exported block re-imports as a working pill rather than a dead number.
function codeBlockSource(node) {
  return codeBlockParts(unfoldTokensIn(textForDisplay(node), node));
}

const CODE_OPEN_RE = /^(`*|~{3,})([\w+-]*)[ \t]*\r?\n/;
function codeFenceLines(node) {   // which fences stand on a line of their own: lines the editor shows and the closed box does not
  const text = unfoldTokensIn(textForDisplay(node), node), { body } = codeBlockParts(text), top = CODE_OPEN_RE.test(text);
  const end = text.split('\n').length - (body ? body.split('\n').length : 0) - top > 0;
  return [top && 'top', end && 'end'].filter(Boolean).join(' ');
}
function codeBlockParts(text) {
  let t = String(text == null ? '' : text);
  // #1738: the opening fence is the stripped ``` plus any extra backticks, or a ~~~ fence; the
  // closing fence is the same character and at least as long (CommonMark), so an inner ``` stays code.
  const om = t.match(CODE_OPEN_RE);   // rest of the fence, then a lone language token
  const fence = om && om[1][0] === '~' ? om[1] : '```' + (om ? om[1] : '');
  const lang = om ? om[2] : '';
  if (om) t = t.slice(om[0].length);
  t = t.replace(new RegExp('\\r?\\n?\\' + fence[0] + '{' + fence.length + ',}[ \\t]*$'), '');   // drop a closing fence
  return { lang, body: t, fence };
}

// #1470: the two attributes every focusable control rendered INSIDE a point carries, as ONE string
// so they cannot come apart. `tabindex="-1"` makes it reachable by assistive tech and by our own
// focus() calls; `contenteditable="false"` makes it an ATOMIC island the editing host will not
// swallow. Both are needed and only the first looks necessary.
//
// What the missing half costs: with the control still editable, Chromium retargets focus to the
// editing host on the first keystroke, BEFORE keydown is dispatched. The keyboard twin in onKeyDown
// then reads `e.target` as the point itself, skips its branch, and Enter falls through to "split the
// point" -- so pressing Enter on a footnote marker typed the footnote into the document instead.
// It only bites while the host has no selection yet, i.e. on a point never focused this session,
// which is every point on a freshly loaded document.
//
// Measured across the whole family (driven, one fresh page each): the five artifact pills, the
// node link and the pill pencils already carried it and behaved; .fn-ref, .clock, .act-pill,
// .hashtag, .md-task-check, .md-spoiler, .todo-state, .todo-prio, .meter-bad and .web-img-blocked
// did not, and all TEN split the point. A driven census in tests/browser.mjs now enumerates the
// family, and a source ratchet reads the keyboard twins in onKeyDown so the eleventh cannot ship.
//
// The RULE is the contenteditable half; the tabindex is each control's own business, and two
// members take the first without the second. `.md-task-check` is a native <input type=checkbox>,
// already focusable, and -1 would pull a natively tabbable control OUT of the Tab order to fix a
// bug it does not have. `.web-img-blocked` deliberately carries tabindex="0" because a blocked
// image is a consent prompt worth tabbing to. Both write `contenteditable="false"` themselves.
const INLINE_CTL = 'contenteditable="false" tabindex="-1"';

// Whether this row may need positional variables or document grammar. Conservatively keep
// context for every artifact/foreign-link token and raw brace, including escaped/code text.
// Same-document links need none at the outer row: mirrors bind their TARGET's scope in
// renderNodeInline, and raw-brace diagnostics can collect rules on demand in mdInline.
function needsScopedRenderContext(text) {
  return /\[\[(?!#)|\{/.test(text || '');
}

// An Org-keyword line: its state badge and priority chip, then the body as normal markdown.
function todoLineHtml(keyword, priority, body) {
  const kw = keyword.toLowerCase();
  // done-states of ANY sequence get the muted "done" look (DONE keeps its own class)
  const doneCls = keywordIsDone(keyword) ? ' todo-state-isdone' : '';
  const heldCls = !doneCls && keywordIsHeld(keyword) ? ' todo-state-isheld' : '';   // UXP-161: held reads muted
  // UXP-177: the badge is a real click-to-open control (→ showTodoPicker), so it carries the pill
  // a11y kit — role/tabindex/name/title — and gets an Enter/Space keydown twin in the content
  // handler (beside its mousedown, caret invariant). tabindex="-1" = programmatic/AT focus, as
  // every peer inline chip uses.
  const badge = `<span class="todo-state todo-state-${kw}${doneCls}${heldCls}" data-todo-state="${keyword}" role="button" ${INLINE_CTL} aria-label="State: ${keyword}. Change state or priority" title="Change state or priority">${keyword}</span>`;
  const chip = priority ? `<span class="todo-prio todo-prio-${priority.toLowerCase()}" role="button" ${INLINE_CTL} aria-label="Priority ${priority}. Change state or priority" title="Change state or priority">${priority}</span>` : '';
  const bodyHtml = mdToHtml(body || '');
  // inject badges inside the first block-open tag so they flow inline with the text
  const m = bodyHtml.match(/^(<(?:p|li|h[1-6]|blockquote|div)[^>]*>)/);
  return m ? m[1] + badge + chip + bodyHtml.slice(m[1].length) : badge + chip + bodyHtml;
}

// Render a node's display HTML with its dice/markov/grammar data in scope so
// inline tokens ([[dice:KEY]] etc.) can resolve. mdToHtml is synchronous, so
// the globals are safe (no re-entrance).
function renderContentHTML(node) {
  // Per-row boundary: a pill renderer that throws on a malformed record (a shared file, or a tampered
  // autosave that skipped arrAttr) costs THIS row its pills, not the whole render (which would abort,
  // get autosaved, and then throw again on every boot).
  let html;
  try {
    _longDecimalShown = null;   // #1584: only a pill THIS paint shows may teach the decimals door
    const needsScope = needsScopedRenderContext(node.text);
    const docVars = collectVars();
    // Positional resolution (Stage B): this node's pills resolve {name} against the variables
    // visible AT this node (declarations above it), not the document-wide last-wins map. The
    // render-path readers (renderVarPill, the math-pill eval below) use renderVarMap; search /
    // check eval use the document-wide collectVars() (#1581: never this snapshot, see globalVarMap).
    // Plain rows do not use grammar: rules null clears the previous row's snapshot; a mirrored
    // target's raw-brace diagnostics can request the current cached rules through mdInline's fallback.
    html = withRenderContext(node, {
      docVars,
      rules:   needsScope ? collectRules() : null,
      vars:    needsScope ? varMapAt(node) : docVars,
      posVars: needsScope ? renderPosVarMaps(node) : null,   // #767: declarations within this point
    }, () => {
    // Pass the RAW text (with any `# `, `> ` prefix intact) so mdToHtml renders the
    // block element itself — headings/quotes are markdown-driven now, not CSS-on-prefix.
    // Whole-node code blocks get their own fence-aware renderer.
    // An Org keyword at the start of the TEXT (markdown-first — no type gate): render
    // keyword badge + priority chip, then the body (sans keyword) as normal markdown.
    if (node.type === 'code') {
      html = codeNodeHTML(node);
    } else {
      const { keyword, priority, body } = parseTodo(node.text);
      if (keyword) {
        html = todoLineHtml(keyword, priority, body);
      } else if (node.type === 'ol') {
        // Strip N. prefix before mdToHtml; the .ol-num DOM span provides the visual
        // ordinal (display-computed from sibling position, UXP-25)
        const om = node.text.match(/^\s*\d+\.\s+([\s\S]*)/);
        html = mdToHtml(om ? om[1] : node.text);
      } else {
        html = mdToHtml(node.text);
      }
    }
    return html;
    });
  } catch (e) {
    console.error('renderContentHTML: row', node && node.id, 'shown as plain text:', e);
    html = escHtml(node.text);
  }
  // #1832: withRenderContext put back the per-point globals (#451: on a throw too).
  sayLongDecimalShown();
  return html;
}
