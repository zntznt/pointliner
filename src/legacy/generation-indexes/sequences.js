
// ─── stateful sequences (decks / cycles) ─────────────────────────────────────
// A {mode: a | b | c} brace whose leading `mode` keyword gives it MEMORY: a
// `shuffle` is a DECK (draw without replacement, reshuffle when the bag empties),
// `cycle` loops in fixed order, `once` emits each item once then nothing,
// `stopping` advances then sticks on the last. The state (a position or a
// remaining bag) lives on the pill record — a grammar record carrying
// `mode`/`items` + state — so it round-trips through OPML like any frozen roll.
// Detection is purely syntactic (a reserved mode keyword before
// a top-level `:`), so it is disjoint from conditionals (which carry a comparison
// before the `:`) and from plain alternation (which has no mode keyword).
const SEQ_MODES = ['shuffle', 'cycle', 'once', 'stopping'];
const DECK_SEARCH_RE = /^(?:#[\w-]|(?:is|has):)/i;   // #1659: a list item that is really a search

// Parse a {mode: a | b | c} body → {mode, items, count} or null. The FIRST top-level `:`
// splits the mode from the items (an item may itself contain a `:`); items split
// on top-level `|` (a nested {a|b} is protected and stays one item).
function seqParts(body) {
  body = (body || '').trim();
  const segs = splitTopLevel(body, ':');
  if (segs.length < 2) return null;
  const head = segs[0].trim().toLowerCase();
  // #542: an optional draw count after the mode keyword — {shuffle 3: …} deals 3 per
  // draw (distinct while the bag lasts). v1 scopes the count to shuffle: a counted
  // cycle/once/stopping has no agreed meaning yet, so there a count stays unparsed and
  // the body falls through (alternation / literal — the usual escape hatch). Range
  // 1–99 like {Nx:}; {shuffle 1: …} is exactly {shuffle: …}. NB this re-reads a body
  // like {shuffle 3: a|b} that previously fell through to alternation (pinned).
  const hm = /^([a-z]+)(?:\s+(\d{1,2}))?$/.exec(head);
  if (!hm || !SEQ_MODES.includes(hm[1])) return null;
  const mode = hm[1];
  const count = hm[2] ? parseInt(hm[2], 10) : 1;
  if (count < 1 || (count !== 1 && mode !== 'shuffle')) return null;
  const rest = body.slice(segs[0].length + 1);
  const items = splitTopLevel(rest, '|').map(s => s.trim()).filter(s => s !== '');
  if (items.length === 1 && DECK_SEARCH_RE.test(items[0])) return null;   // #1659: a search, see deckSearchHint
  return items.length ? { mode, items, count } : null;
}
// A deck whose whole list is ONE search ({shuffle 3: #history}) would deal the literal word
// "#history", a silent wrong success (#1659). A deck deals a list you type; a roll is
// the verb that reads your points. Returns the coaching sentence (naming the {roll N: …} that does it),
// or null when the body is not that shape. Pure.
function deckSearchHint(body) {
  const m = /^(shuffle|cycle|once|stopping)(?:\s+(\d{1,2}))?\s*:(.*)$/is.exec((body || '').trim());
  if (!m) return null;
  const q = m[3].trim();
  if (!DECK_SEARCH_RE.test(q) || splitTopLevel(q, '|').length > 1) return null;
  const n = m[2] && parseInt(m[2], 10) > 1 ? ' ' + parseInt(m[2], 10) : '';
  return 'A ' + m[1].toLowerCase() + ' deals from a list you type, not a search. To draw points that match, try {roll' + n + ': ' + q + '}.';
}

// G6: a deck whose whole list is ONE reference to a named table ({shuffle 3: {loot}}) deals that
// table's ENTRIES, one card each, instead of one card holding the whole table. Returns the rule's
// alternatives, or null for a typed list, an unknown name, or a markov chain. Pure.
function deckTable(items, rules) {
  const m = items && items.length === 1 && /^\{\s*([a-z_]\w*(?:\.[a-z_]\w*)*)\s*\}$/i.exec(items[0].trim());
  const alts = m && rules ? rules[m[1].toLowerCase()] : null;
  return Array.isArray(alts) ? alts : null;
}
// G6: a weighted order WITHOUT replacement over the indices whose weight is above 0 (Efraimidis and
// Spirakis: each index draws u^(1/w), highest first), so a table's weights shape a unique deal the
// way they shape a single pick. A weight of 0 is not a card. Pure given `rng`.
function weightedOrder(ws, rng = Math.random) {
  return ws.map((w, i) => [i, w > 0 ? Math.pow(rng(), 1 / w) : -1]).filter(p => p[1] >= 0)
    .sort((a, b) => b[1] - a[1]).map(p => p[0]);
}
// How many distinct cards a shuffle deck holds right now (a table's entries with weight above 0).
function deckSize(rec, rules, vars) {
  const t = rec.mode === 'shuffle' ? deckTable(rec.items, rules) : null;
  const live = t ? t.filter(a => altWeight(a, vars) > 0).length : 0;
  return { n: live || (rec.items ? rec.items.length : 0), table: live ? rec.items[0].trim().slice(1, -1).trim() : null };
}
// G6: a counted shuffle asked for more cards than the deck holds deals all of them; say so (P4)
// instead of quietly dealing fewer. null when the deal fits. Pure.
function deckShortNote(rec, rules, vars) {
  const want = rec.count || 1;
  if (rec.mode !== 'shuffle' || want < 2) return null;
  const { n, table } = deckSize(rec, rules, vars);
  if (!n || want <= n) return null;
  return `Asked for ${want}, ${table ? 'the ' + table + ' table' : 'the deck'} holds ${n}: dealt all ${n}.`;
}

// A fresh shuffled [0..n-1] (Fisher–Yates; routes through Math.random so tests can seed it). `rng`
// lets a caller route through the session RNG (srand) for reproducibility under a document seed.
function shuffledIndices(n, rng = Math.random) {
  const a = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const t = a[i]; a[i] = a[j]; a[j] = t;
  }
  return a;
}

