// The first kind that claims `body` for `walk`, and what it answered, or null when none does. Pure as
// far as the walk method is (promotion writes the node it is handed).
function walkBraceKinds(kinds, attempt, walk, body, env, node, say) {
  for (const kind of kinds) {
    const fn = kind[walk] || (kind.attempt && attempt[walk]);
    if (!fn) continue;
    const p = kind.sniff(body, env);
    if (!p) continue;
    const answer = walk === 'promote' ? fn(p, node, body, env, say) : fn(p, body, env);
    if (answer !== undefined) return { kind, p, answer };
  }
  return null;
}

// Only a top-level feedback walk rewinds. Nested template parts share successive
// draws, and classification inside real promotion/generation keeps its draw order.
function inSeededBraceWalk(getRng) {
  let active = false;
  return function (walk, claim) {
    const _sessionRng = getRng();
    if (!_sessionRng || active) return claim();
    active = true;
    try { return walk === 'classify' ? _sessionRng.preview(claim) : claim(); }
    finally { active = false; }
  };
}
export { walkBraceKinds, inSeededBraceWalk };
