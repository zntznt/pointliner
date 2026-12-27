

// ═══════════════════ DOMAIN: Command menus & dialog shell ═══════════════════
// ─── slash commands ───────────────────────────────────────────────────────────

const slashMenu = document.getElementById('slash-menu');
let slashState = null;
// "open" = slashState exists, NOT the visible .on class — so in lean mode (where the panel never
// renders / never gets .on) the keydown routing (arrows/Enter/Esc) still fires. The panel's own
// visibility is a separate concern (positionSlashMenu adds .on only when not lean).
function isSlashMenuOpen() { return slashState != null; }
slashMenu.addEventListener('mousedown', e => e.preventDefault());

// "/" opens the point-level menu, "@" opens the inline-insert menu.
// Does a DELIBERATE sigil insertion need a separating space first? The trigger regex below
// only fires after start-of-text, whitespace or a closing brace, so anywhere else the sigil glues
// itself to the preceding token and the menu can never open -- and, because the glued `@` stays in
// the text, it never opens again for that insertion either. The condition is NOT "after a word
// character": `Buy milk,` and `Buy (` are dead the same way (#1516).
// Pure.
function insertSigilNeedsSpace(text, off) {
  const t = String(text ?? '');
  const i = Math.max(0, Math.min(Number.isFinite(+off) ? +off : 0, t.length));
  return i > 0 && !/[\s}]/.test(t[i - 1]);
}

// `opts.force` = a BUTTON asked for this menu, so the bare-trigger carve-out below does not apply.
// #1108 suppresses a lone mid-text `@` because typed punctuation is not a command, but a control
// named "Insert a pill" is not punctuation (#1516).
let _dismissedRun = null;   // { id, offset } of a trigger whose command window was cancelled mid-word
function checkSlash(content, nodeId, opts) {
  const pos = getCaretOffset(content);
  const before = editableText(content).slice(0, pos);
  // The query is the word after the trigger, plus — for the arg-taking verbs — an
  // optional ":value". The value runs to end-of-line (`.*`), so a space-bearing value
  // (`/check:sum(cost) <= budget`, `/alias:wyrm, drake`) stays one slash token; for a
  // non-opted-in verb the colon-tail is dropped below, so this greediness is inert
  // there (a space-free date like `/due:tomorrow` is captured the same either way).
  // `}` is a command position too: a `/`/`@` typed right after an unfolded pill's closing
  // brace ({= sum(cost)}/base) must open the menu, not stay glued to the pill as literal text. The
  // no-match branch below hides the menu, so a stray `}/2` in prose just flashes and closes (safe) (#919).
  const m = before.match(/(^|[\s}])([/@])(\w*(?::.*)?)$/);
  if (!m) { _dismissedRun = null; hideSlashMenu(); return; }
  const trigger = m[2];
  const rawQuery = m[3];                                // what the regex captured (orig case)
  // The trigger char sits right before the captured query; pin the offset to that
  // position so it stays correct even when we trim a non-arg ":value" off the query.
  const slashOffset = pos - rawQuery.length - 1;
  // Cancelled mid-word, it stays shut while that word is typed on; past it, or retyped, it opens again.
  if (_dismissedRun?.id === nodeId && _dismissedRun.offset === slashOffset && !opts?.force) { hideSlashMenu(); return; }
  // Prose-mode carve-out: inside a PARAGRAPH the `/` block menu triggers only at the very
  // start of the text. Mid-prose, a typed "3 / 4" or a "/" on a fresh inner line would pop
  // the menu — and Enter (which means LINE BREAK in a paragraph, the sanctioned P1 exception)
  // would apply the highlighted command and convert the whole multi-line paragraph to a
  // Bullet, destroying it. In prose you type freely; new structure is Shift+Enter (a new
  // point) then `/`. The `@` insert menu stays live everywhere (inline pills belong in prose).
  // A BARE trigger mid-text is punctuation, not a command (#1108). At the start of a point
  // a lone `/` still opens on the trigger alone (that is the Guided command line, and it is where
  // it is meant to be used); mid-text it takes at least one word character, so `/todo` still works
  // and " / " never fires. This is the discipline `#` and `:` already have: their pool is real
  // existing tags, so a bare trigger matches nothing and stays quiet. A `/` matches EVERY command
  // when the query is empty, so the "no matches -> hide" branch below can never fire for it.
  if (slashOffset !== 0 && !rawQuery && !(opts && opts.force)) { hideSlashMenu(); return; }
  if (m[2] === '/' && slashOffset !== 0 && nodeById(nodeId)?.type === 'para') { hideSlashMenu(); return; }
  const { query, hasArg, rawArg, matchWord } = parseSlashQuery(rawQuery, trigger);
  const pool = trigger === '@' ? INSERT_CMDS : blockCmdsPool();
  // "start" is an alias of the single "due" (Schedule) command so /start:VALUE has a
  // menu door too; the actual key (due vs start) is read from the query at apply time.
  // A command matches on its id, its label, or a `keys` synonym. `keys` are hidden aliases
  // (never rendered — search-only) so a pill answers the natural word for it in ITS OWN door:
  // @calc / @sum / @hp / @convert all find the Math or Meter pill. Aliases never cross doors —
  // `/` stays "turn this point into something", `@` stays "insert at the caret" (and { is grammar).
  // Block commands carry no keys → their matching is unchanged.
  const matches = pool.filter(c =>
    c.id.startsWith(matchWord) || c.label.toLowerCase().includes(matchWord) || (c.keys || []).some(k => k.startsWith(matchWord))
  );
  if (!matches.length) { hideSlashMenu(); return; }
  // When a ":value" was typed, keep the exact-id verb selected (so Enter applies it)
  // rather than whatever fuzzy-matches the label. matchWord maps start→due; the others
  // (check/alias/template) match their own id.
  // #1114: the ranking is a pure core (slashActiveIdx) so it can be tested against the real pool.
  // The checkbox stays one keystroke away: it carries keys ['task','tick'] and the label "To-do",
  // so /task and /tick still select it directly, and it remains the next row here.
  const activeIdx = slashActiveIdx(matches, matchWord, hasArg);
  slashState = { nodeId, content, slashOffset, query, rawArg, activeIdx, matches, trigger };
  // LEAN FLOOR: in lean mode the menu is logically open (slashState set → keydown routing + slashApply
  // work) but renders NOTHING — type the command blind, Enter fires it. In guided mode, render + place
  // the panel as usual. Either way slashState is live, so the blind path and the visible path share the
  // exact same apply logic.
  if (isGuided()) { hideSlashMenu(); builderState = { nodeId, content, trigger, offset: slashOffset, query, rawArg }; openBuilder(trigger); return; }
  if (!isLean()) { renderSlashMenu(); positionSlashMenu(content, slashOffset); }
  else renderLeanSlashTip();   // lean: no menu, but a one-line status tip of the current match (+ AT announce)
}

// Footer content for the / and @ menus: a one-line description plus, when the
// command has example syntax, a monospace example line beneath it.
function slashFooterHTML(cmd, trigger) {
  if (!cmd) return '';
  let html = `<span class="sf-desc">${escHtml(cmd.desc || '')}</span>`;
  if (cmd.ex) html += `<span class="sf-ex">${escHtml(cmd.ex)}</span>`;
  if (trigger === '/') html += `<span class="sf-tip">Type @ to insert a pill like dice, links or variables…</span>`;
  else if (trigger === '@') html += `<span class="sf-tip">Type / to change what this point is</span>`;
  return html;
}

function renderSlashMenu() {
  if (!slashState) return;
  slashMenu.innerHTML = '';
  const list = document.createElement('div'); list.id = 'slash-menu-list';
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', slashState.trigger === '/' ? 'Point commands' : 'Insert commands');
  let footer; // referenced by mouseenter closures below; assigned after the loop
  const items = [];
  let lastSection = null;
  slashState.matches.forEach((cmd, i) => {
    const section = cmd.section || 'Format';
    if (section !== lastSection) {
      const hdr = document.createElement('div');
      hdr.className = 'slash-section'; hdr.textContent = section;
      list.appendChild(hdr); lastSection = section;
    }
    const item = mkCmdItem({ fa:cmd.fa, fb:cmd.icon }, cmd.label, cmd.desc,
      () => { slashState.activeIdx = i; slashApply(); }, i === slashState.activeIdx);
    item.addEventListener('mouseenter', e => {
      if (!realHover(e)) return;
      slashState.activeIdx = i;
      items.forEach((it, j) => {
        it.classList.toggle('hi', j === i);
        it.querySelector('.cmd-icon').classList.toggle('accent', j === i);
      });
      if (footer) footer.innerHTML = slashFooterHTML(cmd, slashState.trigger);
    });
    item.setAttribute('role', 'option');
    item.id = 'sf-opt-' + i;
    item.setAttribute('aria-selected', String(i === slashState.activeIdx));
    items.push(item);
    list.appendChild(item);
  });
  slashState.content?.setAttribute('aria-activedescendant', 'sf-opt-' + slashState.activeIdx);
  slashState.content?.setAttribute('aria-controls', 'slash-menu-list');
  slashMenu.appendChild(list);
  footer = document.createElement('div'); footer.className = 'slash-footer';
  footer.innerHTML = slashFooterHTML(slashState.matches[slashState.activeIdx], slashState.trigger);
  slashMenu.appendChild(footer);
  slashMenu.classList.add('on');
  list.querySelector('.hi')?.scrollIntoView({ block: 'nearest' });
}

function positionSlashMenu(content, slashOffset) {
  // Walk the DOM to find the text node and raw offset for the given logical offset.
  let rem = slashOffset, targetNode = null, targetRawOff = 0;
  function walk(node) {
    if (targetNode) return;
    if (node.nodeType === 3) {
      const raw = node.nodeValue;
      let logical = 0, i = 0;
      for (; i < raw.length; i++) {
        if (raw[i] !== '​') {
          if (logical === rem) { targetNode = node; targetRawOff = i; return; }
          logical++;
        }
      }
      rem -= logical; return;
    }
    if (node.nodeType !== 1) return;
    if (node.dataset?.token) { rem -= node.dataset.token.length; return; }
    if (node.nodeName === 'BR') { rem -= 1; return; }
    for (const c of node.childNodes) walk(c);
  }
  for (const c of content.childNodes) walk(c);
  if (!targetNode) { slashMenu.style.left='0'; slashMenu.style.top='0'; return; }
  const range = document.createRange();
  range.setStart(targetNode, targetRawOff);
  range.setEnd(targetNode, Math.min(targetRawOff + 1, targetNode.length));
  const rect = range.getBoundingClientRect();
  placePopup(slashMenu, rect);
}

// LEAN MODE: the / @ menu renders nothing, but a fully-blind menu is a trap (
// AT gets no announced option, power-users get no confirmation before Enter). So in lean we show a tiny
// one-line STATUS readout of the match Enter will insert (not a menu/submenu — no list, no navigation
// chrome, pointer-events off), positioned at the caret, and ALSO push it to #a11y-live so AT speaks it.
const leanSlashTip = document.getElementById('lean-slash-tip');
// #1660: what the tip last spoke. slashState is rebuilt every keystroke, so this lives outside it and
// hideSlashMenu clears it: an argument typed after /check is not a new match, a reopened menu is.
let _leanSlashSaid = null;
function renderLeanSlashTip() {
  if (!slashState || !leanSlashTip) return;
  const { matches, activeIdx, content, slashOffset } = slashState;
  const cmd = matches[activeIdx];
  if (!cmd) { leanSlashTip.classList.remove('on'); return; }
  const pos = activeIdx + 1, total = matches.length;
  leanSlashTip.innerHTML = `<b>${escHtml(cmd.label)}</b>${total > 1 ? ` <span>${pos}/${total}</span>` : ''} <span>↵ insert</span>`;
  leanSlashTip.classList.add('on');
  // position at the caret, reusing the same range walk as positionSlashMenu (via a shared placement)
  placeAtCaret(leanSlashTip, content, slashOffset);
  const msg = `${cmd.label}${total > 1 ? `, ${pos} of ${total}` : ''}. Enter to insert.`;
  if (msg !== _leanSlashSaid) announce(msg);
  _leanSlashSaid = msg;
}
// shared caret-anchored placement for a fixed-position element (menu + lean tip use it)
function placeAtCaret(el, content, slashOffset) {
  let rem = slashOffset, targetNode = null, targetRawOff = 0;
  (function walk(node) {
    if (targetNode) return;
    if (node.nodeType === 3) {
      const raw = node.nodeValue; let logical = 0;
      for (let i = 0; i < raw.length; i++) {
        if (raw[i] !== '​') { if (logical === rem) { targetNode = node; targetRawOff = i; return; } logical++; }
      }
      rem -= logical; return;
    }
    if (node.nodeType !== 1) return;
    if (node.dataset?.token) { rem -= node.dataset.token.length; return; }
    if (node.nodeName === 'BR') { rem -= 1; return; }
    for (const c of node.childNodes) walk(c);
  })(content);
  if (!targetNode) { el.style.left = '0'; el.style.top = '0'; return; }
  const range = document.createRange();
  range.setStart(targetNode, targetRawOff);
  range.setEnd(targetNode, Math.min(targetRawOff + 1, targetNode.length));
  const rect = range.getBoundingClientRect();
  placePopup(el, rect);
}

function slashMove(dir) {
  if (!slashState) return;
  const n = slashState.matches.length;
  slashState.activeIdx = (slashState.activeIdx + dir + n) % n;
  if (isLean()) renderLeanSlashTip(); else renderSlashMenu();
}

