
// Compact state + priority picker for a todo node. Reuses the #bpop element (so
// touch + positioning + outside-click dismiss all come for free). One click sets
// the value directly via the setTodoState/setTodoPriority cores — no cycling.
function showTodoPicker(nodeId, anchorEl, targets = null) {
  clearTimeout(bpopTimer);
  const node = targets ? targets[0] : nodeById(nodeId);
  if (!node || node.type === 'base') return; // any text point can take a state keyword
  const applyList = (targets || [node]).filter(n => n.type !== 'base');
  const { keyword, priority } = parseTodo(node.text);
  bpop.innerHTML = ''; bpop.dataset.id = nodeId ?? '';

  // The chips mutate the anchor's text; for a bulk selection mirror the same write
  // onto every selected point so they all take the chosen state/priority.
  // Snapshot BEFORE the writes, and inside writeAll so both chip groups (state and priority) are
  // covered by the one line: a chip click mutates every point in applyList, so a single whole-tree
  // snapshot taken here keeps a bulk state change one undo unit. Unconditional, like every other
  // display-mode mutation: pushUndo's own flushActiveTextEdit() no-ops when nothing is being edited,
  // and commits the in-flight typing as its own entry when another point IS being edited.
  const writeAll = mutate => { pushUndo(); for (const t of applyList) t.text = mutate(t.text); };

  const apply = () => {
    // type + checked are derived hints — re-derive from the text the picker wrote
    let hiddenCount = 0;
    for (const t of applyList) {
      const wasDone = t.checked;
      t.type = deriveTypeFromText(t.text) || (t.type === 'todo' ? 'ul' : t.type);
      commitTodoDone(t, wasDone, flashHint);   // #1502: a repeating point rolls forward here too
      if (!wasDone && t.checked && !isVisible(t)) hiddenCount++;   // a rescheduled one is open, so never counted
    }
    // #1411: where the row SITS, read before the render that may remove it (see bpopRestoreFocus).
    const rowIdx = [...document.querySelectorAll('.node-content[data-id]')]
      .findIndex(el => el.dataset.id === (targets ? node.id : nodeId));
    markDirty(); render(); hideBpop();
    // #1411: give focus back to the point, exactly as Escape does. The picker TOOK focus onto a
    // chip when it opened (both doors), so returning it is not a steal -- and landing in the point
    // is also what reports the change to a screen reader, since the row now reads "#TODO Buy the
    // tickets". Ordered after render(), which rebuilt the row this is looking for.
    bpopRestoreFocus(rowIdx < 0 ? null : rowIdx);
    // P4: a state that just hid one or more rows must say so, never vanish silently.
    if (hiddenCount === 1) flashHint('Done, now hidden. Turn on Show done to view it.');
    else if (hiddenCount > 1) flashHint(hiddenCount + ' done, now hidden. Turn on Show done to view them.');
  };

  // States — sequence-aware: offer the states of the node's keyword's sequence
  // (a Flow node gets BACKLOG/DOING/…); no keyword → the default to-do set.
  const seq = sequenceForKeyword(keyword) || DEFAULT_SEQUENCE;
  const stGroup = document.createElement('div');
  stGroup.className = 'tp-group';
  stGroup.innerHTML = `<div class="tp-label">${escHtml(seq === DEFAULT_SEQUENCE ? 'State' : seq.name + ' state')}</div>`;
  const stChips = document.createElement('div');
  stChips.className = 'tp-chips';
  [['', '—'], ...seq.states.map(s => [s, s])].forEach(([val, label]) => {
    const chip = document.createElement('div');
    chip.className = 'tp-chip' + (val === '' ? ' tp-none' : '') + (keyword === val ? ' cur' : '');
    chip.textContent = label;
    chip.setAttribute('role', 'menuitemradio');          // UXP-56: keyboard-operable picker chips
    chip.setAttribute('tabindex', '-1');
    chip.setAttribute('aria-checked', String(keyword === val));
    chip.setAttribute('aria-label', val === '' ? 'No state' : ('State ' + val));
    chip.addEventListener('mousedown', e => { e.preventDefault(); writeAll(t => setTodoState(t, val)); apply(); });
    stChips.appendChild(chip);
  });
  stGroup.appendChild(stChips);
  bpop.appendChild(stGroup);

  // Priorities: — / A / B / C (only meaningful with a keyword; disabled-looking otherwise)
  const prGroup = document.createElement('div');
  prGroup.className = 'tp-group';
  prGroup.innerHTML = '<div class="tp-label">Priority</div>';
  const prChips = document.createElement('div');
  prChips.className = 'tp-chips';
  [[null, '—'], ...TODO_PRIOS.map(p => [p, p])].forEach(([val, label]) => {
    const chip = document.createElement('div');
    chip.className = 'tp-chip' + (val === null ? ' tp-none' : '') + (priority === val ? ' cur' : '');
    chip.textContent = label;
    chip.style.opacity = keyword ? '' : '.4';
    chip.setAttribute('role', 'menuitemradio');          // UXP-56
    chip.setAttribute('tabindex', '-1');
    chip.setAttribute('aria-checked', String(priority === val));
    chip.setAttribute('aria-label', val === null ? 'No priority' : ('Priority ' + val));
    if (!keyword) chip.setAttribute('aria-disabled', 'true');   // priority needs a state first
    chip.addEventListener('mousedown', e => {
      e.preventDefault();
      if (!keyword) return; // no priority without a state
      writeAll(t => setTodoPriority(t, val)); apply();
    });
    prChips.appendChild(chip);
  });
  prGroup.appendChild(prChips);
  bpop.appendChild(prGroup);

  const rect = anchorEl.getBoundingClientRect();
  bpop.classList.add('on');
  placePopup(bpop, rect);
  // UXP-56: make the picker a real keyboard menu — move focus to the current (or first) chip and
  // arm Esc-restore (the shared #bpop keydown handler also navigates .tp-chip).
  bpopReturnFocus = nodeId;
  requestAnimationFrame(() => { (bpop.querySelector('.tp-chip.cur') || bpop.querySelector('.tp-chip'))?.focus(); });
}
