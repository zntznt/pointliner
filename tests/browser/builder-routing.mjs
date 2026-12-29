import assert from 'node:assert/strict';

export function registerBuilderRoutingTests({ test, skip, fresh, settle }) {
  async function open(t, text = 'Start ') {
    const pg = await fresh();
    t.after(() => pg.close());
    await pg.evaluate(text => {
      commitActiveEdit();
      const source = mkNode('[[var:v]]');
      source.vars = [{ key: 'v', name: 'link', expr: '7' }];
      const line = mkNode(text);
      root.children = [source, line];
      buildIndex(root); markDirty(); render();
      focusNodeAtOffset(line.id, text.length);
      launchBuilder();
    }, text);
    await settle(pg);
    return pg;
  }

  test('builder routing: clicking Table opens its form and keeps drafts across rows', { skip: skip() }, async t => {
    const pg = await open(t);
    const row = label => pg.locator('.builder-item').filter({ has: pg.locator('.cmd-label', { hasText: label }) }).first();
    await row(/^Table$/).click();
    const rows = pg.locator('.builder-form [data-bf="rows"]');
    assert.equal(await rows.count(), 1);
    await rows.fill('6');
    await row(/^Image$/).click();
    assert.equal(await pg.locator('.builder-form [data-bf="url"]').count(), 1);
    await row(/^Table$/).click();
    assert.equal(await rows.inputValue(), '6');
    await pg.locator('.builder-form-cancel').click();
    await settle(pg);
    assert.ok(await pg.evaluate(() => document.activeElement.matches('.builder-search')));
  });

  test('builder routing: a callable named link inserts a reference instead of opening the URL form', { skip: skip() }, async t => {
    const pg = await open(t);
    const name = pg.locator('.builder-item').filter({ has: pg.locator('.cmd-label', { hasText: /^link$/ }) });
    assert.equal(await name.count(), 1);
    await name.click();
    await pg.keyboard.press('Enter');
    await settle(pg);
    assert.equal(await pg.locator('.builder-form').count(), 0);
    assert.equal(await pg.evaluate(() => root.children[1].text), 'Start {link}');
  });

  test('builder routing: a scaffold after a pill and link replaces only the placeholder', { skip: skip() }, async t => {
    const pg = await open(t, 'Roll {2d6} then [[#other|target]] ');
    const key = await pg.evaluate(() => root.children[1].dice[0].key);
    await pg.fill('.builder-search', 'roll-up');
    await settle(pg);
    await pg.keyboard.press('Enter');
    await settle(pg);
    assert.equal(await pg.evaluate(() => getSelection().toString()), 'prop');
    await pg.keyboard.type('cost');
    await settle(pg);
    assert.equal(await pg.evaluate(() => root.children[1].text), `Roll [[dice:${key}]] then [[#other|target]] {= sum(cost)}`);
  });
}
