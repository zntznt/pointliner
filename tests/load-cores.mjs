// load-cores.mjs
// ---------------------------------------------------------------------------
// Loads Pointliner's pure functions out of the single-file index.html so they
// can be unit-tested in plain Node — no build step, no edits to index.html.
//
// HOW IT WORKS
// The app's logic lives in one <script> inside index.html. We extract that
// script text and run it inside a Node `vm` context whose globals are stubbed
// (a universal "null object" proxy stands in for document/window/etc.), so the
// DOM-touching top-level init code no-ops instead of throwing. Top-level
// `function` declarations become properties of the context's global object, so
// after running we can read them straight off the context.
//
// WHAT YOU CAN TEST THIS WAY
// Every *argument-driven* pure core: parseDice, rollParsed, evalMath, parseMarkov,
// walkMarkov, parseRules, runGrammar (pass docRules/vars explicitly), expandTemplate,
// resolveBrace, toOpml(root), mdToHtml, mdInline, stripMd, parseTable/serializeTable.
// collectVars(root)/collectRules(root) take an explicit root now, so they're testable
// too (pass a tree; no-arg reads the live module `root`). Both `function` declarations
// AND top-level `const`/`let` arrows (escHtml, escAttr, escQ, …) are reachable — see
// the two-pass lookup in loadCores().
//
// WHAT YOU CAN'T
// fromOpml needs a real DOMParser, absent in Node — its re-parse is covered by the
// browser verification, not here. DOM-touching functions (render, mkCmdItem, the
// pill DOM builders) can't run either; source-pin their wiring instead.
//
// THE TWO LISTS (#1584). `need` is a claim: these names are pure, so they really run
// here. The stub below cannot tell a pure core from one that touches the DOM, because
// it answers every document/window call with itself; tests/test.mjs's census checks the
// claim by reading the code. A name that is useful to test but touches the DOM goes in
// `wired` instead, and its tests install their own fakes for what they assert.
// ---------------------------------------------------------------------------

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import vm from 'node:vm';

const here = dirname(fileURLToPath(import.meta.url));

// In the real repo, index.html sits one level up from tests/. Override with the
// POINTLINER_HTML env var (used here to point at the uploaded copy).
const HTML_PATH = process.env.POINTLINER_HTML || resolve(here, '..', 'index.html');

// A universal stub: callable, constructable, and every property access returns
// itself. This swallows essentially all DOM/runtime calls without throwing.
function makeStub() {
  const fn = function () {};
  const stub = new Proxy(fn, {
    get(_t, prop) {
      if (prop === Symbol.toPrimitive) return () => 0; // numeric coercion → 0 (avoids NaN)
      if (prop === Symbol.iterator) return undefined;
      if (prop === 'length') return 0;
      return stub;
    },
    apply() { return stub; },
    construct() { return stub; },
    has() { return false; },          // `'x' in window` → false (feature detection off)
    set() { return true; },           // assignments no-op
  });
  return stub;
}

