import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { Script } from 'node:vm';
import { analyze, parseSource } from './architecture-map.mjs';
import { inlineScripts } from './check-undefined-names.mjs';

test('lexical references exclude shadowing, properties and initialization; callbacks retain their owner', () => {
  const g = analyze(`
    // ═ DOMAIN: Model ═
    let state = 1, other = 2;
    function read() { return change(state); }
    // ═ DOMAIN: UI ═
    function change(state) {
      const obj = { state };
      return () => { other += obj.state; return read(); };
    }
    register(() => change(0));
  `);
  assert.deepEqual(g.groups, [['change', 'read']]);
  assert.deepEqual(g.matrix, [[1,1],[2,1]]);
  assert.deepEqual(g.edges.filter(e => e.write), [{ from: 'change', domain: 1, to: 'other', write: true }]);
  assert.deepEqual(g.external['@top:1'], ['register']);
  assert.equal(g.startup.length, 1);
});

test('a missing boundary or syntax error cannot produce a green report', () => {
  assert.throws(() => analyze('const a = 1;'), /Missing DOMAIN/);
  assert.throws(() => analyze('const a = 1;\n// ═ DOMAIN: Late ═'), /Unclassified/);
  assert.throws(() => analyze('// ═ DOMAIN: Broken ═\nfunction ('));
});

test('manifest JS parts are complete strict-script units and match the shipped script in order', () => {
  const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
  const scripts = inlineScripts(read('index.html'));
  assert.equal(scripts.length, 1);
  assert.equal(scripts[0].module, false);
  const { code } = scripts[0];
  const graph = analyze(code);
  const writers = graph.edges.filter(e => e.to === 'workspaceIndex' && e.write);
  assert.deepEqual([...new Set(writers.map(e => e.from))], ['workspaceLinks']);

  const js = JSON.parse(read('src/manifest.json')).filter(path => path.endsWith('.js'));
  assert.equal(js[0], 'legacy/preamble.js');
  assert.equal(new Set(graph.domains).size, graph.domains.length);
  // Independent check of the assembler: splice only actual top-level import nodes.
  // Text inside a template or comment must never become a module insertion point.
  const parts = js.map(path => {
    let part = read('src/' + path);
    const { ast } = parseSource(part, 'module');
    for (const node of ast.body.filter(n => n.type === 'ImportDeclaration').reverse()) {
      const prefix = '../'.repeat(path.split('/').length - 1);
      assert.ok(node.source.value.startsWith(prefix));
      assert.match(node.source.value.slice(prefix.length), /^core\/[a-z0-9-]+\.mjs$/);
      const leaf = read(posix.join('src', posix.dirname(path), node.source.value));
      const end = parseSource(leaf, 'module').ast.body.at(-1);
      assert.equal(end.type, 'ExportNamedDeclaration');
      const [start, stop] = node.range;
      assert.equal(part[stop], '\n');
      part = part.slice(0, start) + leaf.slice(0, end.range[0]) + part.slice(stop + 1);
    }
    return part;
  });
  assert.equal(parts[0].trim(), "'use strict';");
  const groups = new Set();
  let previous;
  for (const [i, part] of parts.entries()) {
    new Script("'use strict';\n" + part, { filename: js[i] });
    if (!i) continue;
    const [, group] = js[i].split('/');
    const banners = part.match(/^\/\/ ═+ DOMAIN: .+ ═+\s*$/gm) || [];
    if (group !== previous) {
      assert.ok(!groups.has(group), 'non-contiguous domain: ' + group);
      assert.equal(banners.length, 1, js[i]);
      assert.ok(part.trimStart().startsWith(banners[0].trim()), js[i]);
      assert.ok(banners[0].includes('DOMAIN: ' + graph.domains[groups.size] + ' ═'), js[i]);
      groups.add(group);
      previous = group;
    } else {
      assert.equal(banners.length, 0, js[i]);
    }
  }
  assert.equal(groups.size, graph.domains.length);
  // The opening tag's line ending belongs to the shell.
  assert.ok(code === '\n' + parts.join(''), 'all application JavaScript comes from the declared parts');
});

