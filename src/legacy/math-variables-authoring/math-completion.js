
// ─── math body completion (the { picker, stage 2 — inside a {= …} body) ────────
// The vocabulary the { picker offers once a body commits to math: FN1/FN2/FN3 +
// the variadics + the child roll-ups + MATH_CONSTS + this doc's variables. Pure —
// reads the real tables via closure and the passed `vars` (collectVars output), so
// a new math fn is completable automatically (a drift test pins that). Prefix-match,
// consistent with the other pickers; EMPTY prefix → [] so `{= ` never floods with
// ~70 rows (math mode opens only once you type the first letter — decision A). Each
// item inserts at the caret: a function as `name()` with the caret landing INSIDE the
// parens (caretBack 1), a constant/variable as its bare name. See
// guidance/brace-completion-proposal.md.
const MATH_DATE_FNS = new Set(['year','month','day','weekday','quarter','daysuntil','eom','age',
  'weeknum','asdate','daysbetween','addmonths','workdaysbetween','date','moonphase']);
function mathFnGroup(name) {
  if (/^[a-z]+2[a-z]+$/i.test(name)) return 'fn-conv';   // c2f, km2mi, kmh2mph … (log2/atan2 don't match: no letters after the 2)
  if (MATH_DATE_FNS.has(name)) return 'fn-date';
  return 'fn-core';
}
// The identifier fragment ending at `caret` within a math body — the token being
// typed. null when the caret isn't on a bare identifier (after a number, an operator,
// a bracket, or empty), so a number or operator never opens the menu. Pure.
// One scan-left tokenizer for every body-completion fragment: walk back over `scanRe`
// chars, validate the run against the target grammar's own ref pattern. Shared by
// mathFragmentAt / meterTokenAt so a fix reaches both (#736). Pure.
function tokenLeftOfCaret(text, caret, scanRe, validRe) {
  let i = caret;
  while (i > 0 && scanRe.test(text[i - 1])) i--;
  const token = text.slice(i, caret);
  return validRe.test(token) ? { token, start: i } : null;
}
function mathFragmentAt(body, caret) {
  // Dots consume so a dotted variable fragment (orc.hp) completes as ONE token; the
  // validator still requires an identifier start, so `3.5` never opens a menu.
  const t = tokenLeftOfCaret(body, caret, /[\w.]/, /^[A-Za-z_][\w.]*$/);
  return t ? { prefix: t.token, start: t.start } : null;   // callers read `prefix`
}
// One-line glosses for every math completion (shown in Guided under the signature hint), so a
// completion explains itself the way the top-level { forms do. Terse; the signature `hint` already
// shows the shape. A name missing here just shows no description (the conversions are self-evident
// but included for consistency). The ? help mark links to the entry mathGuideFor picks by group.
const MATH_FN_DESC = {
  // core
  sqrt:'square root', abs:'absolute value', floor:'round down to a whole number', ceil:'round up to a whole number',
  round:'round to the nearest whole number', trunc:'drop the fractional part', sign:'-1, 0 or 1 by sign',
  cbrt:'cube root', exp:'e to the power x', ln:'natural log (base e)', log:'log base 10', log2:'log base 2', log10:'log base 10',
  sin:'sine (radians)', cos:'cosine (radians)', tan:'tangent (radians)', asin:'inverse sine (arcsin)',
  acos:'inverse cosine (arccos)', atan:'inverse tangent (arctan)', atan2:'angle of the point (a, b)',
  deg:'radians to degrees', rad:'degrees to radians', pow:'a raised to the power b', hypot:'length of the hypotenuse',
  gcd:'greatest common divisor', lcm:'least common multiple', roundto:'round to the nearest step',
  clamp:'keep a value within a low and high', pctof:'a as a percent of b', pctchange:'percent change from a to b',
  wilsonlow:'low bound of a wins/games rate (95%)', wilsonhigh:'high bound of a wins/games rate (95%)',
  min:'the smallest of the values', max:'the largest of the values', and:'1 if all are true, else 0',
  or:'1 if any is true, else 0', not:'flip a true/false (1/0)',
  face:'one die of a captured roll: face(c, 1) is the first',
  // aggregates over children
  sum:"add up a property across this point's children", avg:"average a property across children",
  count:"how many children have the property", here:'1 when THIS point matches a search, else 0', words:'count words in a scope (subtree, self, children); words(scope, notes) counts notes too',
  // dates
  year:'the year of a date', month:'the month of a date (1 to 12)', day:'the day of the month', weekday:'the day of the week',
  quarter:'the quarter of the year (1 to 4)', daysuntil:'days from today until a date', daysbetween:'days between two dates',
  age:'whole years from a date to today', eom:'the last day of that month', weeknum:'the ISO week number',
  addmonths:'shift a date by N months', workdaysbetween:'weekdays (Mon to Fri) between two dates',
  date:'build a date from year, month, day', moonphase:'moon phase 0 to 1 for a date', asdate:'show a number as a date',
  // conversions (self-evident, kept for consistency)
  c2f:'celsius to fahrenheit', f2c:'fahrenheit to celsius', km2mi:'kilometers to miles', mi2km:'miles to kilometers',
  m2ft:'meters to feet', ft2m:'feet to meters', cm2in:'centimeters to inches', in2cm:'inches to centimeters',
  kg2lb:'kilograms to pounds', lb2kg:'pounds to kilograms', kmh2mph:'km/h to mph', mph2kmh:'mph to km/h',
  l2gal:'liters to gallons', gal2l:'gallons to liters',
  // constants
  pi:'the constant pi (3.14159...)', e:"Euler's number (2.71828...)", tau:'the constant tau (2 pi)',
  today:"today's date", inf:'infinity', infinity:'infinity',
};
// Which concept-guide entry a math completion's ? opens, by group. Dates go to the dates-in-math
// entry; everything else to the math functions reference; aggregates to the roll-ups entry.
function mathGuideFor(group) {
  if (group === 'fn-date') return 'math-dates';
  if (group === 'agg') return 'rollups';
  if (group === 'const') return 'math';
  return 'math-fns';   // fn-core, fn-conv
}
function mathCompletions(prefix, vars) {
  const lo = (prefix || '').toLowerCase();
  if (!lo) return [];                                    // no empty-prefix flood (decision A)
  const out = [], seen = new Set();
  const match = (n) => n.toLowerCase().startsWith(lo);
  const pushFn = (name, group, hint, guide = mathGuideFor(group)) => {
    if (seen.has(name) || !match(name)) return; seen.add(name);
    out.push({ name, group, insert: name + '()', caretBack: 1, hint, desc: MATH_FN_DESC[name], guide });
  };
  for (const n of Object.keys(FN1)) pushFn(n, mathFnGroup(n), n + '(x)');
  for (const n of Object.keys(FN2)) pushFn(n, mathFnGroup(n), n + '(a, b)');
  for (const n of Object.keys(FN3)) pushFn(n, mathFnGroup(n), n + '(a, b, c)');
  for (const n of ['min','max','and','or']) pushFn(n, 'fn-core', n + '(…)');   // variadics (parser-level, not in the FN tables)
  for (const n of ['sum','avg','count']) pushFn(n, 'agg', n + '(prop)');       // child roll-ups (expandAggExpr)
  pushFn('words', 'agg', 'words(subtree)');
  pushFn('face', 'fn-core', 'face(roll, n)', 'roll-faces');                   // G5: one die of a captured roll (expandAggExpr)
  for (const n of [...Object.keys(MATH_CONSTS), 'today']) {                    // today is dynamic, added by hand
    if (seen.has(n) || (vars && n in vars) || !match(n)) continue; seen.add(n);   // #1695: a declared variable shadows it, so offer the variable
    out.push({ name: n, group: 'const', insert: n, caretBack: 0, hint: 'constant', desc: MATH_FN_DESC[n], guide: 'math' });
  }
  for (const n of Object.keys(vars || {})) {                                   // a document variable (no fixed desc/guide — it's the user's own)
    if (seen.has(n) || !match(n)) continue; seen.add(n);
    // formatVarValue is the ONE var display path (CLAUDE.md), so a variable shows the same
    // precision here as it does as a name candidate in renderBraceMenu (P1).
    out.push({ name: n, group: 'var', insert: n, caretBack: 0, hint: '= ' + formatVarValue(vars[n]), desc: 'a variable you defined', guide: 'variables' });
  }
  const rank = { 'fn-core': 0, 'agg': 1, 'fn-conv': 2, 'fn-date': 3, 'const': 4, 'var': 5 };
  return out.sort((a, b) => (rank[a.group] ?? 9) - (rank[b.group] ?? 9));       // stable → groups cluster for the menu headers
}