let _slashApplyContent = null;   // #1464 B3: see slashApply
function slashApply() {
  if (!slashState) return;
  if (slashState.cell) { cellSlashApply(); return; }
  const { nodeId, content, slashOffset, activeIdx, matches, trigger, query, rawArg, stripLen, tailInsert } = slashState;
  const cmd = matches[activeIdx];
  // Remember the point this command is acting on, because in a moment nothing else will
  // know it. applyBuilder calls closeBuilder() BEFORE delegating here, and hideSlashMenu below
  // nulls slashState on the way in -- so a verb that opens a dialog reaches its return-target
  // capture with the builder gone, slashState gone and focus on <body> (#1464 B3).
  // Deliberately not cleared: the next apply overwrites it, so it is stale for at most one command,
  // and dialogReturnTarget only reads it when it is still a connected point AND focus has nowhere
  // better to go -- where naming the last point acted on beats naming <body>.
  _slashApplyContent = content || null;
  hideSlashMenu();
  // strip the trigger char + exactly the query checkSlash settled on (its length
  // matches the source text regardless of case). For a date verb the query includes
  // the ":value" suffix (e.g. "due:tomorrow"); for other verbs a trailing ":x" was
  // already excluded from the query, so it stays in the node text.
  // `stripLen` decouples HOW MUCH TEXT to remove from WHAT THE QUERY SAYS. They are the same
  // on the inline path (the verb was typed into the point), but differ when the builder delegates
  // here: there the query was typed into the builder's search box, so the point holds only the
  // trigger char. Absent, it falls back to query.length (#1106).
  // node.text at the FOLDED offset, never editableText(content) (#1396). The builder delegates here
  // for every `/` block command, and by then it has taken focus, so the row refolded and rendered:
  // editableText would return the pill's glyphs, not the string slashOffset indexes. The
  // INLINE door (non-Guided, caret never leaves the point) reaches the same line, and there the node
  // is still unfolded, where foldedOffsetFor is the identity -- one rule, both doors.
  const node = nodeById(nodeId);
  const currentText = node ? builderSpliceText(node) : editableText(content);
  const spliceAt = node ? builderSpliceOffset(node, slashOffset) : slashOffset;
  const { text: newText } = stripTriggerRun(currentText, spliceAt, stripLen ?? query.length, tailInsert || '');
  if (node) {
    node.text = newText;
    content.innerHTML = editModeHTML(node);
  }
  // restore the caret where the trigger char was, as the open point counts it
  const stood = node ? unfoldedPrefixLen(node, node.text.slice(0, spliceAt)) : slashOffset;
  content.focus();   // before the caret: only Chromium focuses a point by selecting in it
  try { setCaretByOffset(content, stood); } catch(_) {}
  // /base and @table both open the SHARED grid size picker (swapped into this same
  // popup) before creating anything; the confirm callback does the actual work.
  if (trigger !== '@' && cmd.id === 'base') {
    // LEAN FLOOR: /base:3x4 creates that grid inline (no picker); a bare /base defaults to 3x3
    // directly. The size picker stays the higher-verbosity door (via @table, which keeps it).
    const bs = parseBaseSlash(query);
    createBaseAt(nodeId, bs ? bs.rows : 3, bs ? bs.cols : 3);
    return;
  }
  // /template opens the template picker (a dialog), which stamps the chosen subtree
  // as a new point here. Structural, like /base — the picker callback does the work.
  // /template:NAME stamps that named template directly, skipping the picker; an
  // unknown name flashes why (P4), never silently does nothing.
  if (trigger !== '@' && cmd.id === 'template') {
    const name = (rawArg || '').trim();
    if (name) {
      if (findTemplate(mergedTemplates(), name)) stampTemplate(nodeId, name);   // #583: resolves pack templates too
      else flashHint('No template named “' + name + '”. Save one from a point’s menu first.');
      return;
    }
    openTemplatePicker(nodeId);
    return;
  }
  // LEAN FLOOR: /savetemplate:NAME snapshots this point's subtree as a named template inline (no
  // dialog); a bare /savetemplate opens the name dialog (the higher-verbosity door). Mirrors the
  // openSaveTemplateDialog write (deep-clone with fresh ids + upsertTemplate).
  if (trigger !== '@' && cmd.id === 'savetemplate') {
    const name = (rawArg || '').trim();
    if (name) {
      const cur = nodeById(nodeId); if (!cur) return;
      pushUndo();
      root.templates = upsertTemplate(root.templates, name, deepCloneNodeNewIds(cur));
      markDirty();
      flashHint('Saved template “' + name + '”.');
      return;
    }
    openSaveTemplateDialog(nodeId);
    return;
  }
  // LEAN FLOOR: /refile:TITLE moves this point's subtree under the matching point inline (no picker);
  // /refile:top lifts it to the top level. An unmatched title flashes why (P4), never a silent no-op.
  // refileNodeTo carries the self/descendant guards, so a bad target can't corrupt the tree. Bare
  // /refile opens the tree picker (the higher-verbosity door). The flash names where it landed.
  if (trigger !== '@' && cmd.id === 'refile') {
    const title = (rawArg || '').trim();
    if (title) {
      const targetId = resolveRefileTarget(title, nodeId);
      if (!targetId) { flashHint('No point named “' + title + '” to refile under.'); return; }
      refileNodeTo(nodeId, targetId);
      return;
    }
    openRefileDialog(nodeId);
    return;
  }
  if (trigger === '@' && cmd.id === 'table') {
    openSizePicker(content, slashOffset, (rows, cols) => {
      const n = nodeById(nodeId); if (!n) return;
      const ed = document.querySelector(`.node-content[data-id="${nodeId}"][data-editing]`);
      const off = Math.min(ed ? getCaretOffset(ed) : n.text.length, n.text.length);
      applyBlockInsertion(nodeId, off, starterTableText(rows, cols));
    });
    return;
  }
  if (trigger !== '@' && cmd.id === 'due') {
    // Keyboard bridge: "/due:tomorrow" or "/start:2026-07-01" sets the date inline,
    // skipping the dialog. A bare "/due" opens the Schedule dialog (guided/standard) or
    // writes the typed stub (lean) — see the bare-verb branch below.
    const ds = parseDateSlash(query);
    if (ds) {
      if (parseDueDate(ds.raw) === null) {                     // P4: invalid value isn't silently dropped
        flashHint('Not a valid date: ' + ds.raw + '. ' + dateFormsHint());
        return;
      }
      // LEAVE edit mode before mutating + rendering: a still-editing node's
      // blur-during-render would exitEdit-clobber node.text back to the pre-strip
      // buffer (the /due:val token would reappear). Mirrors the @table path above.
      const ed = document.querySelector(`.node-content[data-id="${nodeId}"][data-editing]`);
      if (ed) ed.blur();
      const cur = nodeById(nodeId); if (!cur) return;
      pushUndo();
      setDateProp(cur, ds.key, ds.raw);
      markDirty(); render();
      if (agendaOpen) renderAgenda();
      flashHint('Set ' + ds.key + ' to ' + formatDueDate(parseDueDate(ds.raw)).label + '.');
      return;
    }
    // Bare /due (no value): open the Schedule dialog in GUIDED/STANDARD, matching bare
    // /check and /alias which open their dialogs — P1 sibling consistency (#442). In LEAN
    // mode keep the fill-in-the-blank stub {date due: ▮} (lean's typed-first, chrome-free
    // ethos): type the date, exit promotes it to the due chip via setDateProp.
    if (!isLean()) {
      // leave edit mode before the dialog opens (the trigger is already stripped above);
      // mirrors the bullet-menu door (hideBpop → openDueDateDialog) which runs from display.
      const ed = document.querySelector(`.node-content[data-id="${nodeId}"][data-editing]`);
      if (ed) ed.blur();
      openDueDateDialog(nodeId);
      return;
    }
    applyInlineInsertion(nodeId, stood, '{date due: }', 1);   // caret on the value blank
    return;
  }
  if (trigger !== '@' && cmd.id === 'addrow') {
    // The caret may sit on the list itself or on one of its rows; addRowTarget resolves which.
    // P4: never a silent no-op -- say which of the two things is missing, shape or list.
    const here = nodeById(nodeId);
    const target = addRowTarget(here, parentOf(nodeId) || null);
    if (!target) { flashHint('Put the caret in a list of two or more similar points, then try again'); return; }
    openAddRowForm(target.id);   // infers the shape and flashes its own reason when there is none
    return;
  }
  if (trigger !== '@' && cmd.id === 'check') {
    // /check:EXPR sets the constraint inline (skips the dialog); bare /check opens it.
    const expr = (rawArg || '').trim();
    if (expr) {
      const cur = nodeById(nodeId); if (!cur) return;
      pushUndo(); setCheckProp(cur, expr); markDirty(); render();
      const verdict = evalCheck(cur, collectVars());   // #1581: the live map; the render may have painted no row
      flashHint(verdict === 'error'
        ? "Check set, but it can't evaluate yet: " + expr
        : 'Check set: ' + expr);
      return;
    }
    openCheckDialog(nodeId);
    return;
  }
  if (trigger !== '@' && cmd.id === 'alias') {
    // /alias:a, b sets the aliases inline (skips the dialog); bare /alias opens it.
    const csv = (rawArg || '').trim();
    if (csv) {
      const cur = nodeById(nodeId); if (!cur) return;
      pushUndo(); setAliasProp(cur, csv); markDirty(); render();
      flashHint('Aliases set: ' + aliasesOf(cur).join(', '));
      return;
    }
    openAliasDialog(nodeId);
    return;
  }
  if (trigger !== '@' && cmd.id === 'prop') {
    // LEAN FLOOR: /prop:key=value writes the property inline (no dialog); a BARE /prop writes the
    // fill-in-the-blank stub `{prop : }` with the caret parked on the KEY blank — type key, then the
    // value, and it promotes to a chip on exit (promoteBraceBody's propDecl branch). The full Property
    // editor stays as the higher-verbosity door (the bullet menu / a prop-chip click).
    // Read the payload from `rawArg`, NOT `query`: parseSlashQuery lowercases `query` because
    // it doubles as the strip-length token (pinned: query.length === raw.length) (#1119).
    const ps = parsePropArg(rawArg);
    if (ps) {
      const cur = nodeById(nodeId); if (!cur) return;
      // #1121: a reserved date key routes through its validated writer, exactly as the Properties
      // dialog does. The guard lives HERE and not inside parsePropArg because parsePropSlash is
      // pinned to agree with it, and because the message needs the parsed value to echo it back.
      const route = propWriteRoute(ps.key, ps.val);
      if (route === 'baddate') {
        // Same sentence the /due arm and the {date due:} promote use (#407 P4 parity), so the four
        // date doors cannot drift apart in copy. flashHint reaches #a11y-live on its own.
        flashHint('Not a valid date: ' + ps.val + '. ' + dateFormsHint());
        return;
      }
      pushUndo();
      if (route === 'date') setDateProp(cur, ps.key.trim().toLowerCase(), ps.val);
      else setProp(cur, ps.key, ps.val);
      markDirty(); render();
      // Echo what was STORED, not what was typed: setDateProp resolves a relative date, so
      // "tomorrow" reports back as the date it landed on.
      const stored = (nodeById(nodeId)?.props || []).find(p => p.key.trim().toLowerCase() === ps.key.trim().toLowerCase());
      flashHint(ps.val ? `Set ${ps.key} to ${stored ? stored.val : ps.val}.` : `Cleared ${ps.key}.`);
      if (route === 'prop') maybeNudgeSum(cur, ps.key);   // #519: once, if this numeric prop can now roll up
      return;
    }
    // bare /prop → the promoting inline stub, at the trigger, with the caret on the key blank.
    const stub = '{prop : }';
    applyInlineInsertion(nodeId, stood, stub, ': }'.length);
    return;
  }
  if (trigger !== '@' && cmd.id === 'journal') {
    const arg = (rawArg || '').trim();
    if (arg === 'yesterday') openJournalEntry(formatEpochDays(dueDateToday() - 1));
    else if (arg === 'tomorrow') openJournalEntry(formatEpochDays(dueDateToday() + 1));
    else if (/^\d{4}-\d{2}-\d{2}$/.test(arg)) { const d = parseDueDate(arg); if (d !== null) openJournalEntry(formatEpochDays(d)); else openJournalEntry(); }
    else openJournalEntry();
    return;
  }
  // /variables opens the panel in place (the keyboard door beside the toolbar button
  // and the Ctrl/Cmd+Shift+V chord); the caret stays where it was.
  // G4: /reroll re-rolls every random pill in this point (one undo step, one roll-log group).
  if (trigger !== '@' && cmd.id === 'reroll') {
    const cur = nodeById(nodeId); if (cur) rerollPoint(cur);
    return;
  }
  if (trigger !== '@' && cmd.id === 'variables') {
    openVarPanel();
    return;
  }
  // /builder opens the command browser (the builder's typed door, esp. for Standard/Lean where
  // typing `/` shows the inline menu instead). launchBuilder re-targets the caret at end-of-point,
  // so it writes nothing here — return before the applyBlockCmd fallthrough.
  if (trigger !== '@' && cmd.id === 'builder') {
    launchBuilder();
    return;
  }
  // /units opens the custom-units dialog (also on the File menu as "Custom units"). An action verb —
  // returns before the applyBlockCmd fallthrough, writing nothing.
  if (trigger !== '@' && cmd.id === 'units') {
    openUnitsDialog();
    return;
  }
  // /secret writes a ">! " prefix at the start of the caret's line (a spoiler is a
  // markdown line prefix like ">", not a node type — so it is a text write, not a turn).
  // The caret lands after the prefix so you type the hidden text straight away. #645.
  if (cmd.id === 'secret') {
    const cur = nodeById(nodeId); if (!cur) return;
    const t = cur.text;
    const ls = t.lastIndexOf('\n', Math.max(0, spliceAt - 1)) + 1;  // start of the caret's line
    cur.text = t.slice(0, ls) + '>! ' + t.slice(ls);
    const activeEl = document.querySelector(`.node-content[data-id="${nodeId}"][data-editing]`);
    if (activeEl) {
      activeEl.innerHTML = editModeHTML(cur);
      try { setCaretByOffset(activeEl, ls + 3); } catch(_) {}
    }
    markDirty();
    return;
  }
  // LEAN FLOOR: /note creates (if absent) and focuses the inline note editor below the point — the
  // keyboard door to the note. No dialog.
  if (trigger !== '@' && cmd.id === 'note') {
    // leave the point's text edit first so the note editor takes focus cleanly (openNoteEditor renders)
    const ed = document.querySelector(`.node-content[data-id="${nodeId}"][data-editing]`);
    if (ed) ed.blur();
    openNoteEditor(nodeId);
    return;
  }
  if (trigger === '@') insertInlineArtifact(cmd.id, nodeId, content);
  else applyBlockCmd(cmd.id, nodeId, node, content);
  markDirty();
}