function checkDependencies(code, allowed, imports = []) {
  const { ast, scopeManager } = parseSource(code, 'module');
  for (const [name, deps] of Object.entries(allowed)) {
    const fn = ast.body.find(n => n.type === 'FunctionDeclaration' && n.id.name === name);
    assert.ok(fn, 'missing function: ' + name);
    // Function scope catches same-file bindings such as root, unlike globalScope.through.
    const refs = scopeManager.acquire(fn).through;
    for (const dep of imports.filter(d => deps.includes(d))) {
      assert.ok(refs.some(r => r.identifier.name === dep), `${name} must use ${dep}`);
    }
    for (const ref of refs) {
      const dep = ref.identifier.name;
      assert.ok(deps.includes(dep), `${name} depends on ${dep}`);
      assert.ok(!ref.isWrite(), `${name} rebinds ${dep}`);
      if (imports.includes(dep)) {
        assert.equal(ref.resolved?.defs[0]?.type, 'ImportBinding', `${name} must import ${dep}`);
      }
    }
  }
}

test('document index functions stay within their direct nonlocal dependencies', () => {
  const allowed = {
    indexTree: [],
    buildIndex: ['indexTree', 'nodeMap', 'parentMap'],
    deregisterSubtree: ['nodeMap', 'parentMap', 'heightCache', 'deregisterSubtree'],
    nodeById: ['nodeMap'],
    parentOf: ['parentMap', 'undefined'],
    ancestorsOf: ['parentOf', 'undefined', 'root'],
    pathTo: ['nodeMap', 'parentMap'],
  };
  const check = code => checkDependencies(code, allowed);
  const code = readFileSync(new URL('../src/legacy/document-model/document-index.js', import.meta.url), 'utf8');
  check(code);
  const inject = statement => code.replace(/function nodeById\([^)]*\)\s*\{/, '$& ' + statement);
  assert.throws(() => check(inject('document.title;')), /nodeById depends on document/);
  assert.throws(() => check(inject('nodeMap = null;')), /nodeById rebinds nodeMap/);
});

test('point text derivation stays within its direct nonlocal dependencies', () => {
  const check = code => checkDependencies(code, {
    deriveTypeFromText: ['HR_RE', 'TASK_FIRST_RE', 'parseTodo', 'OL_RE', 'classifyPointText'],
    refreshPointType: ['deriveTypeFromText', 'BLOCK_PREFIX_MAP'],
    rederiveFromText: ['refreshPointType', 'todoDoneFromText'],
  }, ['classifyPointText']);
  const code = readFileSync(new URL('../src/legacy/document-model/point-types.js', import.meta.url), 'utf8');
  check(code);
  const inject = statement => code.replace(/function deriveTypeFromText\([^)]*\)\s*\{/, '$& ' + statement);
  assert.throws(() => check(inject('root.id;')), /deriveTypeFromText depends on root/);
  assert.throws(() => check(inject('parseTodo = null;')), /deriveTypeFromText rebinds parseTodo/);
});

test('the File menu summary depends only on the shared filename formatter', () => {
  const path = '../src/legacy/chrome-boot-builder-autosave/file-menu-summary.js';
  const { ast, scopeManager } = parseSource(readFileSync(new URL(path, import.meta.url), 'utf8'), 'module');
  assert.equal(ast.body.length, 1);
  assert.equal(ast.body[0].type, 'FunctionDeclaration');
  assert.equal(ast.body[0].id.name, 'fmStatusLine');
  const refs = scopeManager.globalScope.through;
  assert.deepEqual([...new Set(refs.map(ref => ref.identifier.name))], ['displayName']);
  assert.ok(refs.every(ref => !ref.isWrite()));
});

