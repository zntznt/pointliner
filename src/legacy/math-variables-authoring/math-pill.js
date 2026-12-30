
// Why a roll-up found no KEY below its point, and what to do. Pure.
function emptyRollupTip(expr, node, key) {
  // The DEFAULT (direct-children) scope: the props may simply sit deeper. A bare rollup widens by depth
  // (sum(cost, subtree)), NOT the query-only , document/, folder; one that names a scope gets no such tip.
  const bareScoped = new RegExp('\\b(?:sum|avg)\\s*\\(\\s*' + key + '\\s*\\)', 'i').test(expr);
  const widen = bareScoped ? ` Add ", subtree" to include every level below (like sum(${key}, subtree)).` : '';
  // #1200: the points below COMPUTE their values but store no property, and a rollup adds up stored
  // properties. Name that, so a numbers person is not left retyping their own totals.
  return childrenComputePillsNotProp(node, key)
    ? `The points below compute their values with pills, but a rollup adds up stored ${key} properties, not pill results. Give each one a ${key}, like {prop ${key}: 1200}, or declare a variable`
    // #1797: plain numbers at the end of the lines are not a property yet; the door converts them.
    : bareNumberRows(node && node.children)
    ? `The points below end in plain numbers, not ${key} properties. Click + Total on this point to store each number as ${key}.`
    : `No ${key} below this point. Give each point below a ${key}, like {prop ${key}: 1200}, or move the pill onto the parent, or check the property name.${widen}`;
}
// A total goes at the end of its list on paper, but a roll-up reads the points BELOW it, so one written
// beside its rows is always empty. When those rows hold KEY, say so, then only what works from here:
// a button is named when it will be there. Pure but for the help level; null when this is not the case.
function totalBesideTip(expr, node, key, parent) {
  if (!node || !parent || (node.children || []).length || /,\s*self\s*\)/i.test(expr)) return null;
  const k = String(key).toLowerCase(), loose = new RegExp('(?:^|\\s)' + k + '\\s*:\\s*\\S*\\d', 'i');
  let typed = 0, odd = 0, stored = 0;
  const after = parent.children.map(s => {   // the list once every + property has been clicked
    if (s.id === node.id) return s;
    const props = [...(s.props || [])], had = childPropNumber(s, key) !== null;
    let text = String(s.text || ''), f, mine = false;
    while ((f = fieldNudgeKey(text))) { props.push({ key: f.key, val: f.val }); mine ||= f.key.toLowerCase() === k; text = text.replace(/\s*[a-z][\w-]*\s*:\s*-?\d+(?:\.\d+)?\s*$/i, ''); }
    if (had) stored++;
    else if (mine) typed++;
    else if (loose.test(text.replace(/\[\[[^\]]*\]\]/g, ''))) odd++;   // `cost: $80`: it can be a property, but no button offers it
    return { ...s, props };
  });
  if (!typed && !odd && !stored) return null;
  const steps = [], bare = textForDisplay(parent).replace(/\[\[[^\]]*\]\]/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
  const name = stripInlineMd(bare).replace(/\s+/g, ' ').replace(/[\s:.,]+$/, '').trim();
  const on = name && name.length <= 32 ? name : 'the point above them';
  // Rows show their buttons in an outline: not in a search, on a corkboard, or above the open point.
  const doors = isGuided() && !searchQuery && !(parent.cards && parent.id === zoomRoot.id)
    && (zoomRoot.id == null || [parent, ...ancestorsOf(parent)].some(a => a.id === zoomRoot.id));
  if (odd || (typed && !doors)) steps.push(`make each one a property, like {prop ${key}: 80}`);
  else if (typed) steps.push('click each + property');
  const sums = e => plainRollup(foldAggCase(e))?.key.toLowerCase() === k;
  const door = doors && !odd && sums(expr) && totalDoorLabel(parent, key, typed ? after : parent.children);
  const names = expr.replace(/"[^"]*"|[A-Za-z_]\w*\s*\(/g, ' ').match(/(?<![\w.])[A-Za-z_]\w*/g) || [];
  const own = names.some(n => !['self', 'children', 'subtree', 'document', 'folder', 'pi', 'e', 'tau', k].includes(n.toLowerCase()));
  if (parent === root) steps.push('indent them under a point and total them there');
  else if (sums(expr) && (parent.math || []).some(m => sums(m.expr))) steps.push(steps.length ? `${on} totals them` : `${on} already totals them`);
  else steps.push(door ? `click ${door} on ${on}` : `put this formula on ${on}` + (own ? ', with the values it uses' : ''));
  const how = steps.join(', then ');
  return `This pill reads the points below it, and the ${key} numbers are beside it. ${how[0].toUpperCase() + how.slice(1)}.`;
}