// ─── shared grid size picker (used by BOTH /base and @table) ─────────────────
// Reuses the slash-menu popup element (no separate dialog): picking /base or
// @table swaps the command list for an N×M grid sizer. Keyboard-first per the
// §7.2 menu pattern — arrows size, Enter/Tab confirm, Esc cancels back to text;
// immediate Enter takes the 3×3 default. N = total rows (row 1 is the header).
let sizePickerState = null;
const SIZE_PICKER_MAX = 8;
function isSizePickerOpen() { return !!sizePickerState; }

function openSizePicker(content, slashOffset, onConfirm) {
  // Reuse the spawning slash/@ popup's caret anchor: the picker is the SAME element,
  // already positioned at the caret by positionSlashMenu. Capture its left/top and
  // re-apply after swapping in the grid. We must NOT re-run positionSlashMenu here —
  // slashApply has already stripped the trigger text from `content`, so the DOM walk
  // would find no node to measure and reset the popup to 0,0 (the top-left bug).
  const left = slashMenu.style.left, top = slashMenu.style.top;
  hideSlashMenu();
  sizePickerState = { rows: 3, cols: 3, onConfirm, content, slashOffset };
  renderSizePicker();
  slashMenu.style.left = left;
  slashMenu.style.top = top;
  slashMenu.style.maxHeight = '';
  // The grid popup is narrower than the command list, so the menu's right-edge
  // overflow correction can only over-shift; nudge back on-screen if needed.
  requestAnimationFrame(() => {
    const mr = slashMenu.getBoundingClientRect();
    if (mr.right  > window.innerWidth  - 8) slashMenu.style.left = (window.innerWidth  - mr.width  - 8) + 'px';
    if (mr.bottom > usableBottom()) slashMenu.style.top  = Math.max(8, usableBottom() - mr.height) + 'px';
  });
}

function renderSizePicker() {
  if (!sizePickerState) return;
  const { rows, cols } = sizePickerState;
  slashMenu.innerHTML = '';
  slashMenu.classList.add('sp-mode');
  const wrap = document.createElement('div');
  wrap.id = 'size-picker';
  wrap.setAttribute('role', 'dialog');
  wrap.setAttribute('aria-label', 'Table size. Arrow keys to size, Enter to create, Escape to cancel');
  const grid = document.createElement('div');
  grid.className = 'sp-grid';
  grid.style.gridTemplateColumns = `repeat(${SIZE_PICKER_MAX}, 15px)`;
  for (let r = 0; r < SIZE_PICKER_MAX; r++) for (let c = 0; c < SIZE_PICKER_MAX; c++) {
    const cell = document.createElement('div');
    cell.className = 'sp-cell' + (r < rows && c < cols ? ' on' : '');
    cell.addEventListener('mouseenter', e => { if (!realHover(e)) return; sizePickerState.rows = r + 1; sizePickerState.cols = c + 1; renderSizePicker(); });
    cell.addEventListener('mousedown', e => { e.preventDefault(); sizePickerState.rows = r + 1; sizePickerState.cols = c + 1; sizePickerConfirm(); });
    grid.appendChild(cell);
  }
  wrap.appendChild(grid);
  const label = document.createElement('div');
  label.className = 'sp-label'; label.setAttribute('aria-live', 'polite');
  label.textContent = `${rows} × ${cols}`;
  wrap.appendChild(label);
  const hint = document.createElement('div');
  hint.className = 'sp-hint';
  hint.textContent = '↑↓←→ size · Enter create · Esc cancel';
  wrap.appendChild(hint);
  slashMenu.appendChild(wrap);
  slashMenu.classList.add('on');
}

function sizePickerMove(dRow, dCol) {
  if (!sizePickerState) return;
  sizePickerState.rows = Math.max(1, Math.min(SIZE_PICKER_MAX, sizePickerState.rows + dRow));
  sizePickerState.cols = Math.max(1, Math.min(SIZE_PICKER_MAX, sizePickerState.cols + dCol));
  renderSizePicker();
}

function sizePickerConfirm() {
  if (!sizePickerState) return;
  const { rows, cols, onConfirm } = sizePickerState;
  closeSizePicker();
  onConfirm(rows, cols);
}

function closeSizePicker() {
  sizePickerState = null;
  slashMenu.classList.remove('on', 'sp-mode');
  slashMenu.innerHTML = '';
}

// Land focus in a freshly-created base's HEADER cell (#441; #922 header half). focusNode()
// deliberately no-ops for a base (it manages its own cell focus), so a plain
// focusNode(baseId) after createBaseAt would leave focus on <body>. rAF-deferred like focusNode so the widget DOM exists; announces the grid
// for AT (there is otherwise no spoken signal the point became a base).
//
// #922 (header defaults): the caret lands on row 0, column 0 — the first HEADER cell —
// with its "Column 1" placeholder selected (mtFocusCell selects contents), so naming the
// columns is the first thing you do (the spreadsheet/database flow) and the generic
// Column 1/2/3 labels don't leak into Cards/Board. Tab moves across the header to name the
// rest, then into the data. Row 0 always exists (even a header-only 1×1 base).
function focusNewBase(baseId) {
  requestAnimationFrame(() => {
    ensureRowVisible(baseId);
    const base = nodeById(baseId);
    if (!base || base.type !== 'base') return;
    mtFocusCell(base, 0, 0);   // the first header cell — name the column first
    announce('Base added. A grid of cells; the first column name is selected, type to name it, Tab moves across the header, then arrow down to the rows.');
  });
}

// Create a base (interactive grid) from /base, NON-DESTRUCTIVELY.
// An EMPTY point becomes the base in place; a CONTENT-bearing point keeps its text
// and the base is inserted as the very next sibling. Reuses the node-insert pattern
// (splice + nodeMap/parentMap registration) from insertSiblingAfter.
function createBaseAt(nodeId, rows, cols) {
  const node = nodeById(nodeId);
  if (!node) return;
  // leave text-edit on this point first; the widget manages its own cell editing.
  if (activeContentId === nodeId) {
    const el = document.querySelector(`.node-content[data-id="${nodeId}"][data-editing]`);
    if (el) el.blur();
  }
  // A point that already CONTAINS a markdown table converts THAT
  // table in place (the same promoteStaticTable path as the table's own ▦ button) (#824).
  const tr = findFirstTableRange(node.text);
  if (tr) { promoteStaticTable(node, tr.l0, tr.l1); return; }
  const plan = planBaseConvert(node.text, starterTableText(rows, cols));
  pushUndo();
  if (plan.mode === 'in-place') {
    node.text = plan.text; node.type = 'base'; node.checked = false;
    markDirty(); render(); focusNewBase(nodeId);
    return;
  }
  // content-bearing: preserve the text as its own point, drop the base right after it
  const parent = parentOf(nodeId);
  if (!parent) { markDirty(); render(); return; }
  const idx = parent.children.findIndex(c => c.id === nodeId);
  const base = mkNode(plan.insert, 'base');
  parent.children.splice(idx + 1, 0, base);
  nodeMap.set(base.id, base); parentMap.set(base.id, parent);
  markDirty(); render(); focusNewBase(base.id);
}

// "Convert to base" on a static table (§6 promote). Splits the point around the table
// block: prose-before stays in the point, the table becomes a NEW base sibling, and
// prose-after becomes its own point after the base — point · base · point. A point that
// IS just the table converts in place (mirroring planBaseConvert's empty case); a
// leading table converts in place with the trailing prose split off. Children always
// stay attached to the node that keeps the original id. Non-destructive: every line of
// the original text lands somewhere, and the whole move is one undo step.
function promoteStaticTable(node, l0, l1) {
  const plan = planTablePromote(node.text, l0, l1);
  if (!plan) { flashError('Couldn’t locate that table. Edit the point and try again.'); return; }
  // normalize the grid + bake computed cells, exactly like the markdown-editor exit path
  const tblfm = extractTblfm(plan.table);
  const baseText = serializeTable(parseTable(stripTblfm(plan.table))) + (tblfm ? '\n#+TBLFM: ' + tblfm : '');
  const parent = parentOf(node.id);
  if (!parent) { flashError('Couldn’t convert that table because its point is no longer in the outline.'); return; }
  pushUndo();
  if (plan.before === '') {
    // table leads the point → the point itself becomes the base (keeps id + children)
    node.text = baseText; node.type = 'base'; node.checked = false;
    mtRecompute(node);
  }
  const idx = parent.children.findIndex(c => c.id === node.id);
  let focusId = node.id, at = idx + 1;
  if (plan.before !== '') {
    node.text = plan.before;               // prose keeps the original point
    const base = mkNode(baseText, 'base');
    mtRecompute(base);
    parent.children.splice(at++, 0, base);
    nodeMap.set(base.id, base); parentMap.set(base.id, parent);
    focusId = base.id;
  }
  if (plan.after !== '') {
    const tail = mkNode(plan.after, deriveTypeFromText(plan.after) || 'ul');
    parent.children.splice(at, 0, tail);
    nodeMap.set(tail.id, tail); parentMap.set(tail.id, parent);
  }
  markDirty(); render(); focusNewBase(focusId);   // focusId is always the base node (#441)
}

// IA-1 (product-identity §3b, freedom of form): the inverse of "Convert table to base".
// Turns a base back into freeform content — a static markdown table in this SAME point,
// which renders read-only but edits as raw markdown, so the point is fully freeform again
// (the "one way of organizing thought, never THE way, opt-in AND reversible" guarantee;
// entering structure was one verb, so leaving it must be too). Authored/variable bases
// keep their cell literals + the `#+TBLFM:` recipe, so the static table still computes and
// round-trips; a query base freezes its CURRENT projection into a static snapshot (a query
// base is a rendering of the live outline, so leaving structure necessarily freezes it —
// the title cells stay `[[#id]]` links, so they still navigate). Frozen cell pills survive
// via the node's kept sidecars. Pure for the authored case; the query case reads the live
// projection. See `baseToStaticText`'s two arms.
function baseToStaticText(node) {
  return node.qbase ? serializeTable(mtModel(node)) : baseRecipeMarkdown(node.text);
}
// #1708: what a base exports as. An authored base's text IS its table; a query base's text is empty
// (its rows are a live projection), so it freezes to its current grid, as a pill freezes to its value.
function baseExportText(node) {
  return node.qbase ? baseToStaticText(node) : node.text;
}
function convertBaseToText(nodeId) {
  const node = nodeById(nodeId);
  if (!node || node.type !== 'base') return;
  const wasQuery = !!node.qbase, wasVar = !!node.varbase && !node.qbase;
  pushUndo();
  node.text = baseToStaticText(node);
  node.type = deriveTypeFromText(node.text) || 'ul';
  // Drop every base view-state field (they OPML-round-trip only on a base): the node is a
  // normal point now. Sidecars (dice/grammar/…) stay — they back the frozen pills in the
  // static table; pruneArtifacts sheds any with no surviving token.
  delete node.qbase; delete node.varbase; delete node.view;
  delete node.colRole; delete node.colW; delete node.colFmt; delete node.baseRows;
  node.collapsed = false;
  node.checked = todoDoneFromText(node.text);   // re-derive the cache (a text table is never done)
  pruneArtifacts(node);
  markDirty(); render();
  // Land in DISPLAY mode showing the rendered static table (the "here's the result" the
  // user asked for) — NOT edit mode. focusNode would enterEdit, which unfolds the frozen
  // pills to {…} source and hides the table; instead focus the row's bullet (the point we
  // just acted on), keyboard-reachable, caret-invariant-safe.
  requestAnimationFrame(() => {
    ensureRowVisible(node.id);
    document.querySelector(`.node-content[data-id="${node.id}"]`)?.closest('.node-row')?.querySelector('.bullet')?.focus();
  });
  flashHint('Converted to a text table. Edit it as plain Markdown; undo restores the base.'
    + (wasQuery ? ' The query result is now a static snapshot.' : '')
    + (wasVar ? ' Rows no longer declare variables.' : ''));
}

// Find the FIRST static pipe-table block in a point's text, returning its [l0, l1)
// line range (same shape mdToHtml stamps on the rendered table) or null if there is
// none. Mirrors mdToHtml's detection (a non-list line whose next line is a matching
// delimiter row) so the bullet-menu "Convert to base" door targets the same block the
// hover button does. Pure; reuses mtSplitRow + tableDelimCells.
function findFirstTableRange(text) {
  const lines = (text || '').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const end = tableBlockEnd(lines, i); // shared GFM detector
    if (end !== -1) return { l0: i, l1: end };
  }
  return null;
}

