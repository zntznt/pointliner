// #1831: THE dice term, the one grammar both engines read: MATH_DICE_RE is built from it, so a term
// means the same in {3d6>4} and {= 3d6>4}. NdM / NdF + optional ! (exploding) + optional rK (reroll
// <=K once) + optional kh/kl/dl/dh N + optional success comparison (>=,<=,>,<,= N). 8 groups.
const DICE_TERM_SRC = '(\\d*)d([0-9]+|[Ff])(!)?(?:r(\\d+))?(?:(kh|kl|dl|dh)(\\d+))?(?:(>=|<=|>|<|=)(\\d+))?';

// Parse "XdY" dice notation with +/- modifiers and multiple terms, e.g.
// "4d6-2+5d12" or "d20+5". Returns an array of terms, or null if malformed.
// vars is an optional {name: value} map (from collectVars) so dice expressions
// can reference document variables, e.g. "2d6+str_mod" where str_mod = 3.
function parseDice(input, vars = {}) {
  const expr = (input || '').replace(/\s+/g, '');
  if (!expr) return null;
  // a dice term  |  flat number  |  variable
  const re = new RegExp('([+-]?)(?:' + DICE_TERM_SRC + '|(\\d+)|([a-z_][a-z0-9_]*))', 'gi');
  const terms = [];
  let m, consumed = 0;
  while ((m = re.exec(expr)) !== null) {
    if (m.index !== consumed) return null;
    if (terms.length && !m[1]) return null;               // #1831: terms join by + or -, so 4d6d1 is no 4d6 + 1d1
    consumed = re.lastIndex;
    const sign = m[1] === '-' ? -1 : 1;
    if (m[3] !== undefined) {                              // dice term
      const count = m[2] === '' ? 1 : parseInt(m[2], 10);
      const fate = /^[Ff]$/.test(m[3]);
      const sides = fate ? 'F' : parseInt(m[3], 10);
      if (!fate && (sides < 1 || sides > 100000)) return null;
      if (count < 1 || count > 999) return null;
      if (fate && m[4]) return null;                       // exploding Fate makes no sense
      if (sides === 1 && m[4]) return null;                // #1697: a d1 always rolls its max, so it would explode to the cap
      const exploding = !!m[4];
      // reroll-once (rK): reroll any die whose value ≤ K a single time, then keep the
      // new value. v1 excludes Fate (no numeric face), exploding (odd combo), and
      // success pools (below); keep/drop IS allowed — the canonical 4d6r1kh3.
      let reroll;
      if (m[5] !== undefined) {
        if (fate || exploding) return null;
        reroll = parseInt(m[5], 10);
        if (reroll < 1 || reroll >= sides) return null;    // threshold must leave something to keep
      }
      let keepMode = m[6] || undefined;
      let keepCount = m[7] !== undefined ? parseInt(m[7], 10) : undefined;
      if (keepMode === 'dl') { keepMode = 'kh'; keepCount = count - keepCount; }
      else if (keepMode === 'dh') { keepMode = 'kl'; keepCount = count - keepCount; }
      if (keepCount !== undefined && (keepCount < 1 || keepCount > count)) return null;
      // success-counting pool: a comparison suffix (>=, <=, >, <, =) turns the term
      // into "count the dice that satisfy the comparison" instead of summing pips.
      let success;
      if (m[8] !== undefined) {
        if (fate) return null;       // success counting on Fate dice: not in v1
        if (keepMode) return null;   // keep/drop + success is ambiguous: disallow in v1
        if (reroll !== undefined) return null;   // reroll + success pool: not in v1
        success = { op: m[8], target: parseInt(m[9], 10) };
      }
      terms.push({ sign, kind: 'dice', count, sides, exploding, reroll, keepMode, keepCount, success });
    } else if (m[10] !== undefined) {                      // flat number
      terms.push({ sign, kind: 'mod', value: parseInt(m[10], 10) });
    } else {                                               // variable identifier
      const val = vars[m[11].toLowerCase()];
      if (!Number.isFinite(val)) return null;   // unknown var, or non-numeric (incl. inherited Object keys like `constructor`)
      terms.push({ sign, kind: 'mod', value: Math.round(val) });
    }
  }
  if (consumed !== expr.length) return null;
  if (!terms.some(t => t.kind === 'dice')) return null;
  // A success pool stands alone — no mixing with modifiers or a second term in v1.
  if (terms.some(t => t.success) && terms.length !== 1) return null;
  return terms;
}
export { DICE_TERM_SRC, parseDice };
