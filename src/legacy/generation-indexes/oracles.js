
// ─── yes/no oracle (a friendly door over weighted alternation + A5) ──────────
// The most-reused solo-gen primitive: ask a question, get Yes/No at tunable odds.
// It is just a weighted-alternation grammar (`Yes N | No M`) behind a likelihood
// picker — no new syntax, no new pill (an anonymous grammar that re-rolls on click
// and unfolds to `{Yes N | No M}`). The bands are ORIGINAL/neutral ratios (the IP
// fence: never copy a published oracle's tables). Because the odds field is just
// the weighted-alt body, a weight can be an A5 `{= expr}` for state-modulated odds.
const ORACLE_BANDS = [
  { label: 'Certain',    body: 'Yes 19 | No 1' },
  { label: 'Likely',     body: 'Yes 3 | No 1'  },
  { label: 'Even',       body: 'Yes 1 | No 1'  },
  { label: 'Unlikely',   body: 'Yes 1 | No 3'  },
  { label: 'Impossible', body: 'Yes 1 | No 19' },
];
// UXP-111/124: the "with complication" (swing) oracle. A six-way answer so the most common solo
// ask — yes/no plus a twist (Yes-and, No-but) — is produced by the pill, not hand-typed. Each
// side's three arms (plain / and / but) are FRACTIONS of that side's band weight (plain ~70%,
// each twist ~15%, min 1), so the Yes:No family split tracks the plain oracle at every band —
// "Certain + swing" stays overwhelmingly Yes-family, not a diluted ~87% (UXP-124).
// **These ratios are ORIGINAL and user-tunable** (the odds
// field stays editable): they are not lifted from any published solo-RPG oracle table.
function oracleSwingSide(w) {
  // Scale the band weight up first so the ~70/15/15 split survives integer rounding at small
  // bands (a Likely 3 would otherwise collapse to 1|1|1 and lose its lean). twist = 15% each,
  // plain = the rest, both floored at 1 so a side always keeps a nonzero twist AND a plain arm.
  const W = w * 4;
  const twist = Math.max(1, Math.round(W * 0.15));   // "and"/"but" each
  const plain = Math.max(1, W - 2 * twist);          // the rest, so the side totals ~W ∝ w
  return { plain, twist };
}
function oracleSwingBody(yesW, noW) {
  const y = oracleSwingSide(yesW), n = oracleSwingSide(noW);
  return `Yes, and ${y.twist} | Yes ${y.plain} | Yes, but ${y.twist} | No, but ${n.twist} | No ${n.plain} | No, and ${n.twist}`;
}
const ORACLE_SWING_BANDS = ORACLE_BANDS.map(b => {
  const m = b.body.match(/Yes (\d+) \| No (\d+)/);
  const yesW = m ? +m[1] : 1, noW = m ? +m[2] : 1;
  return { label: b.label, body: oracleSwingBody(yesW, noW) };
});
const ORACLE_CHIPS = ORACLE_BANDS.map(b => ({ label: b.label, insert: el => { el.value = b.body; } }));
const ORACLE_SWING_CHIPS = ORACLE_SWING_BANDS.map(b => ({ label: b.label, insert: el => { el.value = b.body; } }));

