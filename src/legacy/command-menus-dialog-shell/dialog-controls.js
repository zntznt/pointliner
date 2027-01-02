
// ─── inline-insert dialog ────────────────────────────────────────────────────
// A small in-app modal that replaces native prompt() for links/images. Styled
// to match the app's overlays; Enter submits, Esc / backdrop-click cancels.
const ioBack = document.getElementById('io-back');
const ioCard = document.getElementById('io-card');
// The one owner of the card's lifecycle: how it cancels, where focus goes back, the backdrop and the form in it.
const dialogSession = (() => {
  let onCancel = null, returnTo = null;
  let form = null;   // the form open inside All commands, a child of the window: { pane, cmd, trigger, cancel, ok }
  const isOpen = () => ioBack.classList.contains('on');
  return {
    isOpen,
    open(cancel, { keep = false, to } = {}) {   // keep: a dialog drawn again goes back where its first opening said
      if (!keep || !isOpen()) returnTo = to === undefined ? dialogReturnTarget() : to;
      onCancel = cancel;
      ioBack.classList.add('on');
      // An action can flash a message just before opening the card. Measure after the footer mounts.
      requestAnimationFrame(reseatToast);
    },
    cancel() { (onCancel || closeIo)(); },
    dropReturn() { returnTo = null; },
    release(owner) { ioBack.classList.remove('on'); if (onCancel === owner) onCancel = null; },   // the File menu, which is not on the card
    close() { const ret = returnTo; onCancel = returnTo = form = null; ioBack.classList.remove('on'); return ret; },   // for closeIo alone
    get form() { return form; },
    openForm(f) { form = Object.freeze(f); },
    formReady(ok) { form = Object.freeze({ ...form, ok }); },   // its Insert button, once drawn
    closeForm() { form = null; },
  };
})();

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

function insertKeyAllowed(e) {
  return !(e.defaultPrevented || e.isComposing || e.keyCode === 229);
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
    b.addEventListener('keydown', e => {
      if (!insertKeyAllowed(e)) return;
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); act(); }
    });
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
