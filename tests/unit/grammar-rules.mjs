import assert from 'node:assert/strict';

export function registerGrammarRulesTests({ test, c, host }) {
  // ── hierarchical / property items (A6): dotted sub-rules + {base.field} ────────
  test('parseRules — accepts dotted sub-rule names; rejects stray dots', () => {
    const p = c.parseRules('weapon: sword | axe\nsword.damage: 1d8\nsword.name: a longsword');
    assert.ok(p.rules['sword.damage'], 'sword.damage registered as a rule key');
    assert.ok(p.rules['sword.name']);
    assert.equal(p.rules['weapon'].length, 2, 'parent rule keeps its alternatives');
    assert.ok(c.parseRules('a.b.c: x'), 'multi-segment dotted name is a valid key');
    assert.equal(c.parseRules('.x: y'), null);   // leading dot
    assert.equal(c.parseRules('a..b: y'), null); // empty segment
    assert.equal(c.parseRules('a.: y'), null);   // trailing dot
  });

  test('#582 parseRulesLoose — a # comment line does not zero the pack', () => {
    const r = c.parseRulesLoose('# Weapons\nsword: blade | rapier\naxe: hatchet | greataxe');
    assert.deepEqual(host(Object.keys(r.rules).sort()), ['axe', 'sword']);
    assert.deepEqual(host(r.dropped), []);   // the comment is skipped, not dropped
  });

  test('#582 parseRulesLoose — one bad line drops only itself, keeps the rest (no total loss)', () => {
    const r = c.parseRulesLoose('sword: blade\njust prose no colon\naxe: hatchet');
    assert.deepEqual(host(Object.keys(r.rules).sort()), ['axe', 'sword']);
    assert.deepEqual(host(r.dropped), ['just prose no colon']);   // the offender is reported (P4)
  });

  test('#582 parseRulesLoose — // comments and blank lines still tolerated; empty def yields empty', () => {
    const r = c.parseRulesLoose('// header\n\nsword: blade\n\n// mid\naxe: hatchet');
    assert.deepEqual(host(Object.keys(r.rules).sort()), ['axe', 'sword']);
    assert.deepEqual(host(r.dropped), []);
    const e = c.parseRulesLoose('');
    assert.deepEqual(host(Object.keys(e.rules)), []);
    assert.deepEqual(host(e.dropped), []);
  });

  test('#582 parseRulesLoose — per-line semantics match strict parseRules (a line parses iff strict would)', () => {
    // a valid weighted-alt rule survives; a name-only line (no rhs) is dropped, matching strict
    const r = c.parseRulesLoose('loot: gold 2 | gem\nbroken:\nweapon: sword | axe');
    assert.deepEqual(host(Object.keys(r.rules).sort()), ['loot', 'weapon']);
    assert.deepEqual(host(r.dropped), ['broken:']);   // empty rhs → strict rejects → loose drops it
  });

  test('#582 regression — strict parseRules still nulls on a bad line (the grammar-pill escape hatch)', () => {
    assert.equal(c.parseRules('# Weapons\nsword: blade'), null);
    assert.equal(c.parseRules('just prose no colon\nsword: blade'), null);
    // the loose parser must NOT have changed the strict one's contract
    assert.ok(c.parseRules('sword: blade | axe'), 'a fully-valid def still parses strictly');
  });
}
