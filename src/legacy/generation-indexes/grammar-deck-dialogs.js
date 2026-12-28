
const GRAMMAR_CHIPS = [
  { label:'rule:',  insert: el => insertAtCaret(el, 'name: ') },
  { label:'| alt',  insert: ' | ' },
  { label:'{ref}',  insert: el => insertAndSelect(el, '{', 'rule', '}') },
  { label:'{dice}', insert: el => insertAndSelect(el, '{', '2d6', '}') },
  { label:'{= }',   insert: el => insertAndSelect(el, '{= ', 'expr', '}') },
  { label:'{cond}', insert: el => insertAndSelect(el, '{', 'x > 0', ': yes | no}') },
  { label:'{.cap}', insert: el => insertAndSelect(el, '{', 'name', '.cap}') },
  { label:'{Nx}',   insert: el => insertAndSelect(el, '{', '3x', ': {rule}}') },
];

// G3: one printed row, `01-15 Goblins`: a roll or a range (hyphen or en dash), a separator, the result
const RANGE_ROW_RE = /^(\d{1,3})(?:\s*[-\u2013]\s*(\d{1,3}))?(?:\s*[:.)]\s*|\s+)(\S.*)$/;
// G3 (#1736): a printed range table, as pasted from a book, read into the one-rule grammar the
// Roll table dialog already builds. An optional title line names it, then one row per line:
// `01-15 Goblins`, `16-30: Wolves`, `7 Dragon` (hyphen or en dash; `00` is 100); a line with no
// range continues the row above (a wrapped cell). The die is the highest number (d6, d8, d10, d12,
// d20, d100), or d66 when every bound is a d66 roll, or a sum (2d6, 3d6) when the lowest is N and
// the highest N times a die. Each row's weight is the count of rolls (or dice landings) it covers,
// so the odds are the book's. Returns null when the text is not range-shaped (the dialog
// then reads it as rules, as before), { error } naming the bad line, or { name, die, def }. Pure.
function rangeTableParts(text) {
  const lines = String(text || '').split('\n').map((t, i) => ({ t: t.trim(), n: i + 1 })).filter(l => l.t);
  let title = '';
  if (lines.length && !RANGE_ROW_RE.test(lines[0].t)) {
    if (lines[0].t.includes('|')) return null;
    title = lines.shift().t;
  }
  const name = title.replace(/\([^)]*\)/g, '').replace(/:\s*$/, '').toLowerCase().replace(/\W+/g, '_').replace(/^_+|_+$/g, '');
  const rule = /^[a-z_]/.test(name) ? name : 'table';
  // #1775: a title then one entry per line, no ranges (a class list): equal odds, a die per entry.
  // Not when a line is a rule (`name: a | b`), so typed grammar still reads as grammar.
  const ruleLine = t => /^[A-Za-z_][\w.-]*\s*:/.test(t) || t.includes('|');
  if (title && !ruleLine(title) && lines.length > 1 && lines.every(l => !RANGE_ROW_RE.test(l.t) && !ruleLine(l.t))) {
    return { name: rule, die: 'd' + lines.length, def: `${rule}: ` + lines.map(l => l.t).join(' | ') };
  }
  if (!lines.length || !RANGE_ROW_RE.test(lines[0].t)) return null;
  const q = l => `line ${l.n} (“${l.t}”)`;
  const num = s => s === '00' ? 100 : parseInt(s, 10);
  const rows = [];
  for (const l of lines) {
    const m = RANGE_ROW_RE.exec(l.t);
    if (!m) { rows[rows.length - 1].text += ' ' + l.t; continue; }   // a wrapped cell
    const lo = num(m[1]), hi = m[2] == null ? lo : num(m[2]);
    if (hi < lo) return { error: `The range on ${q(l)} runs backwards. Write the smaller number first: ${hi}-${lo}.` };
    rows.push({ lo, hi, text: m[3].trim(), l });
  }
  const bad = rows.find(r => splitTopLevel(r.text, '|').length > 1);
  if (bad) return { error: `A | separates results, so ${q(bad.l)} would split into two. Write it another way, for example with a slash.` };
  const max = Math.max(...rows.map(r => r.hi)), min = Math.min(...rows.map(r => r.lo));
  const d66 = max === 66 && rows.every(r => [r.lo, r.hi].every(v => /^[1-6][1-6]$/.test(String(v))));
  // #1774: a sum of N dice runs N to N*sides (2d6 is 2 to 12), so the lowest bound names N
  const sides = !d66 && min >= 2 && min <= 10 && max % min === 0 && [4, 6, 8, 10, 12, 20].includes(max / min) ? max / min : 0;
  const ways = sides ? diceSumWays(min, sides) : null;
  if (!d66 && !sides && ![6, 8, 10, 12, 20, 100].includes(max)) {
    return { error: `The ranges end at ${max}, on ${q(rows.find(r => r.hi === max).l)}, and no die stops there: a table runs to 6, 8, 10, 12, 20, 66 or 100, or from 2 to 12 on 2d6 and 3 to 18 on 3d6.` };
  }
  // d66 rolls count in base 6 (11..16, 21..26, ..., 66), so 15-22 covers 15, 16, 21 and 22
  const ord = v => d66 ? (Math.floor(v / 10) - 1) * 6 + (v % 10) : v;
  const roll = o => d66 ? `${Math.floor((o - 1) / 6) + 1}${(o - 1) % 6 + 1}` : String(o);
  const span = (a, b) => a === b ? roll(a) : `${roll(a)} to ${roll(b)}`;
  const sorted = rows.slice().sort((a, b) => ord(a.lo) - ord(b.lo));
  const first = ord(sorted[0].lo);
  if (first !== (sides ? min : 1)) return { error: `The table starts at ${sorted[0].lo} on ${q(sorted[0].l)}, ` + (first < 1 ? 'but dice roll from 1.' : `so ${span(1, first - 1)} has no result.`) };
  for (let i = 1; i < sorted.length; i++) {
    const a = sorted[i - 1], b = sorted[i], end = ord(a.hi), start = ord(b.lo);
    if (start > end + 1) return { error: `Nothing covers ${span(end + 1, start - 1)}: ${q(a.l)} ends at ${a.hi} and ${q(b.l)} starts at ${b.lo}.` };
    if (start <= end) return { error: `${q(b.l)} overlaps ${q(a.l)}: both cover ${span(start, Math.min(end, ord(b.hi)))}.`.replace(/^l/, 'L') };
  }
  const weight = r => ways ? ways.slice(r.lo, r.hi + 1).reduce((a, b) => a + b, 0) : ord(r.hi) - ord(r.lo) + 1;
  return { name: rule, die: d66 ? 'd66' : sides ? `${min}d${sides}` : 'd' + max,
           def: `${rule}: ` + rows.map(r => `${r.text} ${weight(r)}`).join(' | ') };
}
// #1775: what the Roll table door reads, said when a paste is none of them
const TABLE_SHAPE_HINT = 'Not a table yet. Write name: a | b | c, or a title line, then one entry per line (a range first, like 01-15 Goblins, sets the odds).';
// #1774: ways[t] is how many of the sides^n landings of n dice sum to t (2d6: ways[7] is 6). Pure.
function diceSumWays(n, sides) {
  let ways = [1];
  for (let i = 0; i < n; i++) {
    const next = new Array(ways.length + sides).fill(0);
    ways.forEach((w, t) => { for (let f = 1; f <= sides; f++) next[t + f] += w; });
    ways = next;
  }
  return ways;
}

