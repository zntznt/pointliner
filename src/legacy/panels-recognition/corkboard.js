
// Keyboard on the board. One Tab stop for the whole grid (the roving pattern this app uses in seven
// other places), arrows to move between cards, and Alt+arrows to MOVE a card — `Alt` is the
// movement modifier everywhere, and §3 of ux-discipline explicitly sanctions mapping the arrows to
// the axis the eye reads, which for a grid is left-to-right first.
function wireCorkKeys(wrap, vp) {
  const cardsOf = () => [...wrap.querySelectorAll('.cork-card')];
  const perRow = () => {
    const cs = cardsOf();
    if (cs.length < 2) return 1;
    const top = Math.round(cs[0].getBoundingClientRect().top);
    const n = cs.filter(c => Math.round(c.getBoundingClientRect().top) === top).length;
    return Math.max(1, n);
  };
  wrap.addEventListener('keydown', e => {
    const card = e.target.closest?.('.cork-card');
    if (!card) return;
    // Plain keys belong to the text. Only act when the caret is NOT in the body.
    const editing = e.target.closest?.('.cork-body') && document.activeElement?.dataset?.editing;
    if (!/^Arrow|^Home$|^End$/.test(e.key)) return;
    const list = cardsOf();
    const i = list.indexOf(card);
    if (i < 0) return;
    if (e.altKey) {
      // MOVE the card. Ends clamp; a no-op move says nothing rather than pretending (P4).
      e.preventDefault();
      const to = cardMoveIndex(list.length, i, e.key, perRow());
      if (to === i) return;
      const kids = vp.children;
      const node = nodeById(card.dataset.id);
      const from = kids.indexOf(node);
      if (from < 0) return;
      pushUndo();
      kids.splice(to, 0, kids.splice(from, 1)[0]);
      markDirty(); render();
      requestAnimationFrame(() => {
        // Re-seed the SINGLE tab stop on the card that moved. Clearing the others is the whole
        // point: two cards carrying tabindex 0 is a broken roving group, and Tab would enter the
        // board twice.
        const el = document.querySelector(`.cork-card[data-id="${node.id}"]`);
        if (!el) return;
        document.querySelectorAll('.cork-card[tabindex="0"]').forEach(x => { if (x !== el) x.setAttribute('tabindex', '-1'); });
        el.setAttribute('tabindex', '0');
        el.focus();
      });
      announce(`Moved to position ${to + 1} of ${list.length}`);
      return;
    }
    if (editing) return;   // the caret owns plain arrows inside the text
    const to = roveIndex(e.key, i, list.length, []);
    if (to === i || to == null) return;
    e.preventDefault();
    roveTo(list[i], list[to]);
  });
}

// The Outline | Cards switch, in the zoom view. The `.ag-toggle` chip skin, the same one the graph
// scopes and the agenda use. It renders even in Cards mode with a search running, saying why the
// board is not showing rather than vanishing and leaving the reader to guess (P4).
function buildCorkToggle(vp, searching) {
  const wrap = document.createElement('div');
  wrap.className = 'zoom-view-toggle';
  wrap.setAttribute('role', 'group');
  wrap.setAttribute('aria-label', 'How to show this point\u2019s children');
  for (const [key, lbl] of [['outline', 'Outline'], ['cards', 'Cards']]) {
    const on = (key === 'cards') === !!vp.cards;
    const b = document.createElement('button'); b.type = 'button';
    b.className = 'ag-toggle ag-view' + (on ? ' on' : '');
    b.textContent = lbl;
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
    b.setAttribute('aria-label', key === 'cards'
      ? 'Show the children as cards you can rearrange'
      : 'Show the children as an outline');
    b.addEventListener('click', () => {
      const want = key === 'cards';
      if (!!vp.cards === want) return;
      pushUndo();
      vp.cards = want || undefined;   // absent when off, so an untouched document serialises clean
      markDirty(); render();
      (document.querySelector('.zoom-view-toggle .on') || document.querySelector('.zoom-title'))?.focus();   // back to Outline with one child, the switch is gone
      announce(want ? 'Cards' : 'Outline');
    });
    wrap.appendChild(b);
  }
  if (searching && vp.cards) {
    const note = document.createElement('span');
    note.className = 'zoom-view-note';
    note.textContent = 'Showing the outline while you search.';
    wrap.appendChild(note);
  }
  return wrap;
}

