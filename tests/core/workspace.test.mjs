import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  tabAdd, tabClose, tabFocusAfterClose, tabCloseSay, tabCycle, workspaceAffordance,
} from '../../src/core/workspace-navigation.mjs';
import {
  reconcileAction, bootPrefersFile, sameSavedOpml, bootCopyDiverged, reopenKnownFileMod,
} from '../../src/core/workspace-sync.mjs';

test('closing a tab moves focus to its neighbor but changes documents only for the active tab', () => {
  const tabs = Object.freeze(['a', 'b', 'c']);
  for (const [closed, neighbor] of [['a', 'b'], ['b', 'c'], ['c', 'b']]) {
    assert.equal(tabFocusAfterClose(tabs, closed), neighbor);
    for (const active of tabs) {
      assert.deepEqual(tabClose(tabs, closed, active), {
        tabs: tabs.filter(t => t !== closed),
        nextActive: active === closed ? neighbor : null,
      });
    }
  }
  assert.deepEqual(tabClose(['a'], 'a', 'a'), { tabs: [], nextActive: null });
  assert.equal(tabFocusAfterClose(['a'], 'a'), null);
  assert.equal(tabCloseSay('Notes', 0), 'Closed Notes. No documents open.');
  assert.equal(tabCloseSay('Notes', 1), 'Closed Notes. 1 document open.');
});

test('reopening a tab preserves order and cycling wraps at both ends', () => {
  const tabs = Object.freeze(['a', 'b']);
  assert.deepEqual(tabAdd(tabs, 'a'), tabs);
  assert.deepEqual(tabAdd(tabs, 'c'), ['a', 'b', 'c']);
  assert.equal(tabCycle(tabs, 'a', -1), 'b');
  assert.equal(tabCycle(tabs, 'b', 1), 'a');
  assert.equal(tabCycle(['a'], 'a', 1), null);
});

test('folder controls distinguish capability, permission and the current file binding', () => {
  const state = { hasWorkspace: true, connected: true, backed: true, pending: true };
  assert.equal(workspaceAffordance({ ...state, hasWorkspace: false }), 'invite');
  assert.equal(workspaceAffordance(state), 'connected');
  assert.equal(workspaceAffordance({ ...state, backed: false }), 'connected-detached');
  assert.equal(workspaceAffordance({ ...state, connected: false }), 'reconnect');
  assert.equal(workspaceAffordance({ hasWorkspace: true }), 'connect');
});

test('a changed size catches external writes even when the timestamp did not advance', () => {
  const file = { knownModified: 10, diskModified: 10, knownSize: 8, diskSize: 8 };
  assert.equal(reconcileAction({ ...file, dirty: true }), 'write');
  for (const change of [{ diskModified: 11 }, { diskSize: 0 }, { diskSize: 12 }]) {
    assert.equal(reconcileAction({ ...file, ...change, dirty: true }), 'prompt');
    assert.equal(reconcileAction({ ...file, ...change, dirty: false }), 'reload');
  }
  assert.equal(reconcileAction({ creating: true, diskSize: 0 }), 'write');
  assert.equal(reconcileAction({ creating: true, diskSize: 1 }), 'prompt');
});

test('reconnect reuses a lost file timestamp only for the same name and identity', () => {
  const state = { name: 'a', docId: 'x', slotMod: 5, lost: { name: 'a', docId: 'x', mod: 8 } };
  const knownFileMod = reopenKnownFileMod(state);
  assert.equal(knownFileMod, 8);
  assert.equal(reopenKnownFileMod({ ...state, name: 'b' }), 5);
  assert.equal(reopenKnownFileMod({ ...state, docId: 'y' }), 5);
  assert.equal(bootPrefersFile({ diskModified: 8, knownFileMod, localSavedAt: 1 }), false);
  assert.equal(bootPrefersFile({ diskModified: 9, knownFileMod, localSavedAt: 99 }), true);
});

test('only a known copy of the same document can have diverged at boot', () => {
  const state = { knownFileMod: 1, localId: 'x', fileId: 'x', localOpml: 'a', fileOpml: 'b' };
  assert.equal(sameSavedOpml('a', 'a '), false);
  assert.equal(bootCopyDiverged(state), true);
  for (const change of [{ knownFileMod: 0 }, { fileId: 'y' }, { localOpml: 'b' }])
    assert.equal(bootCopyDiverged({ ...state, ...change }), false);
});
