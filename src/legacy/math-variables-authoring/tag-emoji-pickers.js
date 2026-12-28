
// ─── # hashtag autocomplete (tag picker) ──────────────────────────────────────
// Same §7.1 menu pattern as the { picker: trigger → narrow as you type →
// ↑/↓/Enter/Tab/Esc, mouse via mousedown (caret invariant). Sourced from
// collectTags() so tags stop drifting (#todo vs #todos) — the menu shows what
// already exists, with usage counts (UXP-10). Fires on #prefix at the caret,
// mirroring mdInline's sigil rule; never inside a [[#id|…]] link token.

// One caret-anchored sigil picker (#514): the tag and emoji menus differ only in their rows and
// in the text a pick writes, so both are built here. State is { nodeId, content, at (the sigil's
// offset), prefix, activeIdx, matches, engaged }; `engaged` gates Enter (#804, #913).
function makeSigilPicker({ menu, optPrefix, cells, insert }) {
  const p = { state: null };
  p.isOpen = () => menu.classList.contains('on');
  p.hide = () => { p.state?.content?.removeAttribute('aria-activedescendant'); p.state?.content?.removeAttribute('aria-controls'); menu.classList.remove('on'); p.state = null; };
  p.open = (state) => { p.state = state; p.render(); positionCaretMenu(menu, state.content, state.at); }; // anchor at the sigil, which always exists
  p.render = () => {
    if (!p.state) return;
    menu.innerHTML = '';
    p.state.matches.forEach((item, i) => {
      const el = document.createElement('div');
      el.className = 'bm-item' + (i === p.state.activeIdx ? ' hi' : '');
      el.setAttribute('role', 'option');
      el.id = optPrefix + i;
      el.setAttribute('aria-selected', String(i === p.state.activeIdx));
      cells(item).forEach((text, c) => {   // [leading cell, trailing cell]
        const cell = document.createElement('span');
        cell.className = c ? 'bm-val' : 'bm-name';
        cell.textContent = text;
        el.appendChild(cell);
      });
      el.addEventListener('mouseenter', e => { if (!realHover(e)) return; p.state.activeIdx = i; p.render(); });
      el.addEventListener('mousedown', e => { e.preventDefault(); p.state.activeIdx = i; p.apply(); });
      menu.appendChild(el);
    });
    // focus stays at the caret; the active option is exposed via activedescendant (UXP-14)
    p.state.content?.setAttribute('aria-activedescendant', optPrefix + p.state.activeIdx);
    p.state.content?.setAttribute('aria-controls', menu.id);
    menu.classList.add('on');
    menu.querySelector('.hi')?.scrollIntoView({ block: 'nearest' });
  };
  p.move = (dir) => {
    if (!p.state) return;
    const n = p.state.matches.length;
    p.state.activeIdx = (p.state.activeIdx + dir + n) % n;
    p.state.engaged = true;   // arrowing is deliberate engagement: Enter may now apply
    p.render();
  };
  p.apply = () => {
    if (!p.state) return;
    const { nodeId, content, at, prefix, activeIdx, matches } = p.state;
    p.hide();
    const inserted = insert(matches[activeIdx]);
    const node = nodeById(nodeId); if (!node) return;
    node.text = spliceSigil(editableText(content), at, prefix, inserted);
    content.innerHTML = editModeHTML(node);
    try { setCaretByOffset(content, at + inserted.length); } catch(_) {}
    markDirty();
  };
  menu.addEventListener('mousedown', e => e.preventDefault());
  menu.addEventListener('pointerdown', armPickerGuard, true); // the blur guard (see armPickerGuard by the brace menu)
  return p;
}

// Pure: replace the sigil and its typed prefix at `at` with `inserted`.
function spliceSigil(text, at, prefix, inserted) {
  return text.slice(0, at) + inserted + text.slice(at + 1 + prefix.length);
}

