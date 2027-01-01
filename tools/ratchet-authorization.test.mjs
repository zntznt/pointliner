import test from 'node:test';
import assert from 'node:assert/strict';
import { authorize } from './ratchet-authorization.mjs';

const base = 'a'.repeat(40);
const head = 'b'.repeat(40);
const approved = {
  state: 'APPROVED', user: { login: 'Reviewer', type: 'User' }, author_association: 'MEMBER',
  commit_id: head, body: 'Pointliner ratchet: ' + base + ' ' + head,
};
const clean = {
  base, head, author: 'Author', reviews: [], findings: [], previous: [], proposed: [],
  today: '2026-12-31', protectedFiles: [],
};
const findings = [{ pair: 'Document -> UI', references: [3, 4] }, { writer: 'save', path: 'data.x' }];
const decision = {
  base, findings, rationale: 'Share the save path', alternatives: 'Duplicate it in the caller', intent: 'permanent',
};
const exception = { ...clean, reviews: [approved], findings, proposed: [decision] };
const temporary = { ...decision, intent: 'temporary', expires: '2027-01-01', followUp: '#123' };
const outstanding = { ...clean, previous: [temporary], proposed: [temporary] };
const closure = { base, resolves: 1, rationale: 'Removed cross-domain save in favor of callback' };

test('no review needed without changes; governance and decisions require independent approval', () => {
  assert.deepEqual(authorize(clean), []);
  const governance = { ...clean, protectedFiles: ['tools/policy.mjs'] };
  for (const input of [exception, governance]) {
    assert.match(authorize({ ...input, reviews: [approved] }).join(' '), /approved by reviewer/);
    for (const patch of [
      { user: { login: 'AUTHOR', type: 'User' } }, { user: { login: 'app', type: 'Bot' } },
      { author_association: 'CONTRIBUTOR' }, { commit_id: base }, { state: 'DISMISSED' },
      { body: 'LGTM' }, { body: approved.body.replace(base, head) },
      { body: approved.body.replace(head, base) }, { body: 'Example:\n' + approved.body },
    ]) assert.throws(() => authorize({ ...input, reviews: [{ ...approved, ...patch }] }), /Independent/);
    assert.throws(() => authorize({ ...input, reviews: [] }), /Independent/);
    assert.throws(() => authorize({ ...input, reviews: null }), /Missing/);
  }
});

test('latest decisive review wins per login, even if it invalidates the marker', () => {
  const run = patch => authorize({ ...exception, reviews: [approved, { ...approved, ...patch }] });
  run({ state: 'COMMENTED' });
  run({ state: 'CHANGES_REQUESTED', user: { login: 'other', type: 'User' } });
  assert.throws(() => run({ state: 'CHANGES_REQUESTED', user: { login: 'reviewer' } }), /Independent/);
  assert.throws(() => run({ state: 'DISMISSED' }), /Independent/);
  assert.throws(() => run({ body: '' }), /Independent/);
  assert.throws(() => run({ state: 'UNKNOWN' }), /Invalid/);
});

test('no blanket grants, partial matches, stale decisions or reuse after regrowth', () => {
  for (const patch of [
    { base: head }, { findings: ['*'] }, { findings: findings.slice(1) },
    { findings: [findings[0], { ...findings[1], path: 'data.y' }] },
    { findings: [...findings].reverse() }, { approved: true }, { intent: 'until later' },
    { rationale: ' ' }, { alternatives: null }, { expires: temporary.expires },
  ]) assert.throws(() => authorize({ ...exception, proposed: [{ ...decision, ...patch }] }));
  assert.throws(() => authorize({ ...exception, proposed: [decision, decision] }), /exactly/);
  assert.throws(() => authorize({ ...exception, previous: [decision] }), /exact findings/);
  assert.throws(() => authorize({ ...exception, findings: [] }), /exactly/);
  for (const proposed of [[], [temporary]]) {
    assert.throws(() => authorize({ ...exception, previous: [decision], proposed }), /append-only/);
  }
});

test('temporary debt needs a real calendar date and follow-up, remains visible and expires in UTC', () => {
  for (const patch of [{ expires: '2027-02-29' }, { expires: null }, { followUp: '#0' }, { followUp: '' }])
    assert.throws(() => authorize({ ...exception, proposed: [{ ...temporary, ...patch }] }), /Invalid/);
  assert.throws(() => authorize({ ...clean, today: '2026-02-30' }), /Invalid/);
  for (const input of [{ ...exception, proposed: [temporary] }, outstanding]) {
    assert.match(authorize(input).join(' '), /decision 1 .*#123.*2027-01-01/);
    for (const today of ['2027-01-01', '2027-02-03'])
      assert.throws(() => authorize({ ...input, today }), /Expired.*#123/);
  }
});

test('even an expired record can be resolved, but only by reviewed append against open base debt', () => {
  const resolved = { ...outstanding, today: temporary.expires, proposed: [temporary, closure] };
  assert.throws(() => authorize(resolved), /Independent/);
  authorize({ ...resolved, reviews: [approved] });
  assert.deepEqual(authorize({ ...resolved, previous: resolved.proposed }), []);
  for (const previous of [[], [decision], resolved.proposed]) {
    const proposed = previous.length ? [...previous, closure] : [temporary, closure];
    assert.throws(() => authorize({ ...exception, previous, proposed }), /outstanding/);
  }
  assert.throws(() => authorize({ ...resolved, findings, reviews: [approved] }), /exact findings/);
});

test('approval guidance appears only after ledger validation and never grants approval', () => {
  const expected = 'Pointliner ratchet: ' + base + ' ' + head;
  for (const reviews of [undefined, []]) {
    assert.throws(() => authorize({ ...exception, reviews }), error =>
      error.message.startsWith('Decision matches the findings.') &&
      /re-run the trusted workflow/i.test(error.message) && error.message.endsWith(expected));
    assert.throws(() => authorize({ ...exception, reviews, proposed: [{ ...decision, findings: findings.slice(0, 1) }] }),
      /exactly the current findings/);
  }
  assert.throws(() => authorize({ ...clean, protectedFiles: ['tools/check-ratchet.mjs'] }), /Protected tooling changed/);
});