// #1499: the {oracle: ARG} that produces a given odds BODY, or null. EXACT match only, and every
// non-table answer is PROVED by regenerating it, so a hand-edited body returns null rather than a
// plausible-but-wrong band. It exists for the DIALOG door, whose field is odds rather than a band:
// a chip sets a band's body and we can name it, while a body the user then tuned by hand is not a
// band any more and must record nothing.
// It is NOT used to rebuild the shorthand from odds alone: it cannot tell an authored
// `{oracle: likely}` from an authored `{Yes 3 | No 1}`, and rewriting the second into the first
// would silently rewrite what the user typed.
function oracleBandOf(body) {
  const t = String(body || '').trim();
  if (!t) return null;
  for (const b of ORACLE_BANDS) if (b.body === t) return b.label.toLowerCase();
  for (const b of ORACLE_SWING_BANDS) if (b.body === t) return b.label.toLowerCase() + ' + swing';
  const plain = /^Yes (\d+) \| No (\d+)$/.exec(t);
  if (plain && +plain[1] + +plain[2] === 100) {
    const n = +plain[1];
    return oracleParts(`oracle: ${n}`)?.body === t ? String(n) : null;
  }
  // Recover the band weight from the swing arms (W = plain + 2*twist, w = W/4) and prove it by
  // regenerating. BOTH sides are tried, because oracleSwingSide floors twist and plain at 1: at
  // weight 0 that side reads 1|1|1 and no longer encodes its weight, so `{oracle: 0 + swing}` is
  // only recoverable from its No arms (and 100 only from its Yes arms). Measured: deriving from
  // the Yes side alone loses exactly one of the 212 arguments.
  const sw = /^Yes, and (\d+) \| Yes (\d+) \| Yes, but \d+ \| No, but (\d+) \| No (\d+) \| No, and \d+$/.exec(t);
  if (sw) {
    const fromYes = Math.round((+sw[2] + 2 * +sw[1]) / 4);
    const fromNo = 100 - Math.round((+sw[4] + 2 * +sw[3]) / 4);
    for (const n of new Set([fromYes, fromNo])) {
      if (n >= 0 && n <= 100 && oracleParts(`oracle: ${n} + swing`)?.body === t) return String(n) + ' + swing';
    }
  }
  return null;
}

// #1499: the band a stored oracle record STILL answers to, or null. `rec.oracle` is the argument the
// author used; it stays true only while the odds are what that argument produces, so it is verified
// on every read instead of trusted. Edit the odds in Edit grammar and the pill goes back to reading
// as plain odds -- a label that quietly lies about what the pill now rolls is worse than no label.
function oracleBandLive(rec) {
  const arg = rec && typeof rec.oracle === 'string' ? rec.oracle.trim() : '';
  if (!arg) return null;
  const p = oracleParts('oracle: ' + arg);
  if (!p) return null;
  const m = /^[a-z_][\w]*\s*:\s*(.+)$/i.exec(String(rec.def || '').trim());
  return m && m[1].trim() === (p.dynamic ? `{oracle: ${arg}}` : p.body) ? arg : null;   // G2: a state-read oracle stores its source
}

// #1935: the odds an oracle record reopens with in the oracle dialog, or null when it belongs in Edit
// grammar (a named rule, a state-read oracle, any rule that is not all Yes/No). Pure.
function oracleEditBody(g) {
  if (!g?.anon || !isYesNoOracle(g)) return null;
  const m = /^origin\s*:\s*(.+)$/.exec(String(g.def || '').trim());
  return m && splitTopLevel(m[1], '|').length >= 2 ? m[1].trim() : null;
}

// oracleParts(body) — sniff the oracle's typed twin: {oracle: likely} / {oracle: likely + swing}
// (#543). A reserved `oracle` keyword (like query:/roll:/markov:), then a band NAME matched
// case-insensitively against ORACLE_BANDS — the names are the whole value of the door (nobody
// remembers that Likely is 3:1), so the tail is a label lookup, never free-form odds (that's what
// the plain {Yes N | No M} alternation is for). `+ swing` swaps in the six-way swing body at the
// same likelihood, mirroring the dialog's chip rows. Returns { label, body, swing } or null
// (unknown band → null; classifyBraceBody styles the attempt as invalid, and the text stays
// literal on exit — the dateDeclParts model). Pure, Node-testable.
//
// G2 (#1736): the odds can also come from the session's state, a VARIABLE NAME ({oracle: chaos_odds})
// or a math expression ({oracle: {= 50 + chaos*5}}). A band word wins over a variable of the same
// name. Those return { label, expr, swing, dynamic: true, body: null }: the odds are not known until
// ask time, so oracleOdds reads them against the variables then, on every ask.
function oracleParts(body) {
  const m = /^oracle\s*:\s*(\d{1,3}|[a-z_]\w*|\{=\s*([^{}\s][^{}]*?)\s*\})\s*(\+\s*swing)?\s*$/i.exec((body || '').trim());
  if (!m) return null;
  const swing = !!m[3];
  if (/^\d+$/.test(m[1])) {
    const num = parseInt(m[1], 10);
    return num <= 100 ? { label: String(num), body: oracleOddsBody(num, swing), swing } : null;
  }
  const bands = swing ? ORACLE_SWING_BANDS : ORACLE_BANDS;
  const band = bands.find(b => b.label.toLowerCase() === m[1].toLowerCase());
  if (band) return { label: band.label, body: band.body, swing };
  return { label: m[1], expr: m[2] != null ? m[2] : m[1], swing, dynamic: true, body: null };
}
function oracleOddsBody(pct, swing) {
  return swing ? oracleSwingBody(pct, 100 - pct) : `Yes ${pct} | No ${100 - pct}`;
}