// The board. Each card holds a REAL `.node-content[data-id]` handed to the point editor, so undo,
// autosave, pills, links and the caret invariant are the outline's, not a second implementation.
// The bullet is the outline's bullet: drag handle, Shift+F10 menu and zoom door, unchanged.
function buildCorkboard(vp) {
  const wrap = document.createElement('div');
  wrap.className = 'corkboard gv-grid';
  wrap.setAttribute('role', 'group');
  wrap.setAttribute('aria-label', 'Cards');
  // Cards share the graph's label builder and its one-level link resolver, so a card for
  // `[[#maren|]] and [[#josse|]]: …` reads the names, not `and : …` (#1110).
  const cardLinkTitle = (id, docId) => {
    if (docId && docId !== (root.docId || '')) {
      const t = workspaceIndex?.titles?.get(docId)?.get(id);
      return t === undefined ? '' : graphNodeLabel(String(t).split('\n')[0]);
    }
    const tn = nodeById(id); return tn ? graphNodeLabel((tn.text || '').split('\n')[0]) : '';
  };
  const cards = corkboardCards(vp, { titleOf: n => graphNodeLabel((n.text || '').split('\n')[0], cardLinkTitle,
    (text) => flattenArtifacts(text, n, varMapAt(n))) });
  cards.forEach((cd, i) => {
    const node = nodeById(cd.id); if (!node) return;
    const card = document.createElement('div');
    card.className = 'gv-card cork-card';
    card.dataset.id = cd.id;
    card.setAttribute('tabindex', i === 0 ? '0' : '-1');   // one Tab stop for the board (roveIndex)
    card.setAttribute('role', 'group');
    card.setAttribute('aria-label', (cd.title || '(untitled)')
      + (cd.childCount ? `, ${cd.childCount} point${cd.childCount === 1 ? '' : 's'} inside` : ''));

    const bullet = document.createElement('div');
    bullet.className = 'bullet cork-bullet';
    const dot = document.createElement('div'); dot.className = 'bullet-dot';
    bullet.appendChild(dot);
    bullet.setAttribute('role', 'button');            // #1343: parity with the outline bullet (menu target)
    bullet.setAttribute('tabindex', '-1');
    bullet.setAttribute('aria-haspopup', 'menu');
    bullet.setAttribute('aria-label', 'Point actions');
    card.appendChild(bullet);

    const content = document.createElement('div');
    content.className = 'node-content cork-body';
    content.dataset.id = cd.id;
    content.contentEditable = 'true';
    content.spellcheck = true;
    content.innerHTML = renderContentHTML(node); applyPillTitlePolicy(content);
    attachContentEvents(content, node);   // the SAME editor the outline rows use
    card.appendChild(content);

    if (cd.synopsis) {
      const syn = document.createElement('div');
      syn.className = 'cork-syn' + (cd.fromNote ? ' cork-syn-note' : '');
      syn.textContent = cd.synopsis;
      card.appendChild(syn);
    }
    if (cd.childCount) {
      const cnt = document.createElement('div');
      cnt.className = 'cork-count';
      cnt.textContent = cd.childCount + (cd.childCount === 1 ? ' point inside' : ' points inside');
      card.appendChild(cnt);
    }
    attachBulletMenuGestures(bullet, node);              // #1343: click zooms in, hover / Enter opens the menu
    attachDragHandlers(bullet, card, node);              // desktop drag, the outline's own
    if (IS_TOUCH) attachBulletTouchGestures(bullet, node);
    wrap.appendChild(card);
  });

  // The add affordance, the board's twin of the outline's ghost row.
  const add = document.createElement('button');
  add.type = 'button';
  add.className = 'gv-card gv-card-add cork-add';
  add.setAttribute('aria-label', 'New card');
  add.innerHTML = '<span aria-hidden="true">+</span> New card';
  const addGo = () => {
    pushUndo();
    const n = mkNode('');
    vp.children.push(n);
    buildIndex(root); markDirty(); render();
    focusNode(n.id);
  };
  add.addEventListener('mousedown', e => { e.preventDefault(); addGo(); });
  add.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); addGo(); } });
  wrap.appendChild(add);

  wireCorkKeys(wrap, vp);
  return wrap;
}

// The corkboard: a zoomed point's children as index cards you can rearrange and write on (#955).
//
// The pure part is what each card SAYS. A card is the point's title plus a synopsis, and the
// synopsis is the point's own note when it has one — which is what a Scrivener index card IS, so
// the field already exists and needs no new sidecar. Failing that, a snippet of the scene's own
// prose, since an empty card tells a writer nothing.
const CORK_SNIPPET = 180;
function corkboardCards(node, opts) {
  const o = opts || {};
  const textOf = o.textOf || (n => String(n && n.text || ''));
  const noteOf = o.noteOf || (n => String(n && n.note || ''));
  return ((node && node.children) || []).map(ch => {
    const note = noteOf(ch).trim();
    const body = textOf(ch).trim();
    // The synopsis never repeats the title back at you: a one-line scene with no note gets a card
    // that is just its title, not the same words printed twice.
    const snippet = note || (body && body !== (o.titleOf ? o.titleOf(ch) : body) ? body : '');
    return {
      id: ch.id,
      title: (o.titleOf ? o.titleOf(ch) : body) || '',
      synopsis: snippet.length > CORK_SNIPPET ? snippet.slice(0, CORK_SNIPPET - 1).trimEnd() + '…' : snippet,
      fromNote: !!note,
      childCount: ((ch.children || []).length),
    };
  });
}

// Where a keyboard move lands. `Alt` is the movement modifier everywhere in this app, and a grid
// has two axes: left/right steps one position (the axis the eye reads), up/down jumps a whole row
// of the grid. Ends CLAMP rather than wrap, matching roveIndex — a card at the end that silently
// teleports to the start is not a move anyone asked for.
function cardMoveIndex(count, from, key, perRow) {
  if (!(count > 0) || !(from >= 0) || from >= count) return from;
  const step = key === 'ArrowLeft' ? -1 : key === 'ArrowRight' ? 1
    : key === 'ArrowUp' ? -Math.max(1, perRow | 0) : key === 'ArrowDown' ? Math.max(1, perRow | 0) : 0;
  if (!step) return from;
  return Math.max(0, Math.min(count - 1, from + step));
}
