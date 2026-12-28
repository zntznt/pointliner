
// Total descendant count for a node's collapse-count badge. Memoized on _varsVer (#451
// item 6): every collapsed visible row calls this per render, and each call is a full
// subtree walk — so on a large doc the render re-walks the same subtrees every frame. The
// count only changes on a structural edit, which bumps _varsVer (markDirty), so a
// generation-guarded per-node Map is safe. The recursion reuses cached children for free.
// Keyed by node OBJECT, so a foreign tree's nodes never collide with the live doc's (#1581).
let _descCache = new Map(), _descCacheVer = -1; // doc-cache: countDescendants (per-node; see DOC_CACHES)
regDocCache('countDescendants', {});
function countDescendants(n) {
  if (_descCacheVer !== _varsVer) { _descCache = new Map(); _descCacheVer = _varsVer; }
  const hit = _descCache.get(n);
  if (hit !== undefined) return hit;
  let c = n.children.length;
  for (const ch of n.children) c += countDescendants(ch);
  _descCache.set(n, c);
  return c;
}

function renderRow(r) {
  const { node, depth, parent } = r;
  const opts = { searchCtx: r.searchCtx, highlight: r.highlight };
  const div = document.createElement('div');
  div.style.paddingLeft = (depth * IND) + 'px';
  div.style.setProperty('--depth-w', (depth * IND) + 'px');
  const visKids = node.children.filter(isVisible);
  div.className = [
    'node',
    `nt-${node.type}`,
    visKids.length ? 'has-children' : '',
    node.collapsed  ? 'collapsed' : '',
    node.folded && node.type === 'para' ? 'folded' : '',   // para collapsed to its first line
    node.noexport   ? 'nt-noexport' : '',                  // #954: a faint cue that this point is left out of prose export
    node.checked    ? 'checked' : '',
    opts.searchCtx  ? 'search-ctx' : '',
    pointSelection.has(node.id) ? 'node-selected' : '',
  ].filter(Boolean).join(' ');
  div.dataset.id = node.id;
  // UXP-19: flat-tree treeitem semantics. Level/position attributes carry the
  // hierarchy the flat virtualized DOM can't; aria-expanded only on parents;
  // aria-selected mirrors multi-select (kept in sync by updateSelVisuals).
  div.setAttribute('role', 'treeitem');
  // #1822: named by its text alone. Unnamed, the name was computed from every descendant, so each
  // row read its controls first ("Collapse Point actions ...") and an add door repeated the text.
  // #1824: the id is what #vlist's aria-activedescendant points at.
  div.id = 'row-' + node.id;
  div.setAttribute('aria-label', rowSpokenName(node));
  div.setAttribute('aria-level', String(depth + 1));
  if (r.pos) {
    div.setAttribute('aria-posinset', String(r.pos));
    div.setAttribute('aria-setsize', String(r.size));
  }
  if (visKids.length) div.setAttribute('aria-expanded', String(!node.collapsed));
  div.setAttribute('aria-selected', pointSelection.has(node.id) ? 'true' : 'false');

  const row = document.createElement('div');
  row.className = 'node-row';

  // collapse btn — single ▶ rotated 90° via CSS when expanded; count badge when collapsed
  const colBtn = document.createElement('span');
  colBtn.className = 'collapse-btn';
  colBtn.title = node.collapsed ? 'Expand' : 'Collapse';
  colBtn.setAttribute('role', 'button');
  colBtn.setAttribute('tabindex', '-1');
  colBtn.setAttribute('aria-label', node.collapsed ? 'Expand' : 'Collapse');
  colBtn.setAttribute('aria-expanded', String(!node.collapsed));
  const chevron = document.createElement('span');
  chevron.className = 'col-chevron';
  chevron.textContent = '▶';
  colBtn.appendChild(chevron);
  if (node.collapsed && visKids.length) {
    const badge = document.createElement('span');
    badge.className = 'collapse-count';
    badge.textContent = countDescendants(node);
    colBtn.appendChild(badge);
  }
  colBtn.addEventListener('click', () => toggleCollapse(node.id));
  colBtn.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleCollapse(node.id); } });

  // bullet area
  const bullet = document.createElement('span');
  bullet.className = 'bullet' + (node.type === 'base' ? ' bullet-base' : '');

  if (node.type === 'base') {
    // A base's bullet is the /base grid icon (signals "this point is a base"). It still
    // behaves like any bullet — click zooms in, hover/long-press opens the base menu.
    // A custom CSS glyph: a single narrow column of stacked cells. It signals "rows of
    // data" (a base) while keeping a dot-like slim footprint, so it sits in the bullet
    // gutter without the weight/width of the 12px Font Awesome grid icon. Three <i> rungs.
    const ic = document.createElement('span');
    ic.className = 'bullet-base-ic';
    ic.setAttribute('aria-hidden', 'true');
    ic.innerHTML = '<i></i><i></i><i></i>';
    bullet.appendChild(ic);
  } else {
    const dot = document.createElement('span');
    dot.className = 'bullet-dot';
    bullet.appendChild(dot);
  }

  // (No rail checkbox — a to-do's checkbox renders from its `- [ ]` markdown in
  // the content, via the same md-task path every task list already uses.)

  if (!opts.searchCtx) {
    // Bullet is a button that opens the point-actions menu (UXP-14). tabindex=-1 keeps
    // it out of the Tab order (it'd flood the virtual list); it's reached by Shift+F10 /
    // the Menu key from the focused point (onKeyDown), then operated from the keyboard.
    bullet.setAttribute('role', 'button');
    bullet.setAttribute('tabindex', '-1');
    bullet.setAttribute('aria-haspopup', 'menu');
    // A paragraph's bullet-click FOLDS it to the first line instead of zooming: zooming into a
    // paragraph (a leaf of prose, rarely a container) is a degenerate view swap, so the gesture
    // is repurposed to the useful action. Its accessible name states that action.
    const isPara = node.type === 'para';
    bullet.setAttribute('aria-label', node.type === 'base' ? 'Base actions'
      : isPara ? (node.folded ? 'Show the full paragraph' : 'Collapse paragraph to its first line')
      : 'Point actions');
    // #1343: click(zoom) / Enter-Space(menu) / 200ms-hover(menu) — extracted so the corkboard cards reuse the
    // identical gestures. Touch long-press + drag are still wired here.
    attachBulletMenuGestures(bullet, node);
    if (IS_TOUCH) attachBulletTouchGestures(bullet, node);
    attachDragHandlers(bullet, row, node);
  }

  // content
  const content = document.createElement('div');
  content.className = 'node-content';
  const isDivider = node.type === 'divider';
  const isTable = node.type === 'base';
  // Tables manage their own cell-level edit; contenteditable is only enabled when
  // the user enters raw-markdown text-edit mode (toggled in enterEdit/exitEdit).
  content.contentEditable = (opts.searchCtx || isTable) ? 'false' : 'true';
  content.spellcheck = !isTable;
  content.dataset.id = node.id;
  // #1823: the surface a user types in is a multi-line text field to AT, not an unnamed generic.
  // A base hosts its own grid, and a search-context row is read-only, so neither is a textbox.
  if (!opts.searchCtx && !isTable) {
    content.setAttribute('role', 'textbox');
    content.setAttribute('aria-multiline', 'true');
    content.setAttribute('aria-label', isDivider ? 'Section label' : 'Point');
  }
  // UXP-104: the empty-point placeholder is the first-open front door to the syntax (P2).
  // A blank canvas must cue that /, @, [[ exist, not just say "Start writing…". Shown at the
  // structural entry points a newcomer lands on (top level + a parent's first child); deeper
  // empties stay unlabeled so an experienced user isn't nagged on every new point.
  const isEntryPoint = depth === 0 || (parent && parent.children[0] === node);
  // The entry-point + para placeholders TEACH the syntax, and how much shows TRACKS THE GUIDANCE
  // DIAL: only Guided teaches, since Standard and Lean are both "past hints" tiers. The
  // 'Section label…' placeholder
  // stays every tier — it NAMES the field (a label), not a helper.
  const paraHint  = isGuided() ? 'Prose block. Enter = line break · ⇧+Enter = new point' : '';
  // Guided names the four moves in one plain line (write, then / @ { for format/insert/compute).
  // Standard/Lean show nothing: a returning user sees a blank canvas,
  // not a whisper.
  const entryHint = isGuided() ? 'Write, format with /, insert with @, or make a live pill with {' : '';
  content.dataset.ph = isDivider ? 'Section label…' : node.type === 'para' ? paraHint : (isEntryPoint ? entryHint : '');
  if (isTable) {
    // The "Edit as markdown" affordance lives in the base menu (the bullet icon).
    content.appendChild(buildTableWidget(node, !!opts.searchCtx || isQueryBase(node))); sayLongDecimalShown();
  } else {
    content.innerHTML = renderContentHTML(node); applyPillTitlePolicy(content);
    // completion cue (#646): if this row's parent owns a COMPUTED clock ([o /M]) and this
    // point's done-ness is what fills it, append a muted ● — "this is the one that finished
    // it." Render-only (a relationship, never in node.text), so it is not exported. Cheap:
    // guarded on the parent text carrying "[o /" before any tally work.
    if (!opts.searchCtx && parent && /\[o \//.test(parent.text || '')) {
      const cued = clockCompletionCue(parent, node);
      if (cued) {
        const cue = document.createElement('span');
        cue.className = 'clock-done-cue';
        cue.textContent = CLOCK_RING[4];
        cue.setAttribute('aria-label', 'Completes the clock');
        content.appendChild(cue);
      }
    }
  }

  if (!opts.searchCtx) attachContentEvents(content, node);

  // Edit-on-click is the CONTENT BOX's job, not the whole row's. `.node-content` is flex:1, so it already
  // fills the column to the right of the bullet gutter — a click anywhere on the point's text box (including
  // the empty space past a short line) lands on it and enters edit via its own handler. A click in the bullet
  // gutter / left margin / inter-row padding never enters edit.

  if (isDivider && !opts.searchCtx) {
    row.addEventListener('mouseenter', () => { if (node.text) div.classList.add('div-reveal'); });
    row.addEventListener('mouseleave', () => { if (!content.dataset.editing) div.classList.remove('div-reveal'); });
  }

  if (opts.highlight) highlightContent(content, searchQuery);

  if (node.type === 'ol') {
    const num = document.createElement('span');
    num.className = 'ol-num';
    num.textContent = olNum(node, parent) + '.';
    row.append(colBtn, bullet, num, content);
  } else {
    row.append(colBtn, bullet, content);
  }
  div.appendChild(row);
  // per-point note: render when present (and globally shown), or when this point's
  // note editor was just opened (noteEditId — also the indicator's reveal path,
  // which is why it overrides a hidden toggle) so an empty editor can appear
  if ((showNotes && node.note) || noteEditId === node.id) {
    div.appendChild(buildNoteRow(node, opts));
  } else if (node.note && !opts.searchCtx) {
    // notes hidden: a whisper-level trailing mark says "this point has a note"
    // (P4 — hiding must not be silent). Display-mode only: enterEdit regenerates
    // the content from node.text, so it can never leak into the edit buffer.
    appendNoteIndicator(content, node);
  }
  if (hasVisibleProps(node)) { // #494: not just props?.length — timestamp-only props render nothing
    row.appendChild(buildPropsArea(node));
  }
  if (!opts.searchCtx) { maybeAddRowAffordance(node, row); maybeAddFieldAffordance(node, row); maybeAddCardAffordance(node, row); }   // #1240/#1334: "+ Add" / "+ property" / "+ Card" doors
  return div;
}

// The hidden-note indicator: a tiny trailing glyph inside the display-mode
// content (contenteditable=false, like pills). Click / Enter / Space reveals
// that one note for viewing/editing while the global toggle stays off.
function appendNoteIndicator(content, node) {
  const ind = document.createElement('span');
  ind.className = 'note-ind';
  ind.contentEditable = 'false';
  ind.setAttribute('role', 'button');
  ind.setAttribute('tabindex', '-1');
  ind.setAttribute('aria-label', 'Show note');
  ind.title = 'Show note';
  ind.dataset.noteId = node.id;
  setIcon(ind, NOTE_ICON);
  // sit inline after the text: append into the last block element when there is one
  const last = content.lastElementChild;
  (last && /^(P|LI|H[1-6]|BLOCKQUOTE)$/.test(last.tagName) ? last : content).appendChild(ind);
}
