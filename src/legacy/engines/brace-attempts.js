
// ─── brace attempts and helpers
// Classify a {body} the way promoteBraceBody will treat it on exitEdit. Pure —
// rules/vars are explicit arguments (live callers pass collectRules()/collectVars())
// and the branch order mirrors promoteBraceBody INCLUDING its fall-throughs: a
// dice-looking body that doesn't parse still gets the alternation/identifier checks.
//   'artifact' — promotes to a pill on exit
//   'invalid'  — reads as an attempted formula/roll/reference but will NOT promote;
//                styled as the gr-bad typo signal so the failure isn't silent (UXP-6)
//   'literal'  — plain prose braces, left alone (the deliberate escape hatch)

// The ONE quote-literal test the three lockstep functions share (#521/#522). A body is a
// quoted literal iff it opens and closes with the SAME matched quote (" or '). resolveBrace,
// classifyBraceBody and promoteBraceBody all check this FIRST so quotes win over every sniff.
function isQuotedLiteral(body) {
  const s = (body || '').trim();
  const q = s[0];
  return (q === '"' || q === "'") && s.length >= 2 && s[s.length - 1] === q;
}
// #1501: the generate keywords whose form commits on a COLON -- {shuffle: a | b}, {3x: template},
// {oracle: likely}. Written WITHOUT the colon and followed by a nested {…}, the body would classify
// as prose and promoteInlineShorthand's descent would promote only the INNER brace (`{3x {a|b}}`
// rendering `{3x a}`): half a pill that the first-pill nudge would announce as a success (P4-1).
//
// The gate is the nested BRACE, not the space. The obvious rule -- commit on a space, the way
// rule/seq/prop do -- cannot be used here: these are ordinary English words, and committing on a
// space would reclassify `{once upon a time}`, `{deck the halls}`, `{stopping by woods on a snowy
// evening}` and `{roll a d20 and add your bonus}` as errors. Measured, all eleven of them. A pipe
// gate is no better: `{once | twice}`, `{deck A | deck B}` and `{count me in | count me out}` are
// legitimate alternations that already promote correctly. Only a nested brace can be shredded, so
// only a nested brace is the trigger, and prose keeps every form it has today.
// keyword -> the form it actually takes. The cue names the real form, not a generic one: an oracle
// takes a band, a roll takes a query, a meter takes value/max, and telling someone to write
// `{oracle: a | b | c}` would send them one wrong step further. A test asserts every keyword here
// has an entry AND that each entry's own body classifies as a real artifact, so the copy can never
// teach a form the engine does not accept.
const GENERATE_FORM_HINT = {
  shuffle:  'shuffle: a | b | c',
  cycle:    'cycle: a | b | c',
  once:     'once: a | b | c',
  stopping: 'stopping: a | b | c',
  deck:     'shuffle: a | b | c',
  oracle:   'oracle: likely',
  roll:     'roll: #tag',
  markov:   'markov: a→b, b→c',
  query:    'query: is:todo',
  count:    'count: is:todo',
  meter:    'meter: hp/hpmax',
  date:     'date due: tomorrow',
};
const COLON_COMMIT_KEYWORDS = Object.keys(GENERATE_FORM_HINT);
// #1538: a FAMILY NAME is not a keyword, so it gets a teaching cue instead of a pill.
// `deck` is the name of the family the four modes belong to (SEQ_MODES: shuffle, cycle, once,
// stopping). The @ menu and the { menu label the family "Deck" and insert {shuffle: …}; the table
// above maps `deck` to the shuffle form for the same reason. It is not a keyword, so typed with a
// colon it would parse as nothing, the glitch #1213 exists to stop.
// So it TEACHES THE FIX rather than minting a synonym: Deck keeps naming all four
// modes (P1) and no new form ships (P5). So these words are kept OUT of EMPTY_STUB_KEYWORDS on
// purpose. That list is the shipped keyword set, and the #1215 guard rightly fails any entry the
// syntax reference does not document; documenting {deck: …} would publish a form that does not
// exist. Instead every door reads this one table: classifyBraceBody calls the body an attempt,
// braceAttemptReason says this sentence, promoteBraceBodyIn leaves it as text, and the empty-stub
// predicate consumes the empty one exactly like {shuffle: }. One sentence per word, bare or not.
// (Not a `// ──` section marker on purpose: this sits inside the brace-classifier section, and a
// marker would move every declaration below it, classifyBraceBody included, into a section of its own.)
const FAMILY_NAME_CUE = {
  deck: 'Deck is the family name, not a mode. Pick a mode: try {shuffle: a | b | c}, or cycle, once or stopping.',
};
// `deck:` and `deck: …`, never `deck := …` (a variable named deck) and never `rule deck: …` (a rule).
const FAMILY_NAME_RE = new RegExp('^(' + Object.keys(FAMILY_NAME_CUE).join('|') + ')\\s*:(?!=)', 'i');
// The family name a body uses as if it were a keyword, lowercased, or null. Pure.
function familyNameAttempt(body) {
  const m = FAMILY_NAME_RE.exec(String(body ?? '').trim());
  return m ? m[1].toLowerCase() : null;
}
const REPEAT_KEYWORD_RE = /^(?:\d+|\d+d\d+)x$/i;   // {3x: …} / {2d4x: …} — the repeat keyword is a count
function colonlessGenerateKeyword(body) {
  const m = /^\s*([A-Za-z]+|\d+x|\d+d\d+x)(\s+)([\s\S]*)$/.exec(String(body || ''));
  if (!m) return null;
  const w = m[1].toLowerCase();
  if (!COLON_COMMIT_KEYWORDS.includes(w) && !REPEAT_KEYWORD_RE.test(w)) return null;
  const rest = m[3];
  if (rest.startsWith(':')) return null;    // `{shuffle : a|b}` is the colon form, merely spaced
  return rest.includes('{') ? w : null;     // only a nested brace can be shredded
}
const colonlessGenerateAttempt = (body) => colonlessGenerateKeyword(body) !== null;