// ─── body completion — Phase 2 (search operators, oracle bands, meter props) ───
// The same stage-2 idea as math, for the other form bodies. All pure + Node-testable;
// the vocab sources are passed in (tags/vars/states/propKeys) so the DOM layer gathers
// them. Each inserts mid-body at the caret via braceApply's 'body' path. See
// guidance/brace-completion-proposal.md.

// The search-operator vocabulary lives with parseSearchQuery (single-sourced there —
// SEARCH_IS_VALUES builds the parser's own is: regex, so parser and completion cannot
// drift; the other three arrays are pinned two-directionally against the parser's arms).

// The whitespace-delimited token ending at the caret in a query string (a search term
// legitimately holds `:` `#` `-` `"`, so only a space breaks it). null when empty (right
// after a space / at the start) → no menu, so `{query: ` never floods. Pure.
function searchTokenAt(query, caret) {
  let i = caret;
  while (i > 0 && !/\s/.test(query[i - 1])) i--;
  const token = query.slice(i, caret);
  return token ? { token, start: i } : null;
}
// One-line glosses for the is: structural filters (shown in Guided). The other operator families
// (due:/has:/state:/var:/priority:) complete a value the user already knows, so their group hint is
// description enough; the is: set is the vocabulary worth explaining.
const SEARCH_IS_DESC = {
  done:'finished points', todo:'open to-dos', note:'points that have a note', pill:'points holding any pill',
  random:'re-rollable pills (dice, generators)', failing:'a check that fails', passing:'a check that passes',
  scheduled:'has a start or due date', unscheduled:'has no date', overdue:'past its deadline, not done',
  held:'blocked or waiting in its sequence', leaf:'has no children', parent:'has children',
  collapsed:'collapsed, its children hidden', expanded:'expanded, its children shown', broken:'a link whose target is gone',
  empty:'no text', orphan:'nothing links to it', 'duplicate-title':'title collides with another point',
  'recently-edited':'changed in the last 48 hours',
};
// Complete a single search token against the doc's vocabulary. ctx = {tags, vars, states}
// (plain arrays, gathered by the caller). A field prefix (is:/due:/…) completes its value
// set; a bare word suggests the field prefixes + matching tags; `#foo` completes tags. A
// leading `-` (NOT) is preserved. Pure.
function searchCompletions(token, ctx) {
  ctx = ctx || {};
  const tags = ctx.tags || [], vars = ctx.vars || [], states = ctx.states || [], propKeys = ctx.propKeys || [];
  const neg = token && token[0] === '-';
  const core = neg ? token.slice(1) : token;
  const pre = neg ? '-' : '';
  const out = [];
  // every search completion links to the search-and-filter guide entry; `desc` is optional per item
  const push = (group, body, hint, desc) => out.push({ name: pre + body, group, insert: pre + body, caretBack: 0, hint, desc, guide: 'search-ops' });
  const starts = (s, p) => s.toLowerCase().startsWith(p.toLowerCase());
  if (core[0] === '#') {                                                    // #tag
    const tp = core.slice(1);
    // The half-typed prefix is itself already indexed (node.text was written before the
    // trigger ran), so a count-1 exact match is that self-occurrence, not a real tag —
    // the same rule the dedicated # tag picker ships (#736).
    for (const t of tags) if (starts(t.name, tp) && !(t.count === 1 && t.name === tp)) push('op-tag', '#' + t.name, 'tag');
    return out;
  }
  let m;
  if ((m = /^is:(.*)$/i.exec(core)))       { for (const v of SEARCH_IS_VALUES)      if (starts(v, m[1])) push('op-is', 'is:' + v, 'state / structure', SEARCH_IS_DESC[v]); return out; }
  if ((m = /^(due|start):(.*)$/i.exec(core))) { const f = m[1].toLowerCase(); for (const v of SEARCH_DATE_VALUES) if (starts(v, m[2])) push('op-date', f + ':' + v, 'date'); return out; }
  if ((m = /^priority:(.*)$/i.exec(core))) { for (const v of SEARCH_PRIORITY_VALUES) if (starts(v, m[1])) push('op-prio', 'priority:' + v, 'priority'); return out; }
  if ((m = /^state:(.*)$/i.exec(core)))    { for (const s of states) if (starts(s, m[1])) push('op-state', 'state:' + s.toLowerCase(), 'sequence state'); return out; }
  if ((m = /^var:(.*)$/i.exec(core)))      { for (const v of vars) if (starts(v, m[1])) push('op-var', 'var:' + v.toLowerCase(), 'declares a variable'); return out; }
  // has: offers only keys the query parser can read back: its arm is /^has:([\w][\w-]*)$/
  // and terms split on whitespace, so a spaced key (`max hp`, legal per PROP_KEY_RE) would
  // complete to a token that parses as `has:max` + literal `hp` — a silently wrong search
  // suggested by the app itself (P4). Quoting is no escape: has:"…" hits the generic
  // key:"value" arm as a property literally named `has`. Unparseable keys are excluded.
  if ((m = /^has:(.*)$/i.exec(core)))      { for (const k of propKeys) if (starts(k, m[1]) && /^[\w][\w-]*$/.test(k)) push('op-prop', 'has:' + k, 'has a property'); return out; }
  // bare word → the field prefixes + matching tags (no match → [] → no menu, so plain text terms don't flood)
  for (const f of SEARCH_FIELDS) if (starts(f, core)) push('op-field', f, 'filter');
  for (const t of tags) if (starts(t.name, core) && !(t.count === 1 && t.name === core)) push('op-tag', '#' + t.name, 'tag');
  return out;
}

