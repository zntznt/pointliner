
// #992 image sizing. The width modes ride the markdown title field — no new syntax (P5).
// `full`/`wide`/`3/4`/`point` set the CEILING; `N%` sets the width WITHIN it, always as a
// percentage of the outline column (what CSS `width:N%` natively means). So `150%` alone is
// clamped by the point-width ceiling and does nothing visible; `wide 150%` is 1.5x the column.
//
// ALL OR NOTHING: the title is read as a sizing directive only when EVERY token is recognized.
// Per-token stripping would make `"full moon"` silently widen the image
// AND eat half the tooltip — one word of prose changing the layout is a P1 violation. A mixed
// title is prose, and prose is left exactly as written.
//
// Lowercase-only for the same reason: `"Full"` capitalized is a caption, not a directive.
const IMG_MODE_CLS = { full:'md-img-full', wide:'md-img-wide', '3/4':'md-img-wide', point:'' };
function imgSizeParts(title) {
  const t = String(title == null ? '' : title).trim();
  if (!t) return { cls:'', style:'', title:'' };
  let mode = null, pct = null;
  for (const tk of t.split(/\s+/)) {
    if (Object.prototype.hasOwnProperty.call(IMG_MODE_CLS, tk)) { mode = tk; continue; }
    const m = /^([0-9]{1,4})%$/.exec(tk);
    if (m && +m[1] >= 1 && +m[1] <= 1000) { pct = +m[1]; continue; }
    return { cls:'', style:'', title:t };            // one unrecognized token → the whole title is prose
  }
  return { cls: mode ? IMG_MODE_CLS[mode] : '', style: pct == null ? '' : 'width:' + pct + '%', title:'' };
}

