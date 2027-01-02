import { bulletMenuSections } from '../../core/bullet-menu.mjs';

// Toggle every spoiler block rendered under a node — the keyboard twin of clicking one. A
// node's `>!` groups may render as more than one block; the menu reveals/hides them together
// (a single "read the hidden text on this point" action). Display-state only, like a click.
function toggleSpoilersOf(nodeId) {
  const content = document.querySelector(`.node-content[data-id="${nodeId}"]`);
  content?.querySelectorAll('.md-spoiler').forEach(toggleSpoiler);
}

function showBulletPopup(nodeId, bulletEl, opts = {}) {
  clearTimeout(bpopTimer);
  clearTimeout(bpopShowTimer);   // any pending hover-show is now moot
  const node = nodeById(nodeId);
  if (!node) return;
  // The Pills section is collected from node.text, and reaching a point with the KEYBOARD means
  // focusing it, which unfolds its pills (`[[dice:key]]` becomes `{2d6}`), so collectPillActions
  // would find no tokens and the keyboard door to the pill wall would be empty. Commit first, then
  // collect, so the rows are read from folded text.
  // Scoped to THIS point (pointEdit.id === nodeId): a hover over some OTHER point's bullet must
  // never commit an edit in progress somewhere else.
  if (pointEdit.id === nodeId) {
    commitActiveEdit();
    // exitEdit may rebuild the row, so re-resolve the anchor rather than positioning against a
    // detached element.
    bulletEl = document.querySelector(`.node-content[data-id="${nodeId}"]`)?.closest('.node-row')?.querySelector('.bullet') || bulletEl;
  }
  bpop.innerHTML = ''; bpop.dataset.id = nodeId; bpop.dataset.pill = opts.pillScope ? '1' : '';
  if (opts.keyboard || opts.pillScope) bpop.dataset.asked = nodeId;
  else if (bpop.dataset.asked !== nodeId) bpop.dataset.asked = '';   // it was asked for on another point
  // Which point to send focus back to when the menu is closed by keyboard (Escape).
  // Only set when opened from the keyboard — mouse hover must not steal focus.
  bpopReturnFocus = opts.keyboard ? nodeId : null;

  // A base is a special structured object: no type switcher (it can't be turned into
  // another block type), and its menu leads with the base ops before the shared
  // node actions.
  const isBase = node.type === 'base';

  // Full menu vs lean-hover: a keyboard / touch / Shift+F10 open, where this
  // menu is the user's whole toolbar — always shows everything. A GUIDED/STANDARD hover shows the
  // primary rows and remembers a "More actions" expand for the session (bpopExpanded). A LEAN hover
  // is severely reduced to the four lean-tier ops (Zoom/Collapse, Note, Dates, Delete); "More
  // actions" reveals the rest for THIS open only (opts.expand), never sticky, so lean stays lean.
  const full = opts.keyboard || IS_TOUCH || opts.expand || (bpopExpanded && !isLean());
  const leanCollapsed = isLean() && !full;

  // #1116: a menu opened FROM a pill is about that pill. The heading type-switcher and the
  // "More actions" expander are point-level chrome and would bury the three rows the user came for.
  if (!isBase && !leanCollapsed && !opts.pillScope) {
    // type switcher row
    const typeRow = document.createElement('div');
    typeRow.className = 'bpop-types';
    BLOCK_CMDS.filter(c => c.turn).forEach(cmd => {
      const btn = document.createElement('div');
      btn.className = 'bpop-type' + (node.type === cmd.id ? ' cur' : '');
      setIcon(btn, { fa:cmd.fa, fb:cmd.icon });
      btn.title = cmd.label;
      btn.setAttribute('role', 'menuitem');
      btn.setAttribute('tabindex', '-1');
      btn.setAttribute('aria-label', 'Turn into ' + cmd.label);
      // A type-switch from a MOUSE-opened menu is a display-mode gesture: it should show
      // the RESULT, not re-enter edit mode on the raw `- [ ]` / `#KW` source. Pass
      // display:true so applyBlockCmd renders without re-focusing. A KEYBOARD open keeps
      // the caret in the point (that flow navigates by keeping focus), so it re-enters.
      btn.addEventListener('mousedown', e => { e.preventDefault(); applyBlockCmd(cmd.id, nodeId, null, null, { display: !opts.keyboard }); hideBpop(); });
      typeRow.appendChild(btn);
    });
    bpop.appendChild(typeRow);
  }

  const actions = bulletPointActions(node, bulletEl);
  // Inline-artifact (pill) actions (C4): the pill wall is keyboard-reachable only by
  // landing focus on a tabindex=-1 pill, which a sighted keyboard-only user can't do. So
  // surface each pill's action (re-roll/advance/re-sample + edit) here, in the keyboard
  // hub that opens on Shift+F10. Generators get a primary re-roll row; everything gets an
  // edit row. A short label suffix (the expr/result) disambiguates multiple pills. Pill
  // fns don't self-dismiss, so wrap them to close the menu (every other action's fn
  // already calls hideBpop itself — and "Set state…" deliberately re-opens #bpop as a
  // picker, so it must NOT be auto-hidden).
  // #1116: opened FROM a pill, the menu shows only THAT pill's rows. collectPillActions already
  // takes a scope string (the base cell passes one), so a point holding three pills opens the menu
  // for the one under the pointer instead of a wall of nine rows.
  for (const r of collectPillActions(node, opts.pillScope || null)) actions.push({ sec:'Pills', prim:true, ...r, fn: () => { r.fn(); hideBpop(); } });

  const { sections, more: showMore } = bulletMenuSections(actions, { full, leanCollapsed, pillScope: opts.pillScope });
  for (const [sec, rows] of sections) {
    const head = document.createElement('div');
    head.className = 'bpop-head';
    head.textContent = sec;
    head.setAttribute('aria-hidden', 'true');   // decorative label; rows carry the semantics
    bpop.appendChild(head);
    for (const { icon, label, fn, danger } of rows) {
      // #1464: each fn owns its own dismissal, but not where focus lands.
      // The row index is read BEFORE the action, because Delete removes the row this is about and
      // bpopRestoreFocus needs it to land on the surviving neighbour instead of <body>.
      const item = mkCmdItem(icon, label, '', () => {
        const back = bpopReturnFocus;
        const rowIdx = [...document.querySelectorAll('.node-content[data-id]')]
          .findIndex(el => el.dataset.id === String(nodeId));
        fn();
        bpopRestoreAfterAction(back, rowIdx < 0 ? null : rowIdx);
      });
      item.setAttribute('role', 'menuitem');
      item.setAttribute('tabindex', '-1');
      if (danger) item.classList.add('danger');
      bpop.appendChild(item);
    }
  }
  // On a reduced hover, a trailing "More actions" row reveals the rest in place. In guided/standard
  // that reveal is remembered for the session (bpopExpanded), so power users don't re-expand each
  // open; in LEAN it is deliberately transient so the menu returns to its four ops next time.
  if (showMore) {
    // '⋯' isn't in the FA subset; use the unicode glyph directly (the conventional
    // "more" mark) rather than rebuild the font for one decorative icon.
    const more = mkCmdItem({ fa:'', fb:'⋯' }, 'More actions', '', () => {
      if (!isLean()) bpopExpanded = true;   // guided/standard: remember for the session; lean: this-open only
      showBulletPopup(nodeId, bulletEl, { ...opts, expand: true });   // re-render the same menu, now full
    });
    more.className += ' bpop-more';
    more.setAttribute('role', 'menuitem');
    more.setAttribute('tabindex', '-1');
    // No aria-expanded: this isn't a disclosure toggle for a child region — activating it
    // re-renders the whole menu full and the row itself is gone, so it's a plain action
    // that reveals more items, like any other menuitem.
    bpop.appendChild(more);
  }

  const rect = bulletEl.getBoundingClientRect();
  bpop.style.left = (rect.right + 4) + 'px';
  bpop.style.top  = rect.top + 'px';
  bpop.style.maxHeight = '';
  bpop.scrollTop = 0;   // reused element: start each open at the top
  bpop.classList.add('on');
  requestAnimationFrame(() => {
    bpop.style.left = '0px';   // its natural width, not one the edge squeezed
    const w = bpop.offsetWidth, right = rect.right + 4, left = rect.left - w - 4;
    // Beside the bullet. A phone may have room on neither side: then under or over it, never on it, or
    // the finger that opened the menu presses a row of it on the way up.
    if (right + w > window.innerWidth - 8 && left < 8) settlePopup(bpop, rect, 4);
    else {
      bpop.style.left = (right + w > window.innerWidth - 8 ? left : right) + 'px';
      // On touch the quick bar (or, mid-edit, the edit bar) owns the last ~53px, and Delete is the last
      // row and the only touch route to deleting a point.
      bpop.style.top = Math.max(8, Math.min(rect.top, usableBottom() - bpop.offsetHeight)) + 'px';
    }
    // Keyboard open: move focus into the menu (first item). Hover open never steals focus.
    if (opts.keyboard && bpopReturnFocus === nodeId && bpop.classList.contains('on')) bpop.querySelector('.bpop-type, .cmd-item')?.focus();
  });
}
function scheduleBpopHide() { bpopTimer = setTimeout(hideBpop, 300); }
function hideBpop() { bpop.classList.remove('on'); bpop.dataset.asked = ''; }
// The point whose menu someone is IN or asked for, for a shortcut pressed there. Not one that a resting mouse opened.
function menuPointId() {
  const id = bpop.classList.contains('on') && bpop.dataset.id;
  return id && (bpop.contains(document.activeElement) || bpop.dataset.asked === id) ? id : null;
}
// #1211: set by a mousedown inside #bpop (whose items act + hideBpop on the down-press). The trailing
// click then has no menu under it and would fall through to the toolbar/canvas; swallow exactly that
// one click in the capture phase, before any target handler (roll-log toggle, a point) can run. A
// one-shot flag, cleared on the click it consumes and by a timeout backstop for a mousedown that
// never produces a click (a drag off the menu).
let _bpopSwallowClick = false;
let _bpopSwallowTimer = 0;
document.addEventListener('mousedown', () => { clearTimeout(_bpopSwallowTimer); _bpopSwallowTimer = setTimeout(() => { _bpopSwallowClick = false; }, 800); }, true);
document.addEventListener('click', e => {
  if (_bpopSwallowClick && !e.target.closest('#bpop')) {   // the fall-through click from a just-acted menu item
    _bpopSwallowClick = false;
    e.preventDefault(); e.stopPropagation();
    return;
  }
  _bpopSwallowClick = false;   // a legitimate click inside #bpop (or any other) ends the one-shot
}, true);
document.addEventListener('click', e => {
  // .todo-state/.todo-prio open the picker on mousedown; ignore the trailing click
  // so it doesn't immediately dismiss the popover it just opened.
  // #node-sel-bar: the State / Turn-into buttons open the popover; ignore that click too.
  if (!e.target.closest('#bpop') && !e.target.closest('.bullet') && !e.target.closest('.todo-state,.todo-prio') && !e.target.closest('#node-sel-bar')) hideBpop();
});