// G2 (#1736): a state-read oracle's odds, NOW. `expr` is oracleParts' .expr (a variable name or the
// inside of a {= }). Returns { pct } (rounded to a whole percent, the oracle's own grain) or
// { error } with a message that teaches the fix (P4). An undefined bare name is most often a
// misspelt band, so that message lists the bands first. Pure: vars are explicit.
function oracleOdds(expr, vars) {
  const e = String(expr || '').trim(), vs = vars || {};
  if (/^[a-z_]\w*$/i.test(e) && !Object.prototype.hasOwnProperty.call(vs, e.toLowerCase())) {
    return { error: `An oracle takes an odds word (certain, likely, even, unlikely or impossible), a percentage, or a variable that holds one, and \u201c${e}\u201d is none of these. Try {oracle: likely}.` };
  }
  const v = evalMath(e, vs);
  if (typeof v !== 'number' || !isFinite(v)) {
    // #1776: a name with no value here is out of scope, not a bad number; say so as {= } does.
    if (mathErrorReason(e, vs) === 'bad ref') return { error: `The oracle's odds use ${mathReasonPhrase('bad ref', e)}.` };
    return { error: `The oracle's odds \u201c${e}\u201d do not read as a number. Odds are a percentage from 0 to 100.` };
  }
  if (v < 0 || v > 100) {
    return { error: `The oracle's odds \u201c${e}\u201d are ${formatMathResult(v)}, outside 0 to 100. Keep them in range, for example {= min(100, max(0, ${e}))}.` };
  }
  return { pct: Math.round(v) };
}

function openOracleDialog({ title = 'Yes/No oracle', submitLabel = 'Insert', body = 'Yes 1 | No 1', onResult }) {
  const build = body => makeGrammarRoll('origin: ' + body, 'origin');
  // UXP-111: two chip rows. The top row sets plain Yes/No odds; the "with complication" row
  // fills the six-way swing body (Yes, and | Yes | Yes, but | No, but | No | No, and) at the same
  // likelihood. Either fills the one editable odds field, so the field stays the power path.
  const chips = [
    ...ORACLE_CHIPS,
    ...ORACLE_SWING_CHIPS.map(c => ({ label: c.label + ' + swing', insert: c.insert })),
  ];
  openInsertDialog({
    icon: { fa: 'fa-solid fa-circle-question', fb: '🔮' },
    guideId: 'oracle',   // #466
    title, submitLabel,
    fields: [
      { key: 'body', label: 'Odds (Yes weight | No weight)', value: body, chips, tapFirst: true,
        placeholder: 'Yes 3 | No 1',
        hint: 'Pick a likelihood, or set the odds yourself. A "+ swing" chip adds the Yes-and / No-but twists (a six-way answer). The weight after each option tunes its chance, and can be a {= expression} over variables. Click the pill to ask again.',
        preview: v => {
          if (splitTopLevel(v, '|').length < 2) return `<span class="io-preview-bad">Two options, e.g. Yes 3 | No 1</span>`;
          const roll = build(v);
          return roll ? `<span class="gr-preview-result">${escHtml(roll.result)}</span>` : `<span class="io-preview-bad">Invalid</span>`;
        } },
    ],
    validate: v => splitTopLevel(v.body, '|').length >= 2 && !!build(v.body),
    onSubmit: v => {
      const roll = build(v.body);
      if (roll) {
        roll.anon = true;   // UXP-145: valence is a render-time content-sniff (isYesNoOracle), no stored flag
        // #1499: the second door records the band too, or the two doors make different pills. This
        // field is DERIVED, because the dialog's field is odds: a chip's body names its band exactly,
        // and a body the user then tuned by hand names none, which is the honest answer for it.
        const band = oracleBandOf(v.body);
        if (band) roll.oracle = band;
        onResult(roll);
      }
    },
  });
}
