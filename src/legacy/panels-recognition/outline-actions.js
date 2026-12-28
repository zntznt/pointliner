// Apply a tag chip's filter — shared by the click handler and the Enter/Space
// keyboard twin in the node-content keydown (the caret-invariant pattern: the
// chip is tabindex="-1", reached via AT, and acts without a mousedown→click).
function searchHashtag(tag) {
  const q = tag.dataset.tag;
  const sb = document.getElementById('search-box');
  sb.value = q;
  applySearch(q);
  // Land in the search box, like every other control that sets a query: the tags-panel row,
  // applySavedChip, the search-legend chip and revealCheckOffenders run this same idiom (#1394).
  //
  // NOT a caret-invariant concern, which is why this covers the pointer path too and not only the
  // keyboard (contrast #1391). The mousedown handler swallows its event so the CLICK never moves the
  // caret, but applySearch() re-renders, which destroys the edited row on both paths anyway. Landing
  // in the box is better than <body>, and it is where the query the user just applied lives (P1).
  sb.focus();
}
document.getElementById('outline').addEventListener('click', e => {
  const tag = e.target.closest('.hashtag');
  if (!tag) return;
  searchHashtag(tag);
});

// hidden-note indicator + spoiler-block reveals + clock advance (same delegated pattern as
// hashtags: mousedown is swallowed so the caret never moves — the caret invariant — and click acts)
document.getElementById('outline').addEventListener('mousedown', e => {
  // .clock-computed is a display value (like a cookie), not a control — let its mousedown
  // fall through to normal caret placement; only a manual clock swallows it.
  if (e.target.closest('.note-ind') || e.target.closest('.md-spoiler') || e.target.closest('.clock:not(.clock-computed)') || e.target.closest('.act-pill')) { e.preventDefault(); e.stopPropagation(); }
}, true);
document.getElementById('outline').addEventListener('click', e => {
  const ind = e.target.closest('.note-ind');
  if (ind) openNoteEditor(ind.dataset.noteId);
  const sp = e.target.closest('.md-spoiler');
  if (sp) toggleSpoiler(sp);
  const clk = e.target.closest('.clock:not(.clock-computed)');
  // a long-press already stepped this clock back (touch), so the trailing click must not
  // also advance it — the same trailing-click suppression the bullet long-press uses.
  if (clk && !_clockLongPressed) advanceClockAt(clk, e.shiftKey ? -1 : 1);   // Shift-click steps back (desktop)
  // On touch there is no Shift, so step-back is a hidden long-press; teach it in the moment the
  // first time a touch user taps a clock. Fires on ANY touch device (not Guided-only) because
  // step-back is otherwise unreachable on touch: a genuine reachability gap, not a teaching aid.
  // Once ever, via the shared nudge-seen registry (so it never re-nags, verbosity aside).
  if (clk && !_clockLongPressed && IS_TOUCH && !nudgeSeen('clock-touch')) {
    markNudgeSeen('clock-touch');
    flashHint('Tip: tap a clock to advance it, press and hold to step it back.');
  }
  _clockLongPressed = false;
  const chip = e.target.closest('.prop-chip');
  if (chip) openPropChip(chip);
  // #1199: a {…} that did not become a pill carries a good "why" (braceAttemptReason, #1159/#1127) in
  // its title — but the span is not focusable (tabindex=-1 / role-less by design, the running-prose
  // rule UXP-238 upheld), so on a laptop that sentence is hover-only and the person who needs it never
  // sees it (the #1021 dead-element shape). Flash it on click, reading the reason stashed at render
  // (data-reason) so nothing recomputes. NOT preventDefaulted: the click still places the caret, so a
  // click also lets you fix the formula. AT keeps the existing aria-label + #a11y-live path.
  const ba = e.target.closest('.brace-attempt');
  if (ba && ba.dataset.reason) flashHint(ba.dataset.reason);
  const ap = e.target.closest('.act-pill');
  if (ap) runActionPill(ap);
});
// Touch has no Shift, so step-back on a manual clock is a LONG-PRESS (tap still advances) —
// the bullet's tap-vs-long-press precedent. Timer starts on pointerdown, cancels on movement
// slop or an early release; if it fires, it steps back and flags the trailing click to no-op.
let _clockLongPressed = false;
if (IS_TOUCH) {
  const outlineEl = document.getElementById('outline');
  let lpTimer = null, lpX = 0, lpY = 0;
  const cancelLp = () => { if (lpTimer) { clearTimeout(lpTimer); lpTimer = null; } };
  outlineEl.addEventListener('pointerdown', e => {
    const clk = e.target.closest?.('.clock:not(.clock-computed)');
    if (!clk) return;
    lpX = e.clientX; lpY = e.clientY;
    lpTimer = setTimeout(() => {
      lpTimer = null;
      _clockLongPressed = true;            // suppress the trailing click's advance
      advanceClockAt(clk, -1);
    }, 450);
  });
  outlineEl.addEventListener('pointermove', e => {
    if (lpTimer && (Math.abs(e.clientX - lpX) > 10 || Math.abs(e.clientY - lpY) > 10)) cancelLp();  // moved → a scroll, not a hold
  });
  // Release: stop a pending hold. If a hold DID fire, its trailing click may never arrive
  // (a browser can suppress the click after its own long-press handling), so clear the
  // suppression flag ourselves once any such click would have fired — else the NEXT tap on
  // a clock is silently swallowed (the attachBulletTouchGestures endDrag precedent).
  const releaseLp = () => {
    cancelLp();
    if (_clockLongPressed) setTimeout(() => { _clockLongPressed = false; }, 350);
  };
  outlineEl.addEventListener('pointerup', releaseLp);
  outlineEl.addEventListener('pointercancel', releaseLp);
}
// Reveal is transient DOM state only (never written to node.text), so a spoiler
// re-conceals on the next render — that is deliberate for the self-blinding use.
// Enter/Space keyboard reveal is wired in onKeyDown (the per-content handler),
// beside the note-ind / hashtag / link keyboard twins.
function toggleSpoiler(sp) {
  const shown = sp.classList.toggle('revealed');
  sp.setAttribute('aria-expanded', shown ? 'true' : 'false');
}