// Render a math pill. `opts.preview` renders it for a DIALOG PREVIEW rather than for the document
// (#1181): a preview is `innerHTML` set from a string and nothing is ever wired to it, so the pencil
// and the click invitation are dropped rather than announce an action they cannot perform.
//
// The pencil and the click invitation are each ONE string, hoisted here rather than written out at
// every emission site, so the copies cannot drift.
function renderMathPill(key, m, opts = {}) {
  // The span carries the accessible name, so the pen glyph is decorative and aria-hidden.
  const pencil = opts.preview ? ''
    : `<span class="math-edit" role="button" tabindex="-1" aria-label="Edit formula and number format" title="Edit formula and number format"><i class="fa-solid fa-pen" aria-hidden="true"></i></span>`;
  // Give a rollup total a VISIBLE front door to Explain this number (P2, #1321): a magnifier beside
  // the pencil that opens the same breakdown, so a click is not the format editor alone. It carries the
  // .math-edit class so it inherits the hover-reveal, focus and keyboard-activation the pencil already has;
  // .math-explain is only the click hook. Gated to auditable rollups (the shape the breakdown
  // reads), so a plain {= 2*pi*r} keeps just the pencil. Suppressed in a non-interactive preview.
  const explain = (opts.preview || !isAuditableAgg(m && m.expr)) ? ''
    : `<span class="math-edit math-explain" role="button" tabindex="-1" aria-label="Explain this number" title="Explain this number: see every point that went into it"><i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i></span>`;
  // The format-door signpost (#946): the pill's tip and aria both name what a click reaches. In a
  // preview there is nothing to reach, so the clause goes and the label states the value alone.
  const editTip = opts.preview ? '' : ' Click to edit the formula or number format.';   // leading space: with the clause gone, a preview's accessible name must not end in one
  if (!m) return `<span class="math-roll math-bad" data-key="${escQ(key)}" aria-label="Math (missing data)"><span class="math-ico"><i class="fa-solid fa-calculator" aria-hidden="true"></i></span> ?</span>`;
  // Recompute with current vars so math stays live when variables change; expand
  // sum/avg/count(prop) against the point being rendered so subtree aggregation
  // stays live as children change (cookieNode = the current render node).
  // Scope = doc vars, then ANCESTOR props (farthest → nearest), then the render node's OWN
  // props on top (resolveNodeScope, #461 — the ancestor-inheritance half; #460 shipped own-node).
  // So a `{= STR + 2}` pill on a scene under a `STR:14` character point reads 16, and its own
  // `STR:` (if any) still wins. A no-prop node + no-prop ancestors yields renderVarMap unchanged.
  const vmap = (renderPosVarMap && renderPosVarMap.get(key)) || renderVarMap;   // #767: vars visible AT this pill's position
  // a generative math pill ({= 1d6+2}) evaluates its FROZEN roll (m.rolled), never the raw m.expr — so a
  // re-render is stable and only a click re-rolls. Props/vars in the frozen form stay live (only the die
  // was substituted). A gen pill with no frozen form (corrupt/old) falls back to m.expr → a loud #ERR.
  const evalSrc = m.gen ? (m.rolled || m.expr) : m.expr;
  const expr = expandAggExpr(evalSrc, cookieNode, vmap);   // vmap: base.col column totals read the positional map
  const scope = resolveNodeScope(cookieNode, ancestorsOf(cookieNode), vmap);
  const fresh = evalMath(expr, scope);          // positional: vars visible at this node, own props on top
  if (fresh === null) {
    // The live recompute failed — a referenced variable became unresolvable (deleted,
    // cyclic, or redeclared non-numeric). Surface the failure with its reason rather
    // than the stale last-good m.result (UXP-34); the pill stays clickable so the user
    // can fix the reference (`math-err`, unlike `math-bad`, keeps the edit affordance).
    const reason = mathErrorReason(expr, scope, _varCycles, globalVarMap);   // globalVarMap → distinguish a forward ref ("declared later") from a typo
    const label = reason ? `#ERR (${reason})` : '#ERR';
    const phrase = mathReasonPhrase(reason, expr);
    // The min/max depth trap gets its own tip, ahead of the generic one: `min(cost, 2)` reads as a
    // depth by analogy with sum(cost, 2) and is not one, and the generic "uses an unknown name"
    // sends the reader hunting for a typo in a property that is spelled correctly and really is
    // below them. Name the trap and the door in the same breath.
    const depthProp = depthExtremalProp(expr, cookieNode, scope);
    const tip = depthProp
      ? `min and max take a word scope, not a depth number. min(${depthProp}, 2) is the smaller of `
        + `${depthProp} and 2. To reach every level below, write min(${depthProp}, subtree).`
      : phrase ? `This uses ${phrase}. Click to edit.` : 'This can\'t be computed. Click to edit.';
    return `<span class="math-roll math-err" data-key="${escQ(key)}" contenteditable="false" tabindex="-1" title="${escQ(tip)}" data-recipe="${escQ(tip)}"`
      + ` aria-label="Math ${escQ(m.expr)} shows ${escQ(label)}. ${escQ(tip)}">`
      + `<span class="math-ico"><i class="fa-solid fa-calculator"></i></span>`
      + `<span class="math-expr">${escHtml(m.expr)}</span>`
      + `<span class="math-eq">=</span>`
      + `<span class="math-result">${escHtml(label)}</span>`
      + `</span>`;
  }
  const display = formatMathDisplay(fresh, m.expr, rollupFmt(cookieNode, m.expr, m.fmt));   // #946: grouping + optional per-pill format; #1666: an h:mm column's total reads h:mm
  // A comparison / boolean pill ({= score >= 60}) computes 1 or 0, which reads poorly as a bare
  // "1"/"0" (#1332). When the expression is a TEST (a comparison
  // or and/or/not/xor) AND the value is exactly 1 or 0, show a pass/fail glyph instead of the number. A numeric
  // result that merely passes through a comparison sub-term (e.g. (a>b)+2 → 2) is not 0/1, so it stays a number;
  // moon/date displays are excluded. Assistive tech gets the words, not the glyph.
  // A CHOOSER returns the value it picked, not a truth value, and 0 is the standard "else" (#1572).
  // The test below looks for a comparison ANYWHERE in the expression, so without this exclusion
  // `{= if(stock>0, price, 0)}` would show `= ✗` for what is really a price of 0 (and dispVal
  // discards m.fmt, so formatting it as $0.00 would not help).
  const isChooser = isChooserExpr(m.expr);
  const isBoolPill = (fresh === 0 || fresh === 1) && !isChooser && !isMoonExpr(m.expr) && !isDateExpr(m.expr)
    && (/(?:[<>]=?|[=!]=)/.test(m.expr) || /\b(?:and|or|not|xor)\s*\(/i.test(m.expr));
  const dispVal = isBoolPill ? (fresh === 1 ? '✓' : '✗') : display;
  const ariaVal = isBoolPill ? (fresh === 1 ? 'true' : 'false') : display;
  const boolCls = isBoolPill ? (fresh === 1 ? ' math-bool-true' : ' math-bool-false') : '';
  // 4c: a folder-scoped reducer (`…, folder)` after a quoted query) mixes the live doc with
  // other documents AS SAVED — say so in the tooltip/aria so the staleness is visible (P4).
  const folderTip = /"[^"]*"\s*,[^)]*\bfolder\s*\)/.test(foldAggCase(m.expr))
    ? (workspaceIndex?.roots ? ' Folder totals count other documents as saved.' : ' This document only — no folder connected.') : '';
  // UXP-232: count("is:blocked") returns 0, not null, so the math-err branch never fires and this
  // renders as a confident success. A number sitting in a document reads as computed truth, which
  // makes this the surface where a wrong answer persists longest. The reason belongs on the PILL,
  // not in the number: a reducer can sit mid-expression, so there is no number to replace.
  // Every quoted argument is a search, so ask searchTermProblems about each one.
  const queryTip = [...m.expr.matchAll(/"([^"]*)"/g)]
    .flatMap(q => searchTermProblems(parseSearchQuery(q[1]), { states: [...knownStates()] }))
    .map(p => ' ' + p.message).join('');
  // #557: a sum/avg that matched no property renders 0, indistinguishable from a real computed 0.
  // Surface it as a muted "nothing matched" state with the prop name. Display-only:
  // the computed value is unchanged; count() (honest 0) and min/max (±∞) are excluded by the core.
  const emptyProp = firstEmptyRollup(m.expr, cookieNode, { extrema: true })   // #1171: display cue covers min/max too
    || emptyExtremalProp(m.expr, fresh);   // #1449: …and the QUOTED-search form of min/max, which its regex cannot see
  if (emptyProp) {
    const beside = totalBesideTip(m.expr, cookieNode, emptyProp, cookieNode && parentOf(cookieNode.id));
    const tip = (beside || emptyRollupTip(m.expr, cookieNode, emptyProp)) + folderTip;
    return `<span class="math-roll math-empty" data-key="${escQ(key)}" contenteditable="false" tabindex="-1" title="${escQ(tip)}" data-recipe="${escQ(tip)}"`
      + ` aria-label="Math ${escQ(m.expr)}: nothing matched. ${escQ(tip)}">`
      + `<span class="math-ico"><i class="fa-solid fa-calculator"></i></span>`
      + `<span class="math-expr">${escHtml(m.expr)}</span>`
      + `<span class="math-eq">=</span>`
      + `<span class="math-result">${escHtml(display)}</span>`
      + `<span class="math-empty-mark" aria-hidden="true">${beside ? `no ${escHtml(emptyProp)} below` : 'nothing matched'}</span>`
      + explain
      + pencil
      + `</span>`;
  }
  // A finite expression that evaluated to ±Infinity is a divide-by-zero (n/0): evalMath returns it as a
  // "valid" number, but ∞ tells the user nothing to DO (the same argument #1171 makes for an empty min/max
  // ±∞, handled just above). Route it to the math-err chrome with a reason instead of a confident ∞. Placed
  // AFTER the empty-rollup guard so a genuinely-empty min/max keeps its own "nothing matched" cue.
  if (!Number.isFinite(fresh)) {
    const label = '#ERR (divide by zero)';
    const tip = 'This has no number: it divides by zero. Click to edit.';
    return `<span class="math-roll math-err" data-key="${escQ(key)}" contenteditable="false" tabindex="-1" title="${escQ(tip)}" data-recipe="${escQ(tip)}"`
      + ` aria-label="Math ${escQ(m.expr)} shows ${escQ(label)}. ${escQ(tip)}">`
      + `<span class="math-ico"><i class="fa-solid fa-calculator"></i></span>`
      + `<span class="math-expr">${escHtml(m.expr)}</span>`
      + `<span class="math-eq">=</span>`
      + `<span class="math-result">${escHtml(label)}</span>`
      + `</span>`;
  }
  // #914: a quoted query reducer on a LEAF point (no descendants) can only return the identity —
  // almost always a dashboard pill dropped on a leaf. Name it (P4, reusing the math-empty chrome)
  // and point at the two fixes, instead of a silent number that reads as broken.
  if (queryReducerLeaf(m.expr, cookieNode)) {
    // Make the cue LOUD and specific (#1331), since a faint "0 in scope" reads as a real 0: run the SAME reducer over the whole
    // document (expandAggExpr against root), and when it would find matches, show that number and the one-word
    // fix right in the mark, so a silent 0 becomes "0 here · N in document". A search reducer on a leaf is
    // almost certainly a misplaced dashboard pill, so this never fires on a real subtree total.
    const docVal = evalMath(expandAggExpr(m.expr, root, vmap), scope);
    const hasDoc = Number.isFinite(docVal) && docVal !== 0 && docVal !== fresh;
    const docStr = hasDoc ? formatMathResult(docVal) : '';
    // UXP-232: an unreadable filter LEADS, because "no points below this one" is itself the wrong
    // explanation when the query could not be read — the scope is not what went wrong. Same
    // precedence the roll pill applies to its "nothing matched yet".
    const tip = (queryTip ? queryTip.trim() + ' ' : '')
      + (hasDoc
        ? `This counts only the points BELOW this one (none). Add ", document" inside the search to count all ${docStr} across the document (", folder" for the whole folder).`
        : 'No points below this one to search. Move the pill onto a parent, or add ", document" to search the whole document (", folder" for the whole folder).');
    const mark = hasDoc ? `0 here · ${docStr} in document` : '0 in scope';
    return `<span class="math-roll math-empty" data-key="${escQ(key)}" contenteditable="false" tabindex="-1" title="${escQ(tip)}" data-recipe="${escQ(tip)}"`
      + ` aria-label="Math ${escQ(m.expr)}: ${hasDoc ? `0 below this point, ${escQ(docStr)} in the document` : 'nothing in scope'}. ${escQ(tip)}">`
      + `<span class="math-ico"><i class="fa-solid fa-calculator"></i></span>`
      + `<span class="math-expr">${escHtml(m.expr)}</span>`
      + `<span class="math-eq">=</span>`
      + `<span class="math-result">${escHtml(display)}</span>`
      + `<span class="math-empty-mark" aria-hidden="true">${escHtml(mark)}</span>`
      + explain
      + pencil
      + `</span>`;
  }
  // #950: a words(subtree)/words(children) count on a childless point can only ever count its own
  // line — almost always the pill sits on a heading while the prose is a SIBLING. Cue it (reusing
  // the math-empty chrome) instead of a small number that reads as a correct total.
  if (wordsScopeLeaf(m.expr, cookieNode)) {
    const tip = 'No points below this one to count. Nest the text under this point, or count this point only with words(self).';
    return `<span class="math-roll math-empty" data-key="${escQ(key)}" contenteditable="false" tabindex="-1" title="${escQ(tip)}" data-recipe="${escQ(tip)}"`
      + ` aria-label="Math ${escQ(m.expr)}: nothing below to count. ${escQ(tip)}">`
      + `<span class="math-ico"><i class="fa-solid fa-calculator"></i></span>`
      + `<span class="math-expr">${escHtml(m.expr)}</span>`
      + `<span class="math-eq">=</span>`
      + `<span class="math-result">${escHtml(display)}</span>`
      + `<span class="math-empty-mark" aria-hidden="true">nothing below</span>`
      + pencil
      + `</span>`;
  }
  // A rollup computed AROUND a hole (#1503): aggHasSkippedValues (#809) reports a child whose value
  // was dropped (a `cost` reading `£850`), so the short total must not wear the plain success chrome.
  // P4: never silently pass a sum computed around the hole.
  //
  // A CUE, not an error. The partial total is real and the reader wants it, so this reuses the
  // math-empty cue chrome and keeps the number legible rather than withholding it. A child with no
  // such property at all is NOT a hole and is not flagged: aggHasSkippedValues already draws that
  // line (it requires a present, non-empty, unparseable value), and auditAgg's "no cost" rows are
  // the ordinary case of a point that simply has no cost. Measured both ways.
  if (aggHasSkippedValues(cookieNode, m.expr)) {
    // aggHasSkippedValues is the cheap gate; the walk only runs on the rare pill that has a hole.
    const audit = auditAgg(cookieNode, m.expr);
    const skipped = (audit?.missing || []).filter(x => x.reason === 'not a number');
    const n = skipped.length;
    const prop = audit?.prop || 'value';
    const names = skipped.slice(0, 2).map(x => x.title).filter(Boolean);
    const who = names.length ? ` (${names.join(', ')}${n > names.length ? ' and others' : ''})` : '';
    const tip = `${n} point${n === 1 ? '' : 's'} below this one ${n === 1 ? 'has a' : 'have a'} ${prop} that is not a number${who}`
      + `, so ${n === 1 ? 'it is' : 'they are'} left out of this total. Open Explain this number to see which, or make ${n === 1 ? 'that value a plain number' : 'those values plain numbers'}.`;
    return `<span class="math-roll math-partial" data-key="${escQ(key)}" contenteditable="false" tabindex="-1" title="${escQ(tip)}" data-recipe="${escQ(tip)}"`
      + ` aria-label="Math ${escQ(m.expr)} = ${escQ(ariaVal)}, a partial total. ${escQ(tip)}">`
      + `<span class="math-ico"><i class="fa-solid fa-calculator"></i></span>`
      + `<span class="math-expr">${escHtml(m.expr)}</span>`
      + `<span class="math-eq">=</span>`
      + `<span class="math-result">${escHtml(dispVal)}</span>`
      + `<span class="math-empty-mark" aria-hidden="true">${n} not counted</span>`
      + explain
      + pencil
      + `</span>`;
  }
  // Value-only display (opt-in per pill, m.bare): render JUST the computed value, chrome-free, so
  // it reads as part of the prose or heading instead of a monospace `expr = value` capsule (the
  // "make numbers look like writing" ask). Only the successful branch is bare — an #ERR or empty
  // rollup above already returned its loud state, so a failure can never hide behind a bare number.
  // The recipe stays in node.text and shows again on edit; the pill keeps its key, focus, aria
  // (which still names the full expr for assistive tech), and click-to-edit.
  // #1333: this is the successful-number path (the #ERR / empty branches returned above). If it is showing a
  // long ugly decimal and the author set no format, teach the round-it door once (Guided-only).
  // #1584: noted, not fired. A renderer is a string builder; the paint that shows this pill says it.
  if (!isBoolPill && !m.fmt && !opts.preview && isLongDecimal(display)) _longDecimalShown = display;
  // a generative math pill re-rolls on a body click (the pencil still edits) — the dice/pick-var
  // gesture. Its class drives the re-roll cursor; its tip names the gesture instead of "click to edit".
  const genCls = m.gen ? ' math-gen' : '';
  const gTip = m.gen ? ' Click to re-roll; edit with the pencil.' : editTip;
  if (m.bare) {
    return `<span class="math-roll math-bare${boolCls}${genCls}" data-key="${escQ(key)}" contenteditable="false" tabindex="-1" title="${gTip.trim()}${escQ(folderTip)}${escQ(queryTip)}" data-recipe="${escQ(`${m.expr} = ${dispVal}`)}"`
      + ` aria-label="Math ${escQ(m.expr)} = ${escQ(ariaVal)}.${escQ(folderTip)}${escQ(queryTip)}${gTip}">`
      + `<span class="math-result">${escHtml(dispVal)}</span>`
      + explain
      + pencil
      + `</span>`;
  }
  // Edit pencil for visual consistency with every other pill. Math is single-gesture
  // (body-click also edits), so the pencil routes to the same editMath via the .math-roll
  // click handler — a consistent affordance, not a new gesture. Hover-revealed like the rest.
  return `<span class="math-roll${boolCls}${genCls}" data-key="${escQ(key)}" contenteditable="false" tabindex="-1" title="${gTip.trim()}${escQ(folderTip)}${escQ(queryTip)}" data-recipe="${escQ(`${m.expr} = ${dispVal}`)}"`
    + ` aria-label="Math ${escQ(m.expr)} = ${escQ(ariaVal)}.${escQ(folderTip)}${escQ(queryTip)}${gTip}">`
    + `<span class="math-ico"><i class="fa-solid fa-calculator"></i></span>`
    + `<span class="math-expr">${escHtml(m.expr)}</span>`
    + `<span class="math-eq">=</span>`
    + `<span class="math-result">${escHtml(dispVal)}</span>`
    + explain
    + pencil
    + `</span>`;
}