// Insert an inline artifact at the current caret (used by the "@" menu).
// UXP-110: announce the DEBUT result of a freshly-inserted generative pill, so the first roll
// gets the same P4/AT reward as every re-roll (which already announce). Mirrors the reroll
// phrasing per type. The visible `-rolled` pop can't persist on an inline insert (applyInlineReplace
// re-enters edit mode, which unfolds the pill back to its {…} source), so the announce is the debut
// reward that survives; the pop still fires on every subsequent click via the reroll path.
function announceDebut(type, rec, node) {
  if (!rec) return;
  let msg;
  switch (type) {
    case 'dice':    msg = `Rolled ${rec.expr}: ${diceTotalStr(rec)}`; break;
    case 'est': {
      // UXP-149: carry the sampled summary the way dice carries its total, so the est debut is as
      // informative as a re-roll (same one-liner rerollEst runs). node is needed for subtree refs.
      const sm = (() => { const s = sampleUncertain(rec.expr, EST_N, rec.seed, node, collectVars()); return s && distSummary(s); })();
      msg = sm ? `Estimate ${rec.expr}: ${estNumFmt(sm.mean)} (${estNumFmt(sm.p5)} – ${estNumFmt(sm.p95)})` : `Estimate ${rec.expr}`;
      break;
    }
    case 'markov':  msg = `Markov: ${rec.result || ''}`; break;
    case 'grammar': msg = `Generated: ${rec.result || ''}`; break;
    case 'math':    msg = `Result: ${rec.result != null ? rec.result : ''}`; break;
    default:        return;
  }
  announce(msg);
}
// UXP-336: the @ inserts that open NO dialog. For these, insertInlineArtifact is the insert itself,
// so the builder must not call it to PREVIEW a row: a single click used to put the pill in the
// point (and a double-click, click then apply, put it in twice). A census test reads the branches
// below and fails if a dialog-less branch is added without being listed here. meter and convert
// belong for the same reason; the builder routes them to their BUILDER_FORMS form before this matters.
const DIRECT_INSERTS = new Set(['progress', 'clock', 'footnote', 'action', 'meter', 'convert']);
// UXP-336: what the builder's right pane shows for a command, and so what applying it does. One
// answer for both doors: loadPaneForCmd (a click, or focus entering the pane) and applyBuilder
// (Enter, double-click) branch on this, so a click can never run what only applying should.
//   'form'   an embedded BUILDER_FORMS form
//   'dialog' the command's own dialog, rendered into the pane (nothing is inserted until it submits)
//   'guide'  the guide entry; applying inserts directly and closes the builder
function builderPaneKind(cmd) {
  if (!cmd) return null;
  if (BUILDER_FORMS[cmd.id] || BUILDER_FORMS['@' + cmd.id]) return 'form';
  if (cmd.trigger === '@' && cmd.type === 'insert' && !DIRECT_INSERTS.has(cmd.id)) return 'dialog';
  return 'guide';
}
// The place the open dialog will insert at: { nodeId, offset }, moved along when its point is reopened (enterEdit).
let heldPlace = null;
// `at` is where the trigger stood when the caller knows: the command window has taken the caret with it.
function insertInlineArtifact(id, nodeId, content, at) {
  const node = nodeById(nodeId);
  if (!node) return;
  // where the @ trigger sat — splice point for whatever we build
  const place = heldPlace = at || { nodeId, offset: getCaretOffset(content) };
  // grab any text the user had selected before opening the @ menu, to prefill
  const selected = at ? '' : (window.getSelection()?.toString() || '').trim();

  if (id === 'link') {
    openInsertDialog({
      icon: { fa:'fa-solid fa-link', fb:'⌘' },
      title: 'Insert link',
      submitLabel: 'Insert link',
      fields: [
        { key:'url',  label:'URL',  placeholder:'https://example.com', required:true },
        { key:'text', label:'Text to show', placeholder:'Link text (optional)', value:selected },
      ],
      onSubmit: v => applyInlineInsertion(nodeId, place.offset, `[${v.text || v.url}](${v.url})`),
    });
  } else if (id === 'image') {
    openInsertDialog({
      icon: { fa:'fa-regular fa-image', fb:'🖼' },
      title: 'Insert image',
      submitLabel: 'Insert image',
      fields: imageDialogFields(selected),
      onSubmit: v => { applyInlineInsertion(nodeId, place.offset, `![${v.alt || 'image'}](${v.url})`); maybeOfferWebImageConsent(v.url); },
    });
  } else if (id === 'dice') {
    openDiceDialog({
      title: 'Roll dice',
      submitLabel: 'Roll',
      expr: selected,
      onResult: roll => {
        const n = nodeById(nodeId); if (!n) return;
        (n.dice ||= []).push(roll);
        applyInlineInsertion(nodeId, place.offset, `[[dice:${roll.key}]]`);
        announceDebut('dice', roll);   // UXP-110
      },
    });
  } else if (id === 'est') {
    openEstimateDialog({
      title: 'Estimate (uncertain value)',
      submitLabel: 'Roll',
      expr: selected,
      node: nodeById(nodeId),
      onResult: rec => {
        const n = nodeById(nodeId); if (!n) return;
        (n.est ||= []).push(rec);
        applyInlineInsertion(nodeId, place.offset, `[[est:${rec.key}]]`);
        announceDebut('est', rec, n);   // UXP-110/149: pass the node so the debut announces the sampled summary
      },
    });
  } else if (id === 'markov') {
    openMarkovDialog({
      title: 'New Markov chain',
      submitLabel: 'Roll',
      onResult: roll => {
        const n = nodeById(nodeId); if (!n) return;
        (n.markov ||= []).push(roll);
        applyInlineInsertion(nodeId, place.offset, `[[markov:${roll.key}]]`);
        announceDebut('markov', roll);   // UXP-110
      },
    });
  } else if (id === 'rolltable') {
    // a roll table is a one-rule grammar — the table-flavored grammar dialog
    openGrammarDialog({
      title: 'New roll table',
      submitLabel: 'Roll',
      tableFlavor: true,
      onResult: roll => {
        const n = nodeById(nodeId); if (!n) return;
        (n.grammar ||= []).push(roll);
        applyInlineInsertion(nodeId, place.offset, `[[grammar:${roll.key}]]`);
        announceDebut('grammar', roll);   // UXP-110
      },
    });
  } else if (id === 'rollpick') {
    // {roll: query} is an anonymous grammar that reads the live outline (resolveBrace's
    // roll branch) — reuse the query dialog: same search grammar, and its live match
    // count doubles as a preview of the roll pool. The record built here is identical
    // to typing the {roll: …} shorthand, so unfold/edit/reroll behave as if typed.
    openQueryDialog({
      title: 'Roll on your document',
      submitLabel: 'Roll',
      folderLabel: 'Roll on the whole folder',
      folderHint: 'Draws from every document of the connected folder, not just this one. Other documents count as saved on disk.',
      // The folder checkbox applies here too: a scoped roll writes the `folder`
      // modifier into its own source text, which is what rerollGrammar re-expands (#899).
      onResult: (expr, scope) => {
        const n = nodeById(nodeId); if (!n) return;
        // Scoped to the host point, like the typed path — a dialog submit is not a render either.
        const roll = withHostScope(n, () => makeGrammarRoll(`origin: {roll${scope === 'folder' ? ' folder' : ''}: ${expr}}`, 'origin'));
        if (!roll) return;
        roll.anon = true;
        (n.grammar ||= []).push(roll);
        applyInlineInsertion(nodeId, place.offset, `[[grammar:${roll.key}]]`);
        announceDebut('grammar', roll);   // UXP-110
      },
    });
  } else if (id === 'grammar') {
    openGrammarDialog({
      title: 'New grammar',
      submitLabel: 'Roll',
      onResult: roll => {
        const n = nodeById(nodeId); if (!n) return;
        (n.grammar ||= []).push(roll);
        applyInlineInsertion(nodeId, place.offset, `[[grammar:${roll.key}]]`);
        announceDebut('grammar', roll);   // UXP-110
      },
    });
  } else if (id === 'deck') {
    openDeckDialog({
      title: 'New deck',
      submitLabel: 'Insert',
      body: selected && seqParts(selected) ? selected : undefined,
      onResult: rec => {
        const n = nodeById(nodeId); if (!n) return;
        (n.grammar ||= []).push(rec);
        applyInlineInsertion(nodeId, place.offset, `[[grammar:${rec.key}]]`);
        announceDebut('grammar', rec);   // UXP-110
      },
    });
  } else if (id === 'oracle') {
    openOracleDialog({
      onResult: roll => {
        const n = nodeById(nodeId); if (!n) return;
        (n.grammar ||= []).push(roll);
        applyInlineInsertion(nodeId, place.offset, `[[grammar:${roll.key}]]`);
        announceDebut('grammar', roll);   // UXP-110
      },
    });
  } else if (id === 'math') {
    openMathDialog({
      title: 'Insert math',
      submitLabel: 'Insert',
      node: nodeById(nodeId),
      onResult: roll => {
        const n = nodeById(nodeId); if (!n) return;
        (n.math ||= []).push(roll);
        applyInlineInsertion(nodeId, place.offset, `[[math:${roll.key}]]`);
        announceDebut('math', roll);   // UXP-110
      },
    });
  } else if (id === 'var') {
    openVarDialog({
      title: 'Insert variable',
      submitLabel: 'Insert',
      onResult: v => {
        const n = nodeById(nodeId); if (!n) return;
        (n.vars ||= []).push(v);
        applyInlineInsertion(nodeId, place.offset, `[[var:${v.key}]]`);
      },
    });
  } else if (id === 'sequence') {
    openSeqDialog({
      title: 'Declare sequence',
      submitLabel: 'Insert',
      onResult: r => {
        const n = nodeById(nodeId); if (!n) return;
        const rec = { key: seqKey(), ...r };
        (n.seq ||= []).push(rec);
        applyInlineInsertion(nodeId, place.offset, `[[seq:${rec.key}]]`);
      },
    });
  } else if (id === 'query') {
    openQueryDialog({
      title: 'Embedded query',
      submitLabel: 'Insert',
      onResult: (expr, scope) => {
        const n = nodeById(nodeId); if (!n) return;
        const rec = { key: queryKey(), expr };
        if (scope) rec.scope = scope;   // 4c: 'folder' — absent = document, records stay lean
        (n.query ||= []).push(rec);
        applyInlineInsertion(nodeId, place.offset, `[[query:${rec.key}]]`);
      },
    });
  } else if (id === 'count') {
    // #541: same dialog, same record shape — only show:'count' differs (the compact number render)
    openQueryDialog({
      title: 'Count matching points',
      submitLabel: 'Insert',
      onResult: (expr, scope) => {
        const n = nodeById(nodeId); if (!n) return;
        const rec = { key: queryKey(), expr, show: 'count' };
        if (scope) rec.scope = scope;   // 4c
        (n.query ||= []).push(rec);
        applyInlineInsertion(nodeId, place.offset, `[[query:${rec.key}]]`);
      },
    });
  } else if (id === 'progress') {
    // a cookie is plain computed text (no sidecar) — insert the [/] recipe; it
    // renders as a live [done/total] tally. Type [%] by hand for the percent form.
    applyInlineInsertion(nodeId, place.offset, '[/]');
  } else if (id === 'clock') {
    // a clock is plain text in the same [...] family (no sidecar) — insert [o 0/6],
    // the Blades default; edit the 6 for any size, click a segment to advance. #646.
    applyInlineInsertion(nodeId, place.offset, '[o 0/6]');
  } else if (id === 'action') {
    // UXP-336: an action pill is plain {…} text (no sidecar). Insert the working example that the brace
    // menu's own `action` form inserts, the same dual pattern as meter below.
    applyInlineInsertion(nodeId, place.offset, '{hp -= 1d6}');
  } else if (id === 'meter') {
    // a meter is plain text (no sidecar), computed live. Insert the LITERAL
    // {meter: 8/12} — a working bar you edit in place — not the property-bound {meter: hp/hpmax},
    // which renders a dead {meter?} until you separately add hp/hpmax properties. The prop form stays documented
    // in the menu desc for the character-sheet use. #648.
    applyInlineInsertion(nodeId, place.offset, '{meter: 8/12}');
  } else if (id === 'convert') {
    // a unit conversion is plain {= convert()} math (no sidecar), computed live. The builder shows a
    // form (amount/from/to, BUILDER_FORMS['convert']); the inline @ menu drops a working example you
    // edit in place — the same dual pattern as meter above. Built-in units work out of the box.
    applyInlineInsertion(nodeId, place.offset, '{= convert(10, km, mi)}');
  } else if (id === 'footnote') {
    const fid = newFootnote('');   // Phase A: mint a doc-store footnote; the marker carries its id
    if (at) { content.focus(); setCaretByOffset(content, place.offset); }
    document.execCommand('insertText', false, `[^${fid}]`);
    node.text = editableText(content); markDirty();
    showFnPanel(node.id);
    setTimeout(() => {
      const el = document.querySelector(`#fn-list .fn-item[data-key="${CSS.escape(fid)}"] .fn-content`);
      if (el) el.focus();
    }, 50);
    return;
  } else if (id === 'cite') {
    openCitePicker(nodeId, place);   // Phase C: reference a footnote you already wrote
    return;
  }
}

// ─── "@" insert menu inside base cells ───────────────────────────────────────
// Same INSERT_CMDS pool minus table (no table-in-base) and footnote (footnotes
// are node-level, not per-cell); block commands ("/") stay node-only.
const CELL_INSERT_EXCLUDE = new Set(['table', 'footnote', 'cite']);
function checkCellSlash(cell, node) {
  const pos = getCaretOffset(cell);
  const before = (cell.textContent || '').slice(0, pos);
  const m = before.match(/(^|[\s])@(\w*)$/);
  if (!m) { if (slashState?.cell) hideSlashMenu(); return; }
  const query = m[2].toLowerCase();
  const slashOffset = pos - query.length - 1;
  const matches = INSERT_CMDS.filter(c => !CELL_INSERT_EXCLUDE.has(c.id)).filter(c =>
    c.id.startsWith(query) || c.label.toLowerCase().includes(query)
  );
  if (!matches.length) { hideSlashMenu(); return; }
  slashState = { nodeId: node.id, content: cell, slashOffset, query, activeIdx: 0, matches, trigger: '@', cell: true };
  renderSlashMenu();
  positionSlashMenu(cell, slashOffset);
}

function cellSlashApply() {
  const { nodeId, content: cell, slashOffset, activeIdx, matches } = slashState;
  const cmd = matches[activeIdx];
  hideSlashMenu();
  const node = nodeById(nodeId);
  if (!node) return;
  // strip the @ trigger + the query the user typed after it
  const cur = cell.textContent;
  const afterTrigger = cur.slice(slashOffset + 1).match(/^\w*/)?.[0] ?? '';
  const newText = cur.slice(0, slashOffset) + cur.slice(slashOffset + 1 + afterTrigger.length);
  cell.textContent = newText; // doesn't fire 'input' — sync the model by hand
  const r = +cell.dataset.r, c = +cell.dataset.c;
  const m = mtModel(node);
  if (m.rows[r]) { m.rows[r][c] = newText; mtCommit(node, m); }
  try { setCaretByOffset(cell, slashOffset); } catch (_) {}
  insertCellArtifact(cmd.id, node, r, c, slashOffset);
}