// Advance the clicked clock by dir (+1/-1). The clock's ORDINAL is its position among
// the node's manual .clock pills (DOM order == text order, both from mdInline), which maps
// to the Nth manual [o N/M] token in node.text via the pure advanceClockInText. Writes text,
// saves, and repaints the one node's content IN DISPLAY MODE (repaintNodeContent, the dice-
// reroll path) — NOT rerenderNode, which would focus the node into edit mode on every click.
// Put focus back on an in-content control that its own activation destroyed (#1391).
//
//  1. It re-finds the point's content element in the LIVE document. An action that triggers a full
//     render() (a var pick, a logged roll, a varbase) DETACHES the wired `content`; querySelector on
//     a detached subtree does not fail, it returns the STALE pill, and focus() on a detached node
//     is silently ignored.
//  2. It takes a FINDER rather than a key, because not every control has a data-key: a clock is
//     identified by its ordinal among the manual clocks in the point, the same way advanceClockAt
//     targets it.
//
// Only when focus actually fell to body -- an activation that opens a dialog keeps its own focus.
function refocusAfterRepaint(nodeId, finder) {
  requestAnimationFrame(() => {
    const ae = document.activeElement;
    if (ae && ae !== document.body) return;
    const live = document.querySelector(`.node-content[data-id="${CSS.escape(String(nodeId))}"]`);
    if (!live) return;
    let fresh; try { fresh = finder(live); } catch (_) { return; }
    if (fresh && fresh.isConnected) try { fresh.focus(); } catch (_) {}
  });
}

function advanceClockAt(clk, dir) {
  const content = clk.closest('.node-content');
  if (!content || content.dataset.editing) return;   // never advance while the node is being edited
  const node = nodeById(content.dataset.id);
  if (!node) return;
  // count only MANUAL clocks: advanceClockInText skips computed [o /M], so the DOM ordinal
  // must skip them too or a computed clock before a manual one would misalign the index.
  const pills = [...content.querySelectorAll('.clock:not(.clock-computed)')];
  const ordinal = pills.indexOf(clk);
  if (ordinal < 0) return;
  advanceClockOrdinal(node, ordinal, dir);
}
// Advance the ORDINAL-th manual clock in node.text by dir. Shared by the pointer/keyboard
// path (advanceClockAt, via a DOM ordinal) and the bullet-menu keyboard row (collectPillActions,
// which has the node directly). Feedback matches the dice-reroll family: announce() the new
// value on success (P3-5), flashHint() the clamp so a full/empty clock never no-ops silently (P4).
function advanceClockOrdinal(node, ordinal, dir) {
  if (!node) return;
  const next = advanceClockInText(node.text, ordinal, dir);
  if (next === node.text) {            // clamped at an end — not a silent no-op (P4)
    const cur = clockAtOrdinal(node.text, ordinal);
    if (cur) flashHint(cur.done >= cur.total ? 'The clock is already full.' : 'The clock is already empty.');
    return;
  }
  // AFTER the clamp return above, never before: pushUndo clears redoStack, so snapshotting a click
  // that changes nothing would silently destroy the redo stack. Advancing a clock is a document
  // edit like any other, so it belongs in history, like the re-roll family.
  pushUndo();
  node.text = next;
  markDirty();
  repaintNodeContent(node);            // display-mode repaint, like a dice re-roll — no edit-mode entry
  const now = clockAtOrdinal(node.text, ordinal);
  if (now) announce(`Clock, ${now.done} of ${now.total}` + (now.done >= now.total ? ', full' : ''));
}
// The {done,total} of the ORDINAL-th valid clock in text (manual or computed alike), or null.
// Used for the advance-feedback messages. Pure.
function clockAtOrdinal(text, ordinal) {
  let seen = -1, out = null;
  String(text || '').replace(CLOCK_RE, (m, d, t) => {
    const pc = parseClock(d, t);
    if (pc && !pc.computed) { seen++; if (seen === ordinal) out = { done: pc.done, total: pc.total }; }
    return m;
  });
  return out;
}

