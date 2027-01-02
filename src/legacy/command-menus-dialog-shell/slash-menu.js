

// ═══════════════════ DOMAIN: Command menus & dialog shell ═══════════════════
// ─── slash commands ───────────────────────────────────────────────────────────

const slashMenu = document.getElementById('slash-menu');
let slashState = null;
// Command list state excludes the grid and ignores the visible .on class — so in lean mode (where the panel never
// renders / never gets .on) the keydown routing (arrows/Enter/Esc) still fires. The panel's own
// visibility is a separate concern (positionSlashMenu adds .on only when not lean).
function isSlashMenuOpen() { return slashState != null && !slashState.grid; }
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

// Node identity isolates documents. A fresh edit covering the sigil starts a new run,
// even when the replacement text is identical. Redo alone inserts nothing.
let _dismissedRun = null;
function continuesDismissedRun(run, offset, trigger, force, inserted) {
  return !!run && !force && run.offset === offset && run.trigger === trigger && !inserted;
}

// A button forces the menu even for a bare mid-text trigger.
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
  const node = nodeById(nodeId);
  const replaced = (opts?.inserted?.length || 0) > rawQuery.length;
  if (continuesDismissedRun(_dismissedRun?.get(node), slashOffset, trigger, opts?.force, replaced)) { hideSlashMenu(); return; }
  _dismissedRun = null;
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
  if (m[2] === '/' && slashOffset !== 0 && node?.type === 'para') { hideSlashMenu(); return; }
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
  if (isGuided()) { hideSlashMenu(); openBuilder({ nodeId, content, trigger, offset: slashOffset, query, rawArg }); return; }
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
  if (!isSlashMenuOpen()) return;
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
  if (!isSlashMenuOpen() || !leanSlashTip) return;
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
  if (!isSlashMenuOpen()) return;
  const n = slashState.matches.length;
  slashState.activeIdx = (slashState.activeIdx + dir + n) % n;
  if (isLean()) renderLeanSlashTip(); else renderSlashMenu();
}
