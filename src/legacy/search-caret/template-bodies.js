
// #916: a GLUE TEMPLATE body — nested balanced {…} groups optionally glued to bare literal
// chunks — promotes as ONE anonymous grammar pill whose single alternative IS the template:
// {Ael|Bor}{ric|wyn} rolls one glued name, {Grey|Salt|Storm}haven one place name, {adj} {beast}
// one two-word phrase, and the pill re-rolls as a unit. This is the engine's EXISTING rule-level
// template expansion surfaced at the top level (a rule alternative like `a {color} {animal}`
// already expands this way) — no new syntax, just a promotion branch for it. The sniff is
// deliberately strict so prose braces stay prose (the escape hatch):
//   · at least one balanced nested {…} group; any unclosed brace or a newline → null;
//   · every whitespace-separated chunk carries a brace group ({see {color} sample} has bare
//     word chunks → prose, stays literal and its inner braces promote individually as before);
//   · every nested body itself classifies 'artifact' (resolvable NOW, the same rule as the
//     bare-name / {ref.mod} branches — prose mentioning an unknown {word} never becomes a
//     {word?} marker pill);
//   · the body must not end in a whitespace-separated {= …} group (parseAlt reads that as a
//     dynamic WEIGHT, which would silently truncate the template).
// Returns { bodies } (the nested brace bodies) or null. Pure — rules/vars are explicit.
// templateAttempt(body) — the STRUCTURAL half of templateParts, split out so the "is this shaped
// like a glue template?" question can be asked without also asking "do its parts resolve?".
// That distinction is the whole point: a body that is template-SHAPED but whose parts don't all
// resolve is an ATTEMPT (say why), while a body carrying bare-word chunks is prose (stay silent
// and let the inner braces promote on their own). Returns { bodies } or null. Pure — no rules/vars.
function templateAttempt(body) {
  body = (body || '').trim();
  if (!body || body.indexOf('{') < 0 || body.indexOf('\n') >= 0) return null;
  if (/\S\s+\{=\s*[^{}]*\}\s*$/.test(body)) return null;    // trailing {= …} = parseAlt's weight form (#1354: same [^{}] fence, kept in lockstep)
  const bodies = [];
  let i = 0;
  while (i < body.length) {
    const ch = body[i];
    if (ch === '}') return null;                            // stray close at top level
    if (ch === '{') {
      const j = matchBrace(body, i);
      if (j < 0) return null;                               // unclosed group
      bodies.push(body.slice(i + 1, j));
      i = j + 1; continue;
    }
    i++;
  }
  if (!bodies.length) return null;
  for (const chunk of body.split(/\s+/)) if (chunk && chunk.indexOf('{') < 0) return null;  // a bare-word chunk = prose
  return { bodies };
}
function firstInvalidTemplateBody(t, rules, vars) {
  return withBraceWalk('classify', () => t.bodies.find(b => classifyBraceBody(b, rules, vars) !== 'artifact'));
}
// test hook: only tests/test.mjs calls it.
function templateParts(body, rules, vars) {
  const t = templateAttempt(body);
  return t && firstInvalidTemplateBody(t, rules, vars) == null ? t : null;
}
