
// Capture lives in a TOOLBAR STRIP (like the agenda), not a modal — you can insert without
// interrupting the main view (it stays live and undimmed below). Toggled by btn-capture and
// the ⌘⇧I / ⌘⇧1-0 shortcuts. `captureOpen` mirrors the strip's .on class.
let captureOpen = false;
let captureManage = false;   // is the destination picker (second line) expanded?

// Open (or re-target) the strip for `slot` (default: first non-empty slot, else 1). If a slot
// is passed and it's empty but a point is selected/focused, that point BECOMES that slot's
// inbox (the "capture to a slot that isn't set yet → adopt the current point" rule). Focuses
// the input so you can type immediately; the outline stays live below.
function openCaptureDialog(slot) {   // name kept: still the single entry point for all callers
  const wasOpen = captureOpen;
  // #1515: remember the interrupted edit by POINT ID, not by element: a committed capture calls
  // render(), which detaches a stored element. `armChromeReturn` stores { id, offset } and
  // `restoreChromeReturn` re-queries by id: the mechanism Ctrl+F already uses and the one §3
  // documents. captureReturnId is the coarser fallback for when no edit was interrupted at all.
  if (!wasOpen) { captureCount = 0; armChromeReturn(); captureReturnId = captureCurrentPointId(); captureManage = false; } // captureDraft survives close/reopen; cleared only on successful capture (§6, UXP-84)
  captureSlot = normalizeCaptureSlot(slot);
  captureOpen = true;
  document.getElementById('capture-strip').classList.add('on');
  const btn = document.getElementById('btn-capture');
  btn.classList.add('active'); btn.setAttribute('aria-pressed', 'true');
  document.getElementById('qb-capture')?.setAttribute('aria-pressed', 'true');   // #566: the quick-bar twin mirrors
  renderCaptureStrip();
  requestAnimationFrame(() => document.getElementById('cap-input')?.focus());
}
// #1519: which keys a transient strip's input lets THROUGH to the global handler. A plain key in
// the box is an EDIT, not a command, and stays; undo/redo and the strip's OWN toggle, which §3
// documents as "the same chord closes it", must pass.
//
// An ALLOW-LIST, not "forward every modified chord". The global handler claims Ctrl+V whenever
// `pointEdit.id == null` (always true inside a strip) and Ctrl+C / Ctrl+X whenever points are
// selected -- so a blanket forward would paste POINTS into the outline instead of text into the
// box, and copy the selected points instead of the selected text. Those chords belong to the
// textarea, and the list says which ones do not.
//
// `typed` = has this textarea been edited since it was BUILT. Undo/redo pass only when it has not.
// Mid-draft, Ctrl+Z is native text undo; forwarding it there would undo a POINT while the user meant
// "take back what I just typed". After a commit the strip rebuilds its textarea, so the native
// history is empty and the document stack is the only thing left to undo. Pure.
function stripChordPasses({ key, ctrl, shift, alt, typed }) {
  if (key === 'Tab') return true;                 // the focus trap owns Tab
  if (!ctrl || alt) return false;
  const k = String(key || '').toLowerCase();
  if (k === 'z' || k === 'y') return !typed;      // undo / redo, once the box has none of its own
  if (shift && (k === 'i' || k === 'j')) return true;   // the strips' own toggles (Inbox, Journal)
  return false;
}
// The live reader: `typed` is stamped on the element by each strip's `input` listener, so a
// rebuilt textarea (what a commit does) starts clean without anyone having to remember to reset it.
function stripKeyEscapes(e) {
  return stripChordPasses({
    key: e.key, ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey, alt: e.altKey,
    typed: (e.currentTarget || e.target)?.dataset?.typed === '1',
  });
}

// #1515: ONE way back out of a toolbar strip, shared by capture, journal and chronicle. Each
// commit path calls render(), which detaches a stored element, so all three return by id.
//
// Pure: which exit a strip takes. `restored` is the outcome of the shared chrome-return (the
// interrupted edit, caret and all -- the same mechanism Ctrl+F uses). Failing that, the Escape
// blur rung: <body> with a PAINTED, ANNOUNCED row cursor. The toolbar button is the last resort,
// for a document with no points to go back to, and it is the only case where it is not a dead end.
function stripExitPlan(restored, returnId, firstRowId) {
  if (restored) return { to: 'edit', id: null };
  const id = returnId ?? firstRowId ?? null;
  return id != null ? { to: 'cursor', id } : { to: 'button', id: null };
}
function stripReturnFocus(returnId, btnId) {
  // Only offer a point that is actually ON SCREEN: the remembered point can be stale (the row cursor still names a node a later render dropped), and
  // moveRowCursor would then set the cursor to it, paint nothing, and announce a positionless
  // "(empty point)" -- a row cursor that does not exist, which is worse than the first row.
  const live = returnId != null && typeof flatIndex !== 'undefined' && flatIndex.get(returnId) != null ? returnId : null;
  const plan = stripExitPlan(restoreChromeReturn(), live, flatRows.find(r => !r.searchCtx)?.node.id ?? null);
  if (plan.to === 'edit') return;
  // Blur first: focus parked on a toolbar button means the outline's arrows do not reach the row
  // cursor at all (outlineOwnsKeys, #1512) and Enter re-opens the strip you were leaving.
  if (plan.to === 'cursor') { document.activeElement?.blur?.(); moveRowCursor(plan.id); return; }
  toolbarDoor(btnId)?.focus();
}

