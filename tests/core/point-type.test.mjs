import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyPointText } from '../../src/core/point-type.mjs';

test('falsy text and block prefixes need no initialized grammar', () => {
  for (const value of [undefined, null, false, 0, NaN, '']) {
    assert.equal(classifyPointText(value), null);
  }
  for (let level = 1; level <= 6; level++) {
    assert.equal(classifyPointText('#'.repeat(level) + ' title'), 'h' + level);
  }
  assert.equal(classifyPointText('> quote'), 'quote');
  assert.equal(classifyPointText('```js\ncode'), 'code');
});

test('rules stop at the first match and receive the right portion of text', () => {
  const text = 'first\nsecond';
  const order = [['divider', 'first'], ['task', text], ['status', text], ['ordered', 'first']];
  for (const [i, expected] of ['divider', 'todo', 'todo', 'ol', null].entries()) {
    const calls = [];
    const rule = name => value => {
      calls.push([name, value]);
      return calls.length > i;
    };
    assert.equal(classifyPointText(text, {
      isDivider: rule('divider'), isTask: rule('task'),
      hasStatus: rule('status'), isOrdered: rule('ordered'),
    }), expected);
    assert.deepEqual(calls, order.slice(0, i + 1));
  }
});

test('only the supplied status rule recognizes a custom keyword', () => {
  const never = () => false;
  const rules = { isDivider: never, isTask: never, hasStatus: never, isOrdered: never };
  for (const text of ['#REVIEW item', '####### title', '#title', '>quote', ' # title', 'body\n# title']) {
    assert.equal(classifyPointText(text, rules), null);
  }
  const custom = { ...rules, hasStatus: value => value === '#REVIEW item' };
  assert.equal(classifyPointText('#REVIEW item', custom), 'todo');
  assert.equal(classifyPointText('#REVIEW item', rules), null);
});