// Cell flavor of insertInlineArtifact: records go on the node's sidecars as
// usual, but the token/markdown is spliced into one cell of the base model.
function insertCellArtifact(id, node, r, c, offset) {
  const nodeId = node.id;
  const splice = str => mtSpliceCell(nodeId, r, c, offset, offset, str);
  if (id === 'link') {
    openInsertDialog({
      icon: { fa:'fa-solid fa-link', fb:'⌘' },
      title: 'Insert link',
      submitLabel: 'Insert link',
      fields: [
        { key:'url',  label:'URL',  placeholder:'https://example.com', required:true },
        { key:'text', label:'Text to show', placeholder:'Link text (optional)' },
      ],
      onSubmit: v => splice(`[${v.text || v.url}](${v.url})`),
    });
  } else if (id === 'image') {
    openInsertDialog({
      icon: { fa:'fa-regular fa-image', fb:'🖼' },
      title: 'Insert image',
      submitLabel: 'Insert image',
      fields: imageDialogFields(),
      onSubmit: v => { splice(`![${v.alt || 'image'}](${v.url})`); maybeOfferWebImageConsent(v.url); },
    });
  } else if (id === 'dice') {
    openDiceDialog({
      title: 'Roll dice',
      submitLabel: 'Roll',
      onResult: roll => { (node.dice ||= []).push(roll); splice(`[[dice:${roll.key}]]`); },
    });
  } else if (id === 'markov') {
    openMarkovDialog({
      title: 'New Markov chain',
      submitLabel: 'Roll',
      onResult: roll => { (node.markov ||= []).push(roll); splice(`[[markov:${roll.key}]]`); },
    });
  } else if (id === 'rolltable') {
    // a roll table is a one-rule grammar — the table-flavored grammar dialog
    openGrammarDialog({
      title: 'New roll table',
      submitLabel: 'Roll',
      tableFlavor: true,
      onResult: roll => { (node.grammar ||= []).push(roll); splice(`[[grammar:${roll.key}]]`); },
    });
  } else if (id === 'rollpick') {
    // same anonymous-grammar record as the node-path rollpick branch
    openQueryDialog({
      title: 'Roll on your document',
      submitLabel: 'Roll',
      folderLabel: 'Roll on the whole folder',
      folderHint: 'Draws from every document of the connected folder, not just this one. Other documents count as saved on disk.',
      onResult: (expr, scope) => {   // #899: same folder modifier as the node-path branch
        // Scoped to the host point, like the typed path — a dialog submit is not a render either.
        const roll = withHostScope(node, () => makeGrammarRoll(`origin: {roll${scope === 'folder' ? ' folder' : ''}: ${expr}}`, 'origin'));
        if (!roll) return;
        roll.anon = true;
        (node.grammar ||= []).push(roll); splice(`[[grammar:${roll.key}]]`);
      },
    });
  } else if (id === 'grammar') {
    openGrammarDialog({
      title: 'New grammar',
      submitLabel: 'Roll',
      onResult: roll => { (node.grammar ||= []).push(roll); splice(`[[grammar:${roll.key}]]`); },
    });
  } else if (id === 'math') {
    openMathDialog({
      title: 'Insert math',
      submitLabel: 'Insert',
      node,
      onResult: roll => { (node.math ||= []).push(roll); splice(`[[math:${roll.key}]]`); },
    });
  } else if (id === 'var') {
    openVarDialog({
      title: 'Insert variable',
      submitLabel: 'Insert',
      onResult: v => { (node.vars ||= []).push(v); splice(`[[var:${v.key}]]`); },
    });
  }
}

// Logical character offset of a (container, off) DOM point within el's text.
// Token spans count as their raw token string length, mirroring getCaretOffset.
function rangeOffset(el, container, off) {
  let count = 0, found = false;
  function countAll(node) {
    if (node.nodeType === 3) count += node.nodeValue.replace(/​/g,'').length;
    else if (node.nodeType === 1) {
      if (node.dataset?.token) count += node.dataset.token.length;
      else if (node.nodeName === 'BR') count += 1;
      else for (const c of node.childNodes) countAll(c);
    }
  }
  function walk(node) {
    if (found) return;
    if (node === container) {
      // Strip ZWSP caret anchors before the point (mirror getCaretOffset).
      if (node.nodeType === 3) count += node.nodeValue.slice(0, off).replace(/​/g, '').length;
      else if (node.dataset?.token) count += off > 0 ? node.dataset.token.length : 0; // atomic pill AS container: before (0) or after the whole token, never its inner glyphs (#765)
      else for (let i = 0; i < off; i++) countAll(node.childNodes[i]);
      found = true; return;
    }
    if (node.nodeType === 3) { count += node.nodeValue.replace(/​/g,'').length; return; }
    if (node.nodeType !== 1) return;
    if (node.dataset?.token) {
      if (node.contains(container)) { found = true; count += node.dataset.token.length; }
      else count += node.dataset.token.length;
      return;
    }
    if (node.nodeName === 'BR') { count += 1; return; }
    for (const c of node.childNodes) { walk(c); if (found) return; }
  }
  for (const c of el.childNodes) { walk(c); if (found) break; }
  return count;
}

// Insert raw markdown at a caret offset.
function applyInlineInsertion(nodeId, offset, str, short) { applyInlineReplace(nodeId, offset, offset, str, short); }

// The same for a block (a table), which only renders on lines of its own.
function applyBlockInsertion(nodeId, offset, str) {
  document.querySelector(`.node-content[data-id="${nodeId}"][data-editing]`)?.blur();   // committed, so the neighbors read below are final
  const node = nodeById(nodeId); if (!node) return;
  const at = foldedOffsetFor(node, offset), before = node.text.slice(0, at), after = node.text.slice(at);
  applyInlineInsertion(nodeId, offset, (before && !/\n$/.test(before) ? '\n' : '') + str + (after && !/^\n/.test(after) ? '\n' : ''));
}

// Replace the text span [start,end) of a node with `str`, then drop back into
// edit mode with the caret parked right after it (`short` of its end) so typing can continue.
// `start`/`end` are UNFOLDED (edit-buffer) coordinates: every caller captures them
// while the node is in edit mode (the @ menu and selection toolbar exist only there).
function applyInlineReplace(nodeId, start, end, str, short = 0) {
  const node = nodeById(nodeId);
  if (!node) return;
  // If the node is still in edit mode, leave it first: the render() below would fire its blur
  // mid-rebuild and exitEdit would clobber node.text back to the pre-splice buffer.
  const ed = document.querySelector(`.node-content[data-id="${nodeId}"][data-editing]`);
  // Suppress pruning during this flush: the buffer doesn't yet hold the token we're
  // about to splice, so exitEdit's prune would drop a sidecar record the caller just
  // pushed (the @-dialog insert bug — a broken "missing data" pill). The next real
  // exitEdit prunes normally, with the token present.
  if (ed) { _suppressPruneOnFlush = true; ed.blur(); _suppressPruneOnFlush = false; }
  // By now the blur has refolded + promoted node.text back to token form, which is
  // LONGER than what the user saw — splicing at the raw captured offset could
  // land inside a token, corrupting it (UXP-30). Translate against the post-blur text.
  chromeReturn = null;   // the caret goes after what is inserted, not back to where the window opened
  start = foldedOffsetFor(node, start);
  end = foldedOffsetFor(node, end);
  const len = node.text.length;
  const a = Math.min(Math.max(Math.min(start, end), 0), len);
  const b = Math.min(Math.max(Math.max(start, end), 0), len);
  const prev = node.text;
  node.text = node.text.slice(0, a) + str + node.text.slice(b);
  recordTextEdit(nodeId, prev, node.text); // keep the change undoable
  // An inserted pill or link changes what the point says, so it stamps like typed text. The
  // splice writes node.text directly and the next commit starts from the spliced text, so exitEdit
  // never sees this change (#1596).
  if (node.text !== prev) stampEdit(node);
  markDirty();
  render();
  // enterEdit (below) unfolds inline-able tokens to shorter {…} text, shifting
  // offsets, so translate the post-insert caret into unfolded coordinates.
  const caret = unfoldedPrefixLen(node, node.text.slice(0, a + str.length)) - short;
  requestAnimationFrame(() => {
    ensureRowVisible(nodeId);
    const el = document.querySelector(`.node-content[data-id="${nodeId}"]`);
    if (!el) return;
    if (!el.dataset.editing) enterEdit(el, node);
    el.focus();
    try { setCaretByOffset(el, caret); } catch (_) {}
  });
}

// ─── inline-insert dialog ────────────────────────────────────────────────────
// A small in-app modal that replaces native prompt() for links/images. Styled
// to match the app's overlays; Enter submits, Esc / backdrop-click cancels.
const ioBack = document.getElementById('io-back');
const ioCard = document.getElementById('io-card');
let ioCancel = null;
let ioReturnFocus = null;
// The one owner of the card's lifecycle: how it cancels, where focus goes back, and the backdrop.
// shortcut: dialogs still moving over write the two variables above; the session keeps no copy of them.
const dialogSession = {
  isOpen: () => ioBack.classList.contains('on'),
  open(cancel, { keep = false, to } = {}) {   // keep: a dialog drawn again goes back where its first opening said
    if (!keep || !this.isOpen()) ioReturnFocus = to === undefined ? dialogReturnTarget() : to;
    ioCancel = cancel;
    ioBack.classList.add('on');
  },
  cancel() { (ioCancel || closeIo)(); },
  dropReturn() { ioReturnFocus = null; },
  release(owner) { ioBack.classList.remove('on'); if (ioCancel === owner) ioCancel = null; },   // the File menu, which is not on the card
  close() { const ret = ioReturnFocus; ioCancel = ioReturnFocus = null; ioBack.classList.remove('on'); return ret; },   // for closeIo alone
};

// Insert text at an input/textarea caret (used by the syntax-helper chips).
function insertAtCaret(el, text) {
  const s = el.selectionStart ?? el.value.length;
  const e = el.selectionEnd ?? el.value.length;
  el.value = el.value.slice(0, s) + text + el.value.slice(e);
  const p = s + text.length;
  el.setSelectionRange(p, p);
}

// Syntax-helper chips shown beneath the dice / markov fields. These are built
// for click-only composition: chips chain sensibly without producing garbage.
const caretEnd = el => { const p = el.value.length; el.setSelectionRange(p, p); };

// Add a die: if the formula already ends with this exact die, bump its count
// (d6 → 1d6 → 2d6 …); otherwise append it with a leading "+" when needed.
function diceAddDie(el, sides) {
  let v = el.value.replace(/\s+/g, '');
  const m = v.match(new RegExp('(\\d*)d' + sides + '$'));
  if (m) {
    const cur = m[1] === '' ? 1 : parseInt(m[1], 10);
    v = v.slice(0, m.index) + (cur + 1) + 'd' + sides;
  } else {
    const sep = (v === '' || /[+\-]$/.test(v)) ? '' : '+';
    v = v + sep + '1d' + sides;
  }
  el.value = v; caretEnd(el);
}

// Adjust a flat modifier: bump a trailing ±N in place (collapsing to nothing at
// 0), otherwise append a fresh modifier.
function diceAddMod(el, delta) {
  let v = el.value.replace(/\s+/g, '');
  const m = v.match(/([+-])(\d+)$/);
  if (m) {
    const cur = parseInt(m[1] + m[2], 10) + delta;
    const base = v.slice(0, m.index);
    v = cur === 0 ? base : base + (cur > 0 ? '+' + cur : String(cur));
  } else {
    v = v === '' ? String(delta) : v + (delta > 0 ? '+' + delta : String(delta));
  }
  el.value = v; caretEnd(el);
}

function diceAddExplode(el) {
  let v = el.value.replace(/\s+/g, '');
  const all = [...v.matchAll(/\d*d\d+/gi)];
  const last = all.pop();
  if (last && !v.slice(last.index + last[0].length).startsWith('!')) {
    const pos = last.index + last[0].length;
    el.value = v.slice(0, pos) + '!' + v.slice(pos);
  } else {
    el.value = (v && !/[+\-]$/.test(v) ? v + '+' : v) + '1d6!';
  }
  caretEnd(el);
}

function diceAddKeep(el, mode, n) {
  let v = el.value.replace(/\s+/g, '');
  const all = [...v.matchAll(/\d*d\d+!?/gi)];
  const last = all.pop();
  if (last) {
    const pos = last.index + last[0].length;
    if (!/^(kh|kl|dl|dh)/i.test(v.slice(pos))) {
      el.value = v.slice(0, pos) + mode + n + v.slice(pos);
    }
  } else {
    el.value = (v && !/[+\-]$/.test(v) ? v + '+' : v) + '4d6' + mode + n;
  }
  caretEnd(el);
}

const DICE_CHIPS = [
  ...['d4','d6','d8','d10','d12','d20','d100'].map(d => ({ label:d, insert: el => diceAddDie(el, d.slice(1)) })),
  { label:'+1', insert: el => diceAddMod(el, 1) },
  { label:'−1', insert: el => diceAddMod(el, -1) },
  { label:'!', insert: el => diceAddExplode(el) },
  { label:'kh3', insert: el => diceAddKeep(el, 'kh', 3) },
  { label:'kl1', insert: el => diceAddKeep(el, 'kl', 1) },
  { label:'dF', insert: el => diceAddDie(el, 'F') },
];

// Insert text and select a placeholder word inside it, so the user can type
// the real name right away.
function insertAndSelect(el, before, word, after) {
  const s = el.selectionStart ?? el.value.length;
  const e = el.selectionEnd ?? s;
  const head = el.value.slice(0, s) + before;
  el.value = head + word + after + el.value.slice(e);
  el.setSelectionRange(head.length, head.length + word.length);
}

