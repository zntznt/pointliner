import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveScopeDepth } from '../../src/core/aggregation-scope.mjs';
import { foldAggCase, parseAuditTerms } from '../../src/core/aggregation-terms.mjs';

const terms = expr => parseAuditTerms(expr, resolveScopeDepth);

test('case folding preserves quoted queries and identifier boundaries', () => {
  assert.equal(foldAggCase('SUM("MAX(Cost) HERE", Total, DOC) + SumTax'),
    'sum("MAX(Cost) HERE", Total, doc) + SumTax');
  assert.deepEqual(terms('find("SUM(Cost)") + "avg(Time)"'), []);
});

test('local depths retain explicit self and children labels only', () => {
  const base = { fn: 'sum', prop: 'Cost' };
  assert.deepEqual(terms('SUM(Cost)+sum(Cost,CHILDREN)+sum(Cost,self)+sum(Cost,02)+sum(Cost,subtree)'), [
    { ...base, term: 'sum(Cost)', depth: 1 },
    { ...base, term: 'sum(Cost,children)', depth: 1, scopeLabel: 'children' },
    { ...base, term: 'sum(Cost,self)', depth: 0, scopeLabel: 'self' },
    { ...base, term: 'sum(Cost,02)', depth: 2 },
    { ...base, term: 'sum(Cost,subtree)', depth: Infinity },
  ]);
});

test('scalar min/max and unsupported property scopes do not become rollups', () => {
  assert.deepEqual(terms('min(Cost,1)+MAX(Cost,2)+sum(Cost,0)+sum(Cost,folder)+sum(Base.Cost)'), []);
  assert.deepEqual(terms('max(Cost,DOC)'), [
    { term: 'max(Cost,doc)', fn: 'max', prop: 'Cost', depth: Infinity, scopeLabel: 'document' },
  ]);
});

test('query count takes a scope instead of a field; other reducers require a field', () => {
  assert.deepEqual(terms('count("X",Cost)+count("X",Cost,doc)+avg("X")'), []);
  assert.deepEqual(terms('COUNT("SUM(X)")+count("X",DOCUMENT)+AVG("X",Cost,FOLDER)'), [
    { term: 'count("SUM(X)")', fn: 'count', prop: '', depth: Infinity, query: 'SUM(X)', scopeLabel: 'search' },
    { term: 'count("X",document)', fn: 'count', prop: '', depth: Infinity, query: 'X', scopeLabel: 'document' },
    { term: 'avg("X",Cost,folder)', fn: 'avg', prop: 'Cost', depth: Infinity, query: 'X', scopeLabel: 'folder' },
  ]);
});