// {oracle: <band>} — complete the closed likelihood set. Empty prefix → all five (small,
// not a flood). Pure (reads ORACLE_BANDS via closure).
const ORACLE_BAND_DESC = { certain:'almost always yes', likely:'yes more often than no', even:'a 50/50 coin flip', unlikely:'no more often than yes', impossible:'almost always no' };
function oracleCompletions(prefix) {
  const lo = (prefix || '').toLowerCase();
  return ORACLE_BANDS.filter(b => b.label.toLowerCase().startsWith(lo))
    .map(b => ({ name: b.label.toLowerCase(), group: 'oracle', insert: b.label.toLowerCase(), caretBack: 0, hint: b.body, desc: ORACLE_BAND_DESC[b.label.toLowerCase()], guide: 'oracle' }));
}

// {meter: prop/prop} — the identifier token at the caret, and completion over the point's
// OWN property keys (node-local, no doc index). Empty prefix → [] (the token scanner already
// guards that). Pure.
function meterTokenAt(body, caret) {
  // parseMeter's own ref grammar ([A-Za-z][\w-]* — hyphenated property keys are legal).
  return tokenLeftOfCaret(body, caret, /[\w-]/, /^[A-Za-z][\w-]*$/);
}
function meterCompletions(prefix, propKeys) {
  const lo = (prefix || '').toLowerCase();
  if (!lo) return [];
  return (propKeys || []).filter(k => k.toLowerCase().startsWith(lo))
    .map(k => ({ name: k, group: 'op-prop', insert: k, caretBack: 0, hint: 'property', desc: 'a property on this point', guide: 'meter' }));
}