const tagPicker = makeSigilPicker({ menu: document.getElementById('tag-menu'), optPrefix: 'tm-opt-',
  cells: t => ['#' + t.name, '×' + t.count],   // count = occurrences across the document
  insert: t => `#${t.name}` });
// UXP-106: the emoji picker, the fifth caret-anchored §7.1 picker, so `:` behaves like every other
// authoring sigil. It writes the canonical :shortcode: (not the raw glyph): plain text in node.text,
// rendered to the glyph by mdInline's colon pass, round-tripping through OPML unchanged.
const emojiPicker = makeSigilPicker({ menu: document.getElementById('emoji-menu'), optPrefix: 'em-opt-',
  cells: e => [e.glyph, ':' + e.name + ':'],
  insert: e => `:${e.name}:` });

function checkTagTrigger(content, nodeId) {
  // Picker exclusion: the trigger chain runs brace → tag → emoji each input, and the
  // brace menu's body completion legitimately claims a `#token` inside a {query|roll|
  // count:} body (searchCompletions' tag branch). Two menus open at one anchor split
  // keyboard from paint — INLINE_MENU_NAV drives the brace menu while the later-in-DOM
  // tag menu covers it, and applying one leaves the other on stale offsets (a second
  // Enter then corrupts the text). One menu at a time: brace owns the caret, tag yields.
  if (isBraceMenuOpen()) { tagPicker.hide(); return; }
  const pos = getCaretOffset(content);
  const before = editableText(content).slice(0, pos);
  const m = before.match(/(?<![a-zA-Z0-9])#(\w*)$/);
  if (!m) { tagPicker.hide(); return; }
  const hashAt = pos - m[1].length - 1;
  if (before.slice(Math.max(0, hashAt - 2), hashAt) === '[[') { tagPicker.hide(); return; } // link token target, not a tag
  // The prefix being typed is itself already indexed (the input handler wrote
  // node.text before this ran) — a count-1 exact match is that self-occurrence,
  // not a real tag, so it must not offer itself.
  const matches = filterTagCandidates(collectTags(), m[1])
    .filter(t => !(t.count === 1 && t.name === m[1]));
  if (!matches.length) { tagPicker.hide(); return; }
  tagPicker.open({ nodeId, content, at: hashAt, prefix: m[1], activeIdx: 0, matches, engaged: false });   // #913: engaged only on arrow-nav
}

// ── emoji picker (UXP-106) ────────────────────────────────────────────────────
function checkEmojiTrigger(content, nodeId) {
  // Picker exclusion (see checkTagTrigger): one caret menu at a time, priority
  // brace > tag > emoji — matching the trigger-chain and INLINE_MENU_NAV order.
  if (isBraceMenuOpen() || tagPicker.isOpen()) { emojiPicker.hide(); return; }
  const pos = getCaretOffset(content);
  const before = editableText(content).slice(0, pos);
  // `:` + word chars, boundary-guarded so a colon following a letter/digit (a time like
  // 12:30, a ratio, a ::before) never fires — same guard shape as checkTagTrigger's `#`.
  // #804 (UXP-196): the guard also excludes `)`/`:`/`]`/`}` so code colons
  // (`def f(x):`, C++ `std::`) never open the menu and steal the next Enter.
  const m = before.match(/(?<![a-zA-Z0-9):\]}]):([a-z0-9_+-]*)$/i);
  if (!m) { emojiPicker.hide(); return; }
  const colonAt = pos - m[1].length - 1;
  const matches = filterEmojiCandidates(m[1]);
  if (!matches.length) { emojiPicker.hide(); return; }
  // #804: `engaged` gates Enter/Tab-apply — a bare `:` shows the menu as a HINT, but it
  // only owns Enter once the user has typed a filter char (or arrowed, see the picker's move).
  emojiPicker.open({ nodeId, content, at: colonAt, prefix: m[1], activeIdx: 0, matches: matches.slice(0, 60), engaged: m[1].length > 0 });
}
