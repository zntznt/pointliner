// Input is the normalized search word. Return an index, never reorder the sectioned pool.
function rankBuilderCommands(vis, q, trigger) {
  if (!q) return 0;
  // A command's whole NAME beats a prefix of someone else's id: typing the full word `Variable`
  // must select the command named Variable (id `var`), not `Variables panel` (id `variables`).
  // Typing a thing's whole name is the strongest signal a person can send. (#1472)
  //
  // Exact id still wins outright, which is what keeps `/todo` selecting the To-do command ahead of
  // a document's own `#TODO` state row (measured: that pair is the only exact-label collision left
  // in the pool, and exact-id is the right answer for it).
  //
  // `keys` deliberately stay BELOW an id prefix, exactly where they were. They are hidden synonyms,
  // not names, and promoting an exact key over an id prefix reorders five unrelated queries that
  // nobody reported (`state`, `stat`, `item`, `unit`, `like` — measured across 1818 queries). One
  // inversion is the bug; the rest is a separate judgement call and is left alone.
  // #1878: `owns` is the one everyday word a command answers ahead of any id. At a table "roll"
  // means dice, but the {roll:} form's id is the word itself. Not in the { menu, where it is that form.
  const rank = c => {
    const id = (c.id || '').toLowerCase();
    const label = (c.label || '').toLowerCase();
    if (c.owns === q && trigger !== '{') return -1;
    if (id === q) return 0;
    if (label === q) return 1;
    if (id.startsWith(q)) return 2;
    if ((c.keys || []).some(k => String(k).toLowerCase().startsWith(q))) return 3;
    if (label.startsWith(q)) return 4;
    return 5;
  };
  let best = 0, bestRank = 6;
  (vis || []).forEach((c, i) => { const r = rank(c); if (r < bestRank) { bestRank = r; best = i; } });
  return best;
}
export { rankBuilderCommands };
