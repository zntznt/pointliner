// How every dialog on the shared card opens, leaves and hands focus back, recorded before the move to one
// owner of that state. The cells hold what the app DOES, quirks included, so a move that changes one is
// a bug in the move. Nothing here names the state itself: only what a person could notice.
import assert from 'node:assert/strict';

export function registerDialogLifecycleTests({ test, skip, fresh, waitFn, seedOverlays, drivers }) {
  const answer = js => `${js}.then(v => { __life.said = String(v); })`;
  // name: [how it opens, its close button, the label of its dismiss button]
  const DIALOGS = {
    'refile': [drivers.openRefileDialog, '.io-close', 'Cancel'],
    'bulk refile': [drivers.openBulkRefileDialog, '.io-close', 'Cancel'],
    'tags': [drivers.openTagBrowser, '.io-close', 'Close'],
    'add an inbox': ['openCaptureDialog(); captureAddInbox()', '.io-close', 'Cancel'],
    'calendar check': [drivers.openCalendarAuditConfirm, '.io-close', 'Cancel'],
    'templates': [drivers.openTemplatePicker, '.io-close', 'Close'],
    'packs': [drivers.openDataPackManager, '.io-close', 'Close'],
    'folder documents': [drivers.openWorkspaceSwitcher, '.io-close', 'Close'],
    'broken links': [drivers.showBrokenLinksReport, '.io-close', 'Close'],
    'gallery': [drivers.openStarterGallery, '.io-close', 'Close'],
    'guide': ['openGuide()', '.guide-close', null],
    'confirm': [answer(drivers.openConfirmDialog), '.io-close', 'Cancel'],
    'changed on disk': [answer(drivers.openReconcileDialog), '.io-close', null],
    'shared identity': [answer(drivers.openDupDocIdDialog), '.io-close', 'Not now'],
    'File menu': ['openFileMenu()', '#fm-close', null],
    'All commands': ['launchBuilder()', '.guide-close', null],
    'the shell': [drivers.openInsertDialog, '.io-close', 'Cancel'],
  };
  const frames = pg => pg.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => r())))));
  // A clean document with the caret two letters into the second point ("Costs"), or at the end of the fourth.
  const start = async (pg, row = 1, at = 2) => {
    await pg.evaluate(() => {
      if (!window.__life) {
        window.__life = {};
        const real = closeIo;
        window.closeIo = (...a) => { __life.closes++; return real(...a); };
      }
      closeIo(); closeFileMenu(); closeCapture(); clearSelection(); commitActiveEdit(); document.activeElement?.blur(); chromeReturn = null;
    });
    await seedOverlays(pg);
    await place(pg, row, at);
    await pg.evaluate(() => { __life.closes = 0; __life.said = undefined; });
  };
  const place = async (pg, row, at) => {
    await pg.evaluate(({ row, at }) => focusNodeAtOffset(root.children[row].id, at), { row, at });
    await frames(pg);
  };
  const run = async (pg, js) => {
    await pg.evaluate(`{ const [n, list, cited, deck, b, q] = root.children, el = document.querySelector('.node-content'); ${js}; void 0; }`);
    await frames(pg);
  };
  const up = pg => waitFn(pg, () => ioBack.classList.contains('on') && (ioCard.childElementCount > 0 || fileMenu.classList.contains('on')), null, 5000);
  // "point@5 x1 later": where focus and the caret are, how many times the card was closed, what a question answered.
  const state = async pg => {
    await frames(pg);
    return pg.evaluate(() => {
      const a = document.activeElement, id = a.dataset?.id;
      const who = a === document.body ? 'page' : id && id === root.children[1].id ? 'point' : id && id === root.children[3].id ? 'next point'
        : a.id || String(a.className).split(' ')[0] || a.tagName;
      const open = [ioBack.classList.contains('on') && 'backdrop', ioCard.childElementCount && 'card', ioCard.getAttribute('aria-label') && 'name',
        fileMenu.classList.contains('on') && 'File menu'].filter(Boolean);
      return who + (a.dataset?.editing ? '@' + getCaretOffset(a) : '') + ' x' + __life.closes
        + (__life.said === undefined ? '' : ' ' + __life.said) + (open.length ? ' [left: ' + open.join(', ') + ']' : '');
    });
  };
  const leave = {
    Escape: pg => pg.keyboard.press('Escape'),
    backdrop: pg => pg.mouse.click(4, 400),
    'the X': (pg, [, x]) => pg.locator(x.startsWith('#') ? x : '#io-card ' + x).click(),
    button: (pg, [, , label]) => pg.locator('#io-card .io-foot button', { hasText: new RegExp('^' + label + '$') }).click(),
  };
  const differ = (seen, want, usual) => Object.entries(seen).flatMap(([name, row]) => Object.entries(row)
    .filter(([how, got]) => got !== (want[name]?.[how] ?? usual)).map(([how, got]) => `${name}, ${how}: "${got}", expected "${want[name]?.[how] ?? usual}"`));

  test('the pack dialog leaves Escape and Tab to the IME until composition ends', { skip: skip() }, async () => {
    const pg = await fresh();
    await start(pg); await run(pg, drivers.openDataPackManager); await up(pg);
    await pg.locator('#io-card .io-foot .primary').click();
    await frames(pg);
    const press = (key, flags = {}) => pg.evaluate(init =>
      document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init })),
    { key, ...flags });
    const name = '#pack-fld-0', save = '#io-card .io-foot .primary';
    for (const flags of [{ isComposing: true }, { keyCode: 229 }]) {
      await pg.focus(name);
      assert.equal(await press('Escape', flags), true);
      assert.ok(await pg.evaluate(sel => document.activeElement.matches(sel), name));
      await pg.focus(save);   // last stop: ordinary Tab wraps
      assert.equal(await press('Tab', flags), true);
      assert.ok(await pg.evaluate(sel => document.activeElement.matches(sel), save));
      await pg.evaluate(() => document.activeElement.blur());   // document capture would relay Escape
      assert.equal(await press('Escape', flags), true);
      assert.ok(await pg.evaluate(() => ioBack.classList.contains('on')));
    }
    // Before composition starts, a 229 key must not type through the window.
    for (const key of ['Process', 'Escape']) {
      await place(pg, 1, 2);
      assert.ok(await pg.evaluate(() => !!document.activeElement.closest('#outline')));
      assert.equal(await press(key, { keyCode: 229 }), false);
      assert.ok(await pg.evaluate(() => ioBack.classList.contains('on') && ioCard.contains(document.activeElement)));
    }
    await pg.focus(save);
    assert.equal(await press('Tab'), false);
    assert.ok(await pg.evaluate(() => ioCard.querySelector('.io-head').contains(document.activeElement)));
    await pg.focus(name);
    assert.equal(await press('Escape'), false);
    assert.equal(await state(pg), 'point@5 x1');
    await pg.close();
  });

  test('every way out of every dialog closes it once and puts focus back where it was', { skip: skip() }, async () => {
    const pg = await fresh(), seen = {};
    for (const [name, d] of Object.entries(DIALOGS)) for (const [how, go] of Object.entries(leave)) {
      if (how === 'button' && !d[2]) continue;
      await start(pg); await run(pg, d[0]); await up(pg);
      await go(pg, d);
      (seen[name] ??= {})[how] = await state(pg);
    }
    const bad = differ(seen, {
      'add an inbox': { Escape: 'cap-input x1', button: 'cap-input x1' },   // back to capture; the backdrop and the X go to the point
      'guide': { Escape: 'point@2 x1', backdrop: 'point@2 x1', 'the X': 'point@2 x1' },
      'All commands': { Escape: 'point@2 x1', backdrop: 'point@2 x1', 'the X': 'point@2 x1' },
      'confirm': { Escape: 'point@5 x1 false', backdrop: 'point@5 x1 false', 'the X': 'point@5 x1 false', button: 'point@5 x1 false' },
      'changed on disk': { Escape: 'point@5 x1 later', backdrop: 'point@5 x1 later', 'the X': 'point@5 x1 later' },
      'shared identity': { Escape: 'point@5 x1 null', backdrop: 'point@5 x1 null', 'the X': 'point@5 x1 null', button: 'point@5 x1 null' },
      'File menu': { Escape: 'point@2 x0', backdrop: 'logo-btn x0', 'the X': 'logo-btn x0' },
    }, 'point@5 x1');
    assert.equal(bad.length, 0, '\n' + bad.join('\n'));
    await pg.close();
  });

  test('a dialog drawn again, or opened over another, closes once and answers the one below', { skip: skip() }, async () => {
    const pg = await fresh(), seen = {};
    const over = { again: null, 'under a question': drivers.openConfirmDialog, 'under a form': drivers.openInsertDialog };
    for (const [name, d] of Object.entries(DIALOGS)) for (const [how, js] of Object.entries(over)) {
      await start(pg); await run(pg, d[0]); await up(pg);
      await run(pg, js || d[0]);
      if (await pg.evaluate(() => ioBack.classList.contains('on'))) await pg.keyboard.press('Escape');
      (seen[name] ??= {})[how] = await state(pg);
      if (name === 'File menu' && how === 'under a question') {
        // The question owns the first Escape. Only a second press leaves File for the original caret.
        assert.equal(seen[name][how], 'fm-search x1 [left: File menu]');
        await pg.keyboard.press('Escape');
        seen[name][how] = await state(pg);
      }
    }
    // A form's fields answer Escape themselves, so the X is what shows whose cancel is live.
    for (const name of ['confirm', 'changed on disk', 'shared identity']) {
      await start(pg); await run(pg, DIALOGS[name][0]); await up(pg);
      await run(pg, drivers.openInsertDialog); await leave['the X'](pg, DIALOGS['the shell']);
      seen[name]['under a form, by the X'] = await state(pg);
    }
    // A question reads its focus target after it has emptied the card, so the one below is lost; a form keeps it.
    const want = Object.fromEntries(Object.keys(DIALOGS).map(name => [name, { 'under a question': 'page x1' }]));
    for (const name of ['refile', 'bulk refile', 'tags', 'calendar check', 'gallery']) want[name].again = 'page x1';
    want['add an inbox'].again = 'cap-input x1';
    for (const [name, said] of [['confirm', 'false'], ['changed on disk', 'later'], ['shared identity', 'null']])
      want[name] = { again: 'page x1 ' + said, 'under a question': 'page x1 ' + said, 'under a form': 'point@5 x1 ' + said, 'under a form, by the X': 'point@5 x1 ' + said };
    want.guide = { again: 'point@2 x1', 'under a question': 'page x1', 'under a form': 'sc-toggle x1' };
    want['File menu'] = { again: 'point@2 x0', 'under a question': 'point@2 x1', 'under a form': 'logo-btn x1 [left: File menu]' };
    want['All commands'] = { again: 'point@2 x1', 'under a question': 'point@5 x2', 'under a form': 'point@5 x2' };
    const bad = differ(seen, want, 'point@5 x1');
    assert.equal(bad.length, 0, '\n' + bad.join('\n'));
    await pg.close();
  });

  test('a closed dialog leaves nothing behind for the next one', { skip: skip() }, async () => {
    const pg = await fresh(), seen = {};
    for (const [name, d] of Object.entries(DIALOGS)) for (const then of ['a stray close', 'a form']) {
      await start(pg); await run(pg, d[0]); await up(pg);
      await pg.keyboard.press('Escape'); await frames(pg);
      await place(pg, 3, 1); await pg.evaluate(() => { __life.closes = 0; __life.said = undefined; });
      if (then === 'a form') { await run(pg, drivers.openInsertDialog); await up(pg); await pg.keyboard.press('Escape'); }
      else await pg.evaluate(() => closeIo());
      (seen[name] ??= {})['then ' + then] = await state(pg);
    }
    const stray = Object.fromEntries(Object.keys(DIALOGS).map(name => [name, { 'then a stray close': 'next point@1 x1' }]));
    stray['File menu'] = { 'then a stray close': 'logo-btn x1' };   // a quirk, kept: the menu leaves its button behind
    const bad = differ(seen, stray, 'next point@5 x1');
    assert.equal(bad.length, 0, '\n' + bad.join('\n'));
    await pg.close();
  });

  test('a click in an open dialog, with the File menu shut, leaves the dialog up', { skip: skip() }, async () => {
    const pg = await fresh();
    await start(pg); await run(pg, 'openFileMenu(); closeFileMenu()'); await run(pg, drivers.openTemplatePicker); await up(pg);
    await pg.locator('#io-card .io-title').click(); await frames(pg);
    assert.equal(await pg.evaluate(() => ioBack.classList.contains('on') && ioCard.childElementCount > 0), true, 'the click-away of a menu that is not open');
    await pg.keyboard.press('Escape');
    assert.match(await state(pg), /^\S+ x1$/);
    await pg.close();
  });

  test('text typed in the pack editor is there again after any way out', { skip: skip() }, async () => {
    const pg = await fresh(), kept = {};
    const edit = async () => { await run(pg, drivers.openDataPackManager); await up(pg); await pg.locator('#io-card .io-foot button', { hasText: 'New pack' }).click(); await frames(pg); };
    const field = () => pg.locator('#io-card input[type=text]').first();
    for (const how of ['Escape', 'backdrop', 'the X']) {
      await start(pg); await edit();
      await field().fill('Typed before ' + how); await leave[how](pg, DIALOGS.packs);
      const after = await state(pg);
      await edit();
      kept[how] = [after, await field().inputValue(), await pg.evaluate(() => (root.plugins || []).length)];
      await pg.keyboard.press('Escape');   // out of the editor the way a person leaves it, or it reopens on this pack
    }
    assert.deepEqual(kept, Object.fromEntries(Object.keys(kept).map(how => [how, ['point@5 x1', 'Typed before ' + how, 0]])));
    await pg.close();
  });

  test('the guide by its key, a File menu row and a confirmed question close once too', { skip: skip() }, async () => {
    const pg = await fresh(), seen = {};
    await start(pg); await run(pg, DIALOGS.guide[0]); await up(pg);
    await pg.keyboard.press('Control+/'); seen.guide = await state(pg);
    await start(pg); await run(pg, DIALOGS['File menu'][0]); await up(pg);
    await pg.locator('#btn-tags').click(); await frames(pg); await up(pg);
    await pg.keyboard.press('Escape'); seen['File menu row'] = await state(pg);
    await start(pg); await run(pg, DIALOGS.confirm[0]); await up(pg);
    await pg.locator('#io-card .io-btn.danger').click(); seen.confirmed = await state(pg);
    assert.deepEqual(seen, { guide: 'point@2 x1', 'File menu row': 'logo-btn x1', confirmed: 'point@5 x1 true' });
    await pg.close();
  });
}