test('numeric presentation and reduction adapters cannot read the document', () => {
  const legacy = path => readFileSync(new URL('../src/legacy/' + path, import.meta.url), 'utf8');
  const display = legacy('math-variables-authoring/math-formatting.js');
  const numeric = ['formatNumericValue', 'roundHalfAway', 'snap15', 'formatDuration'];
  const checkDisplay = code => checkDependencies(code, {
    formatNumDisplay: numeric,
    formatMathDisplay: [...numeric, 'isMoonExpr', 'moonGlyph', 'isDateExpr', 'formatEpochDays', 'isConvertExpr'],
  }, ['isMoonExpr', 'moonGlyph', 'isDateExpr', 'isConvertExpr', 'formatNumericValue']);
  checkDisplay(display);
  assert.throws(() => checkDisplay(display.replace('return formatNumericValue(', 'document.title; return formatNumericValue(')),
    /formatNumDisplay depends on document/);

  const reductions = legacy('point-semantics/depth-hints.js');
  const checkReductions = code => checkDependencies(code, {
    reduceAgg: ['reduceResolvedAgg', 'snappedSum'],
    aggregateVarBaseColumn: ['_aggColReCache', 'RegExp', 'reduceResolvedColumn', 'snappedSum'],
  }, ['reduceResolvedAgg', 'reduceResolvedColumn']);
  checkReductions(reductions);
  assert.throws(() => checkReductions(reductions.replace('return reduceResolvedColumn(', 'root.id; return reduceResolvedColumn(')),
    /aggregateVarBaseColumn depends on root/);
});

test('column reduction delegates to the same reducer as ordinary totals', () => {
  const code = readFileSync(new URL('../src/core/aggregation-reduction.mjs', import.meta.url), 'utf8');
  const { ast, scopeManager } = parseSource(code, 'module');
  const column = ast.body.find(node => node.id?.name === 'reduceResolvedColumn');
  const reducer = ast.body.find(node => node.id?.name === 'reduceResolvedAgg');
  assert.equal(reducer?.type, 'FunctionDeclaration');
  const refs = scopeManager.acquire(column).through.filter(ref => ref.resolved?.defs[0]?.node === reducer);
  assert.equal(refs.length, 1);
  assert.equal(refs[0].identifier.parent.callee, refs[0].identifier);
});

test('variable scope adapters isolate lookup from document state and caches', () => {
  const read = file => readFileSync(new URL('../src/legacy/document-model/' + file, import.meta.url), 'utf8');
  const check = code => checkDependencies(code, {
    variableResolutionScope: ['Proxy'],
    resolveVarDefs: ['resolveVariableDefinitions', 'evalMath', 'variableResolutionScope'],
  }, ['resolveVariableDefinitions']);
  const resolution = read('variable-resolution.js');
  check(resolution);
  assert.throws(() => check(resolution.replace('return new Proxy(', 'root.id; return new Proxy(')),
    /variableResolutionScope depends on root/);
  assert.throws(() => check(resolution.replace('return resolveVariableDefinitions(', '_varsCached; return resolveVariableDefinitions(')),
    /resolveVarDefs depends on _varsCached/);
  checkDependencies(read('variable-collection.js'), {
    varDeclState: ['makeVarDeclState', 'packVarDefs', 'root'],
  }, ['makeVarDeclState']);
});

