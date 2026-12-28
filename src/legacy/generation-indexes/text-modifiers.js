
// ─── text modifiers (A1) ─────────────────────────────────────────────────────
// A `.mod` suffix on a rule/variable reference shapes its output: {beast.a} →
// "an ogre", {noun.s} → "foxes", {name.cap} → "Name", chainable {beast.a.cap} →
// "A dragon". A closed set of canonical tokens, one per function, NO aliases (grown
// via explicit sign-off only — .poss/.ing landed through #545). Detection is
// syntactic (modParts, like condParts); the base resolves through the existing
// rule/var machinery and applyMods folds the modifiers left-to-right. The only new
// lexical element is the `.mod` suffix — a recorded P5 decision (ux-discipline §2).

// Common-irregulars dictionaries for the word-shaping heuristics. Curated and CLOSED:
// the point is the words prose actually trips on (child→childs read as a typo), not a
// lexicon — anything absent falls through to the regular rules, the same documented-
// heuristic honesty as before. Lookup is lowercased; irregularLookup restores a leading
// capital ("Child" → "Children") so .cap-shaped bases survive the substitution.
const IRREGULAR_PLURALS = Object.assign(Object.create(null), {
  man: 'men', woman: 'women', child: 'children', person: 'people',
  foot: 'feet', tooth: 'teeth', goose: 'geese', mouse: 'mice', ox: 'oxen',
  die: 'dice', sheep: 'sheep', deer: 'deer', fish: 'fish',
});
const IRREGULAR_PAST = Object.assign(Object.create(null), {
  be: 'was', go: 'went', do: 'did', have: 'had', say: 'said', make: 'made',
  take: 'took', come: 'came', see: 'saw', know: 'knew', get: 'got', give: 'gave',
  find: 'found', think: 'thought', tell: 'told', become: 'became', leave: 'left',
  feel: 'felt', keep: 'kept', begin: 'began', bring: 'brought', buy: 'bought',
  catch: 'caught', choose: 'chose', cut: 'cut', deal: 'dealt', draw: 'drew',
  drink: 'drank', eat: 'ate', fall: 'fell', fight: 'fought', fly: 'flew',
  forget: 'forgot', hear: 'heard', hit: 'hit', hold: 'held', lead: 'led',
  lose: 'lost', meet: 'met', pay: 'paid', put: 'put', ride: 'rode', ring: 'rang',
  rise: 'rose', run: 'ran', sell: 'sold', send: 'sent', set: 'set', shake: 'shook',
  shoot: 'shot', sing: 'sang', sit: 'sat', sleep: 'slept', speak: 'spoke',
  stand: 'stood', steal: 'stole', strike: 'struck', swear: 'swore', swim: 'swam',
  swing: 'swung', teach: 'taught', throw: 'threw', wake: 'woke', wear: 'wore',
  win: 'won', write: 'wrote',
});
function irregularLookup(table, w) {
  const hit = table[String(w).toLowerCase()];
  if (hit === undefined) return null;
  return /^[A-Z]/.test(w) ? hit.charAt(0).toUpperCase() + hit.slice(1) : hit;
}

// English pluralizer: common irregulars first, then the regular heuristic. Order matters below: sibilant → +es;
// f/fe → ves; consonant+y → ies; else +s.
// #771: f/fe → ves is the EXCEPTION, not the rule — most -f/-fe nouns take plain -s
// (roof→roofs, chief→chiefs, belief→beliefs, safe→safes, chef→chefs, cafe→cafes). Restrict
// the -ves form to the known set (base forms; -ife words drop "fe", -f words drop "f"); every
// other f/fe word falls through to -s. Dual-plural words (dwarf, scarf, hoof, wharf) keep the
// -ves form, apt for this app's usage (dwarves/elves).
const F_TO_VES = new Set(['leaf','loaf','wolf','half','calf','knife','life','wife','shelf',
  'thief','self','elf','wharf','scarf','hoof','dwarf','sheaf']);
function pluralize(w) {
  const irr = irregularLookup(IRREGULAR_PLURALS, w);
  if (irr !== null) return irr;
  if (/(s|x|z|ch|sh)$/i.test(w)) return w + 'es';
  if (/(?:[^f]f|fe)$/i.test(w) && F_TO_VES.has(w.toLowerCase())) return w.replace(/fe?$/i, 'ves');
  if (/[^aeiou]y$/i.test(w)) return w.slice(0, -1) + 'ies';
  return w + 's';
}

