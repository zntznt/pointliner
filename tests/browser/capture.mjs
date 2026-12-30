import assert from 'node:assert/strict';

export function registerCaptureTests({ test, skip, fresh, settle }) {
  // 74. #1517 — the capture strip's destination chip said "top level (no inbox set)" while the commit
  // dropped the point into ANOTHER slot's inbox and its toast said so: the strip and the toast
  // contradicted each other on screen at the same moment, and the chip stayed wrong for every later
  // capture that session. Driven, because the finding IS the disagreement between three surfaces —
  // the chip's words, the tree, and the toast — and no source pin can compare them.
  test('#1517 the chip, the tree and the toast agree on where a capture went', { skip: skip() }, async () => {
    const pg = await fresh();
    const seed = () => pg.evaluate(() => {
      nodeMap.clear(); parentMap.clear(); nodeMap.set(root.id, root);
      root.children = ['Alpha', 'Beta', 'Gamma'].map(t => { const n = mkNode(t); n.type = 'ul'; return n; });
      root.children.forEach(n => { nodeMap.set(n.id, n); parentMap.set(n.id, root); });
      root.inboxes = []; captureSlot = 1;
      try { closeCapture(); } catch (_) {}
      buildIndex(root, null); markDirty(); render();
      const l = document.getElementById('a11y-live'); if (l) l.textContent = '';
    });
    const chip = () => pg.evaluate(() => document.querySelector('.cap-dest-name-btn')?.textContent.trim() ?? null);
    const tree = () => pg.evaluate(() => root.children.map(c => c.text + '[' + c.children.map(k => k.text).join(',') + ']'));
    const toast = () => pg.evaluate(() => (document.getElementById('flash-hint')?.textContent || '').trim());
    const live = () => pg.evaluate(() => (document.getElementById('a11y-live')?.textContent || '').trim());

    // ── THE LIE. Inbox 1 = Beta, then target slot 4, which was never set.
    await seed();
    await settle(pg);
    await pg.evaluate(() => { setInboxSlot(1, root.children[1].id); captureSlot = 1; openCaptureDialog(); });
    await settle(pg);
    assert.equal(await chip(), '1 Beta', 'precondition: the chip names the set slot');
    await pg.evaluate(() => captureTargetSlot(4));
    await settle(pg);
    assert.equal(await chip(), 'top level', 'an unset slot names the top level');
    assert.equal(await live(), 'Inbox 4 is not set. Captures land at the top level.',
      'and says so — the chord used to change the destination in total silence');
    await pg.evaluate(() => { captureDraft = 'groceries'; doCapture(); });
    await settle(pg);
    assert.deepEqual(await tree(), ['Alpha[]', 'Beta[]', 'Gamma[]', 'groceries[]'],
      'the point must land where the chip SAID — not inside Beta');
    assert.match(await toast(), /· top level$/, 'and the toast must not contradict the chip');
    assert.equal(await chip(), 'top level', 'and the chip is still right afterwards');

    // ── the same, reached WITHOUT an in-strip switch: the first capture of a session.
    await seed();
    await settle(pg);
    await pg.evaluate(() => { setInboxSlot(1, root.children[1].id); captureTargetSlot(4); openCaptureDialog(4); });
    await settle(pg);
    assert.equal(await chip(), 'top level');
    await pg.evaluate(() => { captureDraft = 'first capture'; doCapture(); });
    await settle(pg);
    assert.deepEqual(await tree(), ['Alpha[]', 'Beta[]', 'Gamma[]', 'first capture[]'],
      'the very first capture of a session must not be mislabelled either');

    // ── THE NEGATIVE CASES. Everything self-consistent stayed that way, including the two promises
    // this fix could plausibly have broken: #559 zero-setup, and the empty-slot adoption rule.
    await seed();
    await settle(pg);
    await pg.evaluate(() => { setInboxSlot(1, root.children[1].id); captureSlot = 1; openCaptureDialog(); });
    await settle(pg);
    await pg.evaluate(() => { captureDraft = 'x1'; doCapture(); });
    await settle(pg);
    assert.equal(await chip(), '1 Beta', 'a SET slot targeted in place still works');
    assert.deepEqual(await tree(), ['Alpha[]', 'Beta[x1]', 'Gamma[]'], 'and still lands in its inbox');
    assert.match(await toast(), /· Beta$/);

    await seed();
    await settle(pg);
    await pg.evaluate(() => openCaptureDialog());
    await settle(pg);
    await pg.evaluate(() => { captureDraft = 'x2'; doCapture(); });
    await settle(pg);
    assert.equal(await chip(), 'top level', '#559: no inbox at all is a working state');
    assert.deepEqual(await tree(), ['Alpha[]', 'Beta[]', 'Gamma[]', 'x2[]'], 'and the top level is where it lands');

    // the unspecified-slot default is what carries zero-setup, which is why the commit does not need
    // a cross-slot fallback of its own
    await seed();
    await settle(pg);
    await pg.evaluate(() => { setInboxSlot(3, root.children[2].id); captureSlot = 1; openCaptureDialog(); });
    await settle(pg);
    assert.equal(await chip(), '3 Gamma', 'opening with no slot still defaults to the first non-empty one');
    await pg.evaluate(() => { captureDraft = 'x3'; doCapture(); });
    await settle(pg);
    assert.deepEqual(await tree(), ['Alpha[]', 'Beta[]', 'Gamma[x3]']);

    await seed();
    await settle(pg);
    await pg.evaluate(() => {
      const el = document.querySelectorAll('.node-content')[0];
      const n = nodeById(el.dataset.id); enterEdit(el, n); el.focus();
    });
    await settle(pg);
    await pg.evaluate(() => openCaptureDialog(4));
    await settle(pg);
    assert.equal(await chip(), '4 Alpha',
      'the documented rule survives: an empty slot ADOPTS the current point rather than redirecting');

    // ── the chipless door is untouched: it has no chip to contradict and names its own destination.
    await seed();
    await settle(pg);
    assert.deepEqual(await pg.evaluate(() => {
      setInboxSlot(2, root.children[2].id); captureSlot = 1;
      appendTextToInbox('from url'); render();
      return root.children.map(c => c.text + '[' + c.children.map(k => k.text).join(',') + ']');
    }), ['Alpha[]', 'Beta[]', 'Gamma[from url]'],
      'the URL/share append still falls back to the first non-empty slot, and its own toast names it');
    await pg.close();
  });

  test('capture: Enter makes one live pill, undo and redo keep one point, shared text stays literal', { skip: skip() }, async () => {
    const pg = await fresh();
    const before = await pg.evaluate(() => {
      openCaptureDialog();
      return { count: root.children.length, history: undoStack.length };
    });
    const input = pg.locator('#cap-input');
    const text = 'Roll {2d6} and `{3d6}`';
    await input.fill(text);
    await input.press('Enter');
    const state = () => pg.evaluate(() => {
      const n = root.children.at(-1);
      return { count: root.children.length, history: undoStack.length, text: n.text,
        keys: n.dice.map(d => d.key), indexed: nodeById(n.id) === n };
    });
    const saved = await state();
    assert.equal(saved.count, before.count + 1);
    assert.equal(saved.history, before.history + 1);
    assert.equal(saved.keys.length, 1);
    assert.equal(saved.text, 'Roll [[dice:' + saved.keys[0] + ']] and `{3d6}`');
    assert.equal(saved.indexed, true);
    assert.equal(await input.inputValue(), '');
    await pg.evaluate(() => { closeCapture(); undo(); });
    assert.equal(await pg.evaluate(() => root.children.length), before.count);
    await pg.evaluate(() => redo());
    assert.deepEqual(await state(), saved);
    assert.deepEqual(await pg.evaluate(raw => {
      const n = appendTextToInbox(raw);
      return [n.text, n.dice.length];
    }, text), [text, 0]);
    await pg.close();
  });

  test('capture: typed dates, agenda precedence and invalid input agree with the confirmation', { skip: skip() }, async () => {
    const pg = await fresh();
    const got = await pg.evaluate(() => {
      const capture = text => {
        captureDraft = text; doCapture();
        const n = root.children.at(-1);
        return { text: n.text, type: n.type, due: n.props.find(p => p.key === 'due')?.val,
          toast: document.getElementById('flash-hint').textContent };
      };
      const day = parseDueDate('2030-04-01');
      createDatedPointOnInbox(day);
      const scheduled = capture('{prop cost: 5}- [ ] Rent{date due: 2030-04-03}');
      const next = capture('Milk');
      const relative = capture('Prep{date due: tomorrow}');
      const invalid = capture('Keep {date due: not-a-day} {2d6}');
      return { scheduled, next, relative, invalid, tomorrow: formatEpochDays(parseDueDate('tomorrow')), label: formatDateConcrete(day) };
    });
    assert.equal(got.scheduled.type, 'todo');
    assert.equal(got.scheduled.text, '- [ ] Rent');
    assert.equal(got.scheduled.due, '2030-04-01');
    assert.ok(got.scheduled.toast.includes(got.label));
    assert.match(got.scheduled.toast, /selected in the agenda/);
    assert.equal(got.next.due, undefined);
    assert.equal(got.relative.due, got.tomorrow);
    assert.match(got.invalid.text, /\{date due: not-a-day\}/);
    assert.match(got.invalid.toast, /not-a-day/);
    await pg.close();
  });

  test('capture: Journal and Chronicle promote typed shorthand inside their own dated entry', { skip: skip() }, async () => {
    const pg = await fresh();
    const entries = await pg.evaluate(() => {
      const home = mkNode('World log');
      root.children.push(home);
      root.gamelog = { targetId: home.id, cursor: 0 };
      buildIndex(root); markDirty(); render();
      const text = 'Roll {2d6} {prop cost: 5} {date due: 2030-04-03}';
      openJournalStrip(); journalDraft = text; doJournalAdd(); closeJournalStrip();
      openChronicleStrip(); chronicleDraft = text; doChronicleAdd(); closeChronicleStrip();
      return [root.children.find(n => n.text === 'Journal'), home].map(parent => {
        const n = parent.children[0].children[0].children[0].children[0];
        return [n.dice.length, n.props.find(p => p.key === 'cost')?.val, n.props.find(p => p.key === 'due')?.val];
      });
    });
    assert.deepEqual(entries, [[1, '5', '2030-04-03'], [1, '5', '2030-04-03']]);
    await pg.close();
  });

  test('capture: a fenced example stays literal between live expressions and the point gets timestamps', { skip: skip() }, async () => {
    const pg = await fresh();
    const got = await pg.evaluate(() => {
      openCaptureDialog();
      captureDraft = 'Before {2d6}\n```text\n{3d6}\n```\nAfter {4d6}';
      doCapture();
      const n = root.children.at(-1);
      return [n.text, n.dice.length, n.props.map(p => p.key)];
    });
    assert.match(got[0], /\n```text\n\{3d6\}\n```\n/);
    assert.equal(got[1], 2);
    assert.deepEqual(got[2], ['created', 'edited']);
    await pg.close();
  });

  test('capture: the first Journal entry and its new home are one undo step', { skip: skip() }, async () => {
    const pg = await fresh();
    const got = await pg.evaluate(() => {
      openJournalStrip();
      const before = undoStack.length;
      journalDraft = 'First {2d6}';
      doJournalAdd(); closeJournalStrip();
      const count = undoStack.length - before;
      const hasJournal = () => root.children.some(n => n.text === 'Journal');
      const added = hasJournal();
      undo();
      const removed = !hasJournal();
      redo();
      return [count, added, removed, hasJournal()];
    });
    assert.deepEqual(got, [1, true, true, true]);
    await pg.close();
  });

  async function checkImeKeys(pg, state, before) {
    // Simulate the key flags, not an OS candidate window. Even Enter must stay inside the input.
    for (const flags of [{ isComposing: true }, { keyCode: 229 }]) {
      for (const key of ['Enter', 'Escape']) {
        const result = await pg.evaluate(init => {
          const el = document.activeElement;
          const parent = el.parentElement;
          let bubbled = false;
          const onKey = () => { bubbled = true; };
          parent.addEventListener('keydown', onKey);
          const allowed = el.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
          parent.removeEventListener('keydown', onKey);
          return { allowed, bubbled };
        }, { key, ...flags });
        const label = key + ' ' + JSON.stringify(flags);
        assert.deepEqual(result, { allowed: true, bubbled: false }, label);
        assert.deepEqual(await state(), before, label);
      }
    }
  }

  async function checkDatedIme(name, id) {
    const pg = await fresh();
    await pg.evaluate(name => {
      if (name === 'Journal') return openJournalStrip();
      const home = mkNode('World log');
      root.children.push(home);
      root.gamelog = { targetId: home.id, cursor: 0 };
      buildIndex(root); markDirty(); render();
      openChronicleStrip();
    }, name);
    await settle(pg);
    const input = pg.locator('#' + id);
    await input.fill('とう');
    const state = () => pg.evaluate(name => ({
      focused: document.activeElement.id,
      draft: name === 'Journal' ? journalDraft : chronicleDraft,
      open: name === 'Journal' ? journalOpen : chronicleOpen,
      points: [...nodeMap.values()].filter(n => n.text === 'とう' || n.text === '東京').map(n => n.text),
      undo: undoStack.length,
    }), name);
    const before = await state();
    assert.deepEqual(before, { focused: id, draft: 'とう', open: true, points: [], undo: before.undo });
    await checkImeKeys(pg, state, before);
    await input.fill('東京');
    await pg.keyboard.press('Enter');
    await settle(pg);
    assert.deepEqual(await state(), { ...before, draft: '', points: ['東京'], undo: before.undo + 1 });
    await pg.keyboard.press('Escape');
    await settle(pg);
    assert.equal((await state()).open, false);
    await pg.close();
  }

  test('capture: Journal IME keys preserve the draft; ordinary Enter adds once and Escape closes', { skip: skip() }, () =>
    checkDatedIme('Journal', 'jr-input'));
  test('capture: Chronicle IME keys preserve the draft; ordinary Enter adds once and Escape closes', { skip: skip() }, () =>
    checkDatedIme('Chronicle', 'chr-input'));

  test('capture: IME candidate keys leave the dated draft intact until ordinary Enter', { skip: skip() }, async () => {
    const pg = await fresh();
    await pg.evaluate(() => { captureDue = 20726; openCaptureDialog(); });
    await settle(pg);
    const input = pg.locator('#cap-input');
    await input.fill('とう');
    const state = () => pg.evaluate(() => ({
      focused: document.activeElement.id, draft: captureDraft, due: captureDue,
      points: root.children.map(n => n.text), undo: undoStack.length,
    }));
    const before = await state();
    assert.equal(before.focused, 'cap-input');
    assert.equal(before.draft, 'とう');
    assert.equal(before.due, 20726);
    await checkImeKeys(pg, state, before);
    await input.fill('東京');
    await pg.keyboard.press('Enter');
    await settle(pg);
    assert.deepEqual(await state(), {
      focused: 'cap-input', draft: '', due: null,
      points: [...before.points, '東京'], undo: before.undo + 1,
    });
    assert.equal(await pg.evaluate(() => root.children.at(-1).props.find(p => p.key === 'due')?.val), '2026-09-30');
    await pg.close();
  });
}
