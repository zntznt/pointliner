
// Swipe-to-indent for touch (single point). Bound on the row content; active only in
// display mode (while editing, a horizontal drag is text selection). Reuses the same
// indentNode/outdentNode the Tab keys use, so the structural result and undo are
// identical. Guards against scroll: a gesture only becomes a swipe once it is clearly
// horizontal (dx dominates dy and passes a start threshold); a vertical-first move is
// left to the page as a normal scroll. A live cue chip + a resisted slide make the
// otherwise-invisible gesture self-teaching (P2), and it commits only past a threshold.
function attachSwipeIndent(content, node) {
  const START = 12;      // px of horizontal travel before we claim the gesture as a swipe
  const COMMIT = 56;     // px past which release performs the move
  const MAX = 96;        // slide is resisted beyond this so it never runs off-screen
  const row = () => content.closest('.node-row');
  let sx = 0, sy = 0, swiping = false, decided = false, dir = 0;

  const ensureCue = (right) => {
    // One reusable cue chip per row, created lazily on the first swipe.
    const r = row(); if (!r) return null;
    let c = r.querySelector('.swipe-cue');
    if (!c) { c = document.createElement('div'); c.className = 'swipe-cue'; r.appendChild(c); }
    c.className = 'swipe-cue ' + (right ? 'swipe-in' : 'swipe-out');
    c.textContent = right ? '→' : '←';
    return c;
  };
  const reset = (animate) => {
    const r = row();
    content.classList.toggle('swipe-settle', !!animate);
    content.classList.remove('swiping');
    content.style.transform = '';
    if (r) r.classList.remove('swipe-active', 'swipe-armed', 'swipe-blocked');
    swiping = false; decided = false; dir = 0;
    if (animate) setTimeout(() => content.classList.remove('swipe-settle'), 200);
  };

  content.addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse' || content.dataset.editing) return;
    if (e.target.closest('.bullet, .md-task-check, .md-task-pad, .todo-state, .todo-prio, a, .node-link, .hashtag, .fn-ref, [data-token], .dice-roll, .mk-roll, .gr-roll, .math-roll, .var-pill, .est-pill')) return;
    sx = e.clientX; sy = e.clientY; swiping = false; decided = false;
  }, { passive: true });

  content.addEventListener('pointermove', e => {
    if (e.pointerType === 'mouse' || content.dataset.editing) return;
    if (!sx && !sy) return;
    const dx = e.clientX - sx, dy = e.clientY - sy;
    if (!decided) {
      if (Math.abs(dy) > 10 && Math.abs(dy) >= Math.abs(dx)) { decided = true; swiping = false; return; } // vertical → scroll
      if (Math.abs(dx) < START) return;
      decided = true; swiping = true;                    // claim it as a horizontal swipe
      content.classList.add('swiping');
      row()?.classList.add('swipe-active');
      try { content.setPointerCapture(e.pointerId); } catch (_) {}
    }
    if (!swiping) return;
    e.preventDefault();
    dir = dx > 0 ? 1 : -1;
    // right = indent, but indent is a no-op on a first child; left = outdent, a no-op at
    // top level. Show the cue only in the direction that can actually move (P4: no cue
    // for a gesture that would do nothing). #1589: .swipe-blocked hides the chip.
    const allowed = canShiftPoint(node.id, dir > 0);
    if (allowed) ensureCue(dir > 0);
    row()?.classList.toggle('swipe-blocked', !allowed);
    // Past MAX the slide is heavily resisted (rubber-band) so it never runs off-screen.
    const slide = dir * (Math.abs(dx) > MAX ? MAX + (Math.abs(dx) - MAX) * 0.15 : Math.abs(dx));
    content.style.transform = `translateX(${allowed ? slide : dir * Math.min(Math.abs(dx), 14)}px)`;  // dead-end direction: tiny rubber-band only
    row()?.classList.toggle('swipe-armed', allowed && Math.abs(dx) >= COMMIT);
  });

  const finish = e => {
    if (!swiping) { sx = sy = 0; return; }
    const dx = (e.clientX ?? sx) - sx;
    const commit = Math.abs(dx) >= COMMIT;
    const goIndent = dx > 0;
    reset(true);
    sx = sy = 0;
    if (commit) {
      if (goIndent) indentNode(node.id, false); else outdentNode(node.id, false);   // #1881: stay in display mode
      if (navigator.vibrate) try { navigator.vibrate(6); } catch (_) {}
    }
  };
  content.addEventListener('pointerup', finish);
  content.addEventListener('pointercancel', () => { if (swiping) reset(true); sx = sy = 0; });
}