// English past tense: common irregulars first (same pass), then the regular heuristic:
// consonant+y → …ied; trailing e → +d; else +ed.
function pastTense(w) {
  const irr = irregularLookup(IRREGULAR_PAST, w);
  if (irr !== null) return irr;
  if (/[^aeiou]y$/i.test(w)) return w.slice(0, -1) + 'ied';   // try → tried
  if (/e$/i.test(w)) return w + 'd';                          // love → loved
  // #770: the same naive CVC doubling presentParticiple uses (run → running), so the two
  // heuristics agree: stop → stopped, plan → planned (not stoped/planed). Same caveat — a
  // polysyllabic unstressed verb doubles wrongly (visit → visitted); w/x/y are excluded.
  if (/[^aeiou][aeiou][^aeiouwxy]$/i.test(w)) return w + w[w.length - 1] + 'ed'; // stop → stopped
  return w + 'ed';                                            // walk → walked, play → played
}

// Possessive (AP style; documented heuristic like pluralize): a word ending in s takes a
// bare apostrophe (foxes → foxes'), anything else takes 's (ogre → ogre's).
function possessive(w) {
  return /s$/i.test(w) ? w + "'" : w + "'s";
}

// Regular present participle (documented heuristic, same honesty as pastTense: irregular
// and stress-dependent verbs are out of scope — the CVC doubling rule is the naive one,
// so a polysyllabic verb with an unstressed last syllable doubles wrongly: visit →
// visitting, open → openning). Order matters: ie → ying; single trailing e dropped
// (ee kept: see → seeing); consonant-vowel-consonant doubles (run → running, not w/x/y).
function presentParticiple(w) {
  if (/ie$/i.test(w)) return w.slice(0, -2) + 'ying';                       // die → dying
  if (/[^e]e$/i.test(w)) return w.slice(0, -1) + 'ing';                     // love → loving
  if (/[^aeiou][aeiou][^aeiouwxy]$/i.test(w)) return w + w[w.length - 1] + 'ing'; // run → running
  return w + 'ing';                                                          // walk → walking
}

// English ordinal of an integer-valued string; non-integer input returned unchanged.
function ordinal(s) {
  const t = String(s).trim();
  const n = parseInt(t, 10);
  if (!Number.isFinite(n) || String(n) !== t) return s;
  const h = Math.abs(n) % 100, d = Math.abs(n) % 10;
  const suf = (h >= 11 && h <= 13) ? 'th' : d === 1 ? 'st' : d === 2 ? 'nd' : d === 3 ? 'rd' : 'th';
  return n + suf;
}

// #772: a/an by PRONUNCIATION, not the leading vowel LETTER. Silent-h words sound vowel-
// initial (an hour / honest / heir); many vowel-letter words have a consonant y/w onset (a
// unicorn / university / one). Explicit sets (checked on the first word, case-insensitively)
// override the naive letter test for the common cases; coverage is partial by nature, but it
// never introduces a NEW error — an unlisted word falls back to the original letter test.
const ARTICLE_AN = new Set(['hour','hours','hourly','honest','honestly','honesty','honor','honors',
  'honorable','honorary','honour','honours','honourable','heir','heirs','heiress','heirloom','homage']);
const ARTICLE_A = new Set(['one','once','ewe','ewes','euro','euros','europe','european','euphemism',
  'euphoria','eulogy','eucalyptus','unicorn','unicorns','uniform','uniforms','union','unions','unique',
  'unit','units','unite','unity','universal','universe','university','universities','use','used','useful',
  'useless','user','users','usual','usually','usurp','utensil','utility','utopia','ukulele','ubiquitous',
  'uranium','ufo']);
