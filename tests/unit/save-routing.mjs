import assert from 'node:assert/strict';

export function registerSaveRoutingTests({ test, c, _src, fnBody, nonEmpty }) {
  // ── #1112: a refused picker is not a user cancelling ──
  test('#1112 pickerOutcome — a refusal and a cancel are told apart', () => {
    // MEASURED in Chromium, not assumed: a refused showSaveFilePicker rejects with AbortError in
    // **1ms**, message "The user aborted a request", when no user aborted anything. Other refusals
    // arrive as NotAllowedError, which the existing catches already reported. Only the AbortError
    // path was silent, and that silence is why a persona believed Save was broken.
    assert.equal(c.pickerOutcome({ errName: 'AbortError', elapsedMs: 1 }), 'refused', 'the measured case');
    assert.equal(c.pickerOutcome({ errName: 'NotAllowedError', elapsedMs: 0 }), 'refused');
    assert.equal(c.pickerOutcome({ errName: 'SecurityError', elapsedMs: 5 }), 'refused');
    // THE REGRESSION THAT WOULD MAKE THIS WORSE THAN THE BUG: a real dismissal must stay silent.
    assert.equal(c.pickerOutcome({ errName: 'AbortError', elapsedMs: 900 }), 'cancelled',
      'a human reaching for Cancel is not a refusal');
    assert.equal(c.pickerOutcome({ errName: 'AbortError', elapsedMs: 250 }), 'cancelled', 'at the threshold');
    assert.equal(c.pickerOutcome({ errName: 'AbortError', elapsedMs: 249 }), 'refused', 'just under it');
    // the threshold is a judgement call; this pins WHERE it sits so moving it is a deliberate act
    assert.match(_src, /const PICKER_REFUSAL_MS = 250;/, 'the threshold is named, not inlined');
    assert.match(_src, /HEURISTIC/, 'and the code admits it is a heuristic rather than implying precision');
  });

  test('#1112 the refusal message names the cause and a way out', () => {
    const m = c.pickerRefusedMessage('saving', 'Downloading a copy instead.');
    assert.match(m, /would not open the file picker/, 'names the browser as the cause');
    assert.match(m, /Downloading a copy instead/, 'and what the app did instead');
    assert.match(m, /Private browsing/, 'and why it might be happening');
    assert.doesNotMatch(m, /DOMException|Failed to execute/, 'never echoes a raw exception at the user');
  });

  test('#1112 every picker routes through the classifier, and Save falls back to the download', () => {
    // The fallback already existed: `if (hasFSA) {…} else dlOpml()`. Firefox and Safari save fine.
    // The bug was that the branch is chosen by PRESENCE, so a refused picker in Chromium took the
    // FSA arm and died there, with a working download three lines away.
    for (const fn of ['saveAsFile', 'openFile', 'connectWorkspace']) {
      assert.match(fnBody(_src, fn), /runPicker\(/, `${fn} must classify its picker failure`);
    }
    assert.match(fnBody(_src, 'saveAsFile'), /outcome === 'refused'[\s\S]{0,160}dlOpml\(\)/,
      'a refused save falls back to the download that already works');
    // The fsaOk pins that lived here proved only that it was ASSIGNED, and nothing read it until
    // #1583. They moved to the #1583 tests below, which prove the gates read it.
  });

  // ── #1583: the refusal is LEARNED, so it must also be USED ──
  // #1112 taught runPicker to clear fsaOk on a refusal and pinned that assignment. Nothing ever read
  // it: every gate still branched on hasFSA, which is PRESENCE. So in a profile that refuses the picker
  // each Save reopened it, repeated the error and only then downloaded (driven: 3 Saves, 3 pickers, 3
  // errors); the Save row and the "Reopen" status line kept offering the refused picker; and the
  // UXP-119 backup nudge stayed off for exactly the users whose browser storage is likeliest to go.
  test('#1583 saveRoute: capability decides what Save does, and a bound file needs no picker', () => {
    assert.equal(c.saveRoute({ bound: true, fsaOk: true }), 'write');
    assert.equal(c.saveRoute({ bound: true, fsaOk: false }), 'write',
      'a file already bound saves back in place after a refusal too: writing to it opens no picker');
    assert.equal(c.saveRoute({ bound: false, fsaOk: true }), 'pick');
    assert.equal(c.saveRoute({ bound: false, fsaOk: false }), 'download',
      'a refused profile is the no-API tier for Save: it downloads, without asking the picker again');
  });

  test('#1583 fmStatusLine: the File menu status says what Save will do on this route', () => {
    const line = (o) => c.fmStatusLine({ fileName: 'Notes.opml', folder: false, dirty: true, saveKey: '⌘S', ...o });
    // the refused tier, named but unbound: no "Reopen" through a picker that cannot open
    assert.equal(line({ route: 'download' }), 'Unsaved changes. ⌘S downloads a copy');
    assert.equal(line({ route: 'download', dirty: false }), 'All changes saved');
    // the picker tier keeps UXP-127's line, and a bound file keeps "saves to file"
    assert.equal(line({ route: 'pick' }), 'Autosaved in this browser. Reopen “Notes” to save back to it');
    assert.equal(line({ route: 'write' }), 'Unsaved changes. ⌘S saves to file');
    assert.equal(line({ route: 'pick', folder: true }), 'Unsaved changes. ⌘S saves to file',
      'a folder-backed document is never "named but unbound"');
    assert.equal(line({ route: 'download', fileName: 'unsaved' }), 'Autosaved in this browser, not saved to a file');
  });

  test('#1583 every save gate READS the learned capability, and only a refusal teaches it', () => {
    // the learning half, from #1112: optimistic start, cleared by a refusal and never by a cancel
    assert.match(_src, /let fsaOk = hasFSA;/, 'capability starts optimistic, mirroring opfsOk (#1113)');
    assert.match(fnBody(_src, 'runPicker'), /if \(outcome === 'refused'\) fsaOk = false;/,
      'cleared by a refusal only: a cancel is classified separately by pickerOutcome and teaches nothing');
    // the reading half, which had no reader at all
    assert.match(fnBody(_src, 'currentSaveRoute'), /saveRoute\(\{ bound: !!fileBinding\.handle, fsaOk \}\)/,
      'the live route is computed from fsaOk');
    const GATES = {
      saveFile: /const route = currentSaveRoute\(\);[\s\S]*else if \(route === 'pick'\) await saveAsFile\(\);\s*else dlOpml\(\);/,
      saveAsFile: /if \(fsaOk\) \{/,
      updateFmStatus: /fmStatusLine\(\{[^}]*route: currentSaveRoute\(\)/,
      openFileMenu: /saveRow\.style\.display = currentSaveRoute\(\) === 'download' \? 'none' : ''/,
      maybeBackupNudge: /currentSaveRoute\(\) !== 'download'/,
    };
    for (const [fn, re] of nonEmpty(Object.entries(GATES), 'the save gates')) {
      assert.match(fnBody(_src, fn), re, `${fn} must ask what Save can do here, not whether the API exists`);
    }
    // and the first refusal says what every later Save will do, and how to get the picker back
    assert.match(fnBody(_src, 'saveAsFile'),
      /const fallback = currentSaveRoute\(\) === 'write'\s*\? 'Downloading a copy instead\. Save still writes to the original file\.'\s*: 'Downloading a copy instead, and Save will keep downloading until you reload\.';[\s\S]*pickerRefusedMessage\('saving', fallback\)/);
  });

  test('#1583 census: hasFSA is read only where the question really is "does the API exist"', () => {
    // Presence vs capability is the third instance of one root cause (hasOPFS #1113, hasFSA #1112).
    // Each hasFSA read is classified here, so the next one has to be classified too.
    const reads = (s) => (s.split('\n').map(l => l.replace(/\/\/.*$/, '')).join('\n').match(/\bhasFSA\b/g) || []).length;
    const FEATURE_DETECTION = {
      adoptDoc: 1,         // the remembered last-file handle (IndexedDB) exists only where the API does
      commitFileName: 2,   // a handle's own move(); holding a handle already proves a picker worked once
      // DELIBERATE: Open retries after a refusal. Unlike Save it has no picker-free door known to work
      // where the picker is refused (a profile policy that blocks file dialogs blocks <input type=file>
      // too), its refusal message names drag-and-drop, which does work, and a retry is how a false
      // refusal heals.
      openFile: 1,
    };
    const LINES = ["const hasFSA = 'showOpenFilePicker' in window;", 'let fsaOk = hasFSA;',
      'if (hasFSA) (async function reopenStoredFile() {'];   // boot: fsaOk === hasFSA until a picker runs
    let allowed = 0;
    for (const [fn, n] of nonEmpty(Object.entries(FEATURE_DETECTION), 'feature-detection sites')) {
      assert.equal(reads(fnBody(_src, fn)), n, `${fn} reads hasFSA ${n} time(s)`);
      allowed += n;
    }
    for (const l of nonEmpty(LINES, 'top-level sites')) {
      assert.equal(_src.split(l).length - 1, 1, `exactly one \`${l}\``);
      allowed += 1;
    }
    assert.equal(reads(_src), allowed,
      'a new hasFSA read: if it asks whether the picker WORKS here, read fsaOk or currentSaveRoute() instead');
    for (const fn of ['saveFile', 'saveAsFile', 'updateFmStatus', 'openFileMenu', 'maybeBackupNudge']) {
      assert.equal(reads(fnBody(_src, fn)), 0, `${fn} is a capability gate and must not read presence`);
    }
  });

  // #1583, the regression the fix itself opened. Chromium rejects a second show*Picker call made while
  // one is open with NotAllowedError "File picker already active", and pickerOutcome reads any
  // non-AbortError as a refusal. Before #1583 that cost one stray message; once a refusal GOVERNS Save it
  // would turn Save into a download until reload, from nothing more than a fast double ⌘S.
  test('#1583 pickerOutcome: a picker that is already open is busy, never a refusal', () => {
    const ACTIVE = "Failed to execute 'showSaveFilePicker' on 'Window': File picker already active.";
    assert.equal(c.pickerOutcome({ errName: 'NotAllowedError', elapsedMs: 0, message: ACTIVE }), 'busy',
      "Chromium's own wording: the second line of defence, for a call that reached the browser anyway");
    assert.equal(c.pickerOutcome({ errName: 'NotAllowedError', elapsedMs: 0, message: 'Not allowed' }), 'refused',
      'any other NotAllowedError is still a refusal');
    assert.equal(c.pickerOutcome({ errName: 'NotAllowedError', elapsedMs: 0 }), 'refused', 'and so is one with no message');
    assert.equal(c.pickerOutcome({ errName: 'AbortError', elapsedMs: 1, message: ACTIVE }), 'refused',
      'only a NotAllowedError is read for the wording; the AbortError rules are unchanged');
  });

  test('#1583 runPicker admits one picker at a time, and frees the slot after success and failure', async () => {
    // THE GUARD ITSELF, driven through the real function: a second call while one is open must not
    // reach the browser at all, so there is no error to misread in the first place.
    let calls = 0, release;
    const first = c.runPicker(() => { calls++; return new Promise(r => { release = r; }); });
    const second = await c.runPicker(() => { calls++; return 'second'; });
    assert.equal(second.outcome, 'busy', 'a second picker while one is open answers busy');
    assert.equal(second.ok, false);
    assert.equal(calls, 1, 'and the second picker was never opened');
    release('picked');
    const one = await first;
    assert.equal(one.ok, true); assert.equal(one.value, 'picked');
    const third = await c.runPicker(() => { calls++; return 'third'; });
    assert.equal(third.value, 'third', 'the slot is free again once the first picker settles');
    const failed = await c.runPicker(() => { calls++; throw Object.assign(new Error('x'), { name: 'AbortError' }); });
    assert.notEqual(failed.outcome, 'busy');
    const fourth = await c.runPicker(() => { calls++; return 'fourth'; });
    assert.equal(fourth.value, 'fourth', 'and free again after a picker that failed');
    assert.equal(calls, 4);
  });

  test('#1583 every picker goes through runPicker, and every caller acts only on a refusal', () => {
    // Bypass census: a show*Picker call that skipped runPicker would skip the guard too.
    const code = _src.split('\n').map(l => l.replace(/\/\/.*$/, '')).join('\n');
    const calls = code.match(/\bwindow\.show(?:OpenFile|SaveFile|Directory)Picker\(/g) || [];
    const routed = code.match(/runPicker\(\(\) => window\.show(?:OpenFile|SaveFile|Directory)Picker\(/g) || [];
    assert.equal(nonEmpty(calls, 'picker calls').length, routed.length, 'every picker call is wrapped in runPicker');
    // The callers, by name: a fourth would have to be added here.
    const CALLERS = ['openFile', 'saveAsFile', 'connectWorkspace'];
    assert.equal((code.match(/(?<!function )\brunPicker\(/g) || []).length, CALLERS.length, 'runPicker has exactly these callers');
    for (const fn of nonEmpty(CALLERS, 'runPicker callers')) {
      const body = fnBody(_src, fn);
      assert.match(body, /runPicker\(/, `${fn} calls runPicker`);
      // Its failure branch: nothing but a refusal-gated action and a return. So 'busy' and
      // 'cancelled' both fall through to a quiet return -- no message, no download, no fsaOk.
      const m = body.match(/if \(!(\w+)\.ok\) \{([\s\S]*?)\n\s*\}\n/);
      assert.ok(m, `${fn} has an if (!picked.ok) branch`);
      const lines = m[2].split('\n').map(l => l.replace(/\/\/.*$/, '').trim()).filter(Boolean);
      assert.equal(lines.length, 2, `${fn}: one refusal-gated action and a return, got ${JSON.stringify(lines)}`);
      assert.ok(lines[0].startsWith(`if (${m[1]}.outcome === 'refused') `), `${fn}: the only action is gated on a refusal`);
      assert.equal(lines[1], 'return;', `${fn}: everything else returns quietly`);
    }
  });

  test('#1112 reconnectWorkspace stops swallowing a denied permission', () => {
    // Found while mapping this: a bare `catch (_) {}` swallowed EVERY error, and a denied prompt had
    // no branch at all, so "Reconnect folder" could be clicked forever with no response.
    // reopenPendingFile -- the single-file twin -- already did it right; this copies it.
    const rw = fnBody(_src, 'reconnectWorkspace');
    assert.match(rw, /perm !== 'granted'[\s\S]{0,80}flashHint\(/, 'a denied prompt says so');
    assert.doesNotMatch(rw, /catch \(_\) \{ \/\* denied/, 'the bare swallow is gone');
    assert.match(rw, /catch \(_\) \{ flashError\(/, 'and a thrown error is reported');
  });
}
