// The selected points, the row cursor and the zoom, recorded before each moves to one owner. Every step is
// a click or a key, and every result is what the page shows, so nothing here names the state itself. The
// results are what the app DOES, quirks included: a move that changes one is a bug in the move.
import assert from 'node:assert/strict';

export function registerSelectionTests({ test, skip, fresh, waitFn }) {
  const frames = pg => pg.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => r())))));
  // One, Two [Kid, Cub], Three, Four, Five: at home, nothing selected, no cursor, nothing open.
  const start = pg => pg.evaluate(() => {
    closeIo(); applySearch(''); commitActiveEdit(); clearSelection(); document.activeElement?.blur(); hideBpop();
    zoomTo(null); chromeReturn = lastEdit = null; clearSelection();
    const two = mkNode('Two'); two.children = [mkNode('Kid'), mkNode('Cub')];
    root.children = [mkNode('One'), two, mkNode('Three'), mkNode('Four'), mkNode('Five')];
    buildIndex(root, null); undoStack.length = redoStack.length = 0; markDirty(); render(); clearSelection(); document.activeElement?.blur();
  });
  const idOf = (pg, text) => pg.evaluate(text => [...nodeMap.values()].find(n => n.text === text).id, text);
  const click = async (pg, text, modifiers) => pg.locator(`#outline .node-content[data-id="${await idOf(pg, text)}"]`).click({ modifiers, position: { x: 6, y: 8 } });
  const act = {
    click: (pg, t) => click(pg, t), ctrl: (pg, t) => click(pg, t, ['Control']), shift: (pg, t) => click(pg, t, ['Shift']),
    row: async (pg, t) => { await click(pg, t); await pg.keyboard.press('Escape'); },   // the row cursor, as a person gets it
    fold: async (pg, t) => pg.evaluate(id => toggleCollapse(id), await idOf(pg, t)),
    search: (pg, t = '') => pg.evaluate(t => applySearch(t), t),
    open: async (pg, t) => pg.evaluate(id => zoomInto(id), await idOf(pg, t)),          // a click on the bullet
    crumb: async (pg, t) => pg.evaluate(id => zoomTo(id), t ? await idOf(pg, t) : null),   // a click on the path
    drop: async (pg, t) => pg.evaluate(id => { const p = parentOf(id); p.children = p.children.filter(c => c.id !== id); nodeMap.delete(id); markDirty(); render(); }, await idOf(pg, t)),
    replace: (pg, zoom) => pg.evaluate(zoom => { const r = mkRoot(); r.children = ['Alpha', 'Beta', 'Gamma'].map(t => mkNode(t)); r.children[1].children = [mkNode('Bit')];
      adoptDoc(r, { fileName: 'other.opml', restoreFocusId: zoom === 'known' ? r.children[1].id : zoom === 'gone' ? 'no-such-point' : null }); }, zoom),
    title: pg => pg.evaluate(() => document.querySelector('#outline .zoom-title').focus()),
    find: async (pg, t) => { await pg.keyboard.press('Control+f'); await pg.keyboard.type(t); await waitFn(pg, q => searchQuery === q, t); },
    add: (pg, t) => pg.evaluate(t => { pushUndo(); const n = mkNode(t); root.children.push(n); nodeMap.set(n.id, n); parentMap.set(n.id, root); markDirty(); render(); }, t),
    refile: async (pg, t) => { await pg.evaluate(() => openBulkRefileDialog()); await frames(pg); await pg.keyboard.type(t); await pg.keyboard.press('Enter'); },
  };
  // "Two Kid | bar 2 selected | on Three | focus bar | in Two": selected rows, the bar, the cursor row, focus and caret, the zoom.
  const look = pg => pg.evaluate(() => {
    const t = e => nodeById(e.dataset.id)?.text ?? 'gone', a = document.activeElement, bar = document.getElementById('node-sel-bar');
    const rows = [...document.querySelectorAll('#outline .node[data-id]')], picked = rows.filter(e => e.classList.contains('node-selected'));
    const said = rows.filter(e => e.getAttribute('aria-selected') === 'true');
    const on = document.querySelector('#outline .node-cursor'), zoom = document.querySelector('#outline .zoom-title');
    return [picked.map(t).join(' ') || '-', bar.classList.contains('on') && 'bar ' + document.getElementById('nsb-count').textContent, on && 'on ' + t(on),
      'focus ' + (a === document.body ? 'page' : a.id === 'vlist' ? 'list' : bar.contains(a) ? 'bar' : a.dataset?.editing ? t(a) + '@' + getCaretOffset(a) : a.classList.contains('zoom-title') ? 'title' : a.id || a.className),
      zoom && 'in ' + zoom.textContent, said.length !== picked.length && 'READ ALOUD AS ' + said.map(t)].filter(Boolean).join(' | ');
  });
  const outline = pg => pg.evaluate(() => { const f = n => n.children.map(c => c.text + (c.children.length ? '[' + f(c) + ']' : '')).join(); return f(root); });
  const check = async (pg, cases) => {
    const bad = [];
    for (const [name, [steps, want, tree]] of Object.entries(cases)) {
      await start(pg); await frames(pg);
      for (const step of steps) {
        const [verb, ...rest] = step.split(' ');
        if (act[verb]) await act[verb](pg, rest.join(' ') || undefined); else await pg.keyboard.press(step);
        await frames(pg);
      }
      const got = await look(pg), shape = tree && await outline(pg);
      if (got !== want) bad.push(`${name}: "${got}", expected "${want}"`);
      if (tree && shape !== tree) bad.push(`${name}, outline: "${shape}", expected "${tree}"`);
    }
    assert.equal(bad.length, 0, '\n' + bad.join('\n'));
  };

  test('clicks pick points one by one and in ranges, from the anchor, whatever order they came in', { skip: skip() }, async () => {
    const pg = await fresh();
    await check(pg, {
      'one': [['ctrl Three'], 'Three | bar 1 selected | focus bar'],
      'two apart': [['ctrl Three', 'ctrl One'], 'One Three | bar 2 selected | focus bar'],
      'taking the last one out clears': [['ctrl One', 'ctrl One'], '- | focus page'],
      'and goes back to the cursor row, if there was one': [['row One', 'ctrl Three', 'ctrl Three'], '- | focus One@3'],
      'a range down': [['ctrl Two', 'shift Four'], 'Two Kid Cub Three Four | bar 5 selected | focus bar'],
      'then up from the same anchor': [['ctrl Two', 'shift Four', 'shift One'], 'One Two | bar 2 selected | focus bar'],
      'the anchor taken out: the last one picked takes over': [['ctrl Four', 'ctrl One', 'ctrl Two', 'ctrl Two', 'shift Three'], 'One Two Kid Cub Three | bar 5 selected | focus bar'],
      'another taken out: the anchor stays': [['ctrl Four', 'ctrl One', 'ctrl Four', 'shift Three'], 'One Two Kid Cub Three | bar 5 selected | focus bar'],
      'from an open point': [['click Two', 'shift Three'], 'Two Kid Cub Three | bar 4 selected | focus bar'],
      'Shift with no anchor opens the point': [['shift Three'], '- | focus Three@0'],
      'a plain click ends it and opens the point clicked': [['ctrl One', 'ctrl Three', 'click Four'], '- | focus Four@0'],
    });
    await pg.close();
  });

  test('arrows move the cursor and stretch the range from it, and a clicked range does not move it', { skip: skip() }, async () => {
    const pg = await fresh();
    await check(pg, {
      'the cursor': [['row Two'], '- | on Two | focus list'],
      'moves': [['row Two', 'ArrowDown'], '- | on Kid | focus list'],
      'stretches': [['row Two', 'Shift+ArrowDown', 'Shift+ArrowDown'], 'Two Kid Cub | bar 3 selected | focus bar'],
      'shrinks': [['row Two', 'Shift+ArrowDown', 'Shift+ArrowDown', 'Shift+ArrowUp'], 'Two Kid | bar 2 selected | focus bar'],
      'crosses the anchor': [['row Three', 'Shift+ArrowDown', 'Shift+ArrowUp', 'Shift+ArrowUp'], 'Cub Three | bar 2 selected | focus bar'],
      'stops at the end': [['row Five', 'Shift+ArrowDown'], '- | on Five | focus list'],
      'a plain arrow goes on from the moving end': [['row Two', 'Shift+ArrowDown', 'Shift+ArrowDown', 'ArrowDown'], '- | on Three | focus page'],
      'a clicked range leaves the cursor where it was': [['row Two', 'shift Four', 'Shift+ArrowDown'], 'Two Kid | bar 2 selected | focus bar'],
      'and a plain arrow goes on from there too': [['row Two', 'shift Four', 'ArrowDown'], '- | on Kid | focus page'],
      'with no cursor the arrows go on from the anchor': [['ctrl Three', 'ArrowDown'], '- | on Four | focus page'],
      'a clicked point is the anchor, the cursor still steps': [['row One', 'ctrl Three', 'Shift+ArrowDown'], 'Two Kid Cub Three | bar 4 selected | focus bar'],
      'Escape from the bar goes back into the text': [['row Two', 'Shift+ArrowDown', 'Escape'], '- | focus Kid@3'],
      'and once more leaves the cursor there': [['row Two', 'Shift+ArrowDown', 'Escape', 'Escape'], '- | on Kid | focus list'],
      'nothing to go on from: down enters at the top': [['ArrowDown'], '- | on One | focus list'],
      'and up at the bottom': [['ArrowUp'], '- | on Five | focus list'],
      'opening a point ends the range': [['row Two', 'Shift+ArrowDown', 'click Five'], '- | focus Five@0'],
      'Enter opens the cursor row at its end': [['row Three', 'Enter'], '- | on Three | focus Three@5'],
    });
    await pg.close();
  });

  // Where the letters land, not where focus seems to be: every point is compared, once it is closed and again after undo.
  test('what is typed after clicking a point with others picked goes into the point clicked, and nowhere else', { skip: skip() }, async () => {
    const pg = await fresh(), bad = [], whole = 'One,Two[Kid,Cub],Three,Four,Five', letters = t => [...t].sort().join('');
    const picked = {
      'nothing picked': [],
      'a keyboard range, focus in the bar': ['row Two', 'Shift+ArrowDown', 'Shift+ArrowDown'],
      'a keyboard range up to the point clicked': ['row Three', 'Shift+ArrowDown', 'Shift+ArrowDown'],
      'Ctrl+click, no cursor': ['ctrl One', 'ctrl Three'],
      'Ctrl+click, with a cursor': ['row One', 'ctrl Three', 'ctrl Four'],
      'a clicked range': ['row One', 'shift Three'],
    };
    for (const [name, steps] of Object.entries(picked)) {
      await start(pg); await frames(pg);
      for (const step of [...steps, 'click Five']) {
        const [verb, ...rest] = step.split(' ');
        if (act[verb]) await act[verb](pg, rest.join(' ')); else await pg.keyboard.press(step);
        await frames(pg);
      }
      const seen = await look(pg), model = await pg.evaluate(() => nodeById(pointEdit.id)?.text ?? 'none');
      const open = await pg.evaluate(() => [...document.querySelectorAll('[data-editing]')].map(e => nodeById(e.dataset.id)?.text).join());
      if (open !== 'Five' || model !== 'Five') bad.push(`${name}: after the click "${open}" is open, and the app says "${model}"`);
      await pg.keyboard.type('qzx'); await frames(pg);
      await pg.evaluate(() => { document.activeElement?.blur(); commitActiveEdit(); }); await frames(pg);
      const after = await outline(pg), changed = after.replace(/[^,[\]]*[qzx][^,[\]]*/g, m => letters(m) === letters('Fiveqzx') ? 'Five' : '!' + m);
      if (changed !== whole || !/[qzx]/.test(after)) bad.push(`${name}: typed into "${after}"; the page showed "${seen}", the open point was "${model}"`);
      await pg.keyboard.press('Control+z'); await frames(pg);
      const undone = await outline(pg);
      if (undone !== whole) bad.push(`${name}, undone: "${undone}"`);
    }
    assert.equal(bad.length, 0, '\n' + bad.join('\n'));
    await pg.close();
  });

  test('a selection outlives folding and filtering, and a hidden anchor or cursor hands over', { skip: skip() }, async () => {
    const pg = await fresh();
    await check(pg, {
      'folded away': [['ctrl Kid', 'ctrl Cub', 'fold Two'], '- | bar 2 selected | focus bar'],
      'and back': [['ctrl Kid', 'ctrl Cub', 'fold Two', 'fold Two'], 'Kid Cub | bar 2 selected | focus bar'],
      'a hidden anchor: the clicked point joins': [['ctrl Kid', 'fold Two', 'shift Four'], 'Four | bar 2 selected | focus bar'],
      'and is the new anchor': [['ctrl Kid', 'fold Two', 'shift Four', 'shift Three'], 'Three Four | bar 2 selected | focus bar'],
      'a hidden cursor: the arrows start over': [['row Kid', 'fold Two', 'ArrowDown'], '- | on One | focus list'],
      'with Shift too': [['row Kid', 'fold Two', 'Shift+ArrowDown'], '- | on One | focus list'],
      'a hidden cursor hands over to the anchor': [['row Three', 'Shift+ArrowUp', 'fold Two', 'Shift+ArrowDown'], 'Three Four | bar 2 selected | focus bar'],
      'a hidden anchor with a live cursor': [['row Cub', 'Shift+ArrowDown', 'fold Two', 'Shift+ArrowDown'], 'Three Four | bar 3 selected | focus bar'],
      'folded away, Delete takes nothing and lets go': [['ctrl Kid', 'ctrl Cub', 'fold Two', 'Delete'], '- | focus page', 'One,Two[Kid,Cub],Three,Four,Five'],
      'filtered': [['ctrl One', 'ctrl Three', 'search Three'], 'Three | bar 2 selected | focus bar'],
      'filter off': [['ctrl One', 'ctrl Three', 'search Three', 'search'], 'One Three | bar 2 selected | focus bar'],
      'leaving Search reveals the selected point': [['ctrl One', 'find Three', 'Escape'], 'One | bar 1 selected | focus page'],
      'the next Escape clears it': [['ctrl One', 'find Three', 'Escape', 'Escape'], '- | focus page'],
      'a range takes only the rows shown': [['search T', 'ctrl Two', 'shift Three', 'search'], 'Two Three | bar 2 selected | focus bar'],
    });
    await pg.close();
  });

  test('bulk actions take the points in their own order, and undo keeps the selection or finds the place', { skip: skip() }, async () => {
    const pg = await fresh();
    await check(pg, {
      'moved in the order they were picked': [['ctrl Four', 'ctrl One', 'refile Three'], '- | focus One@3', 'Two[Kid,Cub],Three[Four,One],Five'],
      'a point inside a picked one goes with it': [['ctrl Kid', 'ctrl Two', 'ctrl Five', 'refile Four'], '- | focus Five@4', 'One,Three,Four[Two[Kid,Cub],Five]'],
      'indented, still selected': [['row Three', 'Shift+ArrowDown', 'Tab'], 'Three Four | bar 2 selected | focus bar', 'One,Two[Kid,Cub,Three,Four],Five'],
      'and undone, still selected': [['row Three', 'Shift+ArrowDown', 'Tab', 'Control+z'], 'Three Four | bar 2 selected | focus bar', 'One,Two[Kid,Cub],Three,Four,Five'],
      'deleted': [['ctrl Four', 'ctrl One', 'Delete'], '- | focus page', 'Two[Kid,Cub],Three,Five'],
      'brought back': [['ctrl Four', 'ctrl One', 'Delete', 'Control+z'], '- | on One | focus list', 'One,Two[Kid,Cub],Three,Four,Five'],
      'a deleted cursor row, undone': [['row Three', 'Control+Shift+Backspace', 'Control+z'], '- | on Three | focus list', 'One,Two[Kid,Cub],Three,Four,Five'],
      'and redone': [['row Three', 'Control+Shift+Backspace', 'Control+z', 'Control+y'], '- | on Cub | focus list', 'One,Two[Kid,Cub],Four,Five'],
    });
    await start(pg); await frames(pg);
    await act.ctrl(pg, 'Four'); await act.ctrl(pg, 'Kid'); await act.ctrl(pg, 'Two'); await pg.keyboard.press('Control+c'); await frames(pg);
    assert.match(await pg.evaluate(() => nodeClipboard.text), /^\S*\s*Two\n\s+\S*\s*Kid\n\s+\S*\s*Cub\n\S*\s*Four\s*$/, 'a copy is in screen order, each point once');
    // One tick for all: the box of a picked point sets the others.
    await pg.evaluate(() => { root.children = ['a', 'b', 'c'].map(t => mkNode('- [ ] ' + t)); buildIndex(root, null); markDirty(); render(); });
    for (const t of ['c', 'a']) await pg.locator('#outline .node-content', { hasText: new RegExp('^\\s*' + t + '\\s*$') }).click({ modifiers: ['Control'], position: { x: 30, y: 8 } });   // the words, not the box
    await frames(pg); assert.match(await look(pg), /bar 2 selected/, 'precondition: a and c picked');
    await pg.locator('#outline .md-task-check').first().click(); await frames(pg);
    assert.deepEqual(await pg.evaluate(() => root.children.map(n => n.text)), ['- [x] a', '- [ ] b', '- [x] c']);
    await pg.close();
  });

  test('the zoom goes in, out, home and back by undo, and says nothing about what is selected', { skip: skip() }, async () => {
    const pg = await fresh();
    await check(pg, {
      'in, by the bullet': [['open Two'], '- | focus Kid@3 | in Two'],
      'which opens a point, so a selection ends': [['ctrl Kid', 'ctrl Four', 'open Two'], '- | focus Kid@3 | in Two'],
      'by the path, a selection stays': [['ctrl Kid', 'ctrl Four', 'crumb Two'], 'Kid | bar 2 selected | focus bar | in Two'],
      'and is whole again at home': [['ctrl Kid', 'ctrl Four', 'crumb Two', 'crumb'], 'Kid Four | bar 2 selected | focus bar'],
      'one Escape from the text goes out and keeps the caret': [['open Two', 'Escape'], '- | focus Kid@3'],
      'the next leaves the cursor': [['open Two', 'Escape', 'Escape'], '- | on Kid | focus list'],
      'with nothing open, Escape goes out one level': [['crumb Two', 'Escape'], '- | focus page'],
      // P1-3: an Escape already used by the editor, title or Search must not also act on the outline.
      'from a blank line one level up': [['crumb Kid', 'Escape'], '- | focus page | in Two'],
      'from the title one level up': [['crumb Kid', 'title', 'Escape'], '- | focus page | in Two'],
      'another Escape from the parent goes home': [['crumb Kid', 'title', 'Escape', 'Escape'], '- | focus page'],
      'leaving Search restores the blank line': [['crumb Kid', 'find x', 'Escape'], '- | focus @0 | in Kid'],
      'then leave the blank line one level up': [['crumb Kid', 'find x', 'Escape', 'Escape'], '- | focus page | in Two'],
      'a selection goes first': [['crumb Two', 'ctrl Cub', 'Escape'], '- | focus Cub@3 | in Two'],
      'the arrows stay inside': [['crumb Two', 'ArrowUp'], '- | on Cub | focus list | in Two'],
      'undo goes back to where the change was made': [['row Three', 'Control+d', 'crumb Two', 'Control+z'], '- | on Three | focus list'],
      'and redo to where it was undone': [['row Three', 'Control+d', 'crumb Two', 'Control+z', 'Control+y'], '- | focus page | in Two'],
      'a point undone away, home': [['add New', 'crumb New', 'Control+z'], '- | on Five | focus list'],
      'and redone, inside it again': [['add New', 'crumb New', 'Control+z', 'Control+y'], '- | on  | focus list | in New'],
      'an empty point gets a line to write on': [['open Five'], '- | focus @0 | in Five', 'One,Two[Kid,Cub],Three,Four,Five[]'],
      'which goes again if nothing was written': [['open Five', 'Escape'], '- | focus page', 'One,Two[Kid,Cub],Three,Four,Five'],
      'its point gone, home': [['crumb Kid', 'drop Kid'], '- | focus page'],
    });
    await pg.close();
  });

  test('another document starts clean, on the point it was left on if that is still there', { skip: skip() }, async () => {
    const pg = await fresh();
    await check(pg, {
      'nothing picked in it, though the bar still counts the old ones': [['ctrl One', 'ctrl Three', 'replace'], '- | bar 2 selected | focus bar'],   // a quirk: the bar is not redrawn
      'no anchor either: Shift+click opens the point': [['row Three', 'replace', 'shift Beta'], '- | focus Beta@0'],
      'nothing carried over': [['ctrl One', 'ctrl Three', 'replace', 'ArrowDown'], '- | on Alpha | focus page'],
      'up enters at the bottom': [['row Three', 'replace', 'ArrowUp'], '- | on Gamma | focus list'],
      'Shift has nothing to stretch': [['row Three', 'replace', 'Shift+ArrowDown'], '- | on Alpha | focus list'],
      'the zoom is not carried over': [['crumb Two', 'replace'], '- | focus page'],
      'a remembered zoom': [['replace known'], '- | focus page | in Beta'],
      'whose point is gone': [['crumb Two', 'replace gone'], '- | focus page'],
    });
    // Saved work keeps the place under the same name, and only if the point is still in it.
    await start(pg); await act.crumb(pg, 'Two');
    assert.deepEqual(await pg.evaluate(() => {
      const two = root.children[1].id, title = () => document.querySelector('#outline .zoom-title')?.textContent ?? 'home', back = data => { zoomTo(null); applyAutosaveData(data); render(); return title(); };
      const tree = () => JSON.parse(JSON.stringify(root));
      return [back({ root: tree(), focusedId: two }), back({ root: tree(), focusedId: 'no-such-point' }), back({ root: tree() })];
    }), ['Two', 'home', 'home']);
    await act.crumb(pg, 'Two');
    await pg.evaluate(() => writeAutosavePayloadNow());
    await waitFn(pg, () => !_savePending);
    assert.equal(await pg.evaluate(async () => {
      const saved = (await readBrowserCopies()).candidates.filter(c => c.docId === root.docId);
      return saved.some(c => JSON.parse(c.raw).focusedId === root.children[1].id);
    }), true, 'autosave writes it as focusedId');
    await pg.close();
  });
}
