import assert from 'node:assert/strict';

export function registerRuleWeightsTests({ test, c, host, NC, between, fnBody }) {
  // ── A5: item-weight expressions ({a | b {= expr}}) — dynamic odds over vars ──
  test('parseAlt: trailing {= expr} is a weight; a bare {= expr} alt stays content', () => {
    assert.deepEqual(host(c.parseAlt('shield {= str}')), { template: 'shield', weightExpr: 'str' });
    assert.deepEqual(host(c.parseAlt('b 2')), { template: 'b', weight: 2 });           // literal weight unchanged
    assert.deepEqual(host(c.parseAlt('plain')), { template: 'plain', weight: 1 });     // default weight
    // a bare computed-value alt has no preceding template → it is NOT a weight
    assert.deepEqual(host(c.parseAlt('{= 2d6}')), { template: '{= 2d6}', weight: 1 });
  });

  test('pickWeightedAlt: a {= expr} weight resolves against vars at pick time', () => {
    const alts = [c.parseAlt('rare {= luck}'), c.parseAlt('common 1')];
    // luck = 9 → weights 9 vs 1; 0.5*10 = 5 lands in the first (rare)
    c.seedSequence([0.5]);
    try { assert.equal(c.pickWeightedAlt(alts, { luck: 9 }).template, 'rare'); }
    finally { c.resetRandom(); }
    // luck = 0 (via expression) → weight 0 disables it; only 'common' remains
    const alts2 = [c.parseAlt('rare {= luck}'), c.parseAlt('common 1')];
    c.seedSequence([0.0]);
    try { assert.equal(c.pickWeightedAlt(alts2, { luck: 0 }).template, 'common'); }
    finally { c.resetRandom(); }
  });

  test('pickWeightedAlt: an unresolved weight expr falls back to neutral 1 (alt not dropped)', () => {
    const alts = [c.parseAlt('a {= missing}'), c.parseAlt('b {= missing}')];
    c.seedSequence([0.25]); // both neutral weight 1 → 0.25*2=0.5 lands in the first
    try { assert.equal(c.pickWeightedAlt(alts, {}).template, 'a'); }
    finally { c.resetRandom(); }
  });

  test('#1354: a weight expression may not span a brace, so a computed value inside a branch survives', () => {
    // The bug: `[\s\S]+?` let the weight capture cross `}`. A conditional/repeat is promoted as
    // `origin: {BODY}`, so the body's OWN closing brace sits at the end of the string and the lazy
    // capture swallowed everything from the first ` {=` to it, truncating the template — which then
    // rendered as a well-formed pill showing a brace-unbalanced fragment, silently (P4).
    const one = s => c.parseRules('origin: ' + s).rules.origin;
    for (const body of [
      '{cost > budget: OVER by {= cost - budget} | under}',   // the persona sentence
      '{1 > 0: {= 1+1} | x}',
      '{1 > 0: x | {= 1+1}}',                                  // the ELSE arm too
      '{2x: {= 1+1}}',                                         // repeat, not just conditional
      '{1 > 0: {= sum(cost)} | x}',
    ]) {
      const alts = one(body);
      assert.equal(alts.length, 1, `${body}: one whole alternative`);
      assert.equal(alts[0].template, body, `${body}: template is the WHOLE body, not a truncated head`);
      assert.equal(alts[0].weightExpr, undefined, `${body}: the inner {= } is a value, not a weight`);
    }
    // The whitespace sensitivity that made it so odd to diagnose: these already worked and must stay working.
    assert.equal(one('{1 > 0:{= 1+1}|x}')[0].template, '{1 > 0:{= 1+1}|x}');
    assert.equal(one('{1 > 0: ({= 1+1}) | x}')[0].template, '{1 > 0: ({= 1+1}) | x}');
  });

  test('#1354: the A5 dynamic weight itself is untouched — this narrows the capture, it does not remove it', () => {
    // If this goes red the fix has over-reached and killed dynamic odds.
    assert.deepEqual(host(c.parseAlt('shield {= str}')), { template: 'shield', weightExpr: 'str' });
    assert.deepEqual(host(c.parseAlt('The {beast} {= hp}')), { template: 'The {beast}', weightExpr: 'hp' });
    const p = c.parseRules('origin: aa {= hp}|bb 2');   // NB a `0` weight is filtered out by parseRules
    assert.deepEqual(host(p.rules.origin[0]), { template: 'aa', weightExpr: 'hp' });
    assert.deepEqual(host(p.rules.origin[1]), { template: 'bb', weight: 2 });
  });

  test('#1354: parseAlt and templateAttempt keep the same [^{}] fence (two sites, one rule)', () => {
    // templateAttempt guards the SAME pattern ("trailing {= …} = parseAlt's weight form"). If one
    // site is narrowed and the other is not they disagree about what a weight is, so pin the pair.
    // Assert the WHOLE regex fragment at each site, not just `[^{}]`. A bare `[^{}]` is a string my
    // own explanatory comment also contains, so the first draft of this pin stayed green while the
    // code was reverted — a pin that cannot fail (#1133). Caught by mutation; both arms now bite.
    const body = between(NC, 'function parseAlt(', 'function parseRules(');
    assert.ok(body.includes('{=\\s*([^{}]+?)\\s*\\}'), 'parseAlt fences the weight expression with [^{}]');
    assert.ok(!body.includes('{=\\s*([\\s\\S]+?)'), 'the old brace-spanning capture is gone from parseAlt');
    const ta = fnBody(NC, 'templateAttempt');
    assert.ok(ta.includes('{=\\s*[^{}]*\\}'), 'templateAttempt mirrors the same [^{}] fence');
    assert.ok(!ta.includes('{=\\s*[\\s\\S]*\\}'), 'and does not keep the brace-spanning form');
  });

  test('parseRules: a rule-level {= expr} dynamic weight is KEPT, not silently dropped', () => {
    // Regression: the filter `a.weight >= 1` dropped dynamic-weight alts (which carry
    // weightExpr, not weight), so `p: peace | war {= w}` lost the war alt entirely.
    const p = c.parseRules('p: peace | war {= w}');
    assert.equal(p.rules.p.length, 2, 'both alternatives survive parse');
    assert.deepEqual(host(p.rules.p[1]), { template: 'war', weightExpr: 'w' });
    // and it actually weights at runtime, matching the inline {a|b {= w}} form
    c.seedSequence([0.5]); // war weight 50 vs peace 1 → mass lands in war
    try { assert.equal(c.runGrammar('p: peace | war {= w}', 'p', null, { w: 50 }), 'war'); }
    finally { c.resetRandom(); }
    // a static 0-weight alt is still dropped (unchanged behavior)
    assert.equal(c.parseRules('p: a | b 0').rules.p.length, 1);
  });

  test('resolveBrace: a {= expr} weight drives a live alternation through the engine', () => {
    // strong=10 vs weak default 1 → with 0.5 the mass lands in the heavy alt
    c.seedSequence([0.5]);
    try {
      const ctx = { rules: {}, vars: { strong: 10 }, depth: 0, stack: [] };
      assert.equal(c.resolveBrace('hit {= strong} | miss', ctx), 'hit');
    } finally { c.resetRandom(); }
  });
}