// `tableFlavor` is the "Roll table" door: same dialog, same grammar record —
// only the teaching copy changes (a roll table IS a one-rule grammar; the menu
// teaches the syntax rather than minting a second one).
function openGrammarDialog({ title, submitLabel, def = '', origin = '', existing = null, tableFlavor = false, onResult }) {
  // G3: the Roll table door also reads a printed range table into the same one-rule grammar
  const build = v => {
    const rt = tableFlavor ? rangeTableParts(v.def) : null;
    return rt ? (rt.error ? null : makeGrammarRoll(rt.def)) : makeGrammarRoll(v.def, v.origin);
  };
  openInsertDialog({
    icon: tableFlavor ? { fa:'fa-solid fa-table-list', fb:'🎯' } : { fa:'fa-solid fa-shuffle', fb:'❖' },
    title,
    guideId: 'grammar',   // #466
    submitLabel: submitLabel || 'Generate',
    fields: [
      { key:'def', label:'Rules (one per line: name: a | b | c)', type:'textarea', rows:6, value:def, chips: GRAMMAR_CHIPS,
        placeholder: tableFlavor
          ? 'loot: sword | shield 2 | {2d6} gold'
          : 'origin: A wild {monster} appears! (HP {2d6})\nmonster: goblin | orc 2 | dragon',
        hint: tableFlavor
          ? 'A table is one rule: name: entry | entry | entry. A number after an entry weights it. Entries may use {2d6}, {= expr}, {rule}; the name is callable anywhere as {name}. Or paste a printed table, its title on the first line and one row per line (01-15 Goblins): the die and the odds come from the ranges. With no ranges, each line is one equal entry.'
          : 'One named rule per line. {rule} calls a rule · | picks an alternative (a trailing number weights it: sword | shield 2) · {2d6} dice · {= expr} math · {name.cap} text modifier. See the concept guide for conditionals, repeats and item fields.',
        preview: v => {
          const rt = tableFlavor ? rangeTableParts(v) : null;   // G3: a pasted printed table
          if (rt?.error) return `<span class="io-preview-bad">${escHtml(rt.error)}</span>`;
          const r = runGrammar(rt ? rt.def : v, rt ? undefined : origin || undefined);
          if (r === null) return `<span class="io-preview-bad">${tableFlavor ? TABLE_SHAPE_HINT : 'Invalid grammar'}</span>`;   // #1775: name this door's shapes
          return (rt ? `<span class="io-preview-note">A ${rt.die} table named ${escHtml(rt.name)}: </span>` : '') + `<span class="gr-preview-result">${escHtml(r)}</span>`;
        } },
      { key:'origin', label:'Start rule (optional)', placeholder:'defaults to the first rule', value:origin,
        hint:'Which rule to expand. Leave blank to use the first one declared.' },
    ],
    validate: v => !!build(v),
    onSubmit: v => {
      const roll = build(v);
      if (!roll) return;
      if (existing) roll.key = existing;
      onResult(roll);
    },
  });
}