function indefiniteArticle(word) {
  // #1847: a number takes the article of how it is read aloud. Only "eight..." (8, 80-89, 800-899),
  // "eleven" and "eighteen" open on a vowel; the leading thousands group is the part said first.
  const num = String(word).trim().match(/^\d[\d,]*/)?.[0].replace(/,/g, '');
  if (num) { const lead = num.slice(0, num.length % 3 || 3); return lead[0] === '8' || lead === '11' || lead === '18' ? 'an' : 'a'; }
  const first = String(word).trim().toLowerCase().match(/^[a-z]+/)?.[0] || '';
  if (ARTICLE_AN.has(first)) return 'an';
  if (ARTICLE_A.has(first)) return 'a';
  return /^[aeiou]/i.test(String(word).trim()) ? 'an' : 'a';
}
// One canonical string→string fn per modifier (null-proto so `m in MODIFIERS` is safe).
const MODIFIERS = Object.assign(Object.create(null), {
  cap:   s => s.charAt(0).toUpperCase() + s.slice(1),
  title: s => s.split(/(\s+)/).map(w => w ? w.charAt(0).toUpperCase() + w.slice(1) : w).join(''),
  upper: s => s.toUpperCase(),
  lower: s => s.toLowerCase(),
  a:     s => indefiniteArticle(s) + ' ' + s,
  s:     s => pluralize(s),
  ed:    s => pastTense(s),
  ord:   s => ordinal(s),
  poss:  s => possessive(s),
  ing:   s => presentParticiple(s),
});

// Detect a modified reference: a bare base identifier + ≥1 modifier suffix, EVERY
// suffix a known MODIFIERS key. Syntactic only (does not check the base is defined,
// like condParts). {file.txt} → null (txt ∉ MODIFIERS); {cap} (no dot) → null.
function modParts(body) {
  const segs = (body || '').trim().split('.');
  if (segs.length < 2) return null;
  // base: a bare identifier (a rule/var reference) OR a literal integer — {3.ord} → "3rd".
  // The literal-integer base is the only base that resolves to ITSELF (no rule/var lookup);
  // resolveBrace/classifyBraceBody/promoteBraceBody branch on /^\d+$/ to apply the mods
  // directly to the digits. `2d6` matches neither arm, so {2d6.cap} stays null (a dice body).
  if (!/^(\d+|[a-z_]\w*)$/i.test(segs[0])) return null;
  const mods = segs.slice(1);
  if (!mods.every(m => m in MODIFIERS)) return null;
  return { base: segs[0], mods };
}

// Fold the modifier functions over a string, left-to-right.
function applyMods(s, mods) {
  return mods.reduce((acc, m) => (m in MODIFIERS ? MODIFIERS[m](acc) : acc), s);
}

// {{a|b}.cap} — a modifier chain on an INLINE generator, not a named rule/var. Where modParts shapes
// a named base ({beast.cap}), this shapes the result of ANY balanced {…} base: a pick, a roll, a
// nested template ({{roll: #npc}.cap}, {{fire|ice}.a}). Parses only when a leading brace group is
// followed by .mod suffixes that are ALL known modifiers, so a plain {a.b} field ref and a glue
// template {{x}{y}} (no trailing .mod) are left untouched. Returns { inner (with its braces), mods }
// or null. Pure.
function bracedModParts(body) {
  body = (body || '').trim();
  if (body[0] !== '{') return null;
  const end = matchBrace(body, 0);
  if (end < 1 || body[end + 1] !== '.') return null;         // no closing brace, or no .mod suffix
  const mods = body.slice(end + 2).split('.');
  if (!mods.length || !mods.every(m => m in MODIFIERS)) return null;
  return { inner: body.slice(0, end + 1), mods };            // inner keeps its braces, ready for expandTemplate
}

// {{a}d{b}} / {2d{sides}} / {{n}d6} — a die whose COUNT and/or FACES come from a {…} (a variable or a
// calculation). Recognized by skeleton: replace each {…} with a digit and test the result against the
// dice grammar, so a real parametrized die matches but a glue name ({first}{last}) or prose ({c} bolt)
// does not. Requires at least one brace (a plain 2d6 stays on the normal dice path). Pure — resolution
// (expand the braces, then roll) happens in resolveBrace.
function bracedDiceParts(body) {
  body = (body || '').trim();
  if (body.indexOf('{') < 0) return null;
  const skeleton = body.replace(/\{[^{}]*\}/g, '2').replace(/\s/g, '');
  return (diceShaped(skeleton) && parseDice(skeleton)) ? body : null;
}
