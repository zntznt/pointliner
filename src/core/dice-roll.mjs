// Roll a parsed term list into {total, parts} — parts keep individual roll chains.
function rollDiceTerms(terms, draw) {
  function rnd(sides) { return 1 + Math.floor(draw() * sides); }
  let total = 0;
  const parts = terms.map(t => {
    if (t.kind === 'mod') { total += t.sign * t.value; return { sign: t.sign, kind: 'mod', value: t.value }; }
    const { count, sides, exploding, reroll, keepMode, keepCount } = t;
    // Build roll chains: each element is an array (length>1 when exploding).
    // rerolledFrom[i] holds a die's original value when reroll (rK) replaced it.
    const rolls = [];
    const rerolledFrom = [];
    for (let i = 0; i < count; i++) {
      if (sides === 'F') {
        rolls.push([Math.floor(draw() * 3) - 1]); rerolledFrom.push(null);  // Fate: −1 / 0 / +1
      } else if (exploding) {
        const chain = [rnd(sides)];
        while (chain[chain.length - 1] === sides && chain.length < 100) chain.push(rnd(sides));
        rolls.push(chain); rerolledFrom.push(null);
      } else {
        let v = rnd(sides);
        // reroll-once: a die at or below the threshold is rerolled a single time
        if (reroll !== undefined && v <= reroll) { rerolledFrom.push(v); v = rnd(sides); }
        else rerolledFrom.push(null);
        rolls.push([v]);
      }
    }
    const dieVals = rolls.map(c => c.reduce((a, b) => a + b, 0));
    // success-counting pool: count the dice that satisfy the comparison; the
    // result is the NUMBER of successes, not the pip sum (e.g. 6d6<=4 over
    // 1,2,3,4,5,6 → 4 successes). Disallowed with keep/drop, so all dice count.
    if (t.success) {
      const { op, target } = t.success;
      const ok = (v) => op === '>=' ? v >= target : op === '<=' ? v <= target
        : op === '>' ? v > target : op === '<' ? v < target : v === target;
      // In a pool each rolled face is its own die — including faces produced by
      // exploding — so test every face in every chain independently and count all
      // hits (e.g. 6d6!>=5 where one die rolls 6→5 yields TWO successes). hits is
      // nested parallel to rolls so the display can mark each face.
      const hits = rolls.map(chain => chain.map(ok));
      const successes = hits.reduce((n, ch) => n + ch.filter(hit => hit).length, 0);
      total += t.sign * successes;
      return { sign: t.sign, kind: 'dice', count, sides, exploding, success: t.success, rolls, hits, successes };
    }
    // Determine which dice are kept
    let kept;
    if (keepMode) {
      const indexed = dieVals.map((v, i) => ({ v, i }))
        .sort((a, b) => keepMode === 'kh' ? b.v - a.v : a.v - b.v);
      const keptSet = new Set(indexed.slice(0, keepCount).map(x => x.i));
      kept = dieVals.map((_, i) => keptSet.has(i));
    } else {
      kept = dieVals.map(() => true);
    }
    const sum = dieVals.reduce((acc, v, i) => kept[i] ? acc + v : acc, 0);
    total += t.sign * sum;
    return { sign: t.sign, kind: 'dice', count, sides, exploding, reroll, keepMode, keepCount, rolls, rerolledFrom, kept, sum };
  });
  return { total, parts };
}

export { rollDiceTerms };