let captureReturnId = null;
function closeCapture() {
  // #1515: IDEMPOTENT, so a second close door (with the return target already consumed) cannot
  // override the focus the first pass restored.
  if (!captureOpen) return;
  captureOpen = false; captureManage = false; captureDue = null; // drop any pending agenda-"+" date (#463)
  document.getElementById('capture-strip').classList.remove('on');
  const btn = document.getElementById('btn-capture');
  btn.classList.remove('active'); btn.setAttribute('aria-pressed', 'false');
  document.getElementById('qb-capture')?.setAttribute('aria-pressed', 'false');   // #566: the quick-bar twin mirrors
  const back = captureReturnId; captureReturnId = null;
  // The strip is a toolbar band, not a modal, so a capture must not move you off what you were
  // doing. One exit, shared with the journal and chronicle strips.
  stripReturnFocus(back, 'btn-capture');
}
function toggleCapture() { if (captureOpen) closeCapture(); else openCaptureDialog(); }
// Resolve which slot to target: an explicit slot if given; if that slot is empty, try to
// adopt the current point (edit target or row cursor) as that slot's inbox; else fall back
// to the first non-empty slot, else slot 1.
function normalizeCaptureSlot(slot) {
  if (slot && slot >= 1 && slot <= MAX_INBOXES) {
    if (!inboxAt(slot)) {
      const cur = captureCurrentPointId();
      if (cur) { setInboxSlot(slot, cur); flashHint(`Set as inbox ${slot}`); }
    }
    return slot;
  }
  const first = (root.inboxes || []).findIndex(Boolean);
  return first >= 0 ? first + 1 : 1;
}
// The point a slot-shortcut adopts when its slot is empty: the point being edited, else the
// row cursor. Null when neither (e.g. nothing focused) → the dialog just shows "choose".
function captureCurrentPointId() {
  const id = (typeof pointEdit !== 'undefined' && pointEdit.id) || pointSelection.cursor || pointSelection.anchor || null;
  return id && nodeById(id) ? id : null;
}
// While the dialog is open, a slot shortcut MOVES the selector (no reopen): retarget the
// slot (adopting the current point if empty is not applicable here — the user is in the
// dialog, not on a point), and re-render the capture view.
function captureTargetSlot(slot) {
  if (slot < 1 || slot > MAX_INBOXES) return;
  captureSlot = slot;
  renderCaptureStrip({ keepFocus: true });
  const dest = captureDest();
  announce(captureDestSay(slot, dest === root ? null : crumbLabel(dest)));
}

