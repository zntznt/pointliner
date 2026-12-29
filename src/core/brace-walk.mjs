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
export { walkBraceKinds };