// Build the shared .io-chip button row. Each chip either inserts a string snippet at the caret
// (a TEACH chip) or runs its insert(inp) function (an ACT chip: fill or toggle the field).
// mousedown+preventDefault keeps the field's caret intact (the caret invariant); after inserting,
// refresh the preview (input event) and refocus. Both openInsertDialog's field loop and the
// bespoke var dialog route through here, so a future change (keyboard, aria) lands in one place.
// A <button> fires `click` on Enter/Space and never `mousedown`, so the keydown twin below is
// needed for the keyboard (#1586). One closure for both gestures,
// so they cannot drift: the keyboard leaves the same value, selection and focus as the mouse.
function buildChipRow(chips, inp, afterInsert) {
  const row = document.createElement('div'); row.className = 'io-chips';
  chips.forEach(chip => {
    const b = document.createElement('button'); b.type = 'button'; b.className = 'io-chip'; b.textContent = chip.label;
    b.title = chip.title || 'Insert';   // a chip may fill the form, not just insert (P4) — let it say so
    const act = () => {
      if (typeof chip.insert === 'function') chip.insert(inp); else insertAtCaret(inp, chip.insert);
      inp.dispatchEvent(new Event('input', { bubbles: false }));
      if (afterInsert) afterInsert();
      if (!(IS_TOUCH && inp.dataset.tapFirst)) inp.focus();
    };
    b.addEventListener('mousedown', e => { e.preventDefault(); act(); });
    b.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); act(); } });
    row.appendChild(b);
  });
  return row;
}

const MARKOV_CHIPS = [
  { label:'+ rule', insert: el => {
      const nl = el.value && !el.value.endsWith('\n') ? '\n' : '';
      caretEnd(el);
      insertAndSelect(el, nl, 'State', ' -> Target 1');
    } },
  { label:'→', insert:' -> ' },
  { label:'+ target', insert: el => { caretEnd(el); insertAndSelect(el, ', ', 'Target', ' 1'); } },
];


// A `?` help button for a dialog header (#466): deep-links to the Concept guide entry
// `guideId`, so a dialog teaches the concept it edits. Appended to an `.io-head` (flex row);
// margin-left:auto floats it to the right edge. Keyboard-operable (Enter/Space + click, the
// pill-a11y kit), and it closes the dialog before opening the guide — the guide reuses ioCard,
// and openGuide arms the chrome-return so Escape lands back where the caret was. No-op if no id.
function dialogHelp(head, guideId) {
  if (!guideId) return;
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'io-help close-btn';
  b.setAttribute('aria-label', 'Open the guide for this'); b.title = 'Open the guide for this';
  b.textContent = '?';   // matches the app's existing #sc-toggle help affordance; subset-safe
  const go = () => {
    if (_dialogRoot) {
      const guideAfter = _dialogRoot.querySelector('.builder-guide-after');
      if (guideAfter) guideAfter.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });   // #1829: an explicit behavior overrides the CSS reduce rule
    } else {
      closeIo(); openGuide(guideId);
    }
  };
  b.addEventListener('click', go);
  b.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
  head.appendChild(b);
}

// The one dialog header. Its close button takes the same exit as Escape and the backdrop.
function dialogHead({ icon, title, guideId, tone = '', nested = false }) {
  const head = document.createElement('div'); head.className = 'io-head';
  if (icon) { const ic = document.createElement('span'); ic.className = 'io-glyph ' + tone; setIcon(ic, icon); head.appendChild(ic); }
  const ttl = document.createElement('div'); ttl.className = 'io-title'; ttl.textContent = title || '';
  head.appendChild(ttl);
  dialogHelp(head, guideId);
  if (!nested) {
    const x = document.createElement('button'); x.type = 'button'; x.className = 'io-close close-btn';
    setIcon(x, { fa: 'fa-solid fa-xmark', fb: '✕' }); x.title = 'Close (Esc)'; x.setAttribute('aria-label', 'Close');
    x.addEventListener('click', () => dialogSession.cancel());
    head.appendChild(x);
  }
  return head;
}

// ── container-agnostic dialog root ──────────────────────────────────────────
// When _dialogRoot is set, openInsertDialog renders into it instead of ioCard
// (used by the builder window to embed dialog forms in the right pane).
let _dialogRoot = null;
let _dialogCancel = null;      // custom cancel when nested (returns to GUIDE entry)
let _dialogGuideCmd = null;    // command whose GUIDE entry is shown below the form
let _restoreState = null;      // { text, node, content, offset, queryLen } for trigger text restore on cancel/switch
let _dialogFormEl = null;      // reference to submit button in nested dialog
let _builderFormDrafts = {};   // UXP-180: { cmdId: { fieldName: value, ... } }
let _builderFormCmd = null;    // UXP-180: cmd obj of the currently shown embedded form

// UXP-246: unsaved insert-dialog input, keyed by dialog kind. The rule the pack editor, the capture
// strip, the journal, the chronicle and the builder's own forms all keep (`ux-definition-of-done.md`
// §4, "Drafts survive dismissal") reaches TEN more surfaces through this one shared builder.
const _insertDrafts = {};

// UXP-246: should a dismissed insert dialog leave a draft, and what is in it? Pure.
//
// It stores the typed values AND the values the dialog was SEEDED with. The seeds are what make
// restoration safe later; see insertDraftMatches. Returns null when nothing was changed, so
// dismissing an untouched dialog stores nothing — and a dialog that opens with a default body (the
// deck's `shuffle: a | b | c`) is not mistaken for content the user typed.
function insertDraftFrom(values, seeds) {
  const v = {}, s = {};
  let changed = false;
  for (const k of Object.keys(values || {})) {
    v[k] = String(values[k] ?? '');
    s[k] = String((seeds || {})[k] ?? '');
    if (v[k] !== s[k]) changed = true;
  }
  return changed ? { values: v, seeds: s } : null;
}

// UXP-246: may this draft be offered back to a dialog opening with these seeds? Pure.
//
// Only when the dialog is opening in the SAME state the draft was abandoned from. That one
// comparison is what makes this safe where the pack editor's simpler rule would not be: an insert
// dialog reopens at a different caret for a different insertion, and EDITING a pill seeds the
// dialog from that pill's own definition. A draft taken while editing pill A can never match the
// seeds of pill B, so it can never shadow a real definition — while a blank insert reopening blank,
// or the same pill reopened, both match and get their work back.
function insertDraftMatches(draft, seeds) {
  if (!draft || !draft.seeds) return false;
  const a = draft.seeds, b = seeds || {};
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (String(a[k] ?? '') !== String(b[k] ?? '')) return false;
  }
  return true;
}

// UXP-246: give a HAND-ROLLED dialog the same draft survival the shared builder now has, without
// rewriting it onto openInsertDialog. Four dialogs (var, props, due-date, appearance) build their
// own DOM because openInsertDialog cannot express what they need — a picker grid, a segmented
// control, a date row.
//
// The dialog supplies its slot, its seeds, and a read/apply pair for its own fields. The rules of
// what a draft IS stay in the two pure cores above, so all 19 surfaces share one definition rather
// than growing four more. Returns the stash function to call from every dismissal path.
function wireDialogDraft(key, seeds, readFields, applyFields) {
  const draft = _insertDrafts[key];
  if (insertDraftMatches(draft, seeds)) applyFields(draft.values);
  return () => {
    const d = insertDraftFrom(readFields(), seeds);
    if (d) _insertDrafts[key] = d; else delete _insertDrafts[key];
  };
}

// ─── the shared dialog shell (UXP-247) ────────────────────────────────────────────────────────
// The ONE place a dialog's shell lives, so a shell fix (drafts, cancel, focus) reaches every
// dialog. Callers keep full control of their own body; only the scaffolding is
// shared, so a dialog with a picker grid, a repeating row list or swatches is a first-class citizen
// instead of being pushed out into hand-rolling everything.
//
// Returns { body, stash, close, fresh }:
//   body   the element to append the caller's own DOM to (head and footer are already placed)
//   stash  keep the draft now (for a caller that closes on its own commit path)
//   close  cancel: stash the draft, then tear down — the exact function bound to every exit
//   fresh  true when this is a FIRST open rather than an in-place rebuild. openAppearanceDialog
//          re-renders itself after every swatch commit; restoring a draft mid-rebuild would push a
//          stale value over the input being typed into. Read before anything sets `.on`.
// What a dialog should hand focus back to. `document.activeElement` is the obvious
// answer and it is wrong from the point-actions menu: focus is on a `.cmd-item` that the menu hides
// on the way out, so closeIo focuses a display:none element, which silently does nothing, and the
// caret ends on <body> (#1464 B3).
//
// So when focus sits inside a surface that is closing, name the point that surface was opened on
// instead. Keyboard-opened menus only, for the same reason the B6 restore is: `.node-content`'s
// focus handler enters edit mode, and a mouse user who clicked a menu row did not ask for a caret.
function dialogReturnTarget() {
  const a = document.activeElement;
  if (a && bpop.contains(a) && bpopReturnFocus != null) {
    const live = document.querySelector(`.node-content[data-id="${CSS.escape(String(bpopReturnFocus))}"]`);
    if (live) return live;
  }
  // The same shape one level up. Through `/`, a form opens ON the builder card, so the active
  // element is the builder's own search box -- and the card is emptied with innerHTML = '' on the
  // way out. The builder already knows the point it was typed from; that is the honest target.
  if (a && ioCard.contains(a) && builderState && builderState.content && builderState.content.isConnected)
    return builderState.content;
  // ...and the same shape once more, for the `/` verbs that open a dialog only AFTER the builder
  // has torn itself down. By then focus is on <body> and only slashApply still knows the origin.
  if ((!a || a === document.body) && _slashApplyContent && _slashApplyContent.isConnected
      && _slashApplyContent.classList.contains('node-content'))
    return _slashApplyContent;
  return a;
}

function openDialogShell(opts) {
  const root = opts.root || ioCard;
  // Read BEFORE ioBack gains `.on` below, or a fresh open cannot be told from a rebuild.
  const fresh = !dialogSession.isOpen();
  root.innerHTML = '';

  root.appendChild(dialogHead(opts));

  // No body wrapper: the caller appends straight to `root`, and mounts the footer once its content
  // is in. That keeps the rendered DOM byte-identical to the hand-rolled shells this replaces
  // (head, content…, foot as flat siblings) — a wrapper would be layout-neutral here but would
  // still move every `.io-field` a level deeper for no benefit.

  // UXP-246's cores, unchanged — the shell just makes every dialog reach them. A caller with no
  // fields to keep never wires one, and the draft machinery sits out.
  //
  // Wiring is DEFERRED because restoring a draft means writing into fields, and a caller builds its
  // fields after the head. `wireDraft` is therefore called by the caller once its body exists;
  // openInsertDialog is the exception that can pass `read` up front, because its fields restore
  // themselves from `_useDraft` as they are built and its `apply` is a no-op.
  let stash = () => {};
  const wireDraft = (read, apply) => {
    stash = wireDialogDraft(opts.draftKey, opts.seeds || {},
      read, v => { if (fresh || !opts.freshOnly) apply(v); });
  };
  if (opts.read) wireDraft(opts.read, opts.apply || (() => {}));

  // ONE cancel for the dismiss button, the backdrop and global Escape (UXP-246).
  // Reads `stash` through the closure, so a draft wired later is still the one that runs.
  const close = () => { stash(); if (opts.onCancel) opts.onCancel(); else closeIo(); };

  // §6/§7.6 order is enforced HERE rather than asked for: dismiss/neutral first, the committing
  // action last, danger in the final slot. A caller cannot get it wrong by listing its buttons in
  // whatever order it happened to build them.
  const btns = {};
  function mountFooter(spec) {
    const foot = document.createElement('div'); foot.className = 'io-foot';
    const ordered = [...spec.filter(b => b.role === 'dismiss' || b.role === 'neutral'),
                     ...spec.filter(b => !b.role || b.role === 'commit'),
                     ...spec.filter(b => b.role === 'danger')];
    for (const b of ordered) {
      const el = document.createElement('button');
      el.className = 'io-btn' + (b.role === 'commit' ? ' primary' : b.role === 'danger' ? ' danger' : '');
      el.textContent = b.label;
      el.addEventListener('click', b.role === 'dismiss' ? close : b.onClick);
      btns[b.key || b.label] = el;
      foot.appendChild(el);
    }
    root.appendChild(foot);
    return foot;
  }

  if (!opts.nested) {
    dialogSession.open(close, { keep: true });
    root.setAttribute('aria-label', opts.ariaLabel || opts.title || '');
    // A role=dialog aria-modal=true must take focus: otherwise Escape cannot close it (global
    // Escape routes through the session, which only fires for a key the dialog receives), Tab indents
    // the outline behind the scrim, and typing lands in the document under it. The shell is the
    // floor, so a caller cannot forget (#1497).
    //
    // Deferred to a frame because the caller appends its body AFTER this returns, and skipped when
    // the caller placed focus itself — its choice of field is better than a generic first-focusable,
    // and the caller's own rAF is scheduled later than this one, so it wins either way.
    requestAnimationFrame(() => {
      if (!root.isConnected || !root.offsetParent) return;   // closed again before the frame
      if (root.contains(document.activeElement)) return;     // the caller chose its own field
      const first = [...root.querySelectorAll(FOCUSABLE_SEL)].find(e => !e.closest('.io-head'));
      if (first) { if (first.matches('input,textarea')) focusOnOpen(first, root); else first.focus(); return; }
      root.setAttribute('tabindex', '-1');                   // read-only report: the card itself
      root.focus();
    });
  }
  return { root, body: root, mountFooter, wireDraft, btns, close, fresh, stash: () => stash() };
}

// On touch a focused text field raises the keyboard over half the screen. A surface you can finish by
// tapping (a list, a calendar) opens with focus on itself; one that needs typing focuses its field.
function focusOnOpen(field, card) {
  if (!IS_TOUCH) { field.focus(); return; }
  card.setAttribute('tabindex', '-1');
  card.focus({ preventScroll: true });
}