test('the document owns its tree, live index and cache lifecycle before any cache tenant', () => {
  const read = path => readFileSync(new URL('../src/' + path, import.meta.url), 'utf8');
  const manifest = JSON.parse(read('manifest.json'));
  const part = name => 'legacy/document-model/' + name + '.js';
  const startup = ['legacy/preamble.js', ...['shell', 'cache-lifecycle', 'tree-state'].map(part)];
  assert.deepEqual(manifest.filter(path => path.endsWith('.js')).slice(0, startup.length), startup);

  function checkOwner(code, names, allowedGlobals) {
    const { scopeManager } = parseSource(code, 'module');
    const scope = scopeManager.scopes.find(s => s.type === 'module');
    for (const name of names) assert.ok(scope.set.has(name), 'missing local owner: ' + name);
    if (!allowedGlobals) return;
    for (const ref of scope.through) {
      const name = ref.identifier.name;
      assert.ok(allowedGlobals.includes(name) && !ref.isWrite(), 'unexpected dependency: ' + name);
    }
  }

  const lifecycle = read(part('cache-lifecycle'));
  const checkLifecycle = code => checkOwner(code,
    ['_varsVer', 'DOC_CACHES', 'documentEdits', 'regDocCache', 'makeDocCache', 'docCaches', 'resetDocCaches'],
    ['Object', 'root', 'undefined']);
  checkLifecycle(lifecycle);
  assert.throws(() => checkLifecycle(lifecycle.replace('dirty = true;', 'render(); dirty = true;')),
    /unexpected dependency: render/);
  assert.throws(() => checkLifecycle(lifecycle.replace('let _varsVer = 0;', '')), /missing local owner: _varsVer/);

  checkOwner(read(part('tree-state')), ['root', 'undoStack', 'redoStack', 'mkRoot', 'mkNode'], []);
  checkOwner(read(part('document-index')), ['nodeMap', 'parentMap'], ['Map', 'heightCache', 'root', 'undefined']);
  checkOwner(read(part('view-state')), ['zoomRoot', 'searchQuery', 'heightCache']);
  checkOwner(read(part('selection')), ['pointSelection']);
  checkOwner(read(part('bindings')), ['fileBinding', 'docLocation']);
});

function checkPart(code, owners, allowed, writes = []) {
  const scope = parseSource(code, 'module').scopeManager.scopes.find(s => s.type === 'module');
  for (const name of owners) assert.ok(scope.set.has(name), 'missing owner: ' + name);
  const deps = new Set(allowed.trim().split(/\s+/));
  for (const ref of scope.through) {
    const name = ref.identifier.name;
    assert.ok(deps.has(name), 'unexpected dependency: ' + name);
    assert.ok(!ref.isWrite() || writes.includes(name), 'unexpected write: ' + name);
  }
  return scope;
}

