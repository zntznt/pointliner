
// ── progress cookies ([/] and [%]) ───────────────────────────────────────────
// A `[/]` (fraction) or `[%]` (percent) cookie in a point's text renders as a
// live tally of the tasks it contains. Counted: every checkbox marker in the
// point's OWN text plus its DIRECT child points — each marker counted
// individually (so several checkboxes in one point each count) — and any
// keyword/sequenced child point with no marker counted as a single item, its
// done-ness from the sequence-aware keyword (right of the | = done). Scope is
// own text + direct children (recursion deferred). The cookie token stays plain
// text in node.text (the recipe); the count is computed at render, the same
// edit-raw / render-pretty model as #+TBLFM:. Pure: no DOM.
function tallyMarkers(text) {
  const ms = (text == null ? '' : String(text)).match(TASK_TALLY_G) || [];
  let done = 0;
  for (const m of ms) if (TASK_DONE_BOX.test(m)) done++;
  return { done, total: ms.length };
}
function progressCount(node, seqs = allSequences(), depth = 1) {
  // UXP-159: `depth` selects how deep the tally reaches — 1 = direct children (the default,
  // unchanged), N = N levels, Infinity = the whole subtree. Own-text markers always count; each
  // descendant within depth contributes either its checkbox markers or (marker-less) one sequenced item.
  let { done, total } = tallyMarkers(node?.text || '');
  for (const c of collectScoped(node || {}, depth)) {
    const t = tallyMarkers(c.text || '');
    if (t.total > 0) { done += t.done; total += t.total; continue; }
    // no checkbox markers → a keyword/sequenced task counts as one item
    const km = (c.text || '').match(LEAD_WORD_RE);
    if (km && sequenceForKeyword(km[1], seqs)) { total++; if (keywordIsDone(km[1], seqs)) done++; }
  }
  return { done, total };
}
function formatProgressCookie(kind, done, total) {
  if (kind === 'pct') return '[' + (total ? Math.round(100 * done / total) : 0) + '%]';
  return '[' + done + '/' + total + ']';
}

// ── progress clocks ([o N/M]) ─────────────────────────────────────────────────
// A manually-advanced segmented tension clock (Blades/Ironsworn). It joins the [/]
// progress-cookie authoring family (the [...] bracket home): the token [o N/M] is
// plain text in node.text (no sidecar, OPML round-trips for free), but UNLIKE the
// cookie its N is authored/clicked, not computed. The glyph is a quarter-fill ring
// in the same unicode-string idiom as the sparkline — export-safe, DOM-free, pure.
const CLOCK_RE = /\[o (\d*)\/(\d+)\]/g;   // [o 3/6] manual · [o /6] computed (empty count = tally from children)
const CLOCK_RING = '○◔◑◕●';               // 0,1,2,3,4 quarters filled
// Parse one clock body → {done, total, computed}, or null (→ the token stays literal
// text, the [...] escape-hatch rule). An EMPTY count ("[o /6]") is a COMPUTED clock:
// done is null here and resolved at render from the parent's done-tally (like [/]). A
// digit count is a MANUAL clock (done authored/clicked). Strict bounds either way.
function parseClock(done, total) {
  const t = Number(total);
  if (!Number.isInteger(t) || t < 1 || t > 99) return null;
  if (done === '' || done == null) return { done: null, total: t, computed: true };
  const d = Number(done);
  if (!Number.isInteger(d) || d < 0 || d > t) return null;
  return { done: d, total: t, computed: false };
}
// The ring glyph for a fill: 0 is always ○ and a full clock always ●; the middle
// rounds to the nearest quarter (a 6-clock's 1/6 shows ◔, 3/6 ◑, and so on).
function clockGlyph(done, total) {
  if (total < 1) return CLOCK_RING[0];
  if (done <= 0) return CLOCK_RING[0];
  if (done >= total) return CLOCK_RING[4];
  const q = Math.round(done / total * 4);
  return CLOCK_RING[Math.min(3, Math.max(1, q))];   // never ○ or ● for a partial clock
}
// The display / export string: "◕ 3/6". Same string in the pill and in flattenArtifacts.
function formatClock(done, total) {
  return clockGlyph(done, total) + ' ' + done + '/' + total;
}
// Advance (dir=+1) or step back (dir=-1) a clock, clamped to [0,total]. Returns the
// new "[o N/M]" token text (pure — the caller splices it into node.text).
function advanceClock(done, total, dir) {
  const n = Math.min(total, Math.max(0, done + (dir < 0 ? -1 : 1)));
  return '[o ' + n + '/' + total + ']';
}
// Rewrite the ORDINAL-th valid clock token in `text` by dir (+1/-1). Pure; returns the
// new text (unchanged if the ordinal is out of range or that token is out-of-bounds).
// The ordinal counts only VALID clocks, matching the render (an invalid [o 9/6] is not a
// pill, so it is skipped here too — the pill ordinals and text ordinals stay aligned).
function advanceClockInText(text, ordinal, dir) {
  let seen = -1;
  return String(text || '').replace(CLOCK_RE, (m, d, t) => {
    const pc = parseClock(d, t);
    if (!pc || pc.computed) return m;  // invalid or computed: not an advanceable manual clock
    seen++;
    return seen === ordinal ? advanceClock(pc.done, pc.total, dir) : m;
  });
}
// A COMPUTED clock's fill = the parent's done-tally (the same count [/] shows), capped at
// the clock's total. Reuses progressCount verbatim, so add/check a done child and the fill
// rises; delete/uncheck one and it drops — stateless recomputation, no advance/regress state.
function clockFillFor(node, total, seqs = allSequences()) {
  if (!node || total < 1) return 0;
  return Math.min(total, progressCount(node, seqs).done);
}
// The child that COMPLETES a computed clock: walking node.children in order, the index of
// the child at which the running done-count first reaches `total`. Its done-ness is what
// tipped the clock full, so it gets the inline ● cue. Returns -1 if the clock never fills.
// Pure, DOM-free. Same done-unit accounting as progressCount (checkbox markers, else a
// done keyword/sequenced child = 1), so the cue and the fill agree.
function completingChildIndex(node, total, seqs = allSequences()) {
  if (!node || !node.children || total < 1) return -1;
  let run = tallyMarkers(node.text || '').done;   // own-text done markers count first (as in progressCount)
  if (run >= total) return -1;                     // the parent's own text already filled it: no child completes it
  for (let i = 0; i < node.children.length; i++) {
    const c = node.children[i];
    const t = tallyMarkers(c.text || '');
    let inc = 0;
    if (t.total > 0) inc = t.done;
    else { const km = (c.text || '').match(LEAD_WORD_RE); if (km && keywordIsDone(km[1], seqs)) inc = 1; }
    run += inc;
    if (run >= total && inc > 0) return i;          // this child crossed the line (and actually contributed)
  }
  return -1;
}
// True if `child` is the point whose done-ness completes `parent`'s (first) computed clock.
// Drives the inline ● cue in renderRow. Parses the parent's first [o /M], maps its completing
// index to a child, and compares identity. DOM-free except the identity check.
function clockCompletionCue(parent, child) {
  const m = /\[o \/(\d+)\]/.exec(parent && parent.text || '');
  if (!m) return false;
  const pc = parseClock('', m[1]);
  if (!pc) return false;
  const idx = completingChildIndex(parent, pc.total);
  return idx >= 0 && parent.children[idx] === child;
}
