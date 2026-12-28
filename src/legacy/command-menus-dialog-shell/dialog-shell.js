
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