test('document data owns computation, not editor effects or cache registration order', () => {
  const read = path => readFileSync(new URL('../src/legacy/' + path + '.js', import.meta.url), 'utf8');
  const data = part => read('document-model/' + part);
  const references = code => checkPart(code, ['countVarRefs', 'typedVarDeclSnapshot', 'shadowedDeclKeys',
    'exprNamesVar', 'orphanedVarRefCount'], 'Object Set String root');
  const refs = data('variable-references');
  references(refs);
  assert.throws(() => references(refs + '\nannounce("changed");'), /unexpected dependency: announce/);
  assert.throws(() => references(refs + '\nroot = null;'), /unexpected write: root/);
  assert.throws(() => references(refs.replace('function countVarRefs', 'function moved')), /missing owner: countVarRefs/);

  checkPart(data('variable-collection'), ['collectVars', 'varMapAt', 'varDeclIndex', '_varsCacheVer',
    '_varsCached', '_varCycles', '_varShadowedKeys', '_varActiveExprs'],
    `Map Object Set String _varsVer attachVarDists collectNodeDecls exprNamesVar isVarBase packVarDefs
     resolveNodeScope resolveVarDefs root shadowedDeclKeys undefined varBaseDefsMemo varLaneRec`);
  checkPart(data('variable-resolution'), ['resolveVarDefs', 'renderPosVarMaps', 'collectNodeDecls'],
    `Array Map Object Proxy String _varsVer ancestorsOf evalMath exprNamesVar isVarBase resolveNodeScope
     undefined varBaseDefsMemo varDeclIndex varDeclResolved varDeclState`);
  // Seeded simulation temporarily swaps the session generator, restoring it in finally.
  checkPart(data('aggregate-expressions'), ['checkQuery', 'expandAggExpr'],
    `EST_N Infinity JSON Math Number SIM_MAX SIM_WORK_MAX String _sessionRng _simMemo aggregateChildren
     aggregateVarBaseColumn allSequences collectLinks collectVars distChanceOver distChanceUnder distQuantile
     evalMath faceAt foldAggCase hashSeedStr hypergeomAtLeast parseDice parseSearchQuery queryMatchesNode
     queryReduceFolder queryReduceMemo replaceConvert resolveScopeDepth rngFromSeed root sampleGenerator
     simDiceCost simulateChance subtreeWords undefined unitTable varDistDraw varDistRec varRollFaces`, ['_sessionRng']);
  checkPart(data('aggregate-diagnostics'), ['firstEmptyRollup', 'queryReducerLeaf', 'mathPrepassErrs'],
    'Infinity RegExp String childPropNumber collectScoped expandAggExpr foldAggCase isFinite resolveScopeDepth undefined');
  const editor = parseSource(read('math-variables-authoring/variable-ripple'), 'module').ast;
  assert.deepEqual(editor.body.map(fn => fn.id?.name), ['warnVarDeclRipple', 'freezeOrphanNote']);
  const registrations = parseSource(read('units-appearance-dates/variable-cache-registration'), 'module').ast;
  assert.deepEqual(registrations.body.map(s => [s.expression.callee.name, s.expression.arguments[0].value]),
    ['varMapAt', 'renderPosVarMaps', 'collectVars'].map(name => ['regDocCache', name]));
});