// Build the strip: one compact row [▾ dest] [input] [Capture]. The destination ▾ toggles a
// second line (slot chips + add/remove) — the manager, in-strip, no modal. `keepFocus` avoids
// stealing focus back to the input on a re-render triggered from within the strip (e.g. a chip
// click), so keyboard flow isn't disrupted.
function renderCaptureStrip({ keepFocus = false } = {}) {
  const strip = document.getElementById('capture-strip');
  if (!strip) return;
  const hadFocus = keepFocus && strip.contains(document.activeElement) && document.activeElement.id !== 'cap-input';
  strip.innerHTML = '';
  // #1517: read through the SHARED destination, so the name on the chip is the place the commit
  // will use. `null` here means "the top level", which is what the copy below says.
  const landing = captureDest();
  const inbox = landing === root ? null : landing;

  // ── row 1: destination · input · capture ──
  const row = document.createElement('div'); row.className = 'cap-row';

  // Destination: a two-part control (#421). The NAME (with its slot
  // number) — the big, obvious zone — does the SAFE frequent thing: it opens/closes the manager
  // (second strip) to change, add, remove, or reorder inboxes. Navigation to the inbox point
  // moves to the small trailing ↗ jump segment, so "capturing never navigates you" holds for
  // every large click zone.
  const dest = document.createElement('div'); dest.className = 'cap-dest-btn' + (captureManage ? ' open' : '');
  const name = document.createElement('button'); name.type = 'button'; name.className = 'cap-dest-name-btn';
  // #559: no inbox is a WORKING state, not a gate — captures land at the top level, and the
  // chip names that destination honestly (no slot number: the slot is empty, top level is
  // the fallback, not the slot's value). Neutral ink: a working default is not a warning.
  name.innerHTML = inbox
    ? `<span class="cap-slot-n">${captureSlot === 10 ? '0' : captureSlot}</span> <span class="cap-dest-name">${escHtml(crumbLabel(inbox))}</span>`
    : `<span class="cap-dest-name">top level</span>`;
  name.setAttribute('aria-expanded', String(captureManage));
  name.title = inbox ? 'Choose or manage inboxes' : 'Captures land at the top level. Click to set an inbox.';
  name.setAttribute('aria-label', inbox
    ? `Capture destination: inbox ${captureSlot === 10 ? '0' : captureSlot}, ${crumbLabel(inbox)}. Click to choose or manage inboxes.`
    : 'Capture destination: top level (no inbox set). Click to choose or manage inboxes.');
  name.addEventListener('click', () => { captureManage = !captureManage; renderCaptureStrip(); });
  dest.appendChild(name);
  if (inbox) {
    const jump = document.createElement('button'); jump.type = 'button'; jump.className = 'cap-dest-jump';
    jump.title = 'Go to this inbox point';
    jump.setAttribute('aria-label', `Go to inbox ${captureSlot === 10 ? '0' : captureSlot}: ${crumbLabel(inbox)}`);
    jump.innerHTML = '<i class="fa-solid fa-arrow-up-right-from-square" aria-hidden="true"></i>';   // the outward-jump cue, same metaphor as the cross-doc link arrow
    jump.addEventListener('click', () => { zoomInto(inbox.id); });   // navigate to where captures land
    dest.appendChild(jump);
  }

  const input = document.createElement('textarea');
  input.id = 'cap-input'; input.className = 'cap-input'; input.rows = 1; input.value = captureDraft;
  input.placeholder = 'Type a point to capture…';
  input.setAttribute('aria-label', 'Text to capture');
  input.spellcheck = true;
  input.addEventListener('input', () => { input.dataset.typed = '1'; captureDraft = input.value; capBtn.disabled = !input.value.trim(); autoGrowCapInput(input); });
  input.addEventListener('keydown', capInputKeydown);
  // pending agenda-"+" due date: a removable chip so the target date is visible and dismissable (#463, P2/P4)
  if (captureDue !== null) {
    const dueChip = document.createElement('button'); dueChip.type = 'button'; dueChip.className = 'cap-due-chip';
    const dueLbl = formatDateConcrete(captureDue);
    dueChip.innerHTML = `due ${escHtml(dueLbl)} <span class="cap-due-x" aria-hidden="true">×</span>`;
    dueChip.setAttribute('aria-label', `Capturing with due date ${dueLbl}. Activate to remove the date.`);
    dueChip.title = 'Remove the due date';
    dueChip.addEventListener('click', () => { captureDue = null; renderCaptureStrip({ keepFocus: true }); });
    row.appendChild(dueChip);
  }
  row.appendChild(input);
  row.appendChild(dest); // input leads on every width (content before chrome); destination, commit, dismiss follow

  const capBtn = document.createElement('button'); capBtn.type = 'button'; capBtn.className = 'cap-go'; capBtn.textContent = 'Capture';
  capBtn.disabled = !(captureDraft || '').trim(); capBtn.addEventListener('click', () => doCapture());
  row.appendChild(capBtn);

  // no in-strip close: the toolbar toggle is the open AND close door (aria-pressed), same as the agenda strip; Esc and the chord also close
  strip.appendChild(row);

  // ── row 2 (manager): slot chips + add/remove — shown only when the ▾ is open ──
  if (captureManage) strip.appendChild(buildCaptureManager());

  if (!hadFocus) requestAnimationFrame(() => { const i = document.getElementById('cap-input'); if (i) { i.focus(); autoGrowCapInput(i); } });
}

function autoGrowCapInput(el) { el.style.height = 'auto'; el.style.height = Math.min(el.scrollHeight, 120) + 'px'; }

function capInputKeydown(e) {
  // Candidate selection belongs to the IME, not Capture or the document shortcuts.
  if (e.isComposing || e.keyCode === 229) { e.stopPropagation(); return; }
  // ⌘/Ctrl+Shift+<N> switches the target slot in place (no reopen). e.code so macOS
  // Option-glyphs don't apply; stopPropagation so the global handler doesn't also fire.
  if ((e.ctrlKey || e.metaKey) && e.shiftKey && /^Digit[0-9]$/.test(e.code)) {
    e.preventDefault(); e.stopPropagation();
    const d = +e.code.slice(5); captureTargetSlot(d === 0 ? 10 : d); return;
  }
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); doCapture(); }
  // #1515: stopPropagation is load-bearing, not tidiness. Without it this Escape closes the strip
  // and then BUBBLES to the #capture-strip listener, which closes it a second time -- the second
  // pass finds the return target consumed and parks focus on the toolbar button.
  else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (captureManage) { captureManage = false; renderCaptureStrip(); } else closeCapture(); } // one layer out (P1-3); draft survives (§6, UXP-84)
  else if (!stripKeyEscapes(e)) e.stopPropagation();   // #1519: edits stay, listed global chords pass
}
