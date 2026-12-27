// With points picked, focus sits in the selection bar. Clicking another point used to hand it back to the old
// cursor row, which redrew the rows under the click, so the letters went into a point nobody had opened.
// What counts is the text: every point is compared after closing, undo, redo and a reload.
import assert from 'node:assert/strict';

export function registerClickWithPointsPickedTests({ test, skip, fresh, waitFn, slotHas }) {
  const frames = pg => pg.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => r())))));
  const TABLE = '| A | B |\n| --- | --- |\n| 1 | 2 |';
  // One, Two [Kid, Cub], Three, Four with a note, Five and a table, in a throwaway document in a throwaway browser profile.
  const start = pg => pg.evaluate(table => {
    commitActiveEdit(); clearSelection(); document.activeElement?.blur(); hideBpop(); clearSelection();
    const two = mkNode('Two'), four = mkNode('Four'), grid = mkNode(table); two.children = [mkNode('Kid'), mkNode('Cub')]; grid.type = 'base'; four.note = 'Mind this'; showNotes = true;
    root.children = [mkNode('One'), two, mkNode('Three'), four, mkNode('Five'), grid];
    buildIndex(root, null); undoStack.length = redoStack.length = 0; markDirty(); render(); document.activeElement?.blur();
  }, TABLE);
  const row = async (pg, text) => pg.locator(`#outline .node-content[data-id="${await pg.evaluate(t => [...nodeMap.values()].find(n => n.text === t).id, text)}"]`);
  const act = {
    click: async (pg, t) => (await row(pg, t)).click({ position: { x: 6, y: 8 } }),
    ctrl: async (pg, t) => (await row(pg, t)).click({ modifiers: ['Control'], position: { x: 6, y: 8 } }),
    shift: async (pg, t) => (await row(pg, t)).click({ modifiers: ['Shift'], position: { x: 6, y: 8 } }),
    row: async (pg, t) => { await act.click(pg, t); await pg.keyboard.press('Escape'); },
    middle: async (pg, t) => (await row(pg, t)).click({ button: 'middle', position: { x: 6, y: 8 } }),
    right: async (pg, t) => (await row(pg, t)).click({ button: 'right', position: { x: 6, y: 8 } }),
    note: async pg => pg.locator('#outline .node-note').first().click(),
    cell: async pg => pg.locator('#outline .md-table-host [data-r="1"][data-c="1"]').first().click(),
    raw: async pg => {   // the part of a table's point that is not the table opens its text
      const at = await pg.evaluate(() => { const host = document.querySelector('#outline .md-table-host'), box = host.closest('.node-content'), r = box.getBoundingClientRect();
        for (let y = r.top + 1; y < r.bottom; y += 2) for (let x = r.right - 2; x > r.left; x -= 6) { const e = document.elementFromPoint(x, y); if (e && box.contains(e) && !e.closest('.md-table-host')) return { x, y }; } return null; });
      assert.ok(at, 'precondition: the table leaves some of its point to click');
      await pg.mouse.click(at.x, at.y);
    },
    clear: async pg => { await pg.locator('#nsb-clear').focus(); await pg.keyboard.press('Enter'); },
  };
  const texts = pg => pg.evaluate(() => { const f = n => n.children.flatMap(c => [c.text, ...(c.note ? [c.note] : []), ...f(c)]); return f(root); });
  const go = async (pg, steps) => {
    for (const step of steps) {
      const [verb, ...rest] = step.split(' ');
      if (act[verb]) await act[verb](pg, rest.join(' ')); else await pg.keyboard.press(step);
      await frames(pg);
    }
  };
  // Type into whatever has the caret, then say which point's text it changed, at every stage up to a reload.
  const NAMES = ['One', 'Two', 'Kid', 'Cub', 'Three', 'Four', 'the note', 'Five', 'the table'];
  const write = async (pg, steps, mark) => {
    await start(pg); await frames(pg);
    const before = await texts(pg), said = {};
    const changed = async () => { const now = await texts(pg); return now.length !== before.length ? 'the outline: ' + now : now.flatMap((t, i) => t === before[i] ? [] : [NAMES[i] + (t.includes(mark) ? '' : ' without the marker')]).join() || 'nothing'; };
    await go(pg, steps);
    await pg.keyboard.type(mark); await frames(pg);
    await pg.evaluate(() => { document.activeElement?.blur(); commitActiveEdit(); }); await frames(pg);
    said.closed = await changed();
    await pg.keyboard.press('Control+z'); await frames(pg); said.undone = await changed();
    await pg.keyboard.press('Control+y'); await frames(pg); said.redone = await changed();
    if (!(await texts(pg)).some(t => t.includes(mark))) return { ...said, reopened: 'nothing' };   // no letters to look for in a reload
    await pg.evaluate(() => { document.activeElement?.blur(); commitActiveEdit(); writeAutosavePayloadNow(); }); await slotHas(pg, mark);
    const saved = await texts(pg);
    await pg.reload(); await waitFn(pg, m => typeof _opfsReconciled !== 'undefined' && _opfsReconciled && [...nodeMap.values()].some(n => (n.text + n.note).includes(m)), mark); await frames(pg);
    said.reopened = await changed(); assert.deepEqual(await texts(pg), saved, 'the reopened document is the one saved');
    return said;
  };
  const all = name => ({ closed: name, undone: 'nothing', redone: name, reopened: name });   // 'nothing' when the press opens nothing to type in
  const run = async (pg, cases) => {
    const bad = []; let i = 0;
    for (const [name, [steps, want]] of Object.entries(cases)) {
      const said = await write(pg, steps, 'qzx' + i++);
      if (JSON.stringify(said) !== JSON.stringify(all(want))) bad.push(`${name}: should change ${want} alone, but ${JSON.stringify(said)}`);
    }
    assert.equal(bad.length, 0, '\n' + bad.join('\n'));
  };

  test('with points picked, what is typed after clicking another point goes into that point alone, through undo, redo and a reload', { skip: skip() }, async () => {
    const pg = await fresh();
    await run(pg, {
      'a keyboard range': [['row Two', 'Shift+ArrowDown', 'Shift+ArrowDown', 'click Five'], 'Five'],
      'Ctrl+click': [['ctrl One', 'ctrl Three', 'click Five'], 'Five'],
      'Ctrl+click with a cursor row': [['row One', 'ctrl Three', 'ctrl Four', 'click Five'], 'Five'],
      'a clicked range': [['row One', 'shift Three', 'click Five'], 'Five'],
      'control, nothing picked': [['click Five'], 'Five'],
      'control, the range ends on the point clicked': [['row Three', 'Shift+ArrowDown', 'Shift+ArrowDown', 'click Five'], 'Five'],
    });
    await pg.close();
  });

  test('with points picked, opening the text of a table writes in the table alone', { skip: skip() }, async () => {
    const pg = await fresh();
    await run(pg, {
      'its text': [['row Two', 'Shift+ArrowDown', 'raw'], 'the table'],
      'its text, after Ctrl+click': [['ctrl One', 'ctrl Three', 'raw'], 'the table'],
      'control, its text with nothing picked': [['raw'], 'the table'],
    });
    await pg.close();
  });

  // Known and separate: with points picked, these presses do not take, so the letters are lost. The exact outcome is
  // held here so that any change shows, for better or worse; the controls say what each press does otherwise.
  test('with points picked, a press on a cell or a note, or with another button, never writes in another point', { skip: skip() }, async () => {
    const pg = await fresh();
    await run(pg, {
      'a cell': [['row Two', 'Shift+ArrowDown', 'cell'], 'nothing'],
      'a cell, after Ctrl+click': [['ctrl One', 'ctrl Three', 'cell'], 'nothing'],
      'control, a cell with nothing picked': [['cell'], 'the table'],
      'a note': [['row Two', 'Shift+ArrowDown', 'note'], 'nothing'],
      'a note, after Ctrl+click': [['ctrl One', 'ctrl Three', 'note'], 'nothing'],
      'control, a note with nothing picked': [['note'], 'the note'],
      'the middle button': [['row Two', 'Shift+ArrowDown', 'middle Five'], 'nothing'],
      'control, the middle button with nothing picked': [['middle Five'], 'Five'],
      'the right button': [['row Two', 'Shift+ArrowDown', 'right Five', 'Escape'], 'nothing'],
      'control, the right button with nothing picked': [['right Five', 'Escape'], 'nothing'],
    });
    await pg.close();
  });

  test('leaving a selection by the keyboard still goes back into the row it was made from', { skip: skip() }, async () => {
    const pg = await fresh();
    await run(pg, {
      'Escape from the bar': [['row Two', 'Shift+ArrowDown', 'Escape'], 'Kid'],
      'the bar\'s own clear button': [['row Two', 'Shift+ArrowDown', 'clear'], 'Kid'],
      'Escape after Ctrl+click': [['ctrl One', 'ctrl Three', 'Escape'], 'Three'],
    });
    await pg.close();
  });
}