test('engine parts keep their owners, direct dependencies and registry initialization order', () => {
  const read = path => readFileSync(new URL('../src/' + path, import.meta.url), 'utf8');
  const parts = {
    'dice-rolls': [['_sessionRng', 'srand', 'rollParsed', 'diceFaces'],
      'Array Math Number markDirty rngFromSeed root'],
    'grammar-expansion': [['GRAMMAR_OUTPUT_CAP', 'expandTemplate', 'pickWeightedAlt'],
      'MATH_DICE_RE Math RegExp String _VAR_PROBE evalMath mathHasDice resolveBrace srand undefined'],
    'grammar-conditions': [['condParts', 'condAttempt', 'strCondVerdict'],
      `Math NaN Object Set String braceAttemptReason formatVarValue isNaN isQuotedLiteral
       mathErrorReason mathReasonPhrase splitTopLevel undefined`],
    'grammar-runs': [['resolveBrace', 'expandRule', 'runGrammar', 'rollPickRecord'],
      `Array Object Proxy String VAR_DISTS_KEY braceClaim collectRules collectVars diceFaces
       diceMathRoll diceShaped expandTemplate matchBrace mathHasDice parseDice parseRules parseVersus
       pickWeightedAlt rollParsed rollVersus splitTopLevel walkMarkov`],
    'math-evaluation': [['evalMath'],
      `FN1 FN2 FN3 MATH_CONSTS Math NaN compareMathNumbers dueDateToday isNaN noiseSnap parseFloat
       snappedSum`],
    'brace-attempts': [['GENERATE_FORM_HINT', 'FAMILY_NAME_CUE', 'familyNameAttempt'],
      'Object RegExp String'],
    'brace-kind-helpers': [['BRACE_ATTEMPT', 'braceMarker', 'keywordKindReason', 'templateReason'],
      `DICE_ATTEMPT EMPTY_STUB_FORM FAMILY_NAME_CUE Object deckSearchHint diceShaped dottedVarParts
       firstInvalidTemplateBody makeGrammarRoll oracleOdds oracleParts resolveDottedVar
       templateAttempt undefined varKey`],
    'brace-kinds': [['BRACE_KINDS'],
      `BARE_KEYWORD_REASON DICE_ATTEMPT FAMILY_NAME_CUE GENERATE_FORM_HINT GRAMMAR_OUTPUT_CAP Math
       REPEAT_KEYWORD_RE String altWeight ancestorsOf anonGrammarToken applyMods braceBodyIsEmptyStub
       braceMarker braceRefResolves bracedDiceParts bracedModParts classifyBraceBody collectVars
       colonlessGenerateKeyword colonlessKeywordPick condAttempt condAttemptReason condParts
       cookieNode countParts dateDeclParts dateFormsHint dealHits deckSearchHint deckTable
       diceArithProbe diceMathRoll diceShaped diceish displayVarToken dottedVarReads estNewSeed
       estParts evalMath evalMathLikePill expandAggExpr expandRule expandTemplate familyNameAttempt
       fieldModParts fieldParts firstInvalidTemplateBody formatDist formatVarValue freezeDiceInExpr
       isNaN isQuotedLiteral keywordCommitted keywordKindReason makeDiceRoll makeEstRoll
       makeGrammarRoll makeMathResult makeSeqGen makeTypedMarkovRoll markovParts mathErrorReason
       mathHabitPhrase mathHasDice mathPrepassErrs mathReasonPhrase mathUnknownName modParts
       oracleOdds oracleOddsBody oracleParts ownKey parseActionPill parseAlt parseDice parseDueDate
       parseMeter parseVarDecl parseVersus pickFromQuery pickWeightedAlt propDeclParts queryHits
       queryHitsFolder queryKey queryParts queryRows repeatParts resetDocCaches resolveDottedVar
       resolveField resolveNodeScope rollParsed rollParts rollPickRecord rollVersus root ruleDeclParts
       sampleUncertain seqDeclParts seqKey seqParts setDateProp setProp shuffledIndices splitCondTop
       splitTopLevel srand strCondVerdict templateAttempt templateReason undefined varDeclKind
       varDistRec varKey versusText versusValid weightedOrder`],
    'brace-dispatch': [['withBraceWalk', 'braceClaim', 'braceKindOf', 'classifyBraceBody'],
      'BRACE_ATTEMPT BRACE_KINDS String _sessionRng']
  };
  const path = name => 'legacy/engines/' + name + '.js';
  const expected = Object.keys(parts).map(path);
  function checkOrder(files) {
    const start = files.indexOf(expected[0]);
    assert.deepEqual(files.filter(f => f.startsWith('legacy/engines/')), expected, 'engine order');
    assert.deepEqual(files.slice(start, start + expected.length), expected, 'split engines');
  }
  const files = JSON.parse(read('manifest.json'));
  checkOrder(files);
  const swapped = files.slice();
  const i = files.indexOf(path('brace-kinds'));
  [swapped[i - 1], swapped[i]] = [swapped[i], swapped[i - 1]];
  assert.throws(() => checkOrder(swapped), /engine order/);

  function check(name, code) {
    const scope = checkPart(code, ...parts[name]);
    if (name !== 'brace-kinds') return;
    // Only the three helper values are read directly. Other references belong to callbacks.
    assert.deepEqual([...scope.set.keys()], ['BRACE_KINDS']);
    const eager = scope.through.filter(r => r.from === scope).map(r => r.identifier.name);
    assert.deepEqual([...new Set(eager)].sort(), ['braceMarker', 'keywordKindReason', 'templateReason'],
      'registry initialization');
  }
  for (const name of Object.keys(parts)) check(name, read(path(name)));
  const registry = read(path('brace-kinds'));
  assert.throws(() => check('brace-kinds', registry + '\n() => render();'), /unexpected dependency: render/);
  assert.throws(() => check('brace-kinds', registry + '\nroot;'), /registry initialization/);
  assert.throws(() => check('grammar-runs', 'function runGrammar() {}'), /missing owner: resolveBrace/);
});