export function loadCores() {
  const html = readFileSync(HTML_PATH, 'utf8');

  // Select the app block by CONTENT, not byte length: a future analytics snippet or
  // embedded data island could out-size the app and be silently picked. The app block
  // is the one that opens with 'use strict' and defines the model factory `mkNode`.
  // Match <script> with or without attributes so a later `type=...` can't hide it.
  const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  if (!scripts.length) throw new Error('No <script> block found in ' + HTML_PATH);
  const isAppBlock = s => /['"]use strict['"]/.test(s) && /function\s+mkNode\b/.test(s);
  const appBlocks = scripts.filter(isAppBlock);
  if (appBlocks.length === 0) {
    throw new Error(
      'Could not identify the app <script> block (looked for `use strict` + `function mkNode`). ' +
      'Did the block markers change? Update isAppBlock in load-cores.mjs.'
    );
  }
  if (appBlocks.length > 1) {
    throw new Error(`Ambiguous: ${appBlocks.length} <script> blocks match the app signature; expected exactly one.`);
  }
  const code = appBlocks[0];

  const stub = makeStub();
  const localStorageStub = {
    getItem: () => null,            // → restoreAutosave() returns early, cleanly
    setItem: () => {},
    removeItem: () => {},
  };

  const sandbox = {
    document: stub,
    navigator: stub,
    location: stub,
    history: stub,
    localStorage: localStorageStub,
    requestAnimationFrame: () => 0,
    cancelAnimationFrame: () => {},
    setTimeout: () => 0,
    clearTimeout: () => {},
    setInterval: () => 0,
    clearInterval: () => {},
    ResizeObserver: stub,
    MutationObserver: stub,
    // fromOpml needs a real one. Boot reaches it, so every parse reports failure, as it did when its
    // check was querySelector('parsererror') on the stub; a stub tree that "parsed" loads a junk root (#1889).
    DOMParser: class { parseFromString() { return { documentElement: null }; } },
    getComputedStyle: () => stub,
    // Faithful-enough CSS.escape: escape every char that is not an unreserved CSS identifier
    // char. The lenient identity `(s) => String(s)` was a latent trap — a pure core that ever
    // used CSS.escape for real escaping (not just DOM querying) would test-pass against
    // un-escaped output that breaks in a browser. Today all CSS.escape uses are DOM-query paths
    // that never run here, but this keeps the stub honest if that changes.
    CSS: { escape: (s) => String(s).replace(/[^a-zA-Z0-9_-]/g, (ch) => '\\' + ch) },
    alert: () => {},
    console,
  };
  // `window` is the global itself in a browser; point it at the sandbox so
  // window.addEventListener / window.scrollY / window.matchMedia resolve here.
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  // Window-level methods/props the top-level init touches. These must live
  // directly on the sandbox (the global), not on the document stub.
  sandbox.addEventListener = () => {};
  sandbox.removeEventListener = () => {};
  sandbox.dispatchEvent = () => true;
  sandbox.getSelection = () => stub;
  sandbox.matchMedia = () => stub;
  sandbox.scrollTo = () => {};
  sandbox.scroll = () => {};
  sandbox.queueMicrotask = (f) => { try { f(); } catch {} };
  sandbox.structuredClone = (v) => structuredClone(v);   // the app uses it (browsers >=2022); expose Node's into the vm realm
  sandbox.scrollX = 0;
  sandbox.scrollY = 0;
  sandbox.innerWidth = 1024;
  sandbox.innerHeight = 768;
  sandbox.devicePixelRatio = 1;
  sandbox.visualViewport = undefined; // guarded by `if (window.visualViewport)`

  const context = vm.createContext(sandbox);

  // Prologue: route Math.random through a host-settable hook so tests can make
  // rolls deterministic. `var` at script top level becomes a readable/writable
  // property of the context global (unlike intrinsics such as Math), so the host
  // can flip __pl_rng on `context`.
  const prologue =
    'var __pl_origRandom = Math.random;' +
    'Math.random = function(){ return __pl_rng ? __pl_rng() : __pl_origRandom(); };' +
    'var __pl_rng = null;\n';

  // Function declarations are hoisted before any statement runs, so even if the
  // bottom-of-file init (render(), etc.) throws against the DOM stubs — which it
  // normally does — every pure function is already installed. The `need[]` check
  // below is the real gate: a throw only matters if it prevented a needed core from
  // registering, and that check catches exactly that. So DON'T cry wolf on every run
  // (the expected throw would train people to ignore it). Capture it silently and
  // surface it ONLY when a core is missing (see the initError hint below), or on
  // demand via POINTLINER_DEBUG for anyone chasing a load problem.
  let initError = null;
  try {
    vm.runInContext(prologue + code, context, { filename: 'pointliner-index.html', timeout: 5000 });
  } catch (e) {
    initError = e;
    if (process.env.POINTLINER_DEBUG) console.error('[load-cores] init threw:', e.stack || e.message);
  }

  const need = [
    'parseDice', 'rollParsed', 'mathHasDice', 'freezeDiceInExpr', 'rollDiceTerm', 'diceMathRoll', 'evalMathLikePill', 'diceShaped',
    'parseVersus', 'versusKind', 'rollVersus', 'versusSide', 'versusSideKind', 'versusValid', 'rollPickRecord', 'versusVerdict', 'versusPov',   // #1243 opposed/margin rolls (contest cores; sides may be a roll, a constant, or a variable)
    'pointRerollPlan',      // G4: the random pills of one point, in reading order, for Re-roll this point
    'roundHalfAway',        // #1741: round/roundto use the spreadsheet's half-away-from-zero rule
    'snap15', 'roundToStep', 'compareMathNumbers', 'utcMs', 'foldAggCase',   // #1868 halves snapped before rounding; #1867 years 0-99 as written; #1863 SUM( reads as sum(
    'checkQuery',           // #1195: the query embedded in a check, for the reveal-offenders affordance
    'deepCloneNodeNewIds', '_cloneNodeNewIds', 'remapClonedLinks', 'uid',   // clone + internal-link remap
    'distReadout', 'sampleGenerator', 'distChanceAtLeast', 'distChanceAtMost', 'pickOneHit',   // distribution peek
    'pointerMoved',         // #1912: a menu hover counts only when the pointer really moved
    'canShiftPoint',        // #1589: can a point indent/outdent (swipe cue + Tab share it)
    'touchHintDue',         // #1880: the one-time touch tip waits for no dialog over the outline
    'scrollCueClasses', 'toolbarFoldOrder',     // UXP-259: which edge fades a .scroll-strip shows
    'tagHit', 'stripStateTags', 'ancestorTagText', 'tagScanText', 'extendAncTagText',   // tag inheritance
    'searchBlob',           // doc-cache: the text-term haystack
    'countDescendants',     // #1581 doc-cache: the collapse badge's subtree count (per node, per generation)
    'restoreFailMessage',   // #1136: a failed boot restore names the reason
    'storageAdvice',        // #1113: which storage warning applies, and is there a durable copy
    'pickerOutcome','pickerRefusedMessage',   // #1112: refused picker vs user cancel
    'saveRoute','fmStatusLine','runPicker',   // #1583: what Save does by capability, the status line that says so, one picker at a time
    'estNumFmt','distHeadline',   // #1115: the estimate number, and the shared mean (p5 – p95) line
    'isComputedNode',       // #1109: does a point's render depend on document-wide state
    'needsScopedRenderContext',   // skip unused positional/grammar preparation for ordinary rows
    'docCaches', 'makeDocCache', 'regDocCache',   // the DOC_CACHES registry
    'evalMath', 'formatMathResult', 'noiseSnap', 'snappedSum', 'formatCellValue', 'formatEpochDays', 'makeMathResult',
    'moonGlyph', 'isMoonExpr', 'formatMathDisplay', 'isDateExpr', 'groupThousands', 'formatNumDisplay', 'parseNumFmt',   // #649 moon phase + math display seam; #946 number formatting
    'parseMarkov', 'walkMarkov', 'weightedPick', 'markovParts', 'makeTypedMarkovRoll',
    'parseRules', 'isYesNoOracle', 'runGrammar', 'expandTemplate', 'resolveBrace', 'condParts', 'condAttempt', 'condAttemptReason', 'condEmptyMessage', 'strCondVerdict',
    'recordVarReads', 'depsChanged',   // #827 item 5: input-dependency snapshot + stale-inputs compare
    'parseAlt', 'pickWeightedAlt', 'altWeight', 'deckTable', 'weightedOrder', 'deckSize', 'deckShortNote', 'modParts', 'bracedModParts', 'bracedDiceParts', 'applyMods', 'pluralize', 'pastTense', 'presentParticiple', 'fieldParts', 'fieldModParts',
    'dottedVarParts', 'resolveDottedVar', 'varBaseName', 'varBaseDefs', 'varBaseDefsMemo', 'varMapAt', 'varDeclIndex', 'makeVarDeclState', 'varDeclState', 'varBasePreview',   // variable bases (dotted projections)
    'sniffBibtex', 'parseBibtex', 'parseBibEntryBody', 'bibToPoints', 'bibFieldText', 'bibTranslateLatex',
    'bibDropsLatex', 'bibAuthorNames', 'bibYear', 'bibCitation',   // #1265 BibTeX bridge (.bib -> citations in the footnote store)
    'emptyExtremalProp','depthExtremalProp',   // #1449 a quoted-search min/max that matched nothing (identity, not a division)
    'aggregateVarBaseColumn', 'reduceResolvedAgg', 'reduceResolvedColumn',   // variable-base column totals (PR D)
    'seqParts', 'deckSearchHint', 'dealHits', 'shuffledIndices', 'nextSeqIndex', 'advanceSeq', 'makeSeqGen', 'repeatParts',
    'templateParts', 'templateAttempt',   // #916 glue templates ({Ael|Bor}{ric|wyn} as one pill)
    'rollLogEntry', 'grammarLogSource',   // #918 roll-log line + grammar source label (pure)
    'rollLogHome', 'rollLogToggleMessage', 'rollLogFirstEntryMessage',   // UXP-245: the log's door + what it says
    'collectVars', 'orphanedVarRefCount', 'exprNamesVar', 'declInCycle', 'freezeOrphanNote', 'shadowedDeclKeys', 'toastGate', 'toastLift', 'hintDwell', 'nudgeHold', 'collectRules', 'collectLinks', 'collectBrokenLinks', 'tokenUnderCaret', 'linkCandidates', 'linkCreateOption',
    'renderPosVarMaps', 'resolveVarDefs', 'resolveVariableDefinitions', 'variableResolutionScope',   // #767 positional per-pill var maps
    'pillScopeAt', 'pillVarsAt',   // #1657 the one scope a pill, its dialog and the exports read
    'graphModel', 'graphLayout', 'clampPositions', 'graphNodeLabel',   // #516 relationship graph pure cores
    'docGraphModel',                                                   // 4b: the doc-level folder graph
    'graphUnlinkedEdges', 'mergeUnlinkedEdges', 'matchableNodeNames',  // graph's unlinked (textual-match) edges
    'guideBodyHtml', 'shortcutsAllBody',   // #598/#599 guide body transform + the one-page shortcuts builder
    'timelineModel',   // #516 timeline pure core
    'overlayCountMessage',   // UXP-241: what a graph/timeline toggle announces after a re-render
    'roveIndex',   // UXP-240: shared roving-tabindex index math (clamping + group paging)
    'selTbKey',    // #1542: what one key does to the selection toolbar's Alt+F10 roving
    'brokenNodeMessage',   // UXP-242: what a broken graph node says when activated
    'nearestDistances', 'relaxSeparation', 'tapRadius',   // UXP-243: tap-target floor for graph nodes
    'markdownToPoints',   // #1265 v1: Markdown import (the inverse of toMarkdown)
    'mdNoteLineOut', 'mdNoteLineIn',   // #1740: note-line escape pair for the Markdown round trip
    'mdLeadOut', 'mdLeadIn', 'mdPropValOut', 'mdPropsIn',   // #1844: leading-whitespace and property-value escape pairs
    'importCellValue', 'importKeyName', 'unguardCsvCell', 'importSplitRow', 'importSplitRows', 'sniffDelimited', 'tableToPoints',   // #1296: spreadsheet paste → props
    'readNumber',                                 // #1733: the one numeric reader every value reader goes through
    'csvCell', 'rowsToCsv', 'sectionToCsvRows', 'propFormulaValue',   // #1310: CSV export (the OUT mirror; inverse of importSplitRow)
    'markdownVaultToPoints', 'resolveWikilinks',   // #1265 PR 2: multi-file vault import + wikilink resolution
    'builderPaneKind',   // UXP-336: what a builder row's pane shows, and so what applying it does
    'recipeToNodes', 'recipeSelRange',   // #1267: snippet/pattern palette (PATTERN_RECIPES data is parsed from _src in the pins); where a recipe's first value sits
    'relTimeShort', 'saveStatusLabel',   // #1268: single-file reassurance (save-status chip)
    'fnIsWritten', 'getFnRefs', 'stripUnwrittenFnRefs', 'countUnwrittenFnRefs',   // UXP-237: unwritten footnotes leave the exports
    'footnoteOrder', 'migrateNodeFootnotes', 'migrateFootnotesToStore', 'carryFootnotes', 'renumberFnMarkers', 'fnId',   // Phase A: doc-level footnote store (numbering, migration, export renumber)
    'footnoteReport',   // Phase B: the Footnotes manager model (numbered rows + orphans)
    // #1111: markdown keeps the link layer; plain text cannot, so it reports. `exportedNote` is the
    // UXP-237 message builder, which was never added here — so the sentence CI shows a user has
    // never been tested. That omission is fixed in the same change that gives it a second arm.
    'mdLinkOut', 'countExportLinks', 'exportedNote',
    'countMirrorRefs',                                            // #1142: mirrors flatten to a title line, and the toast says so
    'imgSizeParts',   // #992: markdown image title -> width mode class + inline width
    'blSectionModel','panelOpenSay',   // #953: the shared backlinks section model (strip + in-flow zoom footer)
    'panelRingStep',   // #1465 C2: the F6 docked-panel ring (outline -> each open panel -> outline)
    'rowCursorSay',   // #1490: what the row cursor says when it moves (no focused element to fall back on)
    'rowSpokenName', 'isRowCursorHome', 'pillWithRole',   // #1818/#1822/#1823/#1824: what a row and a pill are to AT, and where the cursor's focus lives
    'codeFenceLines', 'codeBlockParts',   // #1493: the code-block reader (fence + language), shared by the renderer and BOTH exports
    'nearbyAdjacency', 'nearbyGraphModel', 'qid', 'unqid',   // #898: neighborhood graph (current point +/- N hops, cross-doc)
    'cardDropAfter', 'reorderIndex',   // #955: shared card-reorder geometry + index math
    'corkboardCards', 'cardMoveIndex',   // #955: the corkboard's card model + keyboard move
    'isConvertExpr', 'formatConvertResult',   // #983: a bare conversion rounds for display
    'varDialogRefusal',                          // #1777: why the variable dialog cannot save, on which field
    'varDeclKind', 'varDistDraw', 'varDistHeadline',   // #952: a variable may hold a distribution; readers correlate
    'distQuantile', 'distChanceOver', 'distChanceUnder',   // #1101: ask a distribution for a percentile or a probability
    'lgamma', 'lnChoose', 'hypergeomAtLeast', 'simulateChance',   // #1298: hypergeometric odds + Monte-Carlo reducer
    'wilsonBound',   // #1311: Wilson score CI bound for a wins/games rate
    'dueItemOrder',   // #1099: the one agenda ordering rule, shared by the document and folder scopes
    'agendaScopeMessage',   // #1099: the folder agenda's staleness line (pure, like overlayCountMessage)
    'agToggleKey',   // #1385: the identity an agenda chip keeps across a strip rebuild
    'caretScrollDelta',   // outline scroll: how far to move so the caret is visible, 0 when it already is
    'caretViewBand',   // #1883: the visible band, panned on iOS and short of the edit bar
    'undoHint',   // #1882: the undo route a toast names, the ↺ button on touch
    'pastLineMarker','clickedOffset',   // which place in the raw text a click on the shown words means
    'nearestPointToClick',   // #1210: which point an empty-canvas click routes the caret to
    'varDistsOf', 'varDistRec', 'attachVarDists', 'usesDistVar',   // #952: the sibling lane that carries it alongside `resolved`
    'diceFaces', 'faceAt', 'varLaneRec', 'varRollFaces', 'capturedRollFaces',   // G5: a captured roll's faces, read by face(c, n)
    'nudgeSumKey', 'nudgeRollTag',   // #519 depth-nudge pure predicates
    'firstPillNudgeText',   // #1871: the first-pill tip names the click the new pill really has
    'hasRollupFor',   // #1498: does this point already roll up that key (text OR folded math record)
    'parseRulesLoose',   // #582 pack-tolerant rule parser
    'collectUnlinkedRefs', 'collectCrossUnlinkedRefs', 'linkifyMention', 'aliasesOf', 'nodeNames',
    'linkTokenRe', 'parseLinkToken', 'buildWorkspaceIndex', 'dupDocIdGroups',   // CF-1: cross-doc link index pure cores
    'scanReparseList',                          // §5.2: incremental-rescan fingerprint decision (pure)
    'linkText','stripCaptionTags',              // render link tokens to legible plain text (breadcrumb/backlinks); #943 tag-free captions
    'displayText',                              // rendered display text (markdown/pills resolved) for backlinks + unlinked-ref matching
    'renderCrossLinkPill',                      // CF-2: cross-doc link pill (reads root.docId + workspaceIndex via vm)
    'workspaceCandidates',                      // CF-3: cross-doc [[ picker candidates (pure)
    'workspaceBacklinks',                       // CF-4: cross-doc backlinks (pure)
    'findNodeInRoot','backlinkSnippet','renderCrossLinkPill','renderNodeInline',   // 4a/4d: cross-doc mirror + backlink previews
    'mirrorSubtreeRows',   // #917: subtree transclusion rows (pure)
    'searchWorkspace',                          // WS-1: workspace-wide search matcher (pure)
    'searchSnippet',                            // UXP-64: context-aware snippet for workspace results
    'validPluginPack', 'mergePackRules', 'packVarDefs', 'packTemplateDefs', 'mergedTemplates',   // packTemplateDefs/mergedTemplates: #583
    'pluginPackActive', 'packLabel', 'newPluginPack', 'updatePluginPack', 'removePluginPack', 'togglePluginPack', 'parsePackImport', 'parsePackVarLines', 'rollPackPickVars',
    'upsertPackTemplate', 'removePackTemplate',   // #518: capture-a-subtree-into-a-pack cores
    'packVarsText', 'packDraftFrom', 'packFieldsFor',   // UXP-244: pack-editor draft survival
    'insertDraftFrom', 'insertDraftMatches',   // UXP-246: the same rule across all 10 insert dialogs
    'tagColorOf', 'propIconOf', 'setTagColor', 'setPropIcon', 'normalizeAppearance', 'isValidTagName',
    'mkRoot', 'mkNode', 'ensureDocId', 'toOpml', 'toMarkdown', 'toPlainText',
    'workspaceAffordance', 'workspaceFileName', 'firstLineTitle',
    'uniqueWorkspaceName', 'workspaceDocList', 'tabAdd', 'tabClose', 'tabCycle',
    'docIsBlank', 'starterReadySay', 'connectWriteDecision',       // #839: connect-collision guard cores
    'firstPointField', 'removalMessage', 'isEmptyPoint', 'pointHasOwnContent',       // #1580: the one "is this point a placeholder" predicate
    'provisionalToDrop', 'zoomCleanupFromStored', 'zoomCleanupCopy',   // #1613: which zoom point goes on zoom out, the stored setting, and its words
    'reconcileAction', 'bootPrefersFile', 'tmpWriteName', 'recoveryTreeIssue', 'decodeBootCopy',   // sync-safety + WAVE-3 ingestion depth clamp
    'writeOutcome', 'sameSavedOpml', 'bootCopyDiverged', 'reopenKnownFileMod',            // a write that awaited across an edit or a swap; a kept boot copy the file lacks
    'unmarkedFilesNote',                        // #845: no-docId files skipped by the folder scan, surfaced in the broken-links report
    'displayName', 'toFileName',                // file-name display/normalize

    'embedOpmlIntoHtml',   // #1584: its reader is the browser's parser (tests/browser.mjs drives the round trip)
    'parseTable', 'serializeTable', 'stripMd', 'mdToHtml', 'clampColW',
    'orgResolveComp', 'parseOrgRef', 'parseTblfm', 'computeTable', 'extractTblfm', 'stripTblfm',
    'tableDelimCells', 'renderStaticTable', 'starterTableText', 'planBaseConvert', 'planTablePromote', 'findFirstTableRange',
    'tableBlockEnd', 'parseMLlines',   // #1584: the multi-line paste handlePaste really calls
    'mtBuildAggFormula', 'mtHasFooter', 'mtColAggKind', 'mtAggregateText', 'aggKindLabel',   // #1584: mtApplyAggregate is its DOM door
    'tblfmGetAssign', 'tblfmSetAssign',
    'mtModelText', 'mtModel', 'mtModelRead', 'isVarBase', 'baseFrozenMarkdown', 'baseRecipeMarkdown', 'baseToStaticText', 'baseExportText',
    'mtColumnLabel',   // #811: the columns-menu door's per-column label
    'parseTodo','formatTodo','chosenTodo','collapseDoubledKeyword','collapseTaskKeywordCollision','cyclePriority',
    'cycleTodoState','cycleTodoPriority','todoSortKey','compareTodo','sortChildrenByProp','applyTodoCycleToNodes',   // LEAN FLOOR: bulk state/priority
    'setTodoState','setTodoPriority',
    'commitTodoDone','rollForwardRepeat','reopenTaskText',   // #1502: the one writer for a done-flip, and the roll it drives
    'repeatOf','repeatIsDateless','repeatNeedsDate',   // #1504: is this repeat anchored to a date it can advance?
    'deriveTypeFromText','isTaskFirst','todoDoneFromText','rederiveFromText','continuationPrefix','toggleTaskLine',
    'taskShortcutAt','taskShortcutSay',   // #1471: what Ctrl/Cmd+Shift+X does, and what it says about it
    'cloneArtifactSidecars','mergeArtifactSidecars',
    'pruneArtifacts','restoreArtifacts','isChooserExpr', 'isBooleanResult', 'formatNumericValue','actionPillDesc',   // #1507: what a prune DROPPED, and putting it back
    'firstTaskChecked','setFirstTaskChecked',   // bulk checkbox toggle cores
    'migrateTodoText','migrateNodePrefixes','migrateEmphasisText','textForDisplay',
    'collectCallables','filterBraceCandidates','filterBraceForms',
    'stripTriggerRun','restoreTypedRun','builderCmdPool','builderGuideEntry','builderPreviewSample',   // builder window: shared trigger-strip math + command pool/guide-lookup + pane live-sample (retro pins)
    'builderCmdSay',                               // #1660: one sentence names a builder command, compared to stop a stutter
    'builderFilterCmds','builderBestIdx',            // #1106: the builder search speaks /verb:value, and Enter fires the exact-id command
    'blankInviteDecision',   // blank-canvas door: the pure show-decision (beginner PR B)
    'mathCompletions','mathFragmentAt','mathFnGroup',
    'searchTokenAt','searchCompletions','oracleCompletions','meterTokenAt','meterCompletions',
    'applyBraceFormText','spliceSigil','consumeTokenEnd','bodyCompletion','parsePrevStore','rekeyPayloadDocId','capturePayloadOf','defaultBraceChoice','tokenLeftOfCaret',
    'collectPropKeys',
    'colonlessGenerateKeyword','colonlessGenerateAttempt',   // #1501: a generate keyword one colon short of its form
    'classifyBraceBody','braceAttemptReason','braceKindOf','unresolvedRefs','unresolvedNote','isQuotedLiteral','braceTypeLabel','oracleParts','collectTags','filterTagCandidates','filterEmojiCandidates','parseVarDecl','varDeclIsPick','promoteBraceBodyIn','invalidDateFeedbackSummary','renderVarPill','codeSpanRanges','inCodeSpan','reorderInboxList',
    'nameSetSignature','pendingBraceMessage',   // #1357: the retry-promotion gate + its report
    'affordanceDirtyIds',                       // #1281: which rows a commit can change the doors on
    'pillTitleWithMenu',                        // #1373: joining a pill tooltip to the menu tip
    'offSearchMessage',                         // #1375: a point edited out of the active search
    'hiddenBelowScope','auditHiddenNote',        // #1284: value a rollup's scope excludes
    'braceAttemptAnnounce',                     // #1353 Phase 1: what a refused brace SAYS
    'braceBodyIsEmptyStub','emptyStubAnnounce',  // #1505: will promotion delete this body, and what it says so
    'familyNameAttempt',                        // #1538: a family name ({deck: …}) used as if it were a keyword
    'keywordCommitted','colonlessKeywordPick',  // #1591: did a body commit to a reserved keyword; or is it a plain pick
    'varKindLabel',                             // #1353 Phase 3: naming a variable's kind
    'diceTotalStr','diceRecipe','renderDicePill','renderMarkovPill','renderGrammarPill','renderSeqPill','renderSeqGenPill',
    'diceBreakdownHTML','mdInline',            // function decls that were simply not listed
    'arrAttr', 'braceDepthExceeds', 'matchBrace',   // untrusted-file hardening: sidecar record filter, the brace-walk cap
    'opmlExtras', 'opmlLoadMessage',   // #1834/#1842: what a load keeps, drops and says
    'opmlAttrs', 'xmlParseFailed',     // #1889: fromOpml's one-pass attribute view and parse-error check
    'escHtml','escAttr','escQ','safeUrl','ex','toOpml',       // const-arrow escapers + URL scheme sanitizer (reached via the const pass)
    'isRemoteUrl','urlHost','webImagesAllowed','webImageBlockedHtml',   // #1325: web-image opt-in cores
    'imageDialogFields',   // #1326: the shared Insert-image fields + opt-in-aware preview
    'isImageUrl','imgSrcFromHtml',   // #1327: smart image paste detection
    'externalDropContent',   // #1329: resolve a dropped image/text payload
    'droppedDocFile',        // the document among dropped files (drag to open)
    'otherDocumentLoses',    // reopen: the file replaces a different document we hold a copy of
    'rolltableDefToRules','migrateRolltables',
    'rollPickSource','formatVarValue','flattenArtifacts','flattenSpoilers','frozenTokenText','mathErrorReason','mathReasonPhrase','mathHabitPhrase','mathUnknownName',   // #1872: spreadsheet habits + the quoted unknown name
    'fnArities','fnArityProblem','arityPhrase',   // #1169: a known function at the wrong arity
    'parseClock','clockGlyph','formatClock','advanceClock','advanceClockInText','clockAtOrdinal','manualClocksOf','collectPillActions','varEditLabel', 'pillTokenFor',   // #1116: a rendered pill can name its own token
    'clockFillFor','completingChildIndex','clockCompletionCue','progressCount','tallyMarkers',
    'parseMeter','resolveMeter','meterBar','formatMeter','meterPool','childPropNumber',
    'parseActionPill','actionRhsValue','actionNewValue','formatStatValue','resolveStatTarget','formatStatLike',
    'artifactToShorthand','unfoldedPrefixLen','foldedOffsetFor','reopenedOffset','rebaseSpans','builderSpliceOffset',
    'unfoldArtifacts','refoldArtifacts','applyRefold','foldedTextForSave',
    'anchorEditInlines','zwspOnlyToward','highlightGrammarText','grSrcSpanClean',
    'parseSequence','seqDeclParts','ruleDeclParts','makeGrammarRoll','sequenceLint','collectSequences','sequenceForKeyword','keywordIsDone','keywordIsHeld','seqDefString',
    'textBlockPrefix','unfoldTokensIn','artifactTokenRe','normStateKey','boardBlockReason','statusColWarning','baseStructMessage','colWidthLabel','mtColValueCount','mtRowValueCount','blockCmdsPool','slashActiveIdx',   // #1114: state matching, the Board refusal (#1401: and its now-shared unknown-values half), the slash pool
    'baseRefocusSelector',   // #1383: where focus goes back to after a base rebuild
    'liveReturnTarget',      // #1705: a dialog's return target, followed to its re-rendered twin
    'caretRestoreOffset',    // #1723: where a returning caret lands
    'knownStates','stateCmds','allSequences', // doc-cache 7/8 collectors (+ allSequences, stateCmds's source)
    'pruneNoexport','exportExclusionImpact','noexportIds',
    'searchScopeSay','searchEmptySay',          // #1509: what a search says when the view is zoomed
    'filterResultSay',                          // #1510: what a filter says when it changes the list
    'chipTemplateSpan','chipTemplateSay','chipAriaLabel','chipTemplateLabels',   // #1513: a legend chip whose label carries a placeholder is a template, not a query
    'tabFocusAfterClose','tabCloseSay',          // #1514: where the doc strip's focus lands after a close, and what it says
    'stripExitPlan',                             // #1515: which exit a toolbar strip takes when it closes
    'insertSigilNeedsSpace',                     // #1516: does a deliberate @ insertion need a separating space first
    'captureDestSlotId','captureDestSay',        // #1517: where a capture targeting a slot lands, and what the change says
    'normalizeInboxSlots','inboxSlotsFromHead',  // #1582: the one canonical slot list, and the OPML head reader that keeps empty slots
    'panelFloorPx',                              // #1518: how far a bottom-docked panel must lift to clear the screen's bottom
    'stripChordPasses',                          // #1519: which keys a transient strip lets through to the global handler
    'caretKeepPlan',                             // #1521: whether a re-render hands the caret back, and where to
    'rowCursorAnchorId','rowCursorEntryIndex',   // #1522: which row the arrows act from when the remembered id is stale
    'parseSearchQuery','termMatchesNode','queryMatchesNode','searchHighlightNeedles','highlightRanges','searchTermProblems','dateStillTyping','resolveSearchExpr','queryRows','queryParts','countParts','pickFromQuery','queryHits','queryHitsFolder','stripQueryTags','rollLabel','queryCountIn','rollParts','inferRowShape','bareNumberRows','bareTotalKey','totalBareRows','plainRollup','rollupExpr','rollupKeyChoices','dataPropKeys','buildRow','inferPropType','rowContentTags','rowIsTodo','richestStructuredSibling','blankScaffoldText','blankScaffoldNode','findDeckRecord','deckCardText','queryTableRows','listTableSpec','tableViewListFor','qbaseSourceText','parseQBaseCols','qbaseColsHave','qbaseColsToggle','listColumnKeys','mtCellHtml','mtWriteColRole','mtWriteColFmt','qbaseCarryFmt','viewNeedHint','cycleColRole','qbaseColRoles','mtColRoles','inferColRolesFromModel','qbaseColList','qbaseFieldWritable','qbaseListScoped','qbaseMoveBlock','listMoveIndices','qbaseRowAfterDelete','pointTitleParts','retitleText','boardLanes','nextLaneKw','stepColW','rangeKeyAction','commandKey','popupKey','gridDelegates','calBaseItems','baseInlineView',
    'remapColIndex','reindexTblfmCols','remapNodeColumns','extractTblfm','stripTblfm', // column-op integrity
    'mtSortRows','mtSortOrder','parseQBaseSort','qbaseNextSort','qbaseAriaSort','qbaseArrowTarget', // SV-1/SV-2 sorting, slice 2 header door
    'cellDateLate', 'placeGraphLabels', 'graphComponents', 'splitBox',
    'effectiveAlign',   // #1475: the alignment a base cell actually gets (menu + renderer share it)
    'colIsNumeric','sortReading','sortReadingCopy','capFirst',   // #1469: the one numeric reading Calculate and Sort share, and what it is called

    'toggleSavedSearch','isSavedSearch',
    'tallyMarkers','progressCount','formatProgressCookie','countHiddenDone',
    'childPropNumber','totalBesideTip','totalDoorLabel','emptyRollupTip','propExprValue','propScalar','parseDuration','formatDuration','rollupFmt','rowPropVars','aggregateChildren','reduceAgg','queryReduce','queryReduceMemo','queryReduceFolder','reduceFolderMatches','queryRowsFolder','wsAllDocRoots','expandAggExpr','mathPrepassErrs','firstEmptyRollup','childrenComputePillsNotProp','queryReducerLeaf','wordsScopeLeaf','countWords','subtreeWords',
    'parseUnitDecls','unitTable','normalizeUnits','convertUnits','splitArgsTopLevel','replaceConvert','unitsToText', // #875 units
    'convertFailKind','convertUnitErrToken','unknownUnitPhrase',   // #1500: WHICH of convert()'s four failures happened
    'resolveScopeDepth','collectScoped',
    'evalCheck','nodePropVars','resolveNodeScope','checkExprOf','hasVisibleProps','buildIndex','indexTree','undoLanding','lastRecordsFor','packTree','unpackTree','ancestorsOf',
    'nowStamp','parseStamp','timestampOf','stampEdit','formatStampDisplay',
    'ownStateSig',        // #1795: exitEdit bumps the generation only when the point's own state changed
    'editStampVerdict',   // #1596: the stamp is judged over the whole edit, and the command browser's trigger is not part of it
    'stampNewPoints',     // #1614: the points a paste, a drop or a recipe writes are stamped as typing them would be
    'rngFromSeed','parseUncertain','sampleUncertain','distSummary','sparkline','distCurve','distCurveSvg','formatDist','glideFrom',
    'estParts','makeEstRoll','estChildPropExpr','renderEstPill',
    'upsertTemplate','removeTemplate','findTemplate','deepCloneNodeNewIds',
    'pickerTitle','treeRows','tagTreeRows','selectionRoots','resolveRefileTarget',   // LEAN FLOOR: /refile:title resolution; tag browser
    'oracleBandOf','oracleBandLive','oracleEditBody',   // #1499: odds -> band, and the stored band verified against its odds
    'oracleOdds','oracleOddsBody',   // G2: an oracle's odds read from the variables at ask time
    'rangeTableParts',      // G3: a pasted printed range table read into a one-rule grammar
    'diceSumWays',          // #1774: how many landings of n dice give each sum (2d6, 3d6 range tables)
    'dueDateToday','parseDueDate','formatDueDate','formatDateConcrete','parseRepeat','nextOccurrence','describeRepeat','ordinalSuffix','buildSharePointText','urlAppendConfirm','collectDueDates','collectActions','priorityRank','oracleSwingBody',
    'collectJournalDates','collectLoreDates','collectTimelineItems',   // #647 timeline sources
    'collectChronicleDates',   // #652 chronicle (in-world game log) timeline source
    'normalizeCalendar','calYearLength','epochToCal','calToEpoch','calEraYear','calYearFromEra','calWeekdayName','calMonthName','calComponents','dueWindowDays',
    'addRowTarget',  // #1438: which list `/addrow` acts on from the caret
    'viewDoorHost', 'doorWritesShow', 'rowNoun',   // #1240 phase 4: which node's doors the VIEW hosts
    'resolveCalendarId','normalizeCalendarBindings',   // #653 calendar coexistence (two-log slice)
    'evictPrevVersions',   // per-doc previous-version store eviction (bounded restore history)
    'updatePeers', 'peerHoldsDoc',   // #847: multi-tab presence bookkeeping (pure)
    'groupBrowserDrafts',
    'documentRevisionQueue', 'inventoryLegacyRecovery', 'planRecoveryImports', 'isForeignAutosave', // two tabs, one browser autosave slot: is the slot another tab's doc?
    'calWeekLen','calWeekHeads','calMonthTitle','calDayLabel','calDayShort',   // #527 PR-A: the render-label layer
    'parseCalMonths','parseCalWeek','parseCalEras','calendarToText','auditCalendarSwitch','buildCalendarFromFields','dateFormsHint',   // #527 PR-C: the dialog grammars + the switch audit
    'calendarMonthGrid','addMonths','agendaGantt','agendaMonthCells','agendaWeekCells','addWeeks','agendaDayStats','urgencyMark','agendaState','agendaLabel',
    'todayISO','journalFileName','isoParts','findOrCreateChild','findOrCreateDatedEntry',
    'parseDateSlash','continuesDismissedRun','parseSlashQuery','looksLikeCellFormula','setCheckProp','setAliasProp','setDateProp',
    'propDeclParts','setProp','parsePropSlash','parsePropArg','propWriteRoute','parsePropLines','fieldNudgeKey','isLongDecimal','parseBaseSlash','dateDeclParts',   // LEAN FLOOR: inline-stub prop/date + /base:RxC (parsePropArg: #1119, the case-preserving payload half)
    'splitForSibling', 'inFence', 'mergeUpText', 'mergeBodyText', 'aggHasSkippedValues', 'setDateProp',
    'editableText', 'editableTextBlocks',   // #1612: an editor's text, minus the browser's placeholder <br>
    'auditAgg', 'auditNonNumericRows', 'auditTerms', 'auditTitle', 'isAuditableAgg',   // #1284/#1321: explain-this-number audit + its cheap shape gate
    'dateSeries',   // #1297: the pure date-series generator (start, step, end → epochs, capped)
    'addTagToText',   // #1285: append a tag to a point's text, deduped + sanitized (bulk-tag-by-search)
    'docToReadonlyHtml', 'readonlyExportCsp', 'nodeToReadonlyHtml', 'readonlyPoints', 'readonlyStatic', 'readonlyFootnotes', 'baseReadonlyHtml', 'todoLineHtml', 'checkVerdictHtml', 'readonlyDocTitle',   // #1282: read-only shareable page
    'flatRowStep',
    'splitTopLevel', 'olNum',   // #452 boundary coverage
    'duplicateTitleIds',        // #468 is:duplicate-title
    'resolveTypedLinks',        // PR-δ: hand-typed [[Name]] → [[#id]] on unambiguous match
    'clipboardWriteVia','clipboardFailMessage',   // #1585: the one clipboard write decision, and what a refusal says
    'serializeNodesToText', 'clipboardTextKey', 'isHeldClipboardText',   // #1617: is a pasted text the points the copy held
    'heldPastePlan', 'takesTypedText',   // #1617: where a paste of the held points lands, and which fields keep the clipboard keys
    'popupPlace',   // where a dropped popup goes: under, over, or cut to the roomier side
    'whenIdle',   // #1888: the autosave waits for idle time (the window is passed in)
  ];
  // #1584: DOM-WIRED, and named as such. Loaded exactly like `need` so tests can reach them, but each
  // touches document / window / storage / a timer, directly or through what it calls, so it is NOT a
  // pure core: under the stub above its DOM calls succeed silently. A test of one of these must
  // install its own fake for the part it asserts (the #1585 clipboard tests do). The pure-core census
  // in tests/test.mjs holds both lists honest: a `need` name that reaches the DOM fails it, and so
  // does a name here that no longer does (it belongs back in `need`).
  const wired = [
    'recoveryHeads',                              // checks location.protocol for file copies
    'lastAutosaveSavedAt',                        // reads the autosave out of localStorage
    'stashPayloadAsPrev', 'withPrevStoreLock',    // #846: the prev-store write, under navigator.locks
    'writeClipboard', 'fallbackCopy', 'copyTextToClipboard',   // #1585: the clipboard doors around clipboardWriteVia
    'renderContentHTML',                          // the per-row render boundary; its tests set `root` and swap console.error
    // the promotion passes say a refused date through promoteBraceBody's flashHint (promoteBraceBodyIn,
    // the decision itself, is pure and in `need`)
    'promoteBraceBody', 'promoteInlineShorthand', 'promoteCellShorthand', 'promoteLoadedShorthand',
  ];
  // Two-pass lookup. `function foo(){}` declarations land on the context global, so
  // pass 1 reads them directly. Top-level `const`/`let` arrows (escHtml, escAttr, …) are
  // lexical bindings that DON'T attach to the global — but they ARE in scope for code
  // evaluated in the same context, so pass 2 evaluates the bare name inside the vm.
  const cores = {};
  const missing = [];
  for (const name of [...need, ...wired]) {
    let v = context[name];
    if (typeof v !== 'function') {
      // Pass 2: reach a lexical const/let binding. Guard the eval with typeof so an
      // undeclared name is a clean null, not a ReferenceError.
      try {
        v = vm.runInContext(`typeof ${name} === 'function' ? ${name} : null`, context);
      } catch { v = null; }
    }
    if (typeof v === 'function') cores[name] = v;
    else missing.push(name);
  }
  if (missing.length) {
    const hint = initError
      ? `\nNOTE: top-level init threw ("${initError.message}") — that can drop declarations below the throw.`
      : '';
    throw new Error(
      'These cores were not found as function declarations OR const/let arrows: ' +
      missing.join(', ') +
      '\n(Check the name is spelled right and actually defined in index.html.)' + hint
    );
  }

  // Let tests make Math.random deterministic. The injected prologue routes
  // Math.random through context.__pl_rng when set; null restores the real RNG.
  cores.setRandom = (fn) => { context.__pl_rng = fn; };
  cores.resetRandom = () => { context.__pl_rng = null; };
  // Feed a fixed array of values (looping) — handy for deterministic rolls.
  cores.seedSequence = (values) => {
    let i = 0;
    context.__pl_rng = () => values[i++ % values.length];
  };

  cores._context = context; // escape hatch for ad-hoc probing
  cores._pure = need.slice(); cores._wired = wired.slice();   // #1584: the two lists, for the census
  return cores;
}
