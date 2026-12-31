import { walkBraceKinds, inSeededBraceWalk } from '../../core/brace-walk.mjs';

const withBraceWalk = inSeededBraceWalk(() => _sessionRng);
function braceClaim(walk, body, env, node, say) {
  return withBraceWalk(walk, () => walkBraceKinds(BRACE_KINDS, BRACE_ATTEMPT, walk, body, env, node, say));
}
// The id of the kind a body classifies as, or null for prose. Pure; the census reads it.
// test hook: the BRACE_KINDS census in tests/test.mjs is its only caller.
function braceKindOf(body, rules, vars) {
  return braceClaim('classify', String(body ?? '').trim(), { rules, vars })?.kind.id ?? null;
}
function classifyBraceBody(body, rules, vars) {
  body = (body || '').trim();
  if (!body) return 'literal';
  return braceClaim('classify', body, { rules, vars })?.answer ?? 'literal';
}
