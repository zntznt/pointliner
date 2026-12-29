import assert from 'node:assert/strict';

export function registerEditBoundaryTests({ test, skip, fresh }) {
  async function point(t, text, type = 'ul') {
    const pg = await fresh();
    t.after(() => pg.close());
    await pg.evaluate(({ text, type }) => {
      commitActiveEdit();
      const node = Object.assign(mkNode(text), { type });
      root.children = [node];
      buildIndex(root); markDirty(); render();
      undoStack.length = redoStack.length = 0;
    }, { text, type });
    return pg;
  }

  test('edit boundary: a secondary press cannot tick a task', { skip: skip() }, async t => {
    const pg = await point(t, '- [ ] Read');
    const box = pg.locator('#outline .md-task-check').first();
    await box.dispatchEvent('mousedown', { button: 2 });
    assert.equal(await pg.evaluate(() => root.children[0].text), '- [ ] Read');
    await box.dispatchEvent('mousedown', { button: 0 });
    assert.match(await pg.evaluate(() => root.children[0].text), /\[x\]/i);
  });

  test('edit boundary: base redo restores the folded pill and its original roll', { skip: skip() }, async t => {
    const original = '| Roll | Value |\n| --- | --- |\n| Test | 1 |';
    const pg = await point(t, original, 'base');
    const result = await pg.evaluate(() => {
      const node = root.children[0], el = document.querySelector('#outline .node-content');
      enterEdit(el, node);
      el.textContent = node.text.replace('1', '{2d6}');
      exitEdit(el, node);
      const read = () => {
        const n = root.children[0];
        return { text: n.text, dice: JSON.stringify(n.dice || []) };
      };
      const edited = read();
      undo(); const before = read();
      redo(); return { edited, before, after: read() };
    });
    assert.match(result.edited.text, /\[\[dice:/);
    assert.equal(JSON.parse(result.edited.dice).length, 1);
    assert.equal(result.before.text, original);
    assert.deepEqual(result.after, result.edited);
  });

  test('edit boundary: a secondary press on a base pill preserves its result', { skip: skip() }, async t => {
    const pg = await point(t, '| Roll | Value |\n| --- | --- |\n| Test | 1 |', 'base');
    await pg.evaluate(() => {
      const n = root.children[0], el = document.querySelector('#outline .node-content');
      enterEdit(el, n);
      el.textContent = n.text.replace('1', '{2d6}');
      exitEdit(el, n);
      n.dice[0].total = 99; markDirty(); render();
    });
    const pill = pg.locator('#outline .mt-cell .dice-roll').first();
    await pill.dispatchEvent('mousedown', { button: 2 });
    assert.equal(await pg.evaluate(() => root.children[0].dice[0].total), 99);
    await pill.dispatchEvent('mousedown', { button: 0 });
    assert.ok(await pg.evaluate(() => root.children[0].dice[0].total <= 12));
  });

  test('edit boundary: undoing export exclusion leaves the preceding edit intact', { skip: skip() }, async t => {
    const pg = await point(t, 'Private');
    const result = await pg.evaluate(() => {
      pushUndo(); root.children.push(mkNode('Keep')); buildIndex(root); markDirty(); render();
      showBulletPopup(root.children[0].id, document.querySelector('#outline .bullet'), { expand: true });
      const item = [...document.querySelectorAll('#bpop .cmd-item')].find(el => el.textContent.includes('Exclude from export'));
      item.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      const read = () => [root.children.length, !!root.children[0].noexport];
      const excluded = read();
      undo(); const included = read();
      redo(); return [excluded, included, read()];
    });
    assert.deepEqual(result, [[2, true], [2, false], [2, true]]);
  });
}