function openInsertDialog(opts) {
  const root = _dialogRoot || ioCard;
  const isNested = _dialogRoot != null;
  root.innerHTML = '';
  // UXP-246: the draft slot for this KIND of dialog, and whether the kept draft may be restored
  // into it. Seeds are captured before any field is built so the comparison sees the dialog as the
  // caller specified it, not as the user has since edited it.
  const _draftKey = opts.draftKey || opts.guideId || opts.title || 'insert';
  const _seeds = {};
  (opts.fields || []).forEach(f => { _seeds[f.key] = f.type === 'checkbox' ? String(!!f.value) : String(f.value ?? ''); });
  const _draft = _insertDrafts[_draftKey];
  const _useDraft = insertDraftMatches(_draft, _seeds);
  // UXP-247: head, footer, cancel wiring and the shell globals come from openDialogShell. The
  // draft is still read the same way (fields are built from `_useDraft` below, so this dialog does
  // its own restore rather than handing the shell an `apply`), and the shell is told how to READ
  // the fields so its `close` stashes the draft.
  const _shell = openDialogShell({
    root, nested: isNested, icon: opts.icon, title: opts.title, guideId: opts.guideId,
    draftKey: _draftKey, seeds: _seeds,
    read: () => rawVals(),
    apply: () => {},                      // fields self-restore from _useDraft as they are built
    onCancel: () => {
      if (isNested) { _dialogCancel?.(); _dialogRoot = null; _dialogCancel = null; _dialogGuideCmd = null; _dialogFormEl = null; _restoreState = null; return; }
      closeIo();
    },
  });

  if (opts.lede) { const p = document.createElement('p'); p.className = 'io-lede'; p.textContent = opts.lede.replace(/\+ /g, '+\u00a0'); root.appendChild(p); }
  const inputs = {};
  const _previewFns = [];
  opts.fields.forEach((f, i) => {
    const wrap = document.createElement('div'); wrap.className = 'io-field';
    // UXP-246: a restorable draft supplies this field's opening value; otherwise the caller's seed.
    const _seedVal = _useDraft && _draft.values[f.key] !== undefined ? _draft.values[f.key] : null;
    if (f.type === 'checkbox') {
      wrap.classList.add('io-check');
      const cb = document.createElement('input'); cb.type = 'checkbox';
      cb.checked = _seedVal !== null ? _seedVal === 'true' : !!f.value;
      const _cid = 'io-fld-' + f.key; cb.id = _cid;
      const clab = document.createElement('label'); clab.textContent = f.label; clab.setAttribute('for', _cid);
      inputs[f.key] = cb;
      cb.addEventListener('change', () => { validate(); _previewFns.forEach(fn => fn()); });
      cb.addEventListener('keydown', e => {
        if (e.key !== 'Tab') e.stopPropagation();
        if (e.key === 'Escape') { e.preventDefault(); cancel(); }
        else if (e.key === 'Enter') { e.preventDefault(); submit(); }
      });
      wrap.append(cb, clab);
      if (f.hint) { const h = document.createElement('div'); h.className = 'io-hint'; h.textContent = f.hint; wrap.appendChild(h); }
      root.appendChild(wrap);
      return;
    }
    // table-view slice 3: a GROUP of checkboxes that is a front door onto another field. It holds no
    // value of its own (it is not in `inputs`, so drafts and onSubmit never see it): each box shows
    // `checked(optKey, all)` and a toggle calls `onToggle`, which rewrites the field it fronts.
    if (f.type === 'checks') {
      const fs = document.createElement('fieldset'); fs.className = 'io-field io-checks';
      const lg = document.createElement('legend'); lg.textContent = f.label; fs.appendChild(lg);
      const opts = document.createElement('div'); opts.className = 'io-checks-opts';
      const boxes = f.options.map((o, j) => {
        const span = document.createElement('span'); span.className = 'io-checks-opt';
        const cb = document.createElement('input'); cb.type = 'checkbox'; cb.id = `io-fld-${f.key}-${j}`;
        const cl = document.createElement('label'); cl.textContent = o.label; cl.setAttribute('for', cb.id);
        // `input`, not `change`: a checkbox fires input first, and this target-phase listener must
        // rewrite the fronted field BEFORE the root's bubbling listener re-previews and re-syncs.
        cb.addEventListener('input', () => { f.onToggle(o.key, cb.checked, inputs); validate(); });
        cb.addEventListener('keydown', e => {
          if (e.key !== 'Tab') e.stopPropagation();
          if (e.key === 'Escape') { e.preventDefault(); cancel(); }
          else if (e.key === 'Enter') { e.preventDefault(); submit(); }
        });
        span.append(cb, cl); opts.appendChild(span);
        return [o.key, cb];
      });
      // Typing in the fronted field moves the boxes too, so the two never disagree.
      const sync = () => {
        const all = {}; for (const k in inputs) all[k] = inputs[k].type === 'checkbox' ? inputs[k].checked : inputs[k].value;
        for (const [k, cb] of boxes) cb.checked = f.checked(k, all);
      };
      _previewFns.push(sync);
      queueMicrotask(sync);   // the fronted field may be built after this one; tick once all exist
      fs.appendChild(opts);
      if (f.hint) { const h = document.createElement('div'); h.className = 'io-hint'; h.textContent = f.hint; fs.appendChild(h); }
      root.appendChild(fs);
      return;
    }
    // #1937: a select fronting another field, like `checks`: `pick(all)` names the option shown, and null
    // hides it and opens the fronted field; a choice calls `onPick`.
    if (f.type === 'pick') {
      const lab = document.createElement('label'); lab.textContent = f.label;
      const sel = document.createElement('select'); sel.id = 'io-fld-' + f.key; lab.setAttribute('for', sel.id);
      for (const o of f.options) sel.add(new Option(o, o));
      if (i === 0) sel.dataset.first = '1';
      sel.addEventListener('input', () => { f.onPick(sel.value, inputs); validate(); });
      sel.addEventListener('keydown', e => {
        if (e.key !== 'Tab') e.stopPropagation();
        if (e.key === 'Escape') { e.preventDefault(); cancel(); }
        else if (e.key === 'Enter') { e.preventDefault(); submit(); }
      });
      const syncPick = () => {
        const v = f.pick({ [f.front]: inputs[f.front].value });
        wrap.hidden = v == null;
        if (v == null) { const d = inputs[f.front].closest('details'); if (d) d.open = true; return; }
        if (![...sel.options].some(o => o.value === v)) sel.add(new Option(v, v));
        sel.value = v;
      };
      _previewFns.push(syncPick); queueMicrotask(syncPick);   // the fronted field is built after this one
      wrap.append(lab, sel);
      if (f.hint) { const h = document.createElement('div'); h.className = 'io-hint'; h.textContent = f.hint; wrap.appendChild(h); }
      root.appendChild(wrap);
      return;
    }
    const lab = document.createElement('label'); lab.textContent = f.label;
    const area = f.type === 'textarea';
    const inp = document.createElement(area ? 'textarea' : 'input');
    if (!area) inp.type = 'text';
    if (area) { inp.rows = f.rows || 4; inp.className = 'io-mono'; }
    inp.placeholder = f.placeholder || ''; inp.value = _seedVal !== null ? _seedVal : (f.value || '');
    inp.spellcheck = false; inp.autocomplete = 'off';
    const _fid = 'io-fld-' + f.key;
    inp.id = _fid; lab.setAttribute('for', _fid);
    if (i === 0) inp.dataset.first = '1';
    // #1322: a field with chips is BUILT incrementally (the + Check door prefills `sum(KEY) <= ` and you
    // click a property chip to finish it), so it must open with the caret at the END, not fully selected.
    // The default select-all is for replace-oriented fields (a name, an alias); on a chip field it would make
    // the first chip click overwrite the whole prefilled expression, since a chip inserts over the current
    // selection. Marked here, honored by the focus rAF below.
    if (i === 0 && f.chips && f.chips.length) inp.dataset.caretEnd = '1';
    if (f.tapFirst) inp.dataset.tapFirst = '1';   // its chips alone can finish it (focusOnOpen)
    inputs[f.key] = inp;
    // #1175: two fields that are ALTERNATIVES, not a pair (Decimal places vs Significant figures).
    // Typing in one blanks the other, so the saved record only ever carries one and there is no
    // hidden precedence for a user to discover. Declared on BOTH fields so it works either way.
    // `inputs` is fully populated by the time any input event fires, so the partner always resolves.
    inp.addEventListener('input', () => {
      if (f.exclusiveWith && inp.value.trim() !== '') {
        const other = inputs[f.exclusiveWith];
        if (other && other.value !== '') { other.value = ''; }
      }
      validate();
    });
    inp.addEventListener('keydown', e => {
      if (e.key !== 'Tab') e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); cancel(); }
      else if (e.key === 'Enter' && (!area || e.metaKey || e.ctrlKey)) { e.preventDefault(); submit(); }
    });
    wrap.append(lab, inp);
    if (f.preview) {
      const prev = document.createElement('div'); prev.className = 'io-preview';
      // Named, not announced: `group` permits a name (a bare div is `generic`, which may not be named),
      // and no aria-live, since the preview re-renders on every keystroke (UXP-281).
      prev.setAttribute('role', 'group');
      prev.setAttribute('aria-label', 'Preview: ' + f.label);
      const updatePrev = () => {
        const all = {}; for (const k in inputs) all[k] = inputs[k].type === 'checkbox' ? inputs[k].checked : inputs[k].value;
        prev.innerHTML = f.preview(inp.value, all);
      };
      _previewFns.push(updatePrev);
      // #1178: NO per-field listener here. Every preview refreshes from the one root-level listener
      // below, because a preview reads its SIBLINGS through `all` and a per-field listener leaves it
      // stale. Registering both would also run each preview twice per keystroke, and the query
      // dialog's previews execute real searches (queryRows / queryRowsFolder).
      updatePrev();
      wrap.appendChild(prev);
    }
    if (f.chips) wrap.appendChild(buildChipRow(f.chips, inp, validate));
    if (f.hint) { const h = document.createElement('div'); h.className = 'io-hint'; h.textContent = f.hint; wrap.appendChild(h); }
    // The preview stays outside the disclosure, so the result shows while the formula is closed.
    if (f.disclose) { const d = document.createElement('details'); d.className = 'io-disclose'; const s = document.createElement('summary'); s.textContent = f.disclose; d.append(s, wrap); root.append(...wrap.querySelectorAll(':scope > .io-preview'), d); return; }
    root.appendChild(wrap);
  });
  // Nested in builder: skip chip buttons in Tab order so the user tabs
  // directly between text inputs and the Cancel/Insert buttons.
  if (isNested) root.querySelectorAll('.io-field button').forEach(b => { if (!b.classList.contains('io-btn')) b.setAttribute('tabindex', '-1'); });

  // UXP-247: the shell places these in the §7.6 order (dismiss first, commit last) and binds the
  // dismiss button to the same `close` that Escape and the backdrop use.
  _shell.mountFooter([
    { key: 'cancel', role: 'dismiss', label: 'Cancel' },
    { key: 'ok', role: 'commit', label: opts.submitLabel || 'Insert', onClick: () => submit() },
  ]);
  const okBtn = _shell.btns.ok;

  // GUIDE entry below the dialog form when nested in the builder
  if (isNested && _dialogGuideCmd) {
    const guideAfter = document.createElement('div'); guideAfter.className = 'builder-guide-after';
    root.appendChild(guideAfter);
    renderBuilderPaneInto(_dialogGuideCmd, guideAfter);
  }

  // UNCONDITIONAL: even a single preview may read its SIBLING fields through the second argument,
  // and must answer for the form as it stands, not for one field of it (#1178).
  // Runs during BUBBLING, so it lands after the target's own handlers — which is what makes `all`
  // correct in the exclusiveWith case (#1175 blanks the partner field with no input event of its own).
  root.addEventListener('input', () => _previewFns.forEach(fn => fn()));

  const vals = () => { const v = {}; for (const k in inputs) v[k] = inputs[k].type === 'checkbox' ? inputs[k].checked : inputs[k].value.trim(); return v; };
  // UXP-246: untrimmed, stringified, for the draft comparison — `vals()` trims, and comparing a
  // trimmed value against an untrimmed seed would read trailing whitespace as an edit worth keeping.
  const rawVals = () => { const v = {}; for (const k in inputs) v[k] = inputs[k].type === 'checkbox' ? String(inputs[k].checked) : inputs[k].value; return v; };
  const valid = () => opts.fields.every(f => !f.required || vals()[f.key]) && (!opts.validate || opts.validate(vals()));
  function validate() {
    okBtn.disabled = !valid();
    for (const k in inputs) markFieldInvalid(inputs[k], false);   // a refusal's mark lasts until the next edit
  }
  function submit() {
    if (!valid()) {
      // #1777: the disabled button is silent to a keyboard Enter, so the refusal speaks; opts.validate
      // gives no reason, so only an empty required field can be named
      const miss = opts.fields.find(f => f.required && !vals()[f.key]);
      return refuseDialogSave(miss && inputs[miss.key], miss ? `Not saved. ${miss.label} is required.` : 'Not saved. Check the fields above.');
    }
    delete _insertDrafts[_draftKey];   // UXP-246: committed, so the kept draft has served its purpose
    opts.onSubmit(vals());
    if (isNested) { closeBuilderWindow(); return; }
    closeIo();
  }
  // UXP-247: `cancel` is the shell's `close` — stash then tear down — so the button, the backdrop
  // and global Escape are literally the same function rather than three copies that can drift.
  const cancel = _shell.close;
  if (isNested) {
    _dialogFormEl = okBtn;
    // Nested in builder: builder manages its own scrim and focus; no global dialog state
  } else {
    validate();   // the rest of the non-nested setup (cancel, focus, aria, scrim) is the shell's
  }
  requestAnimationFrame(() => {
    const f = root.querySelector('[data-first]');
    if (!f) return;
    if (IS_TOUCH && f.dataset.tapFirst) { focusOnOpen(f, ioCard); return; }
    f.focus();
    // #1322: a chip field opens caret-at-end (incremental build); everything else select-alls (replace).
    if (f.dataset.caretEnd) { const p = f.value.length; f.setSelectionRange(p, p); } else f.select?.();   // a select has no select()
  });
}
function closeIo() {
  if (ioCard.classList.contains('builder-open')) { closeBuilderWindow(); return; }
  const ret = dialogSession.close();
  ioCard.classList.remove('guide-open');
  ioCard.classList.remove('welcome');          // #1523: prevent leak across dialogs (as with the aria pair below)
  ioCard.innerHTML = '';
  ioCard.removeAttribute('aria-label');
  ioCard.removeAttribute('aria-labelledby');   // UXP-181: prevent leak across dialogs
  _welcomeOpen = false;   // #1192: whatever closed it, the Welcome chooser is no longer on the card
  setTimeout(replayTip, 300);
  setTimeout(maybeShowTouchHint, 900);   // #1880: a touch tip deferred by this dialog lands now, over the outline
  if (!ret) return;
  try { focusReturnTarget(liveReturnTarget(ret, returnTwin)); } catch (_) {}
  // #1705: a commit that renders AFTER closing detaches the target again; follow it one frame on.
  requestAnimationFrame(() => {
    if (document.activeElement === document.body) try { focusReturnTarget(liveReturnTarget(ret, returnTwin)); } catch (_) {}
  });
}
// #1723: a point's focus handler enters edit and rebuilds its HTML, so a plain focus() would leave the caret
// at offset 0. A point focus MOVED here gets the caret at its end.
function focusReturnTarget(el) {
  const had = document.activeElement === el;
  el.focus();
  if (had || !el.classList.contains('node-content') || !el.dataset.editing || nodeById(el.dataset.id)?.type === 'base') return;
  try { setCaretByOffset(el, caretRestoreOffset(null, editableText(el).length)); } catch (_) {}
}
// #1705: the element a dialog captured on open is stale by the time a COMMIT closes it, because the
// commit re-rendered (render() for a point, refreshTable() for a base widget) and replaced it with a
// twin. Focusing the detached original does nothing and the caret ends on <body>; dismiss never
// re-renders, so only a commit needs this. Pure: `find`
// maps a detached element to its live twin, or null, and a target with no twin is left as it was.
function liveReturnTarget(el, find) {
  if (!el || el.isConnected !== false) return el;
  return find(el) || el;
}
// The DOM half: a point by its data-id, a base control by the stable key refreshTable already uses.
function returnTwin(el) {
  if (el.classList.contains('node-content') && el.dataset.id)
    return document.querySelector(`.node-content[data-id="${CSS.escape(el.dataset.id)}"]`);
  const host = el.closest('.md-table-host[data-id]');
  const sel = host && baseRefocusSelector(baseFocusDescriptor(el));
  return sel ? document.querySelector(`.md-table-host[data-id="${CSS.escape(host.dataset.id)}"] ${sel}`) : null;
}
// Close the builder window after a nested dialog submits. Clears builder state,
// dialog globals, ioCard, and the overlay scrim.
function closeBuilderWindow() {
  builderState = null;
  _dialogRoot = null;
  _dialogCancel = null;
  _dialogGuideCmd = null;
  _dialogFormEl = null;
  _restoreState = null;
  _builderFormDrafts = {};
  _builderFormCmd = null;
  const ic = document.getElementById('io-card');
  if (ic) { ic.classList.remove('builder-open'); ic.innerHTML = ''; ic.removeAttribute('aria-label'); }
  syncBuilderBtn();
  // Put the caret back where it stood. openBuilder already calls armChromeReturn(), which captures
  // the node id and caret offset while the caret is still live; without this, closeIo's plain
  // ioReturnFocus.focus() re-enters edit with the caret at offset 0, so continuing to type PREPENDS.
  //
  // It has to WIN over that plain focus rather than run alongside it: closeIo is synchronous and
  // restoreChromeReturn defers to a requestAnimationFrame, so both firing means the caret lands at
  // 0 first and is corrected a frame later — a visible jump, and the wrong answer to anything that
  // reads the caret in between. Suppress the plain focus when we are restoring. The file menu sets
  // the same precedent: it restores INSTEAD of focusing, not in addition to.
  if (restoreChromeReturn()) dialogSession.dropReturn();
  closeIo();
}
// A window's card takes a click on a blank part of it (tabindex=-1), and the page keys with it. A list that
// scrolls inside takes them instead while it has the click; left on, the mark would cost it its Tab stop.
function keepPageKeys(e, card) {
  for (let el = e.target; el && el !== card; el = el.parentElement) {
    if (el.matches('input, textarea, select, [contenteditable="true"]')) return;   // a field focuses itself
    if (!(el.scrollHeight > el.clientHeight && /auto|scroll/.test(getComputedStyle(el).overflowY))) continue;
    if (el.hasAttribute('tabindex')) return;
    const tab = k => {   // to the stop beside it, by hand: Firefox steps from here straight out of the window
      if (k.key !== 'Tab' || k.target !== el || k.defaultPrevented) return;
      const stops = [...card.querySelectorAll(FOCUSABLE_SEL)].filter(s => s.getClientRects().length);
      const after = s => el.compareDocumentPosition(s) & Node.DOCUMENT_POSITION_FOLLOWING;
      const to = k.shiftKey ? stops.filter(s => !after(s)).at(-1) || stops.at(-1) : stops.find(after) || stops[0];
      if (to) { k.preventDefault(); k.stopPropagation(); to.focus(); }
    };
    const drop = () => { el.removeAttribute('tabindex'); el.classList.remove('scroll-hold'); el.removeEventListener('keydown', tab); };
    el.tabIndex = -1; el.classList.add('scroll-hold');
    el.addEventListener('blur', drop, { once: true }); el.addEventListener('keydown', tab);
    setTimeout(() => { if (document.activeElement !== el) drop(); });   // a control in it was clicked instead
    return;
  }
}
ioBack.addEventListener('mousedown', e => {
  if (e.target === ioBack) { dialogSession.cancel(); return; }
  keepPageKeys(e, ioCard);
});
// Focus trap: Tab cycles within the dialog, never escaping to background content.
// Escape: universal cancel for ANY open io-card dialog (P1-3 outward-resolve order).
// Routed through the session so every dialog gets Esc-to-close for free.
ioBack.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    if (dialogSession.isOpen()) { e.preventDefault(); e.target === ioCard && ioCard.classList.contains('builder-open') ? builderStepBack() : dialogSession.cancel(); }
    return;
  }
  if (e.key !== 'Tab') return;
  const focusable = [...ioCard.querySelectorAll('input,textarea,button:not(:disabled)')];
  if (!focusable.length) return;
  const first = focusable[0], last = focusable[focusable.length - 1];
  if (e.shiftKey) {
    if (document.activeElement === first || document.activeElement === ioCard) { e.preventDefault(); last.focus(); }
  } else {
    if (document.activeElement === last) { e.preventDefault(); first.focus(); }
  }
});

