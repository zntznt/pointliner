// Split `str` on top-level `sep`, ignoring separators nested inside {...}.
function splitTopLevel(str, sep) {
  const out = []; let depth = 0, cur = '';
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (ch === '{') { depth++; cur += ch; }
    else if (ch === '}') { depth = Math.max(0, depth - 1); cur += ch; }
    else if (ch === sep && depth === 0) { out.push(cur); cur = ''; }
    else cur += ch;
  }
  out.push(cur);
  return out;
}

// The brace walks that call matchBrace from every `{` (mdInline's nested pass, promoteInlineShorthand)
// cost O(length x nesting depth), so a hostile `{{{…}}}` five thousand deep took over 20 s to render.
// Real pills nest a handful deep (4 is the deepest in the guide); past 32 the walks are skipped.
// A literal default, not a const: mdInline sits far above this line and may run before it does.
function braceDepthExceeds(s, max = 32) {
  let d = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '{') { if (++d > max) return true; }
    else if (s[i] === '}' && d) d--;
  }
  return false;
}

// Index of the `}` matching the `{` at `open`; -1 if unmatched.
function matchBrace(str, open) {
  let depth = 0;
  for (let i = open; i < str.length; i++) {
    if (str[i] === '{') depth++;
    else if (str[i] === '}') { depth--; if (depth === 0) return i; }
  }
  return -1;
}

// Inline backtick code spans are the escape hatch: `{2d6}` should stay LITERAL, not promote to a pill.
// mdInline already stashes `code` at render time, but promotion mutates node.text on exitEdit BEFORE any
// render, so the promoter must skip braces inside a code span itself or the backticks end up wrapping a
// pill. codeSpanRanges finds each span's [start, end] (inclusive of the backticks), matching mdInline's
// same-line `code` regex (/`([^`\n]+)`/g), so promotion and render agree on what "inside code" means.
// Pure. inCodeSpan(ranges, i) tests whether offset i falls inside any span.
function codeSpanRanges(text) {
  const ranges = [];
  const re = /`([^`\n]+)`/g;
  let m;
  while ((m = re.exec(text)) !== null) ranges.push([m.index, m.index + m[0].length - 1]);
  return ranges;
}
function inCodeSpan(ranges, i) {
  for (const [s, e] of ranges) if (i >= s && i <= e) return true;
  return false;
}

// One alternative "template 2" → {template, weight}; trailing integer = weight.
// Parse one alternation alt → { template, weight } or { template, weightExpr }.
// The trailing weight is a bare integer (`b 2`) OR a `{= expr}` brace (`b {= str}`
// — A5 dynamic odds: resolved at pick time against the doc vars, reusing the math
// form, no new sigil). A weight is taken only when a non-empty template precedes
// it, so a bare computed-value alt (`{= 2d6}`) stays content, not a zero-template
// weight. Same trailing-token convention as the numeric weight it extends.
function parseAlt(a) {
  // The weight EXPRESSION may not span a brace (#1354). A conditional or repeat is promoted as
  // `origin: {BODY}`, so the body's OWN closing `}` sits at the end of the string and a
  // brace-spanning capture would swallow everything from the first ` {=` to it:
  //   {cost > budget: OVER by {= cost - budget} | under}
  //     → template "{cost > budget: OVER by",  weightExpr "cost - budget} | under"
  // A weight is a math expression and evalMath is number-only by contract, so a legitimate weight
  // never contains a brace — [^{}] is the whole fence, and it is what lets ` {=` inside a branch
  // mean "a computed value here" instead of "a weight for this alternative".
  // templateAttempt carries the MIRROR of this pattern as a guard; the two move together.
  const em = a.match(/^([\s\S]*?\S)\s+\{=\s*([^{}]+?)\s*\}\s*$/);
  if (em) return { template: em[1].trim(), weightExpr: em[2].trim() };
  // The template must be NON-EMPTY, exactly as the `{= }` weight pattern above requires with its
  // `\S` (#1378). Without it a lone integer alternative ` 2 ` parses as "empty template, weight 2",
  // so `{damage := 1 | 2 | 3}` would roll empty. A weight needs something to weigh; an alternative
  // that is only a number is an ITEM.
  const wm = a.match(/^([\s\S]*?\S)\s+(\d+)\s*$/);
  return { template: (wm ? wm[1] : a).trim(), weight: wm ? parseInt(wm[2], 10) : 1 };
}

// Parse a multi-line definition into {rules:{name:[{template,weight}]}, order:[]}.
// "name: a | b 2 | c" per line; "//" lines are comments. null if malformed.
function parseRules(def) {
  const rules = Object.create(null); const order = [];  // null-proto: rules named `constructor`/`__proto__` must be real keys, not prototype hits
  for (const raw of (def || '').split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('//')) continue;
    const ci = line.indexOf(':');
    if (ci < 0) return null;
    const name = line.slice(0, ci).trim().toLowerCase();
    // Dotted names register a sub-rule field (A6 hierarchical items): `sword.damage: 1d8`
    // keys a rule `sword.damage`, read via {weapon.damage}. A stray/empty segment
    // (`.x`, `a..b`) is rejected, like a bare bad name.
    if (!/^[a-z_][\w]*(\.[a-z_][\w]*)*$/.test(name)) return null;
    const rhs = line.slice(ci + 1).trim();
    if (!rhs) return null;
    // Keep an alt with a non-empty template and either a static weight ≥ 1 OR a
    // dynamic {= expr} weight (which has no numeric `weight`, only `weightExpr`), so the
    // rule-level `a | b {= w}` and the inline `{a|b {= w}}` forms agree (P5).
    const alts = splitTopLevel(rhs, '|').map(parseAlt).filter(a => a.template !== '' && (a.weightExpr != null || a.weight >= 1));
    if (!alts.length) return null;
    if (!(name in rules)) order.push(name);
    rules[name] = alts;
  }
  return order.length ? { rules, order } : null;
}

// #582: the TOLERANT twin of parseRules, for DATA PACKS ONLY. The strict parseRules
// returns null on the first bad line — the right contract for a `[[grammar:]]` pill
// (an invalid body stays literal text, the documented escape hatch), but total silent
// data loss for a hand-authored pack (one fat-fingered colon, or a `#` section header,
// zeroes every rule). This keeps the good rules and reports what it dropped, so a big
// pack survives a typo. Per-line semantics are IDENTICAL to strict parsing because each
// line is fed through parseRules itself (no logic fork): a line parses here iff it would
// parse there. `#` comment lines are skipped, matching the existing `//` support and the
// tag-sigil convention used everywhere else. Pure; returns { rules, order, dropped:[…] }
// where dropped is the list of offending source lines (for a P4 count in the manager).
function parseRulesLoose(def) {
  const rules = Object.create(null); const order = []; const dropped = [];
  for (const raw of (def || '').split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('//') || line.startsWith('#')) continue;   // blank / comment
    const one = parseRules(line);                                           // reuse the strict per-line parser
    if (!one) { dropped.push(line); continue; }                             // bad line: drop it, keep the rest
    for (const name of one.order) { if (!(name in rules)) order.push(name); rules[name] = one.rules[name]; }
  }
  return { rules, order, dropped };
}
export { splitTopLevel, braceDepthExceeds, matchBrace, codeSpanRanges, inCodeSpan, parseAlt, parseRules, parseRulesLoose };
