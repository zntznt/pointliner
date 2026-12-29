const BRACE_ATTEMPT = {
  classify: () => 'invalid',
  promote: () => null,
  resolve: (p, body) => `{${body}?}`,
};
const braceMarker = (p, body) => `{${body}?}`;   // a top-level-only form nested inside an expansion
// Anonymous grammar wrapping `origin: <src>`: the record most promotions ride (unfold, refold, prune,
// export and re-roll all come from the grammar machinery). undefined when the def will not build, so
// the walk steps aside exactly as the old chain fell through.
function anonGrammarToken(node, src) {
  const roll = makeGrammarRoll(`origin: ${src}`, 'origin');
  if (!roll) return undefined;
  roll.anon = true;   // UXP-33: the synthetic `origin` stays out of the document namespace
  (node.grammar ||= []).push(roll);
  return `[[grammar:${roll.key}]]`;
}
function displayVarToken(node, name) {
  const rec = { key: varKey(), name, expr: '' };
  (node.vars ||= []).push(rec);
  return `[[var:${rec.key}]]`;
}
const ownKey = (o, k) => !!o && Object.prototype.hasOwnProperty.call(o, k);
// A reference reads when a rule or a variable of that name exists. Dotted names check the dotted
// sub-rule or variable first, then the base (the A6 indirection).
function braceRefResolves(base, field, env) {
  const b = base.toLowerCase(), dotted = field == null ? null : `${b}.${field.toLowerCase()}`;
  return !!((dotted && (env.rules[dotted] || ownKey(env.vars, dotted))) || env.rules[b] || ownKey(env.vars, b));
}
// What a keyword-committed body that did not parse says about itself. One function for every keyword
// kind, in the order the old reason chain kept, so each keyword names its own form (#1505's rule).
function keywordReason(body, vars) {
  // A {rule …}: the keyword committed, so the tail is what went wrong. Name the shape rather than the
  // parser, and separate the two ways it fails. #1591: `[\s:]` so {rule: a | b} gets the first of them.
  if (/^rule[\s:]/i.test(body)) {
    const rm = /^rule\s+([^:]+?)\s*:(.*)$/i.exec(body);
    if (!rm || !rm[1].trim()) return 'A rule needs a name before the colon: try {rule tavern: The Rusty Flagon}.';
    const name = rm[1].trim();
    if (/\s/.test(name)) return 'A rule name has to be one word: try {rule ' + name.replace(/\s+/g, '') + ': option | option}.';
    if (!rm[2].trim()) return 'A rule named "' + name + '" needs something after the colon: try {rule ' + name + ': option | option}.';
    return 'This rule could not be read. A name, a colon, then the options: try {rule ' + name + ': option | option}.';
  }
  // A {seq …}. The separators are the whole difficulty here, so lead with them, and where the fix is
  // mechanical (commas) hand back the corrected line. States are separated by SPACES; `|` marks where
  // done begins. #1591: `[\s:]` so {seq: a | b} is asked for its name.
  if (/^seq[\s:]/i.test(body)) {
    const sm = /^seq\s+([^:]*?)\s*:(.*)$/i.exec(body);
    if (!sm || !sm[1].trim()) return 'A sequence needs a name before the colon: try {seq Flow: TODO | DONE}.';
    const name = sm[1].trim(), tail = (sm[2] || '').trim();
    if (/\s/.test(name)) return 'A sequence name has to be one word: try {seq ' + name.replace(/\s+/g, '') + ': ' + (tail || 'TODO | DONE') + '}.';
    if (!tail) return 'A sequence named "' + name + '" needs its states: try {seq ' + name + ': TODO | DONE}.';
    if (tail.indexOf(',') >= 0) {
      const fixed = tail.replace(/,/g, ' ').replace(/\s+/g, ' ').trim();
      return 'States are separated by spaces, not commas: try {seq ' + name + ': ' + fixed + '}.';
    }
    if (tail.indexOf('|') < 0) return 'A sequence needs a | to mark where done begins: try {seq ' + name + ': ' + tail.replace(/\s+(\S+)$/, ' | $1') + '}.';
    return 'This sequence could not be read. States are separated by spaces and a | marks where done begins: try {seq ' + name + ': TODO | DONE}.';
  }
  // query/count/roll committed to their keyword but the tail is empty or unparseable.
  // #1814: with the count and folder a roll may carry ({roll 0: x}), the same prefix verbAttempt claims.
  const VERB = /^(query|count|roll)(?:\s+\d+)?(?:\s+folder)?\s*:/i;
  if (VERB.test(body)) {
    const verb = VERB.exec(body)[1].toLowerCase();
    const had = body.replace(VERB, '').trim() ? 'This ' + verb + ' could not be read. ' : '';
    if (verb === 'count') return had + 'A count needs a search after the colon: try {count: is:todo} or {count: #tag}.';
    if (verb === 'roll')  return had + 'A roll needs something to roll on: try {roll: #tag} to pick a random point with that tag.';
    return had + 'A query needs a search after the colon: try {query: is:todo}.';
  }
  // {prop …} with no key: value. #1591: and {prop: …}, the colon with no key.
  if (/^prop[\s:]/i.test(body)) {
    const key = /^prop\s+([^:]+?)\s*:/i.exec(body)?.[1]?.trim();
    if (key && /^(?:due|start)$/i.test(key)) return 'A date needs a date value: try {date ' + key.toLowerCase() + ': tomorrow}.';
    return 'A property needs a key and a value: try {prop hp: 12}.';
  }
  if (/^date\s*:/i.test(body)) return 'A date needs a key and a date value: try {date due: tomorrow}.';
  if (/^date\s+(?:due|start)\s*:/i.test(body)) {
    const key = /^date\s+(due|start)\s*:/i.exec(body)[1].toLowerCase();
    return 'A date needs a valid date value: try {date ' + key + ': tomorrow}.';
  }
  // {oracle: <bad band>}: the odds words are a closed set, so list them.
  if (/^oracle\s*:/i.test(body)) {
    const p = oracleParts(body);   // G2: a state-read oracle names why its odds will not read
    return (p?.dynamic && oracleOdds(p.expr, vars).error) || 'An oracle takes an odds word: certain, likely, even, unlikely or impossible. Try {oracle: likely}.';
  }
  if (/^meter\s*:/i.test(body)) return 'A meter reads a value over its max: try {meter: hp/hpmax} or {meter: 8/12}.';
  // {shuffle|cycle|once|stopping: <bad list>}. #1591: each mode in its own words (#1505's rule).
  const dsh = deckSearchHint(body);
  if (dsh) return dsh;
  const deckMode = /^(shuffle|cycle|once|stopping)(?:\s+\d{1,2})?\s*:/i.exec(body);
  if (deckMode) return EMPTY_STUB_FORM[deckMode[1].toLowerCase()];
  if (/^markov\s*:/i.test(body)) return 'A markov chain links states with arrows: try {markov: a→b, b→c}.';
  return undefined;
}
const keywordKindReason = (p, body, env) => keywordReason(body, env.vars);
// An attempted glue template ({{The} {Rusty|Gilded} {Flagon|Crown}}): the shape is right, so the fault
// is one of its parts. Name the first part that does not resolve, since "this template is invalid"
// would leave the user rereading three groups looking for the bad one.
function templateReason(p, body, env) {
  const ta = templateAttempt(body);
  const bad = ta && ta.bodies.find(b => classifyBraceBody(b, env.rules, env.vars) !== 'artifact');
  if (bad == null) return undefined;
  const one = bad.trim();
  const named = /^[a-z_][\w]*$/i.test(one)
    ? ' Type {rule ' + one.toLowerCase() + ': option | option} to make it one, or take the braces off it to keep it as plain words.'
    : ' Give it options like {a | b}, or take the braces off it to keep it as plain words.';
  return 'Every part of a template has to be a picker or a defined rule. "{' + one + '}" is neither.' + named;
}
// A generator keyword typed with no argument ({oracle}, {roll}, {shuffle}, {deck}) reads as a bare
// undefined name; point at the form it actually needs. Only reached when no rule/var owns the name.
const BARE_KEYWORD_REASON = {
  oracle:  'An oracle needs an odds word: try {oracle: likely} (or certain, even, unlikely, impossible).',
  roll:    'A roll needs something to roll on: try {roll: #tag} to pick a random point with that tag.',
  shuffle: 'A shuffle needs a list to deal from: try {shuffle: a | b | c}.',
  deck:    FAMILY_NAME_CUE.deck,   // #1538: one sentence for the word, bare or with a colon
  clock:   'A clock is not a brace pill. Type a bracket clock like [o 0/6], then click it to advance.',
};
// The long dotted reference a body names, when the longest dotted prefix is a real variable, or null.
function dottedVarReads(body, vars) { const dvp = dottedVarParts(body); return dvp && resolveDottedVar(dvp.segs, vars) != null ? dvp : null; }
const diceish = (body) => diceShaped(body) || DICE_ATTEMPT.test(body.replace(/\s/g, ''));   // {2d6}, {a+1d6}, or a faceless {2d}
