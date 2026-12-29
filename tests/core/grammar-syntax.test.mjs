import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  splitTopLevel, braceDepthExceeds, matchBrace, codeFenceRanges, codeSpanRanges, inCodeSpan, parseAlt, parseRules, parseRulesLoose,
} from '../../src/core/grammar-syntax.mjs';

test('a separator counts only outside braces, however deep, and every character is kept', () => {
  assert.deepEqual(splitTopLevel('a|{b|{c|d}|e}|f', '|'), ['a', '{b|{c|d}|e}', 'f']);
  assert.deepEqual(splitTopLevel('{hp > 5: a | b}: c', ':'), ['{hp > 5: a | b}', ' c']);
  assert.deepEqual(splitTopLevel('', '|'), ['']);
  assert.deepEqual(splitTopLevel('||', '|'), ['', '', '']);
  assert.deepEqual(splitTopLevel('a}|b', '|'), ['a}', 'b'], 'a stray close does not hide what follows');
  assert.deepEqual(splitTopLevel('{a|b', '|'), ['{a|b'], 'an open brace holds the rest');
  for (const s of ['a|{b|{c|d}|e}|f', 'a}|b', '{a|b', '\\|{\\{|}|`{|}`'])
    assert.equal(splitTopLevel(s, '|').join('|'), s);
});

test('backslashes and backticks do not hide braces from the splitter or the matcher', () => {
  assert.deepEqual(splitTopLevel('a\\|b', '|'), ['a\\', 'b']);
  assert.deepEqual(splitTopLevel('\\{a|b\\}|c', '|'), ['\\{a|b\\}', 'c']);
  assert.equal(matchBrace('\\{a\\}', 1), 4);
  assert.equal(matchBrace('{`}`}', 0), 2);
});

test('matchBrace finds the partner of the brace asked about', () => {
  const s = 'x{a{b}{c{d}}}y}';
  assert.equal(matchBrace(s, 1), 12);
  assert.equal(matchBrace(s, 3), 5);
  assert.equal(matchBrace(s, 6), 11);
  assert.equal(matchBrace('{a{b}', 0), -1);
  assert.equal(matchBrace('', 0), -1);
});

test('the depth cap counts open braces, not all braces, and stray closes earn no credit', () => {
  assert.equal(braceDepthExceeds('{'.repeat(32)), false);
  assert.equal(braceDepthExceeds('{'.repeat(33)), true);
  assert.equal(braceDepthExceeds('{}'.repeat(100)), false);
  assert.equal(braceDepthExceeds('}}}}{{{', 2), true);
  assert.equal(braceDepthExceeds('{{}{}}', 2), false);
});

test('a code span includes both backticks, stays on its line, and needs something inside', () => {
  const s = 'a `{x}` b ``  `open\n` `z`', ranges = codeSpanRanges(s);
  assert.deepEqual(ranges.map(([from, to]) => s.slice(from, to + 1)), ['`{x}`', '`  `', '` `']);
  assert.deepEqual([1, 2, 6, 7].map(i => inCodeSpan(ranges, i)), [false, true, true, false]);
  assert.deepEqual(codeSpanRanges('`{x}`'), codeSpanRanges('`{x}`'), 'no position is remembered between calls');
  assert.deepEqual(codeSpanRanges('`open\nclosed`'), []);
  assert.equal(inCodeSpan([], 0), false);
});

test('a trailing number or {= …} is a weight only when something is left to weigh', () => {
  assert.deepEqual(parseAlt(' gold coin 3 '), { template: 'gold coin', weight: 3 });
  assert.deepEqual(parseAlt(' 2 '), { template: '2', weight: 1 });
  assert.deepEqual(parseAlt('2 3'), { template: '2', weight: 3 });
  assert.deepEqual(parseAlt('v2'), { template: 'v2', weight: 1 });
  assert.deepEqual(parseAlt('b {= str + 1 }'), { template: 'b', weightExpr: 'str + 1' });
  assert.deepEqual(parseAlt('{= str}'), { template: '{= str}', weight: 1 });
  assert.deepEqual(parseAlt(''), { template: '', weight: 1 });
  const body = '{a > b: over by {= a - b} | under}';
  assert.deepEqual(parseAlt(body), { template: body, weight: 1 }, 'a value inside a branch is not a weight');
});

test('names found on every object are ordinary rules, and none exists unless written', () => {
  const names = ['constructor', '__proto__', 'tostring', 'hasownproperty', '__proto__.constructor'];
  const def = names.map((name, i) => `${name}: v${i}`).join('\n');
  for (const { rules, order } of [parseRules(def), parseRulesLoose(def)]) {
    assert.equal(Object.getPrototypeOf(rules), null);
    assert.deepEqual(order, names);
    assert.deepEqual(Object.keys(rules), names);
    names.forEach((name, i) => assert.deepEqual(rules[name], [{ template: 'v' + i, weight: 1 }]));
  }
  for (const { rules } of [parseRules('a: b'), parseRulesLoose('a: b'), parseRulesLoose('')])
    for (const name of ['constructor', '__proto__', 'toString']) assert.equal(name in rules, false, name);
  assert.equal({}.template, undefined, 'and nothing leaked onto other objects');
});

test('rules keep first-seen order, take the last definition and drop only alternatives that cannot be picked', () => {
  const p = parseRules('// loot\n\n Loot : gold 2 | {a|b} | | none 0 | gem {= luck}\nroom.exit: north: up\nLOOT: silver');
  assert.deepEqual(p.order, ['loot', 'room.exit']);
  assert.deepEqual(p.rules.loot, [{ template: 'silver', weight: 1 }]);
  assert.deepEqual(p.rules['room.exit'], [{ template: 'north: up', weight: 1 }]);
  assert.deepEqual(parseRules('loot: gold 2 | {a|b} | | none 0 | gem {= luck}').rules.loot,
    [{ template: 'gold', weight: 2 }, { template: '{a|b}', weight: 1 }, { template: 'gem', weightExpr: 'luck' }]);
});

test('one bad line refuses a strict definition and costs a loose one only that line', () => {
  for (const bad of ['no colon', ': x', 'a:', 'a: |', 'a: b 0', '9a: x', 'a b: x', '.a: x', 'a..b: x', 'a.: x', '# note: x']) {
    assert.equal(parseRules(bad), null, bad);
    assert.equal(parseRules('ok: yes\n' + bad), null, bad);
    const loose = parseRulesLoose('ok: yes\n  ' + bad + '  \nlast: z');
    assert.deepEqual([loose.order, loose.dropped], [['ok', 'last'], bad.startsWith('#') ? [] : [bad]], bad);
  }
  for (const empty of ['', null, undefined, '\n// only a comment\n']) {
    assert.equal(parseRules(empty), null);
    const loose = parseRulesLoose(empty);
    assert.deepEqual([Object.keys(loose.rules), loose.order, loose.dropped], [[], [], []]);
  }
});

test('fenced examples stay literal without swallowing surrounding shorthand', () => {
  const s = 'a {1}\n  ```js\n{2}\n  ```\n{3}\n```\n{4}';
  const spans = codeSpanRanges(s);
  assert.deepEqual(['{1}', '{2}', '{3}', '{4}'].map(t => inCodeSpan(spans, s.indexOf(t))), [false, true, false, true]);
  assert.equal(codeFenceRanges(s).at(-1)[1], s.length);
  assert.deepEqual(codeFenceRanges('a ``` mid-line'), []);
});
