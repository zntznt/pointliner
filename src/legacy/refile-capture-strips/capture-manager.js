
// The in-strip destination manager (second line): a chip per configured inbox to target it,
// each with a remove ✕, plus an "Add inbox" that opens the tree picker for the point.
function buildCaptureManager() {
  const mgr = document.createElement('div'); mgr.className = 'cap-mgr'; mgr.setAttribute('role', 'group'); mgr.setAttribute('aria-label', 'Inboxes');
  const slots = root.inboxes || [];
  slots.forEach((id, i) => {
    if (!id) return;
    const n = nodeById(id); if (!n) return;
    const slot = i + 1;
    const chip = document.createElement('div'); chip.className = 'cap-chip' + (slot === captureSlot ? ' cur' : '');
    // A chip is four parts (#421): the SLOT BADGE and the NAME, the whole visible identity of
    // the chip, both SELECT this inbox as the capture target (the frequent, safe action). The small ↗
    // JUMP segment zooms into that inbox's point, and the ✕ removes it. Every segment carries
    // a title so sighted mouse users can read the seams, not just assistive tech.
    const selectSlot = () => { captureSlot = slot; captureManage = false; renderCaptureStrip(); };
    const badge = document.createElement('button'); badge.type = 'button'; badge.className = 'cap-chip-badge' + (slot === captureSlot ? ' cur' : '');
    badge.innerHTML = `<span class="cap-slot-n">${slot === 10 ? '0' : slot}</span>`;
    badge.setAttribute('aria-pressed', String(slot === captureSlot));
    badge.setAttribute('aria-label', `Capture to inbox ${slot}: ${crumbLabel(n)}`);
    badge.title = 'Set as capture target';
    badge.addEventListener('click', selectSlot);
    const pick = document.createElement('button'); pick.type = 'button'; pick.className = 'cap-chip-pick';
    pick.innerHTML = escHtml(crumbLabel(n));
    pick.setAttribute('aria-pressed', String(slot === captureSlot));
    pick.setAttribute('aria-label', `Capture to inbox ${slot}: ${crumbLabel(n)}`);
    pick.title = 'Set as capture target';
    pick.addEventListener('click', selectSlot);   // the name selects too: the whole chip is the safe action
    const jump = document.createElement('button'); jump.type = 'button'; jump.className = 'cap-chip-jump';
    jump.innerHTML = '<i class="fa-solid fa-arrow-up-right-from-square" aria-hidden="true"></i>';
    jump.setAttribute('aria-label', `Go to inbox ${slot}: ${crumbLabel(n)}`);
    jump.title = 'Go to this inbox point';
    jump.addEventListener('click', () => { zoomInto(n.id); });   // navigation lives on the small segment
    const rm = document.createElement('button'); rm.type = 'button'; rm.className = 'cap-chip-rm'; rm.textContent = '✕';  // one glyph per concept: chip removes match .sh-chip-x
    rm.setAttribute('aria-label', `Remove inbox ${slot}: ${crumbLabel(n)}`);
    rm.title = 'Remove inbox';
    rm.addEventListener('click', () => {
      removeInboxSlot(slot);
      flashHint(`Removed inbox ${slot === 10 ? '0' : slot}`); // P4 confirm, matching the bullet-menu path (UXP-82)
      if (captureSlot > (root.inboxes || []).length) captureSlot = Math.max(1, (root.inboxes || []).findIndex(Boolean) + 1);
      renderCaptureStrip();
    });
    // Reorder to change which capture key (#) an inbox answers to: drag on desktop, Alt+Left/Right on a
    // focused chip everywhere (the app-wide Alt+Arrow=move grammar; the keyboard path is the touch + a11y
    // fallback, since HTML5 drag never fires on touch). A move re-renders + keeps focus/announces the slot.
    const nInboxes = slots.filter(Boolean).length;
    pick.setAttribute('aria-description', `Slot ${slot} of ${nInboxes}. Alt+Left or Alt+Right to reorder.`);
    if (!IS_TOUCH) {
      chip.draggable = true;
      chip.addEventListener('dragstart', e => { e.dataTransfer.setData('text/plain', String(slot)); e.dataTransfer.effectAllowed = 'move'; chip.classList.add('cap-chip-drag'); });
      chip.addEventListener('dragend', () => chip.classList.remove('cap-chip-drag'));
      chip.addEventListener('dragover', e => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; });
      chip.addEventListener('drop', e => {
        e.preventDefault();
        const from = +e.dataTransfer.getData('text/plain');
        if (from && from !== slot) { moveInboxSlot(from, slot); captureSlot = slot; renderCaptureStrip(); }
      });
    }
    pick.addEventListener('keydown', e => {
      if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        e.preventDefault();
        const to = e.key === 'ArrowLeft' ? slot - 1 : slot + 1;
        if (to >= 1 && to <= nInboxes) { moveInboxSlot(slot, to); captureSlot = to; renderCaptureStrip(); announce(`Inbox moved to slot ${to === 10 ? '0' : to}`); }
      }
    });
    chip.append(badge, pick, jump, rm); mgr.appendChild(chip);
  });
  if (slots.filter(Boolean).length < MAX_INBOXES) {
    const add = document.createElement('button'); add.type = 'button'; add.className = 'cap-add';
    add.innerHTML = '<span aria-hidden="true">+</span> Add inbox';
    add.setAttribute('aria-label', 'Add an inbox');
    add.addEventListener('click', () => captureAddInbox());
    mgr.appendChild(add);
  }
  return mgr;
}

// Add-an-inbox: the tree picker (a modal is fine for this rare, one-off pick of WHICH point
// becomes an inbox — the capture flow itself never leaves the strip). Lands in the next slot.
function captureAddInbox() {
  // buildTreePicker only fills ioCard: the caller must open the session, exactly like openRefileDialog.
  dialogSession.open(closeIo);
  const back = () => { closeIo(); captureManage = true; requestAnimationFrame(() => { if (captureOpen) renderCaptureStrip(); }); };
  buildTreePicker({
    icon: { fa: 'fa-solid fa-inbox', fb: '⤓' },
    title: 'Add an inbox',
    searchAria: 'Search for an inbox point',
    listAria: 'Inbox candidates',
    onPick: it => {
      // If this point is ALREADY an inbox, re-selecting it must retarget capture to its
      // existing slot, not append a duplicate. The bullet-menu Set-as-inbox path guards via
      // inboxSlotOf too.
      const existing = inboxSlotOf(it.id);
      if (existing) { captureSlot = existing; back(); return; }
      const slot = (root.inboxes || []).length + 1;
      if (slot <= MAX_INBOXES) { setInboxSlot(slot, it.id); captureSlot = slot; }
      back();
    },
    footLabel: 'Cancel',
    onFoot: back,
  });
  ioCard.setAttribute('aria-label', 'Add an inbox');
}
