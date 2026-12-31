import { walkBraceKinds } from '../../core/brace-walk.mjs';

// Only a top-level feedback walk rewinds. Nested template parts share successive
// draws, and classification inside real promotion/generation keeps its draw order.
let inSeededBraceWalk = false;
function withBraceWalk(walk, claim) {
  if (!_sessionRng || inSeededBraceWalk) return claim();
  inSeededBraceWalk = true;
  try { return walk === 'classify' ? _sessionRng.preview(claim) : claim(); }
  finally { inSeededBraceWalk = false; }
}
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