// Advance a sequence record's state and return the index of the item to emit, or
// -1 when an exhausted `once` has nothing left. Pure except for the record it
// mutates (pos / bag) and Math.random for shuffle — no DOM, no document access.
function nextSeqIndex(rec, n = rec.items.length, fill = () => shuffledIndices(n, srand)) {
  if (n === 0) return -1;
  if (rec.mode === 'cycle') {
    const i = ((rec.pos || 0) % n + n) % n;
    rec.pos = (i + 1) % n;
    return i;
  }
  if (rec.mode === 'once') {
    const p = rec.pos || 0;
    if (p >= n) return -1;
    rec.pos = p + 1;
    return p;
  }
  if (rec.mode === 'stopping') {
    const p = rec.pos || 0;
    rec.pos = Math.min(p + 1, n);     // grows, then saturates at n
    return Math.min(p, n - 1);        // … and the emitted index sticks on the last
  }
  // shuffle: draw without replacement; refill (reshuffle) once the bag empties —
  // avoiding an immediate repeat across the boundary (the new bag's first draw is
  // never the item that just ended the previous round). `rec.last` round-trips on
  // the record like `pos`/`bag`.
  if (!Array.isArray(rec.bag) || rec.bag.length === 0) {
    rec.bag = fill();   // #1243: a stateful deck draw is on-action -> session-seeded (shuffledIndices(n, srand))
    if (rec.bag.length > 1 && rec.bag[0] === rec.last) {       // would repeat the last drawn item
      const j = 1 + Math.floor(srand() * (rec.bag.length - 1));
      const t = rec.bag[0]; rec.bag[0] = rec.bag[j]; rec.bag[j] = t;
    }
  }
  const idx = rec.bag.shift();
  rec.last = idx;
  return idx;
}

// Advance a sequence and return its emitted text — the chosen item expanded
// against the document grammar/vars, so an item may itself roll dice / call a
// rule ({shuffle: {2d6} gold | a {color} gem}). Pure when rules+vars are passed.
// #542: a counted shuffle (rec.count > 1) DEALS that many cards per advance, each
// through nextSeqIndex — so a deal spanning an empty bag reshuffles mid-deal and
// continues, like a real deck; draws are distinct while the bag lasts.
function advanceSeq(rec, rules = collectRules(), vars = collectVars()) {
  // G6: a shuffle over ONE named table deals the table's entries (weighted, distinct), not one card.
  // A table whose every weight is 0 holds no card: it stays one card that expands the table as before.
  let table = rec.mode === 'shuffle' ? deckTable(rec.items, rules) : null;
  const ws = table ? table.map(a => altWeight(a, vars)) : null;
  if (ws && !ws.some(w => w > 0)) table = null;
  const items = table ? table.map(a => a.template) : rec.items;
  const n = items ? items.length : 0;
  const fill = table ? () => weightedOrder(ws, srand) : undefined;
  // The bag holds indices into whatever the deck held last time: drop any the table no longer has.
  if (rec.mode === 'shuffle' && Array.isArray(rec.bag)) rec.bag = rec.bag.filter(i => i < n && (!table || ws[i] > 0));
  const size = table ? ws.filter(w => w > 0).length : n;
  // A shuffle deck draws WITHOUT replacement, so one deal can never exceed the deck size — else
  // the bag empties and reshuffles mid-deal, repeating a card (the nested-in-rule path caps it
  // the same way). cycle/once/stopping legitimately rotate and keep the requested count (once/
  // stopping self-limit via nextSeqIndex returning -1). (#763)
  const want = Math.max(1, rec.count || 1);
  const deal = rec.mode === 'shuffle' && size > 0 ? Math.min(want, size) : want;
  const out = [];
  const dealt = new Set();   // one shuffle deal never repeats a card, even when it spans a mid-deal reshuffle
  for (let i = 0; i < deal; i++) {
    let idx = nextSeqIndex(rec, n, fill);
    if (idx < 0) break;                    // an exhausted `once` ends the deal
    // A deal starting with fewer than `deal` cards in the bag reshuffles mid-deal; nextSeqIndex only
    // blocks an ADJACENT repeat, so skip a card already dealt THIS hand (deal <= n guarantees one exists).
    if (rec.mode === 'shuffle') {
      for (let g = 0; dealt.has(idx) && g < n; g++) idx = nextSeqIndex(rec, n, fill);
      dealt.add(idx);
    }
    out.push(expandTemplate(items[idx], { rules, vars, depth: 0, stack: [] }));
  }
  return out.join(' ').trim();
}
