import assert from 'node:assert/strict';

export function registerTableViewTests({ test, skip, fresh, blankWithCaret, settle, pageErrors }) {
  // table-view-proposal.md slice 1 -- a list of points with properties becomes a grid with one click.
  // Measured wall: no door on the list led to a grid (/base made an EMPTY one; the query base needed a
  // search and a column spec, and has:beds dragged in every other list with beds). This types the list
  // the way a person does, uses the door, and watches what MOVED: the grid holds the list's own rows,
  // a cell edit lands on the point, the door does not offer a second table, and undo takes it away.
  test('table view: + Table view shows a typed list as a grid that edits its points', { skip: skip() }, async () => {
    const pg = await fresh();
    await pg.evaluate(() => { adoptDoc(fromOpml('<?xml version="1.0"?><opml version="2.0"><head><title>Farm</title></head>' +
      '<body><outline text=""/><outline text="## Last year"><outline text="Leek {prop beds: 9}"/></outline></body></opml>')); render(); });
    await settle(pg);
    await pg.click('.node-content');
    const type = s => pg.keyboard.type(s, { delay: 5 });
    await type('## Crops'); await pg.keyboard.press('Enter'); await pg.keyboard.press('Tab');
    await type('Kale {prop beds: 4} {prop yield: 30}'); await pg.keyboard.press('Enter');
    await type('Chard {prop beds: 2} {prop yield: 12}'); await pg.keyboard.press('Escape');
    await settle(pg);

    const doorsOn = title => pg.evaluate(t => {
      const r = [...document.querySelectorAll('.node-row')].find(r => (r.querySelector('.node-content')?.innerText || '').trim() === t);
      return [...(r?.querySelectorAll(':scope > .addrow-affordance') || [])].filter(d => d.textContent.trim() === '+ Table view').length;
    }, title);
    assert.equal(await doorsOn('Crops'), 1, 'exactly one + Table view door on the typed list');
    await pg.evaluate(() => [...document.querySelectorAll('.node-row')]
      .find(r => (r.querySelector('.node-content')?.innerText || '').trim() === 'Crops')
      .querySelector(':scope > .addrow-affordance[aria-label="Show list as table view: Crops"]').click());
    await settle(pg);

    const grid = await pg.evaluate(() => {
      const hosts = document.querySelectorAll('.md-table-host');
      const h = hosts[0];
      return { hosts: hosts.length, strip: h?.querySelector('.mt-qbase-expr')?.textContent,
        rows: [...(h?.querySelectorAll('tr') || [])].map(tr => [...tr.children].filter(td => !td.classList.contains("mt-rowh")).map(td => td.innerText.trim())),
        hint: document.getElementById('flash-hint')?.textContent || '' };
    });
    assert.equal(grid.hosts, 1, 'one grid appeared');
    assert.deepEqual(grid.rows, [['Name', 'beds', 'yield'], ['Kale', '4', '30'], ['Chard', '2', '12']],
      'the grid is this list, and only this list (Leek is under another heading)');
    assert.equal(grid.strip, 'Points in Crops', 'the strip names the list, not an empty search');
    assert.match(grid.hint, /table view/i, 'the insert is announced (P4)');
    assert.equal(await doorsOn('Crops'), 0, 'and the list no longer offers a second one');

    // Edit through the grid with real keys: the POINT changes.
    await pg.locator('td.mt-qcell[data-c="1"]').first().click();
    await pg.keyboard.press('Control+a'); await type('7'); await pg.keyboard.press('Tab');
    await settle(pg);
    const beds = await pg.evaluate(() => nodeById(root.children[0].children.find(n => /Kale/.test(n.text)).id)
      .props.find(p => p.key === 'beds').val);
    assert.equal(beds, '7', 'a cell edit wrote back to Kale');

    // Undo twice (the edit, then the insert): the list is back to points only.
    await pg.evaluate(() => document.activeElement?.blur());
    await pg.keyboard.press('Control+z'); await pg.keyboard.press('Control+z'); await settle(pg);
    const after = await pg.evaluate(() => root.children[0].children.map(n => n.type));
    assert.ok(!after.includes('base'), 'undo takes the table view away: ' + JSON.stringify(after));
    await pg.close();
  });

  // #1708: the strip names its list with displayText, and a list title whose pill reads the list's own
  // props froze to #ERR there while the point itself showed the value. Drive the door and read the strip.
  test('table view: the strip names a list whose title pill reads its own props', { skip: skip() }, async () => {
    const pg = await fresh();
    await pg.evaluate(() => { adoptDoc(fromOpml('<?xml version="1.0"?><opml version="2.0"><head><title>T</title></head><body>' +
      '<outline text="Trip {= budget - sum(cost)} left {prop budget: 400}"><outline text="Train {prop cost: 120}"/>' +
      '<outline text="Hotel {prop cost: 180}"/></outline></body></opml>')); render(); });
    await settle(pg);
    await pg.evaluate(() => [...document.querySelectorAll('.addrow-affordance')].find(d => d.textContent.trim() === '+ Table view').click());
    await settle(pg);
    const strips = await pg.evaluate(() => [...document.querySelectorAll('.mt-qbase-expr')].map(e => e.textContent));
    assert.deepEqual(strips, ['Points in Trip 100 left'], 'the strip shows the value the point shows, not #ERR');
    await pg.close();
  });

  // The keyboard half. The + Table view door is tabindex -1 (every + door is), so a keyboard user's
  // route is the point menu, and at the TOP of a document there is no heading bullet to open it on:
  // the root has no row. This types two top-level rows, opens the menu on one with Shift+F10, walks
  // to the item with the arrows, and presses Enter. Only the moved focus and the grid prove it.
  test('table view: Shift+F10 on a row reaches "Show list as table view" at the top level', { skip: skip() }, async () => {
    const pg = await fresh();
    await blankWithCaret(pg);
    const type = s => pg.keyboard.type(s, { delay: 5 });
    await type('Hive 1 {prop honey: 18}'); await pg.keyboard.press('Enter');
    await type('Hive 2 {prop honey: 11}');
    await settle(pg);
    await pg.keyboard.press('Shift+F10'); await settle(pg);
    const steps = await pg.evaluate(() => {
      const items = [...document.querySelectorAll('#bpop [role=menuitem]')];
      return { at: items.indexOf(document.activeElement), want: items.findIndex(i => i.innerText.trim() === 'Show list as table view') };
    });
    assert.ok(steps.want >= 0, 'the menu on a row offers the list\'s table view');
    for (let i = steps.at; i < steps.want; i++) await pg.keyboard.press('ArrowDown');
    const focused = await pg.evaluate(() => document.activeElement?.innerText.trim());
    assert.equal(focused, 'Show list as table view', 'the arrows reach the item');
    await pg.keyboard.press('Enter'); await settle(pg);
    const r = await pg.evaluate(() => ({
      first: root.children[0].qbase || null,
      rows: [...(document.querySelector('.md-table-host')?.querySelectorAll('tr') || [])].map(tr => [...tr.children].filter(td => !td.classList.contains("mt-rowh")).map(td => td.innerText.trim())),
    }));
    assert.equal(r.first?.scope, 'siblings', 'a list-scoped table view is the document\'s first point');
    assert.deepEqual(r.rows, [['Name', 'honey'], ['Hive 1', '18'], ['Hive 2', '11']]);
    await pg.close();
  });

  // The door row on a phone. Driven before the fix: on `main` the + Add ... + Variance run of a list
  // with two number columns ran off a 320px and a 375px screen and gave the page a sideways scroll, and
  // + Table view made it one door longer. A row carrying doors now wraps them below its text.
  test('table view: the doors of a list stay on a 320px screen', { skip: skip() }, async () => {
    const pg = await fresh();
    await pg.setViewportSize({ width: 320, height: 800 });
    await pg.evaluate(() => { adoptDoc(fromOpml('<?xml version="1.0"?><opml version="2.0"><head><title>F</title></head><body>' +
      '<outline text="## Crops"><outline text="Kale {prop beds: 4} {prop yield: 30}"/><outline text="Chard {prop beds: 2} {prop yield: 12}"/></outline>' +
      '</body></opml>')); render(); });
    await settle(pg);
    const r = await pg.evaluate(() => {
      const doors = [...document.querySelectorAll('.node-row > .addrow-affordance')];
      return { n: doors.length, off: doors.filter(d => d.getBoundingClientRect().right > innerWidth).map(d => d.textContent),
        scroll: document.documentElement.scrollWidth > innerWidth };
    });
    assert.ok(r.n >= 6, 'the list shows its full door run, + Table view included: ' + r.n);
    assert.deepEqual(r.off, [], 'no door runs past the right edge');
    assert.equal(r.scroll, false, 'and the page does not scroll sideways');
    await pg.close();
  });

  // table-view-proposal.md slice 2: sort a list's table by its column header. On main the header was
  // inert text and the only sort door was typing "beds desc" into the query editor. Driven with a real
  // pointer press AND real keys, watching what moved: the stored qbase.sort, the row order, aria-sort on
  // the <th>, where focus is (a press must not move it; a keypress must keep it on the header), and the
  // page width at 320px and 375px with the arrow showing.
  test('table view slice 2: a header press and Enter cycle the sort, announced, focus kept', { skip: skip() }, async () => {
    const pg = await fresh();
    try {
      await pg.evaluate(() => { adoptDoc(fromOpml('<?xml version="1.0"?><opml version="2.0"><head><title>Farm</title></head><body>' +
        '<outline text="## Crops"><outline text="Kale {prop beds: 4} {prop yield: 30}"/><outline text="Chard {prop beds: 2} {prop yield: 12}"/>' +
        '<outline text="Beans {prop beds: 3} {prop yield: 20}"/></outline><outline text="Notes"/></body></opml>')); render(); });
      await settle(pg);
      await pg.evaluate(() => document.querySelector('.addrow-affordance[aria-label="Show list as table view: Crops"]').click());
      await settle(pg);
      // Read what the sort door SAID, not the shared toast: a deferred onboarding tip can repaint it.
      await pg.evaluate(() => { const hint = window.flashHint; window.__said = [];
        window.flashHint = (msg, replay) => { if (/^(Sorted by|Rows back)/.test(msg)) window.__said.push(msg); return hint(msg, replay); }; });
      const said = () => pg.evaluate(() => window.__said.splice(0));
      const st = () => pg.evaluate(() => {
        const h = document.querySelector('.md-table-host');
        const base = root.children[0].children[0];
        return { sort: base.qbase.sort || null,
          names: [...h.querySelectorAll('tr[data-nid]')].map(tr => tr.querySelector('.mt-cell').innerText.trim()),   // past the slice 4 row handle
          aria: [...h.querySelectorAll('th[aria-sort]')].map(th => th.dataset.c + ':' + th.getAttribute('aria-sort')),
          strip: h.querySelector('.mt-qbase-sort')?.textContent || null,
          active: document.activeElement?.closest?.('.mt-qsort') ? 'header ' + document.activeElement.dataset.c
            : (document.activeElement?.closest?.('.node-content')?.innerText.trim() || document.activeElement?.tagName) };
      });
      let s = await st();
      assert.deepEqual([s.sort, s.names, s.aria], [null, ['Kale', 'Chard', 'Beans'], []], 'the fixture: document order, no aria-sort');
      assert.equal(await pg.locator('.mt-qsort').count(), 3, 'every header of the table is a sort door');

      // Pointer: the caret is in "Notes"; a real press on the beds header sorts and leaves the caret there.
      await pg.evaluate(() => { const n = root.children[1]; const el = document.querySelector(`.node-content[data-id="${n.id}"]`);
        enterEdit(el, n); el.focus(); activeContentId = n.id; });
      await pg.locator('.mt-qsort[data-c="1"]').click();
      await settle(pg);
      s = await st();
      assert.deepEqual(s.sort, { col: 1, dir: 'asc' }, 'the press wrote the same qbase.sort the editor writes');
      assert.deepEqual(s.names, ['Chard', 'Beans', 'Kale'], 'rows ordered by beds, smallest first');
      assert.deepEqual(s.aria, ['1:ascending'], 'exactly the beds header announces ascending');
      assert.equal(s.strip, 'by beds ↑', 'the strip names the sort, as for an editor sort');
      assert.equal(s.active, 'Notes', 'the press did not take the caret out of the point (caret invariant)');
      assert.deepEqual(await said(), ['Sorted by beds, smallest number first. Press again to reverse.'],
        'announced once, with the SV-1 reading copy (P4)');

      // Keyboard: focus the header and press Enter twice; focus stays on the same header throughout.
      await pg.locator('.mt-qsort[data-c="1"]').focus();
      await pg.keyboard.press('Enter'); await settle(pg);
      s = await st();
      assert.deepEqual([s.sort, s.names, s.aria, s.active], [{ col: 1, dir: 'desc' }, ['Kale', 'Beans', 'Chard'], ['1:descending'], 'header 1'],
        'Enter reverses it and focus is still on the beds header');
      await pg.keyboard.press('Enter'); await settle(pg);
      s = await st();
      assert.deepEqual([s.sort, s.names, s.aria, s.active], [null, ['Kale', 'Chard', 'Beans'], [], 'header 1'],
        'a third Enter returns document order, and the header keeps focus');
      assert.deepEqual(await said(), ['Sorted by beds, largest number first. Press again to go back to document order.',
        'Rows back in document order.'], 'each Enter announced what it did');
      assert.equal(s.strip, null, 'the strip stops naming a sort');
      await pg.keyboard.press('Shift+Tab'); await pg.keyboard.press('Tab');
      assert.equal((await st()).active, 'header 1', 'the header is in the Tab order');
      await pg.keyboard.press('Space'); await settle(pg);
      assert.deepEqual((await st()).sort, { col: 1, dir: 'asc' }, 'Space works like Enter');

      for (const width of [320, 375]) {
        await pg.setViewportSize({ width, height: 800 }); await settle(pg);
        const w = await pg.evaluate(() => document.documentElement.scrollWidth > innerWidth);
        assert.equal(w, false, `no sideways page scroll at ${width}px with a sorted header`);
      }
      assert.deepEqual(pageErrors(), []);
    } finally { await pg.close(); }
  });

  // #1666: h:mm durations, driven with the issue's own keystrokes. On main the total read
  // `0 2 not counted`: `1:15` was words to every rollup. Now it is 1.25 hours, and a total over an
  // all-h:mm column inherits the h:mm display (a spreadsheet's SUM over time cells does the same). The
  // opt-out is driven too: unticking the inherited box in the pill's own dialog must stick, or the
  // pill would inherit again on the next render and the box would be a control that does nothing.
  test('#1666 a running order of h:mm times totals 2:05, and the h:mm box can be unticked', { skip: skip() }, async () => {
    const pg = await fresh();
    try {
      await blankWithCaret(pg);
      const k = s => pg.keyboard.type(s, { delay: 5 });
      await k('## Run'); await pg.keyboard.press('Enter'); await pg.keyboard.press('Tab');
      await k('S1 {prop t: 1:15}'); await pg.keyboard.press('Enter');
      await k('S2 {prop t: 0:50}'); await pg.keyboard.press('Escape');
      await settle(pg);
      await pg.evaluate(() => {
        const c = document.querySelector(`.node-content[data-id="${root.children[0].id}"]`);
        enterEdit(c, root.children[0]); c.focus(); activeContentId = root.children[0].id;
      });
      await pg.keyboard.press('End'); await k(' {= sum(t)}'); await pg.keyboard.press('Escape');
      await settle(pg);
      const pill = () => pg.evaluate(() => {
        const el = document.querySelector(`.node-content[data-id="${root.children[0].id}"] .math-roll`);
        return el ? el.querySelector('.math-result')?.innerText.trim() + ' | ' + el.innerText.replace(/\s+/g, ' ') : null;
      });
      const shown = await pill();
      assert.match(shown || '', /^2:05 \|/, 'the total reads 2:05: ' + shown);
      assert.ok(!/not counted/.test(shown), 'and no row is left out');

      // the format door: the pencil opens the dialog with the h:mm box ticked, because that is what shows
      await pg.evaluate(() => {
        const ed = document.querySelector(`.node-content[data-id="${root.children[0].id}"] .math-roll .math-edit:not(.math-explain)`);
        ed.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
        ed.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      });
      await settle(pg);
      const box = pg.getByLabel('Show as hours and minutes (h:mm)');
      assert.equal(await box.count(), 1, 'exactly one control carries the h:mm name');
      assert.equal(await box.isChecked(), true, 'it opens ticked, matching the pill');
      await box.focus(); await pg.keyboard.press('Space');
      assert.equal(await box.isChecked(), false, 'Space unticks it from the keyboard');
      await pg.keyboard.press('Enter');
      await settle(pg);
      const after = await pg.evaluate(() => ({ fmt: root.children[0].math?.[0]?.fmt || null }));
      assert.deepEqual(after.fmt, { time: false }, 'the opt-out is stored, so it sticks');
      assert.match((await pill()) || '', /^2\.083/, 'and the pill shows decimal hours again');
      assert.deepEqual(pageErrors(), []);
    } finally { await pg.close(); }
  });

  test('#1747 a subtraction property and its dependent display as numbers and the rollup counts them', { skip: skip() }, async () => {
    const pg = await fresh();
    try {
      await pg.evaluate(() => {
        adoptDoc(fromOpml('<opml version="2.0"><head><title>Inventory</title></head><body>' +
          '<outline text="Inventory {= sum(remaining)}">' +
          '<outline text="Stock {prop qty: 10} {prop used: 2} {prop remaining: qty - used} {prop available: remaining * 2}"/>' +
          '<outline text="Adjustment {prop remaining: -2}"/>' +
          '</outline></body></opml>'));
        render();
      });
      const remaining = pg.locator('#outline [data-prop-key="remaining"] .prop-val');
      const available = pg.locator('#outline [data-prop-key="available"] .prop-val');
      const rollup = pg.locator('#outline .math-roll');
      assert.deepEqual(await remaining.allTextContents(), ['8', '-2']);
      assert.equal(await available.textContent(), '16');
      assert.equal(await rollup.locator('.math-result').textContent(), '6');
      assert.deepEqual(pageErrors(), []);
    } finally { await pg.close(); }
  });

  // table-view-proposal.md slice 4 (owner call 2026-11-26: "table should be able to add, reorder and
  // rename points"). A list table's rows ARE its list's points, so the grid renames, moves and adds them.
  // Driven with real keys, asserting what MOVED: the point's text and its place in the list, where focus
  // landed (activeElement), and that one Ctrl+Z reverses each write.
  const SLICE4_OPML = '<?xml version="1.0"?><opml version="2.0"><head><title>Farm</title></head><body>' +
    '<outline text="## Crops"><outline text="Kale #veg {prop beds: 4}"/><outline text="Chard {prop beds: 2}"/>' +
    '<outline text="Beans {prop beds: 3}"/></outline></body></opml>';
  async function slice4Table(pg) {
    // every flash is logged, so a later tip cannot hide the announcement a write made
    await pg.evaluate(o => { const f = flashHint; window.__hints = []; flashHint = (m, ...r) => { __hints.push(String(m)); return f(m, ...r); };
      adoptDoc(fromOpml(o)); render(); }, SLICE4_OPML);
    await settle(pg);
    await pg.evaluate(() => { const l = root.children[0]; createListTableView(l, listTableSpec(l, knownStates(root)).cols); });
    await settle(pg);
  }
  const s4 = {
    list: () => root.children[0].children.filter(n => !n.qbase).map(n => n.text.trim()),
    focus: () => { const a = document.activeElement; return { nid: a?.closest('tr[data-nid]')?.dataset.nid || null,
      c: a?.dataset?.c ?? null, title: a?.closest('tr[data-nid]') ? nodeById(a.closest("tr[data-nid]").dataset.nid)?.text.trim() : null }; },
    hint: () => __hints.join(' | '),
  };
  const cellOf = (pg, title, c) => pg.locator('.md-table-host tr[data-nid]').filter({ hasText: title }).first()
    .locator(`td.mt-cell[data-c="${c}"]`);

  // Only leaving a cell records its typing, so undo skipped it, and the redraw made the cell write its old value back.
  test('undo and redo from inside a table cell act on what was just typed there', { skip: skip() }, async () => {
    const pg = await fresh();
    // [Rope, Torch, steps to undo, steps to redo]
    const at = () => pg.evaluate(() => [...['Rope', 'Torch'].map(k => new RegExp(k + '\\s*\\|\\s*(\\w+)').exec(root.children[1].text)?.[1]), undoStack.length, redoStack.length]);
    const into = async r => { await pg.evaluate(r => document.querySelector(`.mt-cell[data-r="${r}"][data-c="1"]`).focus(), r); await settle(pg); };
    const type = async s => { await pg.keyboard.press('Control+a'); await pg.keyboard.type(s); await settle(pg); };
    const press = async k => { await pg.keyboard.press(k); await settle(pg); };
    const start = async (view, loose) => {
      await pg.evaluate(([view, loose]) => { closeIo(); clearSelection(); document.activeElement?.blur(); const s = '| Item | Cost | State |\n| --- | --- | --- |\n| Rope | 10 | a |\n| Torch | 3 | b |', t = mkNode(loose ? s.replace(/ /g, '') : s); t.type = 'base'; if (view) t.view = view;
        root.children = [mkNode('Before'), t, mkNode('After')]; buildIndex(root, null); undoStack.length = redoStack.length = 0; markDirty(); render(); }, [view, loose]);
      await settle(pg);
    };
    for (const [say, view, loose] of [['in a table: ', null], ['on cards: ', { kind: 'cards' }], ['in a table written without spaces: ', null, true]]) {
      await start(view, loose);
      await into(1); await type('99'); await into(2); await type('77');
      assert.deepEqual(await at(), ['99', '77', 1, 0], say + 'precondition: one finished cell, one still being typed in');
      await press('Control+z');
      assert.deepEqual(await at(), ['99', '3', 1, 1], say + 'undo takes back what was just typed, not the cell before it');
      await press('Control+z');
      assert.deepEqual(await at(), ['10', '3', 0, 2], say + 'and the next undo takes back the cell before it');
      await into(1); await press('Control+y');
      assert.deepEqual(await at(), ['99', '3', 1, 1], say + 'redo from inside the cell it changes is not written over');
      await into(1); await press('Control+z');
      assert.deepEqual(await at(), ['10', '3', 0, 2], say + 'nor is undo');
      await into(2); await type('55'); await press('Control+y');
      assert.deepEqual(await at(), ['10', '55', 1, 0], say + 'typing first is a new step, so there is nothing left to redo and it stays');
      // Nothing to do is no reason to put you out of the cell.
      const cell = () => pg.evaluate(() => document.activeElement.closest('.mt-cell')?.dataset.r);
      await into(2); await press('Control+y'); assert.equal(await cell(), '2', say + 'nothing to redo leaves you in the cell');
      await pg.evaluate(() => { undoStack.length = 0; }); await press('Control+z'); assert.equal(await cell(), '2', say + 'nor does nothing to undo');
    }
    // A table of points writes to the point itself.
    await slice4Table(pg);
    const beds = () => pg.evaluate(() => root.children[0].children.find(n => /^Kale/.test(n.text)).props.find(p => p.key === 'beds').val);
    await pg.evaluate(() => { undoStack.length = redoStack.length = 0; });
    await cellOf(pg, 'Kale', 1).click(); await type('8'); await press('Control+z');
    assert.deepEqual([await beds(), await pg.evaluate(() => [undoStack.length, redoStack.length])], ['4', [0, 1]], 'a table of points: the typing is undone');
    await press('Control+y'); assert.equal(await beds(), '8', 'and redone');
    assert.deepEqual(pageErrors(), []);
    await pg.close();
  });
  test('table view slice 4: the keyboard renames, moves and adds points, and undo reverses each', { skip: skip() }, async () => {
    const pg = await fresh();
    try {
      await slice4Table(pg);
      const type = s => pg.keyboard.type(s, { delay: 5 });
      const ev = fn => pg.evaluate(fn);
      const blurUndo = async () => { await ev(() => document.activeElement?.blur()); await pg.keyboard.press('Control+z'); await settle(pg); };

      // Rename: the Name cell edits the title part; the tag and the property stay.
      await cellOf(pg, 'Kale', 0).click();
      assert.equal(await ev(() => document.activeElement.textContent), 'Kale', 'the cell shows the title part to edit');
      await pg.keyboard.press('Control+a'); await type('Curly kale'); await pg.keyboard.press('Tab');
      await settle(pg);
      assert.deepEqual(await ev(s4.list), ['Curly kale #veg', 'Chard', 'Beans'], 'renamed, tag kept');
      assert.equal(await ev(() => root.children[0].children[1].props.find(p => p.key === 'beds').val), '4', 'property kept');
      assert.match(await ev(s4.hint), /Renamed "Kale #veg" to "Curly kale #veg"/);
      assert.equal((await ev(s4.focus)).c, '1', 'Tab moved on to the next cell of the row');
      await blurUndo();
      assert.deepEqual(await ev(s4.list), ['Kale #veg', 'Chard', 'Beans'], 'one undo puts the old name back');

      // Move: Alt+Up on Chard swaps it above Kale in the LIST, and focus follows it.
      await cellOf(pg, 'Chard', 1).click();
      await pg.keyboard.press('Alt+ArrowUp'); await settle(pg);
      assert.deepEqual(await ev(s4.list), ['Chard', 'Kale #veg', 'Beans'], 'the point moved in the outline');
      let f = await ev(s4.focus);
      assert.deepEqual([f.title, f.c], ['Chard', '1'], 'focus stayed on the moved point, same column');
      assert.match(await ev(s4.hint), /Moved "Chard" up in Crops/);
      await pg.keyboard.press('Alt+ArrowUp'); await settle(pg);
      assert.match(await ev(s4.hint), /Already the first point/, 'a move past the edge says why');
      assert.ok(await ev(() => !!root.children[0].children[0].qbase), 'the table itself stays the first point');
      await blurUndo();
      assert.deepEqual(await ev(s4.list), ['Kale #veg', 'Chard', 'Beans'], 'one undo restores the order');

      // Add: Tab past the last cell makes a point at the end of the list and lands in its Name cell.
      await cellOf(pg, 'Beans', 1).click();
      await pg.keyboard.press('Tab'); await settle(pg);
      f = await ev(s4.focus);
      assert.equal(f.c, '0', 'the caret is in the new row');
      assert.equal((await ev(s4.list)).length, 4, 'a point was added to the list');
      assert.match(await ev(s4.hint), /Added a point to Crops/);
      await type('Peas'); await pg.keyboard.press('Tab'); await type('6'); await pg.keyboard.press('Enter');
      await settle(pg);
      const peas = await ev(() => { const n = root.children[0].children.at(-1); return [n.text.trim(), n.props.find(p => p.key === 'beds')?.val]; });
      assert.deepEqual(peas, ['Peas', '6'], 'typing the new row fills the point and its property');
      for (let i = 0; i < 3; i++) await blurUndo();
      assert.deepEqual(await ev(s4.list), ['Kale #veg', 'Chard', 'Beans'], 'undo walks the add back out');

      // Sorted: reorder means document order, so the move refuses and says how to get it back.
      await ev(() => { const b = root.children[0].children[0]; b.qbase.sort = { col: 1, dir: 'asc' }; markDirty(); render(); });
      await settle(pg);
      await cellOf(pg, 'Kale', 1).click();
      await pg.keyboard.press('Alt+ArrowUp'); await settle(pg);
      assert.deepEqual(await ev(s4.list), ['Kale #veg', 'Chard', 'Beans'], 'a sorted table does not move points');
      assert.match(await ev(s4.hint), /sorted by beds\. Clear the sort/);
      assert.deepEqual(pageErrors(), []);
    } finally { await pg.close(); }
  });

  // #1704 (panel #9): a list's table view had no arrow grammar, so ArrowUp, the edge ArrowDowns and
  // Shift+Tab from the first cell dropped focus to <body>; and a Name or date edit reached the point
  // but its outline row kept the old text until someone clicked into it. Driven with real keys,
  // asserting where focus LANDED and what the outline row SAYS after each commit.
  test('#1704 a list table view: arrows and Shift+Tab keep focus in the grid, and a commit repaints the outline row', { skip: skip() }, async () => {
    const pg = await fresh();
    try {
      await pg.evaluate(o => { adoptDoc(fromOpml(o)); const l = root.children[0];
        l.children.forEach(n => setDateProp(n, 'due', '2026-12-01')); render();
        createListTableView(l, listTableSpec(l, knownStates(root)).cols); }, SLICE4_OPML);
      await settle(pg);
      const at = () => pg.evaluate(() => { const a = document.activeElement;
        return a.matches('.mt-qsort') ? 'head:' + a.dataset.c : a.matches('td.mt-cell') ? nodeById(a.closest('tr').dataset.nid).text.split(' ')[0] + ':' + a.dataset.c
          : a.matches('.node-content') ? 'point:' + a.innerText.trim() : a.tagName; });
      const key = async k => { await pg.keyboard.press(k); await settle(pg); return at(); };
      const dueC = await pg.evaluate(() => String(qbaseColList(root.children[0].children[0].qbase.cols).findIndex(x => x.field.trim() === 'due')));
      assert.notEqual(dueC, '-1', 'the table has a due column');

      await cellOf(pg, 'Kale', 0).click();
      assert.equal(await key('ArrowUp'), 'head:0', 'ArrowUp from the first row reaches its sort header');
      assert.equal(await key('ArrowDown'), 'Kale:0', 'and ArrowDown comes back');
      assert.equal(await key('ArrowDown'), 'Chard:0', 'down a row');
      await cellOf(pg, 'Beans', 0).click();
      assert.equal(await key('ArrowDown'), 'point:Kale #veg', 'down past the last row leaves for the next point, not <body>');
      await cellOf(pg, 'Kale', 0).click();
      assert.equal(await key('Shift+Tab'), 'head:' + dueC, 'Shift+Tab from the first cell reaches the header, not <body>');
      await pg.keyboard.press('Enter'); await settle(pg);   // the header still sorts from here
      assert.ok((await at()).startsWith('head:'), 'Enter on the header keeps focus there');
      await pg.evaluate(() => { delete root.children[0].children[0].qbase.sort; markDirty(); render(); });
      await settle(pg);

      const row = t => pg.evaluate(t => { const n = root.children[0].children.find(n => n.text.startsWith(t));
        const d = document.querySelector(`.node[data-id="${n.id}"]`);
        return [d.querySelector(':scope > .node-row > .node-content').innerText.trim(),
          d.querySelector(':scope > .node-row > .props-area')?.innerText.replace(/\s+/g, ' ').trim() || '']; }, t);
      await cellOf(pg, 'Chard', 0).click();
      await pg.keyboard.press('End'); await pg.keyboard.type('s'); await pg.keyboard.press('Enter');
      await settle(pg);
      assert.equal(await at(), 'Beans:0', 'Enter moved down a row');
      assert.match((await row('Chards'))[0], /^Chards/, 'the renamed point\'s outline row reads the new name while focus stays in the grid');
      const dueWas = (await row('Beans'))[1];
      await cellOf(pg, 'Beans', dueC).click();
      await pg.keyboard.press('Control+a'); await pg.keyboard.type('2026-12-03'); await pg.keyboard.press('Shift+Enter');
      await settle(pg);
      assert.equal(await pg.evaluate(() => root.children[0].children.at(-1).props.find(p => p.key === 'due')?.val), '2026-12-03');
      const dueNow = (await row('Beans'))[1];
      assert.ok(/due/.test(dueNow) && dueNow !== dueWas, `the outline row's due chip shows the new date on the same commit: ${dueWas} -> ${dueNow}`);
      assert.deepEqual(pageErrors(), []);
    } finally { await pg.close(); }
  });

  // #1778 (panel #10): a cell commit repainted the SOURCE row (#1704) but not its readers, so the
  // list heading's `{= sum(hours)}` and the table caption repeating it kept the old total for as long
  // as focus stayed in the grid. Driven: commit a cell with Enter, stay in the grid, read the heading.
  test('#1778 a table view cell commit repaints the list total and the caption while focus stays in the grid', { skip: skip() }, async () => {
    const pg = await fresh();
    try {
      await pg.evaluate(() => { adoptDoc(fromOpml('<?xml version="1.0"?><opml version="2.0"><head><title>W</title></head><body>'
        + '<outline text="Week {= sum(hours)}"><outline text="A {prop hours: 2:30}"/><outline text="B {prop hours: 0:45}"/></outline></body></opml>'));
        render(); const l = root.children[0]; createListTableView(l, listTableSpec(l, knownStates(root)).cols); });
      await settle(pg);
      const hc = await pg.evaluate(() => String(qbaseColList(root.children[0].children[0].qbase.cols).findIndex(x => x.field.trim() === 'hours')));
      assert.notEqual(hc, '-1', 'the table has an hours column');
      const head = () => pg.evaluate(() => document.querySelector(`.node-content[data-id="${root.children[0].id}"]`).innerText.trim());
      const cap = () => pg.evaluate(() => document.querySelector('.md-table-host').innerText);
      assert.match(await head(), /3:15/, 'the total before');
      await cellOf(pg, 'B', hc).click();
      await pg.keyboard.press('Control+a'); await pg.keyboard.type('1:00'); await pg.keyboard.press('Enter');
      await settle(pg);
      assert.ok(await pg.evaluate(() => !!document.activeElement.closest('.md-table-host')), 'focus stayed in the grid');
      assert.match(await head(), /3:30/, 'the heading total reads the committed cell');
      assert.ok(!/3:15/.test(await cap()), 'and nothing in the table still shows the old total');
      assert.match(await pg.evaluate(() => document.querySelector('.mt-qbase-head').getAttribute('aria-label')), /^Table view: Points in Week 3:30\. /,
        'and its spoken label says the new total too');

      // The sibling: an authored base that projects variables. `{= Orc.HP + 0}` elsewhere read 12 until focus left.
      await pg.evaluate(() => { const bs = mkNode('| Name | HP |\n| --- | --- |\n| Orc | 12 |\n| Goblin | 7 |', 'base'); bs.varbase = {};
        root.children = [bs, mkNode('Orc has {= Orc.HP + 0}')];
        markDirty(); buildIndex(root, null); promoteLoadedShorthand(root); buildIndex(root, null); render(); });
      await settle(pg);
      const reader = () => pg.evaluate(() => document.querySelector(`.node-content[data-id="${root.children[1].id}"]`).innerText.replace(/\s+/g, ' '));
      assert.match(await reader(), / 12$/, 'the reader before');
      await pg.locator('.md-table-host td.mt-cell').filter({ hasText: /^12$/ }).first().click();
      await pg.keyboard.press('Control+a'); await pg.keyboard.type('20'); await pg.keyboard.press('Enter');
      await settle(pg);
      assert.ok(await pg.evaluate(() => !!document.activeElement.closest('.md-table-host')), 'focus stayed in the authored grid');
      assert.match(await reader(), / 20$/, 'the point reading Orc.HP shows the committed cell');
      assert.deepEqual(pageErrors(), []);
    } finally { await pg.close(); }
  });

  // #1707: a query base had no Column menu, so a formula column could not be rounded or shown as h:mm,
  // and the dimmed Calendar sent the user to a menu that was not there. Driven: Shift+F10 and right-click
  // on a header open the menu, Number format applies, and Edit query's Save keeps the format.
  test('#1707 a table view column has a Column menu: Number format rounds a formula column, and Calendar names its door', { skip: skip() }, async () => {
    const pg = await fresh();
    try {
      await pg.evaluate(() => { adoptDoc(fromOpml('<?xml version="1.0"?><opml version="2.0"><head><title>S</title></head><body>'
        + '<outline text="## Station 4"><outline text="A {prop hours: 38:30}"/><outline text="B {prop hours: 41:20}"/></outline></body></opml>'));
        render(); const l = root.children[0]; createListTableView(l, listTableSpec(l, knownStates(root)).cols);
        const qb = l.children[0].qbase; qb.cols.push({ name: 'Short', field: '= 36 - hours' }); markDirty(); render(); });
      await settle(pg);
      const c = await pg.evaluate(() => String(root.children[0].children[0].qbase.cols.length - 1));
      const col = () => pg.evaluate(c => [...document.querySelectorAll(`.md-table-host tr[data-nid] td.mt-cell[data-c="${c}"]`)].map(td => td.innerText.trim()), c);
      const items = () => pg.evaluate(() => getComputedStyle(document.getElementById('mt-colpanel')).display === 'none' ? []
        : [...document.querySelectorAll('#mt-colpanel .mt-col-item .mt-col-item-label')].map(x => x.textContent.trim()));
      assert.deepEqual(await col(), ['-2.5', '-5.3333333'], 'the bare result before');
      assert.match(await pg.locator('.mt-view-btn[data-view="calendar"]').getAttribute('title'), /^Show a date column like due to use Calendar \(Edit query, Show as columns\)$/,
        'the dimmed Calendar names the door a table view has');

      await pg.locator(`.mt-qsort[data-c="${c}"]`).focus();
      await pg.keyboard.press('Shift+F10'); await settle(pg);
      assert.deepEqual(await items(), ['Number format…', 'Edit columns…'], 'Shift+F10 on a formula header opens its Column menu');
      await pg.keyboard.press('Escape'); await settle(pg);
      await pg.locator('.mt-qsort[data-c="0"]').click({ button: 'right' }); await settle(pg);
      assert.deepEqual(await items(), ['Edit columns…'], 'right-click opens it too; a title column has no number format');
      assert.equal(await pg.evaluate(() => root.children[0].children[0].qbase.sort), undefined, 'and a right-click does not sort');
      await pg.keyboard.press('Escape'); await settle(pg);

      await pg.locator(`.mt-qsort[data-c="${c}"]`).click({ button: 'right' }); await settle(pg);
      await pg.locator('#mt-colpanel .mt-col-item').filter({ hasText: 'Number format' }).click(); await settle(pg);
      await pg.locator('#io-fld-decimals').fill('1');
      await pg.locator('#io-card').getByRole('button', { name: 'Apply', exact: true }).click(); await settle(pg);
      assert.deepEqual(await col(), ['-2.5', '-5.3'], 'Decimal places rounds the column');

      await pg.evaluate(() => editQBase(root.children[0].children[0])); await settle(pg);
      await pg.locator('#io-card').getByRole('button', { name: 'Save', exact: true }).click(); await settle(pg);
      assert.deepEqual(await col(), ['-2.5', '-5.3'], 'an Edit query Save keeps the format');
      const opml = await pg.evaluate(() => toOpml(root));
      assert.match(opml, /&quot;fmt&quot;:\{&quot;decimals&quot;:1\}/, 'and it rides the _qbase attribute on save');
      assert.deepEqual(pageErrors(), []);
    } finally { await pg.close(); }
  });

  // #1691: a header sort and an editor Save (where the column ticks land) recorded no undo step, so
  // Ctrl+Z after either undid the step BEFORE it. On a table just made with + Table view, that was the
  // table itself: driven on main, Ctrl+Z after a header sort deleted the whole table.
  test('#1691 one Ctrl+Z reverses a header sort and an editor Save, and the table stays', { skip: skip() }, async () => {
    const pg = await fresh();
    try {
      await slice4Table(pg);
      const st = () => pg.evaluate(() => { const b = root.children[0].children[0];
        return { table: !!b?.qbase, sort: b?.qbase?.sort || null, cols: b?.qbase?.cols.map(c => c.field).join(',') }; });
      const before = await st();
      assert.deepEqual([before.table, before.sort], [true, null], 'the fixture: a table view, unsorted');

      await pg.locator('.mt-qsort[data-c="1"]').click(); await settle(pg);
      assert.deepEqual((await st()).sort, { col: 1, dir: 'asc' }, 'precondition: the press sorted');
      await pg.evaluate(() => document.activeElement?.blur());
      await pg.keyboard.press('Control+z'); await settle(pg);
      assert.deepEqual(await st(), before, 'one undo reverts the sort and leaves the table in place');

      // The editor: untick a column and Save, then undo.
      await pg.evaluate(() => editQBase(root.children[0].children[0])); await settle(pg);
      await pg.locator('#io-card').getByRole('checkbox', { name: 'beds', exact: true }).uncheck();
      await pg.locator('#io-card').getByRole('button', { name: 'Save', exact: true }).click();
      await settle(pg);
      assert.equal((await st()).cols, 'title', 'precondition: Save dropped the unticked column');
      await pg.evaluate(() => document.activeElement?.blur());
      await pg.keyboard.press('Control+z'); await settle(pg);
      assert.deepEqual(await st(), before, 'one undo reverts the Save and leaves the table in place');
      assert.deepEqual(pageErrors(), []);
    } finally { await pg.close(); }
  });

  test('table view slice 4: the row handle and Shift+F10 open the same row menu', { skip: skip() }, async () => {
    const pg = await fresh();
    try {
      await slice4Table(pg);
      const ev = fn => pg.evaluate(fn);
      const items = () => ev(() => [...document.querySelectorAll('#mt-colpanel.on [role=menuitem]')].map(i => i.innerText.trim()));
      // pointer: the handle of Kale's row
      const kaleId = await ev(() => root.children[0].children[1].id);
      await pg.hover(`tr[data-nid="${kaleId}"]`);
      await pg.click(`tr[data-nid="${kaleId}"] th.mt-rowh`);
      await settle(pg);
      assert.deepEqual(await items(), ['At the end of the list', 'Move up', 'Move down', 'Delete point']);
      await pg.locator('#mt-colpanel [role=menuitem]', { hasText: 'Move down' }).dispatchEvent('mousedown');
      await settle(pg);
      assert.deepEqual(await ev(s4.list), ['Chard', 'Kale #veg', 'Beans'], 'the menu moved the point');
      // keyboard: Shift+F10 on a cell, focus lands inside the menu, Enter adds at the end
      await cellOf(pg, 'Beans', 1).click();
      await pg.keyboard.press('Shift+F10'); await settle(pg);
      assert.equal(await ev(() => document.activeElement?.getAttribute('role')), 'menuitem', 'focus is in the menu');
      assert.equal(await ev(() => document.activeElement.innerText.trim()), 'At the end of the list');
      await pg.keyboard.press('Enter'); await settle(pg);
      assert.equal((await ev(s4.list)).length, 4, 'the keyboard added a point');
      assert.ok((await ev(s4.focus)).nid, 'and the caret is in the table, on the new row');
      // the + Add door shares the add path, so it is one undo step too (it had none)
      await ev(() => document.activeElement?.blur());
      await pg.keyboard.press('Control+z'); await settle(pg);
      assert.equal((await ev(s4.list)).length, 3, 'undo removes the added point');
      assert.deepEqual(pageErrors(), []);
    } finally { await pg.close(); }
  });

  // #1939: the row menu deletes the POINT through the outline's path. Driven: what left the list, where
  // focus landed (the next row AS SHOWN, the previous at the end, the add door when empty), what the flash
  // said, and that one Ctrl+Z brings it back.
  test('#1939 table view: Delete point removes the point, lands on the next row, and undo restores it', { skip: skip() }, async () => {
    const pg = await fresh();
    try {
      await slice4Table(pg);
      const ev = fn => pg.evaluate(fn);
      const del = async () => { await pg.locator('#mt-colpanel [role=menuitem]', { hasText: 'Delete point' }).dispatchEvent('mousedown'); await settle(pg); };
      const undo = async () => { await ev(() => document.activeElement?.blur()); await pg.keyboard.press('Control+z'); await settle(pg); };

      // Shift+F10 on Kale's beds cell, Delete point: gone from the list, focus on Chard's beds cell.
      await cellOf(pg, 'Kale', 1).click();
      await pg.keyboard.press('Shift+F10'); await settle(pg);
      await del();
      assert.deepEqual(await ev(s4.list), ['Chard', 'Beans'], 'the point left the list');
      let f = await ev(s4.focus);
      assert.deepEqual([f.title, f.c], ['Chard', '1'], 'focus on the next row, same cell');
      assert.match(await ev(s4.hint), /Deleted "Kale #veg" from Crops\. /, 'the flash names the point');
      await undo();
      assert.deepEqual(await ev(s4.list), ['Kale #veg', 'Chard', 'Beans'], 'one undo restores it');

      // Sorted by beds descending (Kale 4, Beans 3, Chard 2): after Beans comes Chard, though Beans is last in the list.
      // Chard carries a child, which goes with it as in the outline, and the flash counts it.
      await ev(() => { const l = root.children[0]; l.children[0].qbase.sort = { col: 1, dir: 'desc' };
        l.children[2].children.push(mkNode('Sown late')); buildIndex(root, null); markDirty(); render(); });
      await settle(pg);
      const beansId = await ev(() => root.children[0].children[3].id);   // the middle row as shown, the last in the list
      await pg.hover(`tr[data-nid="${beansId}"]`); await pg.click(`tr[data-nid="${beansId}"] th.mt-rowh`); await settle(pg);
      await del();
      f = await ev(s4.focus);
      assert.equal(f.title, 'Chard', 'the next row in the sorted table, not in the list');
      await cellOf(pg, 'Chard', 0).click();
      await pg.keyboard.press('Shift+F10'); await settle(pg);
      await del();
      assert.deepEqual(await ev(s4.list), ['Kale #veg'], 'the last row as shown went');
      assert.equal((await ev(s4.focus)).title, 'Kale #veg', 'the last row lands on the previous');
      assert.match(await ev(s4.hint), /Deleted "Chard" and the 1 point under it from Crops/, 'children go with their point');

      // The last one: the table is empty, focus is on its last header, and Tab there adds a point.
      await cellOf(pg, 'Kale', 0).click();
      await pg.keyboard.press('Shift+F10'); await settle(pg);
      await del();
      assert.deepEqual(await ev(s4.list), [], 'the table is empty');
      assert.ok(await ev(() => document.activeElement.matches('.mt-qsort') && !document.activeElement.closest('th').nextElementSibling), 'focus on the last header');
      assert.match(await ev(s4.hint), /The table is empty: press Tab to add a point/);
      await pg.keyboard.press('Tab'); await settle(pg);
      assert.equal((await ev(s4.list)).length, 1, 'Tab added a point');
      assert.ok((await ev(s4.focus)).nid, 'and the caret is in its row');
      assert.deepEqual(pageErrors(), []);
    } finally { await pg.close(); }
  });

  test('table view slice 4: a list table with row handles stays on a 320px and a 375px screen', { skip: skip() }, async () => {
    const pg = await fresh();
    try {
      for (const w of [320, 375]) {
        await pg.setViewportSize({ width: w, height: 800 });
        await slice4Table(pg);
        const r = await pg.evaluate(() => ({ scroll: document.documentElement.scrollWidth > innerWidth,
          handles: document.querySelectorAll('.md-table-host th.mt-rowh[data-r]').length }));
        assert.equal(r.handles, 3, 'each row carries its handle');
        assert.equal(r.scroll, false, 'the page does not scroll sideways at ' + w + 'px');
      }
      assert.deepEqual(pageErrors(), []);
    } finally { await pg.close(); }
  });

  // table-view-proposal.md slice 3 -- choose a list's table columns by ticking. Before: the only way
  // to drop `yield` or add the one-off `note` was to edit the columns textarea's mini-language by hand.
  // Driven both ways: the strip is clicked open, Tab reaches a box and Space ticks it (focus and
  // `checked` watched, and the textarea moves with it), a pointer click unticks another, typing in the
  // textarea re-ticks the box, and Save changes the GRID, not just the dialog.
  test('table view: the query editor picks the columns of a list with checkboxes, by key and by pointer', { skip: skip() }, async () => {
    const pg = await fresh();
    try {
      await pg.evaluate(() => { adoptDoc(fromOpml('<?xml version="1.0"?><opml version="2.0"><head><title>F</title></head><body>' +
        '<outline text="## Crops"><outline text="Kale {prop beds: 4} {prop yield: 30} {prop note: slugs}"/><outline text="Chard {prop beds: 2} {prop yield: 12}"/></outline>' +
        '</body></opml>')); render(); });
      await settle(pg);
      await pg.evaluate(() => [...document.querySelectorAll('.addrow-affordance')].find(d => d.textContent.trim() === '+ Table view').click());
      await settle(pg);
      await pg.locator('.mt-qbase-head').first().dispatchEvent('mousedown');
      await settle(pg);
      const box = name => pg.getByRole('group', { name: 'Show as columns' }).getByRole('checkbox', { name, exact: true });
      const state = () => pg.evaluate(() => ({
        boxes: [...document.querySelectorAll('.io-checks input')].map(b => [b.labels[0].textContent, b.checked]),
        cols: document.getElementById('io-fld-cols').value,
        focus: document.activeElement?.labels?.[0]?.textContent || document.activeElement?.id || null,
      }));
      let s = await state();
      assert.deepEqual(s.boxes, [['beds', true], ['yield', true], ['note', false]],
        'one box per key, the shape first and the one-off note after, ticked exactly when shown');

      // keyboard: Tab from the last ticked box reaches note; Space ticks it.
      await box('yield').focus(); await pg.keyboard.press('Tab');
      s = await state();
      assert.equal(s.focus, 'note', 'Tab walks the boxes in order');
      await pg.keyboard.press('Space');
      s = await state();
      assert.deepEqual(s.boxes.find(b => b[0] === 'note'), ['note', true], 'Space ticks it');
      assert.equal(s.cols, 'Name: title\nbeds\nyield\nnote', 'and the columns text gains its line');
      assert.equal(await box('note').isChecked(), true, 'the accessibility tree reports it checked, under its own name');

      // pointer: clicking the label unticks yield, and the text loses exactly that line.
      await pg.locator('.io-checks label', { hasText: /^yield$/ }).click();
      s = await state();
      assert.deepEqual(s.boxes.find(b => b[0] === 'yield'), ['yield', false]);
      assert.equal(s.cols, 'Name: title\nbeds\nnote');

      // the reverse door: typing the line back in re-ticks the box (one source of truth).
      await pg.locator('#io-fld-cols').focus(); await pg.keyboard.press('Control+End'); await pg.keyboard.type('\nyield');
      s = await state();
      assert.deepEqual(s.boxes.find(b => b[0] === 'yield'), ['yield', true], 'typing a column ticks its box');
      await box('yield').focus(); await pg.keyboard.press('Space');   // and drop it again from the keyboard

      await pg.keyboard.press('Enter');   // Enter on a box saves, like every dialog field
      await settle(pg);
      const grid = await pg.evaluate(() => [...document.querySelector('.md-table-host').querySelectorAll('tr')]
        .map(tr => [...tr.children].filter(td => !td.classList.contains("mt-rowh")).map(td => td.innerText.trim())));
      assert.deepEqual(grid, [['Name', 'beds', 'note'], ['Kale', '4', 'slugs'], ['Chard', '2', '']], 'the grid shows the ticked columns');
      assert.deepEqual(pageErrors(), []);
    } finally { await pg.close(); }
  });

  // The picker on a phone: the boxes wrap inside the dialog at 320px and 375px, no sideways scroll.
  test('table view: the column picker fits a 320px and a 375px screen', { skip: skip() }, async () => {
    const pg = await fresh();
    try {
      for (const width of [320, 375]) {
        await pg.setViewportSize({ width, height: 800 });
        await pg.evaluate(() => { closeIo(); adoptDoc(fromOpml('<?xml version="1.0"?><opml version="2.0"><head><title>F</title></head><body>' +
          '<outline text="## Crops"><outline text="Kale {prop beds: 4} {prop yield: 30} {prop sowing_window_weeks: 6} {prop companion_planting_notes: x}"/>' +
          '<outline text="Chard {prop beds: 2} {prop yield: 12} {prop sowing_window_weeks: 3} {prop companion_planting_notes: y}"/></outline>' +
          '</body></opml>')); render(); });
        await settle(pg);
        await pg.evaluate(() => [...document.querySelectorAll('.addrow-affordance')].find(d => d.textContent.trim() === '+ Table view').click());
        await settle(pg);
        await pg.locator('.mt-qbase-head').first().dispatchEvent('mousedown');
        await settle(pg);
        const r = await pg.evaluate(() => {
          const opts = [...document.querySelectorAll('.io-checks-opt')];
          const card = document.getElementById('io-card');
          const cr = card.getBoundingClientRect();
          return { n: opts.length, off: opts.filter(o => o.getBoundingClientRect().right > Math.min(innerWidth, cr.right) + 0.5).map(o => o.textContent),
            scroll: document.documentElement.scrollWidth > innerWidth, cardScroll: card.scrollWidth > card.clientWidth };
        });
        assert.equal(r.n, 4, `${width}px: four boxes`);
        assert.deepEqual(r.off, [], `${width}px: no box runs past the dialog`);
        assert.equal(r.scroll, false, `${width}px: no sideways page scroll`);
        assert.equal(r.cardScroll, false, `${width}px: the dialog does not scroll sideways`);
      }
    } finally { await pg.close(); }
  });
}