// Where a stat NAME lives, so an action pill can write its new value back: the one the point READS.
// A numeric property (readNumber, #1733, as nodePropVars reads it: #1789) on this point or its NEAREST
// ancestor that carries one (the own→ancestor precedence of a {= name} read), else the nearest
// declaration at or above the point in document order, varMapAt's positional rule (#767, #1788).
// Returns {kind:'prop', node, val} | {kind:'var', rec} | null (no such stat → the caller flashes why).
function resolveStatTarget(node, name) {
  const key = String(name || '').toLowerCase();
  for (const n of [node, ...ancestorsOf(node)]) {
    const p = (n.props || []).find(p => (p.key || '').trim().toLowerCase() === key);
    if (p && readNumber(p.val) !== null) return { kind: 'prop', node: n, val: p.val };
  }
  let rec = null, done = false;   // token order within a point, as collectNodeDecls reads it
  (function walk(n) {
    for (const m of String(n.text || '').matchAll(/\[\[var:([a-z0-9]+)\]\]/gi)) {
      const r = (n.vars || []).find(v => v.key === m[1]);
      if (r?.expr && (r.name || '').toLowerCase() === key) rec = r;
    }
    if (n === node) { done = true; return; }
    for (const c of n.children || []) { walk(c); if (done) return; }
  })(root);
  return rec ? { kind: 'var', rec } : null;
}

// Apply an action pill: read its {target OP rhs} from data-act-body, compute the new value in the
// point's live scope, write it back to the resolved stat, and repaint. A document mutation like a
// clock advance — pushUndo (so one Undo reverts it), markDirty, announce (P4). Never runs while the
// host point is being edited (the caret owns the text then). A variable write rewrites its stored
// expr to the literal number so every {name} reference across the document follows; a property write
// updates the chip + any reader that inherits it. A missing stat or an unresolvable value flashes WHY.
function runActionPill(span) {
  const content = span.closest('.node-content');
  if (!content || content.dataset.editing) return;
  const node = nodeById(content.dataset.id);
  if (!node) return;
  const act = parseActionPill(span.dataset.actBody || '');
  if (!act) return;
  const scope = resolveNodeScope(node, ancestorsOf(node), varMapAt(node));   // #1788: the map its pills read
  const tgt = resolveStatTarget(node, act.target);
  if (!tgt) { flashHint(`No stat named ${act.target} to change here. Give this point (or one above it) a ${act.target} property, or declare {${act.target} := 0}.`); return; }
  const nv = actionNewValue(act, node, scope);
  if (nv === null) { flashError(`Could not apply ${act.target} ${act.op} ${act.rhs}. Check the values it uses are numbers.`); return; }
  const val = tgt.kind === 'prop' ? formatStatLike(tgt.val, nv) : formatStatValue(nv);   // #1789: in the prop's own shape
  pushUndo();
  if (tgt.kind === 'prop') setProp(tgt.node, act.target, val);
  else { tgt.rec.expr = val; tgt.rec.kind = undefined; tgt.rec.rolled = undefined; tgt.rec.versus = undefined; tgt.rec.faces = undefined; }
  markDirty();
  render();   // a stat change ripples to readers across the document — a full repaint is correct here
  announce(`${act.target} is now ${val}`);
}

// A property chip opens its editor: a date chip (due/start) → the Schedule
// dialog (with the calendar); any other property → the generic Properties dialog.
function openPropChip(chip) {
  if (DATE_KEYS.has(chip.dataset.propKey) || chip.dataset.propKey === REPEAT_KEY) openDueDateDialog(chip.dataset.propsId, null, chip.dataset.propKey);
  else if (chip.dataset.propKey === CHECK_KEY) openCheckDialog(chip.dataset.propsId);
  else if (chip.dataset.propKey === ALIAS_KEY) openAliasDialog(chip.dataset.propsId);
  else openPropsDialog(chip.dataset.propsId, null, chip.dataset.propKey);
}

// #1195: reveal the points a failing check flags. For a subtree-scoped check, zoom to the check's own
// point first so the search (which scopes its filter/count to the zoom) matches the check's own domain;
// a `, document` widener reveals doc-wide; `, folder` reveals this document's matches only (v1 limit).
// Runs the embedded query in the search box, mirroring the tag browser's onPick reveal.
function revealCheckOffenders(revEl) {
  const q = revEl.dataset.revealQuery;
  if (!q) return;
  if (revEl.dataset.revealScope === 'subtree') {
    const id = revEl.dataset.propsId;
    if (id && nodeById(id)) zoomTo(id);
  }
  const sb = document.getElementById('search-box');
  sb.value = q; applySearch(q); sb.focus();
}