function mdInline(s) {
  // Strip NUL first: \x00 is our stash sentinel (\x00N\x00), so a literal NUL in user
  // text could otherwise collide with a placeholder and inject a stashed fragment.
  s = (s || '').replace(/\x00/g, '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  // #917: the block-mirror gate — this line is EXACTLY one mirror token ([[#id|]] or
  // [[docId#id|]], nothing else), so the mirror may render the target's subtree as a block.
  // Stamped per mdInline call (each line stamps its own value; the pill renderer reads it
  // before recursing, see renderLinkPill). Suppressed wholesale in cell contexts (mtInline).
  _mirrorBlockLine = !_mirrorBlockSuppress && MIRROR_LINE_RE.test(s);
  // Fast-path: the vast majority of table cells are plain text with no special characters.
  // If none of the inline-markdown trigger characters are present, the escaped string is
  // already the correct output — all the substitution passes below would be no-ops.
  if (!/[`[!{*_~:^#=+]/.test(s) && !/https?:\/\//i.test(s)) return s;   // #1458: = and + are here for
  // mdEmph's ==highlight== and ++underline++. This fast path is a CHARACTER LIST that has to be kept
  // in step with mdEmph's rules, or a marker made only of missing characters becomes unreachable.
  // Stash code/image/link/footnote as opaque tokens so later passes (emoji,
  // hashtags, autolink) can't reach inside their URLs or attributes.
  const tok = [];
  const stash = html => { tok.push(html); return `\x00${tok.length-1}\x00`; };
  s = s.replace(/`([^`\n]+)`/g, (_,c) => stash(`<code>${c}</code>`));
  // images first: ![alt](url "title") — superset of link syntax
  s = s.replace(/!\[([^\]]*)\]\(([^)\s\x00]+)(?:\s+"([^"]*?)")?\)/g, (_, alt, url, title) => {
    const u = safeUrl(url, true); if (!u) return '';
    // #1325: a remote image is only EMITTED as an <img> once this document has opted in (default off — the
    // zero-network promise). Until then render a click-to-allow placeholder, so a web image is visible and
    // fixable (P4), never a silent broken box, and the consent prompt is one click away. Local/relative/
    // data:/blob: images never touch the network and always render.
    if (isRemoteUrl(u) && !webImagesAllowed()) return stash(webImageBlockedHtml(u, alt));
    const sz = imgSizeParts(title);
    return stash(`<img src="${escQ(u)}" alt="${escQ(alt)}"${sz.title?` title="${escQ(sz.title)}"`:''} class="md-img${sz.cls?' '+sz.cls:''}"${sz.style?` style="${escQ(sz.style)}"`:''} loading="lazy">`);
  });
  // links: [text](url "title") — emphasis allowed inside the text
  s = s.replace(/\[([^\]]*)\]\(([^)\s\x00]+)(?:\s+"([^"]*?)")?\)/g, (_, txt, url, title) => {
    const u = safeUrl(url); if (!u) return txt;
    return stash(`<a href="${escQ(u)}" target="_blank" rel="noopener"${title?` title="${escQ(title)}"`:''}>${mdEmph(txt)}</a>`);
  });
  // footnote refs. A marker whose note was never written gets its own cue, like a broken link
  // (node-link-broken), a propless meter (meter-bad) and an undefined name (brace-attempt).
  //
  // Written-ness is `text.trim()`, NOT record existence: opening the footnote editor creates
  // {key, text:''} before anything is typed, so a record-existence test would drop the cue the
  // moment a user clicked the marker and closed without writing — when nothing had changed.
  // toMarkdown's export already tests fn.text.trim() for the same reason.
  //
  // The marker key is a stable store id; the DISPLAYED value is the document-order number
  // (footnoteOrder), so a footnote reads as [1],[2],[3] whatever its id. data-key stays the id so the
  // fn-panel/hover still match. Written-ness lives in the doc store now. cookieNode null (breadcrumbs,
  // search snippets, the guide — every mdInline caller outside a node render) means we do not KNOW the
  // context, so it renders as-before and never paints as broken; a detached context shows the raw id
  // only when no order number is resolvable.
  s = s.replace(/\[\^([^\]]+)\]/g, (_, id) => {
    const known = !!cookieNode;
    const store = (typeof root !== 'undefined' && root && Array.isArray(root.footnotes)) ? root.footnotes : null;
    const ord = store ? footnoteOrder() : null;
    const num = String((ord && ord.has(id)) ? ord.get(id) : id);
    const written = !known || !store || fnIsWritten(store, id);
    if (written) return stash(`<sup class="fn-ref" role="button" ${INLINE_CTL} data-key="${escQ(id)}" aria-label="Footnote ${escQ(num)}">[${num}]</sup>`);
    const tip = 'Nothing written here yet. Click to write this footnote.';
    return stash(`<sup class="fn-ref fn-ref-empty" role="button" ${INLINE_CTL} data-key="${escQ(id)}" title="${escQ(tip)}" aria-label="Footnote ${escQ(num)}, not written yet. Click to write it.">[${num}]</sup>`);
  });
  // dice rolls — [[dice:KEY]] resolves against the node's stored roll data
  s = s.replace(/\[\[dice:([a-z0-9]+)\]\]/gi, (_, k) =>
    stash(pillWithRole(renderDicePill(k, diceRenderList?.find(d => d.key === k)))));
  // markov chains — [[markov:KEY]] resolves against the node's stored chain
  s = s.replace(/\[\[markov:([a-z0-9]+)\]\]/gi, (_, k) =>
    stash(pillWithRole(renderMarkovPill(k, markovRenderList?.find(m => m.key === k)))));
  // math expressions — [[math:KEY]] resolves against the node's stored expressions
  s = s.replace(/\[\[math:([a-z0-9]+)\]\]/gi, (_, k) =>
    stash(pillWithRole(renderMathPill(k, mathRenderList?.find(m => m.key === k)))));
  // estimates — [[est:KEY]] resolves against the node's stored uncertain values
  s = s.replace(/\[\[est:([a-z0-9]+)\]\]/gi, (_, k) =>
    stash(pillWithRole(renderEstPill(k, estRenderList?.find(e => e.key === k)))));
  s = s.replace(/\[\[var:([a-z0-9]+)\]\]/gi, (_, k) =>
    stash(pillWithRole(renderVarPill(k, varRenderList?.find(v => v.key === k)))));
  s = s.replace(/\[\[grammar:([a-z0-9]+)\]\]/gi, (_, k) =>
    stash(pillWithRole(renderGrammarPill(k, grammarRenderList?.find(g => g.key === k)))));
  // sequence declarations — [[seq:KEY]] resolves against the node's stored sequences
  s = s.replace(/\[\[seq:([a-z0-9]+)\]\]/gi, (_, k) =>
    stash(pillWithRole(renderSeqPill(k, seqRenderList?.find(q => q.key === k)))));
  // query pills — [[query:KEY]] runs the stored search over the live document
  s = s.replace(/\[\[query:([a-z0-9]+)\]\]/gi, (_, k) =>
    stash(pillWithRole(renderQueryPill(k, queryRenderList?.find(q => q.key === k)))));
  // node links, one pass over the one grammar (linkTokenRe, #1584).
  // cross-document: [[DOCID#TARGETID]] or [[DOCID#TARGETID|label]] (CF-2).
  // same-document: [[#TARGETID]] or [[#TARGETID|label]]. The pipe CARRIES MEANING (#805):
  // [[#id]] (no pipe, label undefined) = a live-TITLE reference (the default every creation door
  // emits); [[#id|]] (pipe, empty label) = the explicit MIRROR/transclusion; [[#id|text]] = a fixed caption.
  // 4a: inside a FOREIGN doc's render (a cross-doc mirror), a bare [[#id]] means a point in
  // THAT doc — route it through the cross-doc pill so it resolves (and navigates) in its own
  // document instead of silently hitting the live doc's ids. _inlineDocId is null otherwise.
  // One pass, so a caption holding the other form (`[[#a|[[d#b]]`) reads as one link to a, the
  // way the backlinks and the workspace index read it (#1584).
  s = s.replace(linkTokenRe(), (_, docId, target, label) =>
    stash(docId ? renderCrossLinkPill(docId, target, label)
      : _inlineDocId ? renderCrossLinkPill(_inlineDocId, target, label) : renderLinkPill(target, label)));
  // automatic URL linking for bare http(s) URLs — stash BEFORE emphasis/emoji/hashtag
  // so none of those passes can rewrite the inside of a URL (e.g. #frag or :word:). The URL
  // char classes exclude \x00 so a stashed pill/footnote/code placeholder (\x00N\x00) glued to
  // a URL is never swallowed into the href and dropped (#761).
  s = s.replace(/(^|[\s(])(https?:\/\/[^\s<)\x00]+[^\s<).,;:!?\x00])/g,
    (_, pre, url) => pre + stash(`<a href="${escQ(url)}" target="_blank" rel="noopener">${url}</a>`));
  // progress cookies — [/] (fraction) and [%] (percent) tally the point's tasks.
  // Computed against the node being rendered (cookieNode); literal text otherwise. UXP-159: an
  // optional depth scope — [/subtree], [%2] — reaches deeper; bare [/] stays direct children. A bad
  // scope leaves the token literal (the regex won't match it), so nothing miscounts silently.
  if (cookieNode) s = s.replace(/\[(\/|%)(self|children|subtree|\d+)?\]/g, (m, k, scope) => {
    const depth = scope === undefined ? 1 : resolveScopeDepth(scope);
    if (depth === null) return m;   // e.g. [/0] — leave literal
    const { done, total } = progressCount(cookieNode, allSequences(), depth);
    const txt = formatProgressCookie(k === '%' ? 'pct' : 'frac', done, total);
    const full = total > 0 && done === total ? ' cookie-full' : '';
    // Fleet-A scope hint: a [0/0] cookie looks broken to a beginner. Say in place that it counted
    // nothing here yet and how to widen the reach, instead of leaving a mute zero (P4).
    const emptyTip = total === 0 ? 'No to-dos counted below this point yet. Add tasks beneath it, or widen the scope, like [/subtree].' : '';
    const tip = emptyTip ? ` title="${escQ(emptyTip)}"` : '';
    return stash(`<span class="cookie${full}"${tip} aria-label="${done} of ${total} done${emptyTip ? '. ' + escQ(emptyTip) : ''}">${txt}</span>`);
  });
  // progress clock: two forms sharing the [o …/M] token. A MANUAL [o N/M] carries a literal
  // N (click to advance); a COMPUTED [o /M] tallies its done from the render node like the
  // cookie ([/]) and is a display value, not a control. Manual clocks stamp no index: the
  // click handler counts a clicked pill's position among the node's clickable clocks (DOM
  // order == text order) to reach the matching manual [o N/M] in node.text. Bad token → literal.
  s = s.replace(CLOCK_RE, (m, d, t) => {
    const pc = parseClock(d, t);
    if (!pc) return m;
    if (pc.computed) {
      const done = clockFillFor(cookieNode, pc.total);   // cookieNode = the render node, like the cookie
      const full = done === pc.total ? ' clock-full' : '';
      return stash(`<span class="clock clock-computed${full}" aria-label="Clock, ${done} of ${pc.total} filled from sub-points">${formatClock(done, pc.total)}</span>`);
    }
    const full = pc.done === pc.total ? ' clock-full' : '';
    return stash(`<span class="clock${full}" role="button" ${INLINE_CTL} aria-label="Clock, ${pc.done} of ${pc.total} filled">${formatClock(pc.done, pc.total)}</span>`);
  });
  // meter — {meter: value/max} → a segmented bar of a numeric property. A COMPUTED display
  // (like the cookie): resolved live against the render node (cookieNode), no sidecar, not a
  // control. An unresolvable meter (missing/non-numeric prop) shows a visible {meter?} marker
  // (P4), never a silently wrong bar. Text-is-truth: the {meter: …} recipe stays in node.text. #648
  s = s.replace(/\{meter\s*:\s*(?:[^{}]|\{[^{}]*\})*\}/gi, (m) => {
    const parsed = parseMeter(m.slice(1, -1));
    const r = parsed && resolveMeter(cookieNode, parsed);
    if (!r) {
      // Name WHY (P4): a bare red {meter?} reads as "meters are broken", so name the missing property.
      let tip = 'Check the recipe: {meter: value/max}, like {meter: hp/hpmax}.';
      if (parsed) {
        // A name can be satisfied by a property OR a variable, so only call it missing when
        // NEITHER resolves, and name both doors (#1451).
        const vrs = collectVars();
        const unresolved = (x) => !Number.isFinite(childPropNumber(cookieNode, x.v)) && !Number.isFinite(Number(vrs[x.v]));
        const missing = [parsed.value, parsed.max]
          .filter(x => (x.kind === 'prop' || x.kind === 'var') && unresolved(x))
          .map(x => x.v);
        if (missing.length) tip = `No numeric ${missing.join(' or ')} here. Add it as a property on this point (bullet menu, Add property), or declare it as a variable like {${missing[0]} := 10}.`;
        else if ([parsed.value, parsed.max].some(x => x.kind === 'expr')) tip = 'Check the expression, like {meter: words(subtree)/1000}.';
      }
      return stash(`<span class="meter meter-bad" ${INLINE_CTL} title="${escQ(tip)}" aria-label="Meter unresolved. ${escQ(tip)}">{meter?}</span>`);
    }
    const full = r.value >= r.max ? ' meter-full' : '';
    // an icon-pool style draws one FA glyph per unit (filled vs dimmed) when the max is within
    // the cap; a bigger max falls back to the bar so the pool can never blow out the line.
    const pool = parsed.style !== 'bar' && meterPool(r.value, r.max);
    if (pool) {
      const glyph = METER_POOL_STYLES[parsed.style];
      const icon = (cls) => `<i class="fa-solid ${glyph}${cls}" aria-hidden="true"></i>`;
      const icons = icon('').repeat(pool.filled) + icon(' meter-icon-empty').repeat(pool.empty);
      // the label reports the ROUNDED counts the icons actually show (#708), never the raw
      // value — else a fractional hp:3.5 would show 4 filled icons but say "3.5 of 5" — and
      // names the pool's style word (hearts/skulls/…) so the announced label describes the
      // row of icons the eye sees, in the clock's established "N of M filled" pattern.
      return stash(`<span class="meter meter-pool${full}" aria-label="Meter, ${parsed.style}, ${pool.filled} of ${pool.filled + pool.empty} filled">${icons}</span>`);
    }
    // the bar's label carries the exact value (the bar's fill rounds visually, but the number
    // beside it is exact, so "8.5 of 12" matches what the pill shows).
    return stash(`<span class="meter${full}" aria-label="Meter, ${formatMathResult(r.value)} of ${formatMathResult(r.max)}">${formatMeter(r.value, r.max)}</span>`);
  });
  // action pill: {HP -= damage} → a clickable button that APPLIES the mutation on click (like the
  // clock, it acts and does not display a result). A text-recipe (the {…} stays in node.text, no
  // sidecar); the click handler reads data-act-body and writes the new stat value back. role=button
  // + tabindex=-1 + an Enter/Space twin keep the caret invariant (P3-3). Only fires in display mode
  // (a computed context, cookieNode present) so a bare preview never renders a live control.
  // A brace-WALK (matchBrace), not a flat regex, so the amount may embed its own {…} the way the
  // rest of the engine composes — {HP -= {1d6}}, {gold += {roll: #treasure}} — resolved at click.
  if (cookieNode && s.indexOf('{') >= 0) {
    let out = '', i = 0;
    while (i < s.length) {
      if (s[i] === '{') {
        const end = matchBrace(s, i);
        if (end > i) {
          const body = s.slice(i + 1, end);
          const act = parseActionPill(body);
          if (act) {
            const desc = actionPillDesc(act.op, act.target, act.rhs);
            const label = `${act.target} ${act.op} ${act.rhs}`;
            out += stash(`<span class="act-pill" role="button" ${INLINE_CTL} data-act-body="${escQ(body)}" title="Click to apply: ${escQ(desc)}" aria-label="Action, ${escQ(desc)}. Click to apply.">${escHtml(label)}</span>`);
            i = end + 1;
            continue;
          }
          out += s.slice(i, end + 1);   // a non-action {…} passes through whole (the invalid cue below still sees it)
          i = end + 1;
          continue;
        }
      }
      out += s[i++];
    }
    s = out;
  }
  // "Did not become a pill" cue (P4). Any {…} still literal HERE never promoted: every valid
  // artifact was rewritten to a [[type:key]] token (and stashed) on exit/load before this render.
  // Flag only the bodies that CLASSIFY 'invalid' (an attempted-but-broken pill: {rumor}, {2d6x},
  // {= convert(10, km, kg)}), never 'literal' prose braces ({note to self}, {a, b}). This is the
  // render-side twin of the edit-mode gr-bad marker (a faint dotted underline + a title/aria that
  // says why), so a silent "I typed a pill and got plain text" failure is not silent.
  if (s.indexOf('{') >= 0) {
    const braceRules = globalRuleMap || collectRules();
    const braceVars = globalVarMap || collectVars();
    // NESTED pass, first. The innermost-only regex below is `[^{}]+`, which physically cannot match
    // a body containing braces — so an attempted glue template or a broken {= a {2d6} b} could never
    // be flagged, however it classified. Walk the top-level groups with matchBrace instead, and
    // stash the whole span so the innermost pass cannot then also flag its parts and double-mark it.
    // Guarded on an actually-nested brace, so ordinary text pays one cheap regex test.
    if (/\{[^{}]*\{/.test(s) && !braceDepthExceeds(s)) {
      let out = '', k = 0;
      while (k < s.length) {
        if (s[k] !== '{') { out += s[k++]; continue; }
        const end = matchBrace(s, k);
        if (end < 0) { out += s[k++]; continue; }              // unbalanced: leave it to the pass below
        const span = s.slice(k, end + 1), inner = s.slice(k + 1, end);
        if (inner.indexOf('{') >= 0 && classifyBraceBody(inner, braceRules, braceVars) === 'invalid') {
          const why = braceAttemptReason(inner, braceRules, braceVars);
          out += stash(`<span class="brace-attempt" data-reason="${escQ(why)}" title="${escQ(why)}" aria-label="${escQ('Did not become a pill. ' + why)}">${span}</span>`);
          k = end + 1; continue;
        }
        out += s[k++];   // not an attempt: step over the brace so inner groups still get their pass
      }
      s = out;
    }
    s = s.replace(/\{([^{}]+)\}/g, (m, body) => {
      if (classifyBraceBody(body, braceRules, braceVars) !== 'invalid') return m;   // 'literal'/'artifact' untouched
      const why = braceAttemptReason(body, braceRules, braceVars);
      // #950: an estimate inside {= …} is a category error (the two engines are separate), not a
      // mid-authoring typo — make it LOUD (a visible "estimate, not math" tag, the render-side twin
      // of a math #ERR) instead of a whisper-level dotted underline a quant user only sees on hover.
      const estBoundary = /^\s*=/.test(body) && mathErrorReason(body.replace(/^\s*=\s*/, ''), braceVars) === 'estimate';
      const cls = 'brace-attempt' + (estBoundary ? ' brace-attempt-est' : '');
      const tag = estBoundary ? '<span class="brace-attempt-tag" aria-hidden="true">estimate, not math</span>' : '';
      // m is already &<>-escaped by mdInline's top pass; escQ the reason (it may echo user text).
      return stash(`<span class="${cls}" data-reason="${escQ(why)}" title="${escQ(why)}" aria-label="${escQ('Did not become a pill. ' + why)}">${m}${tag}</span>`);
    });
  }
  s = mdEmph(s);
  // emoji shortcodes
  s = s.replace(/:([a-z0-9_+-]+):/gi, (m, name) => EMOJI[name.toLowerCase()] || m);
  // hashtags: segments are [\w-]+, joined by / for nested tags (#thread/torn-letter).
  // A trailing / is NOT consumed (so "#a/" tags as #a), keeping the slug clean.
  // #827 item 3: the FIRST segment must contain at least one letter — the (?=[\d_-]*[a-zA-Z])
  // lookahead — so a bare number ("#1 priority", "#2024") stays plain text instead of
  // false-positiving into a tag pill; digits elsewhere still tag (#v2, #2024-plans).
  // This rule is mirrored in collectTags, parseSearchQuery/termMatchesNode (now via the extracted
  // tagHit core), isValidTagName, and — since tag inheritance — stripStateTags, which strips
  // ancestor state keywords using the SAME anchoring so a state cannot half-match; change one,
  // change all.
  s = s.replace(/(?<![a-zA-Z0-9])#((?=[\d_-]*[a-zA-Z])[\w-]+(?:\/[\w-]+)*)/g, (_,t) => {
    const col = tagColorOf(t); // #464: an on-brand swatch, hierarchical (nearest configured ancestor)
    return `<a class="hashtag" data-tag="#${t}"${col ? ` data-color="${col}"` : ''} role="button" ${INLINE_CTL} aria-label="Filter by #${t}">#${t}</a>`;
  });
  s = s.replace(/\x00(\d+)\x00/g,(_,i)=>tok[+i]);
  return s;
}
