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

  // A base takes ownership on mousedown before focus() blurs the old row. The old
  // editor must commit its buffer without clearing the incoming editor.
  test('edit boundary: a point and then a base yield to the next raw base; Escape cancels only the last', { skip: skip() }, async t => {
    const pg = await point(t, 'Plan');
    const table = '| Item | Cost |\n| --- | --- |\n| Rope | 5 |';
    await pg.evaluate(text => {
      for (let i = 0; i < 2; i++) root.children.push(Object.assign(mkNode(text), { type: 'base' }));
      buildIndex(root); markDirty(); render();
      focusNode(root.children[0].id);
    }, table);
    const editing = () => pg.evaluate(() => {
      const editors = [...document.querySelectorAll('#outline .node-content[data-editing]')];
      return [activeContentId, document.activeElement.dataset.id || null, editors.map(el => el.dataset.id)];
    });
    const ids = await pg.evaluate(() => root.children.map(n => n.id));
    const openBase = async i => {
      await pg.locator('#outline .node-content').nth(i).dispatchEvent('mousedown', { button: 0 });
      assert.deepEqual(await editing(), [ids[i], ids[i], [ids[i]]]);
      await pg.keyboard.press('ControlOrMeta+a');
    };
    await pg.keyboard.insertText(' ahead');
    await openBase(1);
    await pg.keyboard.insertText(table.replace('5', '8'));
    await openBase(2);
    await pg.keyboard.insertText('discard this');
    await pg.keyboard.press('Escape');
    assert.deepEqual(await editing(), [null, null, []]);
    const read = () => pg.evaluate(() => root.children.map(n => n.text));
    const committed = await read();
    assert.equal(committed[0], 'Plan ahead');
    assert.match(committed[1], /Rope\s*\|\s*8/);
    assert.equal(committed[2], table);
    await pg.evaluate(() => undo());
    assert.deepEqual(await read(), ['Plan ahead', table, table]);
    await pg.evaluate(() => redo());
    assert.deepEqual(await read(), committed);
  });

  test('edit boundary: undo elsewhere releases the open pill without rerolling or stealing redo', { skip: skip() }, async t => {
    const pg = await point(t, 'Plan');
    const original = await pg.evaluate(() => {
      const roll = mkNode('Roll {2d6}');
      promoteInlineShorthand(roll);
      root.children.push(roll); buildIndex(root); markDirty(); render();
      focusNode(root.children[0].id);
      return [roll.text, roll.dice[0].key, roll.dice[0].total];
    });
    await pg.keyboard.insertText(' ahead');
    await pg.evaluate(() => focusNode(root.children[1].id));
    assert.match(await pg.locator('#outline .node-content[data-editing]').innerText(), /\{2d6\}/);
    const read = () => pg.evaluate(() => {
      const [first, roll] = root.children;
      const editors = [...document.querySelectorAll('#outline .node-content[data-editing]')];
      return [first.text, activeContentId === first.id, editors.length,
        editors[0] === document.activeElement, [roll.text, roll.dice[0].key, roll.dice[0].total]];
    });
    await pg.evaluate(() => undo());
    assert.deepEqual(await read(), ['Plan', true, 1, true, original]);
    await pg.evaluate(() => redo());
    assert.deepEqual(await read(), ['Plan ahead', true, 1, true, original]);
  });

  test('edit boundary: offscreen focus follows only the latest intent in the same document', { skip: skip() }, async t => {
    const pg = await point(t, 'Start');
    const outcomes = {};
    for (const mode of ['uninterrupted', 'pointer', 'focus', 'switch', 'newer']) {
      outcomes[mode] = await pg.evaluate(async mode => {
        commitActiveEdit();
        root.children = Array.from({ length: 500 }, (_, i) => mkNode('Row ' + i));
        buildIndex(root); markDirty(); render(); window.scrollTo(0, 0);
        const frame = () => new Promise(requestAnimationFrame);
        await frame(); await frame();
        const first = root.children[0], far = root.children.at(-1);
        const row = id => document.querySelector(`#outline .node-content[data-id="${id}"]`);
        if (row(far.id)) throw Error('expected an unmounted target');
        // A second press on an already-focused point does not emit focusin.
        if (mode === 'pointer' || mode === 'newer') focusNode(first.id);
        focusNodeAtOffset(far.id, 2);
        if (mode === 'pointer') {
          row(first.id).dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
          row(first.id).focus();
        }
        if (mode === 'focus') document.getElementById('search-box').focus();
        if (mode === 'switch') {
          const next = mkRoot();
          next.children = [mkNode('First new'), Object.assign(mkNode('Other document'), { id: far.id })];
          adoptDoc(next);
        }
        if (mode === 'newer') {
          focusNode(first.id);
          if (document.activeElement !== row(first.id)) throw Error('mounted focus must be synchronous');
        }
        await frame(); await frame();
        const a = document.activeElement;
        if (mode === 'focus') return a.id;
        if (mode === 'switch') return [a.dataset.id === far.id, activeContentId === far.id];
        return [a.textContent, activeContentId === a.dataset.id, mode === 'uninterrupted' ? getCaretOffset(a) : null];
      }, mode);
    }
    assert.deepEqual(outcomes, {
      uninterrupted: ['Row 499', true, 2], pointer: ['Row 0', true, null], focus: 'search-box',
      switch: [false, false], newer: ['Row 0', true, null],
    });
  });
}