// ── #844: guard rails for the shared #io-card ─────────────────────────────────
// Every dialog shares this ONE card and every opener starts by wiping it, so two
// overlapping opens can wedge each other: the open dialog's buttons vanish, its
// Promise never settles, and whatever awaited it hangs (worst case the sync reconcile
// prompt, silently killing folder auto-write). Three rails, none of
// which changes how a USER-opened dialog replaces another (that stays the model):
//  (1) withBgDialog — BACKGROUND-initiated dialogs (the sync reconcile prompt, the
//      duplicate-identity prompt) run one at a time and WAIT for the card to be free
//      instead of wiping a user-facing dialog.
//  (2) registerIoPending + a childList observer — a promise-backed dialog that IS
//      torn down by another opener settles with its non-destructive dismissal default
//      instead of never, so no awaiting flow can wedge.
//  (3) every promise dialog's finish() is idempotent and removes its own ioBack
//      keydown listener on ANY teardown, so a superseded dialog's stale listener can
//      never act on (or close) the next dialog.
function ioCardBusy() { return dialogSession.isOpen(); }
let _bgDialogChain = Promise.resolve();   // background dialogs are strictly serialized
function withBgDialog(open) {
  const run = _bgDialogChain.then(async () => {
    while (ioCardBusy()) await new Promise(r => setTimeout(r, 300));   // defer + retry, never wipe
    return open();
  });
  _bgDialogChain = run.then(() => {}, () => {});   // keep the queue alive whatever open() does
  return run;
}
// The one live promise-backed dialog: { owner, alive(), dismiss() }. dismiss() is that
// dialog's own finish(default, superseded=true) — idempotent, removes its listener, and
// does NOT touch the card (it already belongs to whoever tore it down).
let _ioPending = null;
function registerIoPending(rec) {
  const prev = _ioPending;
  _ioPending = rec;
  if (prev) prev.dismiss();   // a promise dialog replaced another promise dialog directly
}
new MutationObserver(() => {   // a non-promise opener wiped a pending promise dialog
  if (_ioPending && !_ioPending.alive()) { const p = _ioPending; _ioPending = null; p.dismiss(); }
}).observe(ioCard, { childList: true });

// Lightweight destructive-action confirmation. Returns a Promise that resolves
// to true (confirmed) or false (cancelled). Reuses the io-back/io-card overlay.
function openConfirmDialog({ title = 'Are you sure?', message, confirmLabel = 'OK', cancelLabel = 'Cancel' }) {
  return new Promise(resolve => {
    ioCard.innerHTML = '';

    ioCard.appendChild(dialogHead({ icon: { fa:'fa-solid fa-triangle-exclamation', fb:'⚠' }, title, tone: 'bad' }));

    const msg = document.createElement('p');
    msg.className = 'io-lede';
    msg.textContent = message;
    ioCard.appendChild(msg);

    const foot = document.createElement('div'); foot.className = 'io-foot';
    const cancelBtn = document.createElement('button'); cancelBtn.className = 'io-btn'; cancelBtn.textContent = cancelLabel;
    const okBtn     = document.createElement('button'); okBtn.className = 'io-btn danger'; okBtn.textContent = confirmLabel;
    foot.append(cancelBtn, okBtn); ioCard.appendChild(foot);

    // #844: finish is idempotent and ALWAYS detaches this dialog's keydown listener, so a
    // later dialog's Escape never runs a stale handler. When superseded by another opener, it resolves WITHOUT
    // touching the card — the card already belongs to the new dialog.
    let done = false;
    function finish(result, superseded) {
      if (done) return; done = true;
      if (_ioPending && _ioPending.owner === finish) _ioPending = null;
      ioBack.removeEventListener('keydown', onKey);
      if (!superseded) closeIo();
      resolve(result);
    }
    cancelBtn.addEventListener('click', () => finish(false));
    okBtn.addEventListener('click',     () => finish(true));
    ioCancel = () => finish(false);

    // Keyboard: Escape = cancel, Enter = confirm
    function onKey(e) {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); }
      if (e.key === 'Enter')  { e.preventDefault(); e.stopPropagation(); finish(document.activeElement === okBtn); }  // UX audit: Enter on Cancel must NOT confirm
    }
    ioBack.addEventListener('keydown', onKey);
    registerIoPending({ owner: finish, alive: () => ioCard.contains(foot), dismiss: () => finish(false, true) });   // #844

    ioReturnFocus = dialogReturnTarget();
    ioCard.setAttribute('aria-label', title);
    ioBack.classList.add('on');
    cancelBtn.focus(); // focus Cancel so Enter doesn't accidentally discard
  });
}

// Shared dialog for creating / editing a dice formula. Calls back with a fresh
// roll object (existing key is reused when editing so the token stays valid).
function openDiceDialog({ title, submitLabel, expr = '', existing = null, last = '', onResult }) {
  openInsertDialog({
    icon: { fa:'fa-solid fa-dice-d20', fb:'🎲' },
    title,
    guideId: 'dice',   // #466
    submitLabel: submitLabel || 'Roll',
    fields: [
      { key:'expr', label:'Formula', placeholder:'e.g. 2d6+3  4d6kh3  2d6!  4dF', value: (expr || '').replace(/\s+/g,''), chips: DICE_CHIPS, tapFirst: true,
        hint: (last ? `Last roll: ${last}. ` : '') + 'A dice expression like 2d6+3. Keep/reroll, exploding, Fate and success-pool syntax are in the concept guide.' },
    ],
    validate: v => !!parseDice(v.expr, collectVars()),
    onSubmit: v => {
      const roll = makeDiceRoll(v.expr);
      if (!roll) return;
      if (existing) roll.key = existing;   // keep the same token when editing
      onResult(roll);
    },
  });
}

// Shared dialog for creating / editing a Markov chain. Calls back with a fresh
// roll object (existing.key is reused when editing so the token stays valid).
function openMarkovDialog({ title, submitLabel, def = '', start = '', steps = '', name = '', existing = null, onResult }) {
  openInsertDialog({
    icon: { fa:'fa-solid fa-route', fb:'⛓' },
    title,
    guideId: 'markov',   // #466
    submitLabel: submitLabel || 'Roll',
    fields: [
      { key:'def', label:'States & transitions', type:'textarea', rows:5, value:def, chips: MARKOV_CHIPS,
        placeholder:'Sunny  -> Sunny 0.6, Cloudy 0.3, Rainy 0.1\nCloudy -> Sunny 0.4, Rainy 0.4, Cloudy 0.2\nRainy  -> Cloudy 0.5, Rainy 0.5',
        hint:'One rule per line: State -> Target weight, … (weights need not sum to 1).' },
      { key:'start', label:'Start state', placeholder:'defaults to the first state', value:start },
      { key:'steps', label:'Steps', placeholder:'5', value:steps === '' ? '' : String(steps) },
      { key:'name', label:'Name (optional)', placeholder:'e.g. weather, so {weather} calls this chain', value:name,
        hint:'Give the chain a name to call its walk from grammar/shorthand as {name}.' },
    ],
    validate: v => !!parseMarkov(v.def) && (!v.start || parseMarkov(v.def).order.includes(v.start)) && (!v.name || VAR_NAME_RE.test(v.name)),
    onSubmit: v => {
      const roll = makeMarkovRoll(v.def, v.start, v.steps, v.name);
      if (!roll) return;
      if (existing) roll.key = existing;   // keep the same token when editing
      onResult(roll);
    },
  });
}