const SEQ_CHIPS = [
  { label:'| item', insert: ' | ' },
  { label:'{dice}', insert: el => insertAndSelect(el, '{', '2d6', '}') },
  { label:'{ref}',  insert: el => insertAndSelect(el, '{', 'rule', '}') },
];

// Front door for the deck/cycle pill (the @ "Deck" door). One field: the
// `mode: a | b | c` body. A deck/cycle pill is a grammar record with state, so
// onResult hands back a makeSeqGen record the caller pushes to node.grammar.
// NB this is `openDeckDialog`, NOT `openSeqDialog` — the latter name belongs to
// the *state-set* sequence dialog (declared later). A duplicate name would
// silently shadow one (function declarations hoist, last wins), so keep the two
// dialog names distinct.
function openDeckDialog({ title, submitLabel, body = 'shuffle: a | b | c', onResult }) {
  openInsertDialog({
    icon: { fa:'fa-solid fa-clone', fb:'🃏' },
    title,
    submitLabel: submitLabel || 'Insert',
    fields: [
      { key:'body', label:'Mode and items (mode: a | b | c)', type:'textarea', rows:3, value:body, chips: SEQ_CHIPS,
        placeholder:'shuffle: ace | king | queen | jack',
        hint:'Start with a mode: shuffle (a deck: draws without replacement, reshuffles when empty) · cycle (loops in order) · once (each once, then nothing) · stopping (advances, then stays on the last). A number after shuffle deals that many per click (shuffle 3: …). Then add items separated by |. Items may roll dice / call rules. Click the pill to advance.',
        preview: v => {
          const sp = seqParts(v);
          if (!sp) return `<span class="io-preview-bad">Start with shuffle / cycle / once / stopping, then items</span>`;
          const probe = makeSeqGen(sp.mode, sp.items, undefined, sp.count);
          return probe ? `<span class="gr-preview-result">${escHtml(probe.result || '(empty)')}</span>` : `<span class="io-preview-bad">Invalid</span>`;
        } },
    ],
    validate: v => !!seqParts(v.body),
    onSubmit: v => {
      const sp = seqParts(v.body);
      const rec = sp && makeSeqGen(sp.mode, sp.items, undefined, sp.count);
      if (rec) onResult(rec);
    },
  });
}
