# Modular source, standalone Pointliner

## Authoring and delivery

Edit **`src/`**, not the generated root `index.html`. A user can download just that HTML
file and open it offline. Development needs Node 22, but no installed packages to build.
The optional hosted PWA and the guide remain separate.

```sh
node tools/build.mjs                 # regenerate the committed application
node tools/build.mjs --check         # compare only, never repair
node --test tests/build.test.mjs tests/core/*.test.mjs tests/test.mjs
python3 tools/symbol-index.py --check
```

Commit inputs and output in the same change. If a merge conflicts in `index.html`, resolve
the source first, rebuild, then stage the regenerated artifact. Run the symbol generator
without `--check` if a declaration change requires an updated index. Do not run a build
during a mutation test: the runner temporarily edits the artifact to test its guards.

### Where to edit

| Path under src/ | Role |
|---|---|
| `manifest.json` | Ordered list of top-level parts. Each path is relative to src/. |
| `shell/` | HTML fragments, CSP, style/script boundaries, embedded OPML island and editor chrome. |
| `assets/` | Embedded Font Awesome subset and typeface CSS. Keep font attribution. |
| `styles/app.css` | App styles. Runtime palette changes also live in the script. |
| `legacy/` | Strict-mode preamble, then 18 domain regions of one classic script. A domain can be one file or a directory of feature files. |
| `core/` | Standalone ES modules for numbers and durations, formatting, dice, workspace decisions, imports, grammar, tables, graph models and layout, timelines, calendar arithmetic, unit conversions, filename handling and save labels. |

The assembler expands core imports, then concatenates literal bytes, including boundary whitespace. No separators,
transpilation or minification. Keep UTF-8 and LF, and keep scratch files outside `src/`.
New top-level parts need one manifest entry, one directory from the table, a lowercase kebab-case
basename (digits allowed), and a .js, .css, .html or .txt extension. Invalid, missing,
unlisted, duplicate or linked files fail the build before the previous output is replaced.
The output is staged on the same filesystem and renamed into place.

**The fragments still share a scope.** Do not add runtime imports or load the pieces
separately. Preserve execution order, especially cache registrations, UI listeners and
boot. The assembly step changes packaging, not JavaScript semantics.

### Finding and splitting feature files

Start with the [code index](code-index.md) for a named declaration. For listeners,
registrations and other top-level work, use [manifest order](../src/manifest.json).

| Area | Where to look |
|---|---|
| [Editor chrome and startup](../src/legacy/chrome-boot-builder-autosave/) | See the [File menu boundaries](#file-menu-and-conversion-boundaries) below. `toolbar.js` and `theme-and-display.js` control the toolbar and theme. Guide entries and starter documents are separate from their dialogs. `startup.js` runs last. |
| Saving and recovery | In the same directory, start at `autosave-queue.js` for scheduling, `version-store.js` for previous versions and OPFS, `local-autosave.js` for local storage, or `document-restore.js` for loading. |
| [Engines](../src/legacy/engines/) | Start at `dice-rolls.js` for session draws, `grammar-runs.js` for generation, `math-evaluation.js` for arithmetic and `brace-dispatch.js` for precedence. |
| [Math and authoring](../src/legacy/math-variables-authoring/) | Start at `math-formatting.js` for display or the matching pill, dialog or picker for editing. |
| [Rendering and bases](../src/legacy/render-bases/) | `outline.js` orchestrates rendering, `virtual-list.js` chooses the window and `outline-row.js` paints one point. For grids, follow `table-widget.js` → `cell-interaction.js` → `table-commit.js`. |
| [Search and editing](../src/legacy/search-caret/) | Search parsing, matching, query results and highlighting are separate. `content-events.js` handles edit events, `edit-session.js` manages editing and `caret-restore.js` restores the insertion point. |
| [Input and gestures](../src/legacy/input-interaction/) | Start with `keydown.js` or `paste.js`. Point selection, the point clipboard, formatting, touch controls and bullet menus have their own files. |
| [Panels and recognition](../src/legacy/panels-recognition/) | Search UI lives in `search-controls.js`. Backlinks, footnotes, variables, agenda views, graph and timeline have separate files. Shared keyboard navigation lives in `docked-panel-focus.js`. |
| [File and folder access](../src/legacy/persistence-workspace-formats/) | Start with `file-open-save.js` for standalone files, `folder-connection.js` for Connect and `workspace-file-writes.js` for folder saves. Import and export adapters live alongside them. |
| [OPML and navigation](../src/legacy/opml-commands-navigation/) | `opml-reading.js` and `opml-writing.js` handle round trips. Command lists, icons, breadcrumbs, zoom and link navigation have separate files. |
| [Tree editing and history](../src/legacy/tree-editing-history/) | Start with `point-structure.js`, `split-merge.js` or `undo-history.js` for point changes. |
| [Generators and indexes](../src/legacy/generation-indexes/) | Use `grammar-editing.js` for editing and `grammar-pills.js` for display. For links, start at `title-link-indexes.js` or `cross-document-index.js`. |
| [Markdown and tables](../src/legacy/markdown-generators-tables/) | Start at `inline-markdown.js` or `block-markdown.js`. Table evaluation is separate from the rendered grid. |
| [Point semantics](../src/legacy/point-semantics/) | See `todo-states.js` for task states and `aggregation-scope.js` for property values and rollup formatting. [Scope depth and traversal](../src/core/aggregation-scope.mjs) select descendants in preorder; callers decide whether to include the point itself. See [direct tests](../tests/core/aggregation-scope.test.mjs). |
| [Units, appearance and dates](../src/legacy/units-appearance-dates/) | Calendar arithmetic, agenda collection and layout, and recurring tasks have separate files. See [legacy text migrations](../src/legacy/units-appearance-dates/migrations.js) for older documents. |
| [Commands and dialogs](../src/legacy/command-menus-dialog-shell/) | Follow `slash-menu.js` to `slash-apply.js`. For dialog lifecycle, start at `dialog-controls.js`. |
| [Notes and properties](../src/legacy/notes-properties-dialogs/) | Start at `notes.js` or `property-editor.js`. Calendar, units and pack editors have separate files. |
| [Refile and capture](../src/legacy/refile-capture-strips/) | Start with `refile-targets.js` for destinations or `capture-strip.js` for quick entry. `stripKeyEscapes` reads the event and textarea edit flag; [strip-keys.mjs](../src/core/strip-keys.mjs) decides which chords reach global shortcuts ([direct tests](../tests/core/strip-keys.test.mjs)). `journal-strip.js` submits notes; `journal-navigation.js` opens the destination. |
| [Document model](../src/legacy/document-model/) | Start at `tree-state.js` for root and history, `document-index.js` for lookup and eviction, and `cache-lifecycle.js` for edit and reset semantics. View, selection and file bindings have separate owners. |

### Follow a document change

The [shell](../src/legacy/document-model/shell.js) captures a clean export
template before rendering. The [lifecycle](../src/legacy/document-model/cache-lifecycle.js)
then installs the registry before the first cache tenant. The tree factory
is hoisted; the initial root is created before view state is initialized.

- An edit advances the edit generation and the cache generation. Saving
  clears the dirty flag, not those generations. Scheduling stays in
  [document updates](../src/legacy/tree-editing-history/document-updates.js).
- A document swap rebuilds the index and resets caches. A reset advances
  the cache generation and clears registered swap-only entries without
  recording an edit. Day rollover also resets without an edit.
- A subtree removal evicts node, parent and measured height entries.
  Rebuilding instead clears and repopulates both maps in place. A reused ID
  must resolve to the incoming object. The root has a null parent; a missing
  ID has no parent entry. Ancestors exclude the root, while paths include it.

### Follow a variable

[Declaration state](../src/core/variable-declarations.mjs) seeds pack values
and replaces each name’s expression and optional records together. First
appearance fixes the order; a later formula clears a frozen pick. Document
lookup and per-token lookup feed it different prefixes of the document.
[Variable collection](../src/legacy/document-model/variable-collection.js)
owns traversal, stable fallback, cycle and shadow records and index caches.
The three [registrations](../src/legacy/units-appearance-dates/variable-cache-registration.js)
remain after agenda collection to preserve startup order. Render context
holds the current paint's snapshot, not the live cache.
[Reference analysis](../src/legacy/document-model/variable-references.js)
counts references and identifies shadowed declarations. Only the
[editor](../src/legacy/math-variables-authoring/variable-ripple.js) warns,
asks whether to revert and restores text.

[Resolution](../src/core/variable-resolution.mjs) receives an evaluator and
a scope factory from [the document adapter](../src/legacy/document-model/variable-resolution.js). Presence checks include missing
names so a later declaration invalidates earlier dependents. Value reads are
replayed in order to reconstruct key order and cycles. The reverse index is
shared across successive prefixes and can over-invalidate after a redefinition.
Do not prune it without checking the seeded walk, the evaluation-count bound
and the fixed `variable replay:` cases.

### Follow a calculation

[Aggregate expansion](../src/legacy/document-model/aggregate-expressions.js)
recognizes scoped queries and substitutes numeric results before evaluation.
[Diagnostics](../src/legacy/document-model/aggregate-diagnostics.js) identify
empty scopes and missing properties. Audit presentation stays in point semantics.

- [Precision](../src/core/precision.mjs) owns cancellation, spreadsheet rounding
  and comparison verdicts. They have different thresholds. The parser in
  `math-evaluation.js` still consumes operators and chooses branches;
  `math-functions.js` expands precision before the function registry uses it.
- [Expression hints](../src/core/expression-kind.mjs) distinguish a chosen number
  from a verdict. [Formatting](../src/core/format.mjs) keeps stored table cells
  separate from displayed values. The adapter in `math-formatting.js` supplies
  rounding, duration and calendar behavior. The pill owns markup and speech.
- [Reduction](../src/core/aggregation-reduction.mjs) receives ordered values or a
  resolved variable map, not a document. `depth-hints.js` keeps traversal and
  the compiled column matcher cache. It passes in the same snapped sum used by
  tables. A missing column is not a matched column with no numbers.

[Aggregation terms](../src/core/aggregation-terms.mjs) folds rollup keywords
outside quotes and classifies expression shapes without reading points or running
queries. The legacy `auditTerms` wrapper passes in `resolveScopeDepth` because
cores cannot import each other. [Direct tests](../tests/core/aggregation-terms.test.mjs)
use the same resolver.

[Skipped child values](../src/core/aggregation-skips.mjs) selects the first local
term with a nonempty invalid value for both the partial cue and Explain.
The legacy `firstSkippedChildTerm` supplies scope traversal and property conversion;
the policy never runs workspace searches. [Direct tests](../tests/core/aggregation-skips.test.mjs)
use real traversal and supply conversion results.
Once triggered, `auditNonNumericRows` selects missing rows with the property,
including blanks, without reading Explain's reason text. The math pill
(`math-variables-authoring/math-pill.js`) formats the count and names.

File boundaries preserve listener order. In `input-interaction/`, the point selection
buttons are wired in `format-toolbar.js`, and the initial `updateQuickBar()` call
is in `roll-palette.js`. Search for the call as well as the declaration.

Split a large domain at complete statements, not at a line-count threshold. Replace
`legacy/name.js` with a contiguous run of `legacy/name/feature.js` entries. Keep
the domain banner in the first file only. Each part must parse independently; do
not split a function, array, template literal or comment. Keep separator blank
lines at the start of the following part. Core imports at this depth start with
`../../core/` instead of `../core/`. No other nested paths are supported.

For a move-only change, run `node tools/build.mjs --check` **before** regenerating
anything. The existing HTML must already match. Regenerate the code index for
the new source paths and run the architecture tests below.

### Standalone core modules

A module in `src/core/` has one insertion point, not a manifest entry. Replace the
original declarations in a legacy fragment with a line like this:

```js
import { parseDuration, readNumber, formatDuration } from '../core/numbers.mjs';
```

Keep the declarations in the module and end it with this matching line:

```js
export { parseDuration, readNumber, formatDuration };
```

Use exactly this spacing, quoting, name order and final LF. The build substitutes
the declarations at the import site, preserving initialization order. No aliases,
default exports or transitive imports. This is not a general-purpose bundler.

Keep modules independent of the DOM, application state and each other. Declare only
functions and literal constants at top level and export every binding: each becomes
visible in the shared script. CI checks these constraints with ESLint's scope data
and independently compares expansion at real import locations to the shipped script.

Run `node --test tests/core/*.test.mjs` for direct imports without a browser or VM.
Keep the existing VM suite and mutation targets on the assembled HTML as well:
they test what ships, including the connections to legacy callers.

### Document primitives and engine entry points

| Operation | Source owner |
|---|---|
| Create a root or point | [Document factories](../src/core/document-factories.mjs) export `mkRoot`, `uid`, `ensureDocId` and `mkNode`. Only `uid` draws randomness. A root gets a point ID immediately but a portable document ID only when requested. [Direct tests](../tests/core/document-factories.test.mjs) cover both and the fresh record shapes. |
| Install and interpret points | [Tree state](../src/legacy/document-model/tree-state.js) initializes `root` **before** the factory insertion point, so keep the factories as hoisted declarations. [Display](../src/legacy/document-model/display.js) owns names and captions. [Point type](../src/core/point-type.mjs) chooses the first matching block type. The model supplies lazy grammar checks so a heading does not need a document status lookup. [Index operations](../src/legacy/document-model/document-index.js) own the live maps, rebuilding them in place. |
| Generate text (engine 1) | [Template expansion](../src/legacy/engines/grammar-expansion.js) picks weighted alternatives and scans templates. [Grammar runs](../src/legacy/engines/grammar-runs.js) own `runGrammar` and route `resolveBrace` through the registry. |
| Roll dice | [Parsing](../src/core/dice.mjs) turns notation into terms. [Execution](../src/core/dice-roll.mjs) rolls those terms using a supplied draw function. [The session adapter](../src/legacy/engines/dice-rolls.js) passes `srand` to the core and owns seed selection and roll IDs. |
| Evaluate expressions (engine 2) | [Math evaluation](../src/legacy/engines/math-evaluation.js) owns `evalMath`, not brace precedence or pill creation. |
| Interpret braces | [Feedback](../src/legacy/search-caret/brace-feedback.js) asks for classification. [Shorthand promotion](../src/legacy/math-variables-authoring/shorthand-promotion.js) supplies the point to mutate. Both share [dispatch and precedence](#all-commands-and-brace-precedence) with generation. |

### Persistence and import boundaries

Once the caller installs a whole document, `initializeLoadedDocument` in
`persistence-workspace-formats/document-adoption.js` clears outgoing caches,
migrates prefixes and footnotes, resets the random stream, and rebuilds the index.
Only `adoptDoc` supplies the pre-index import step. Recovery and embedded snapshots
already contain authored points; do not promote their text a second time.

| Core module | Owns | Stays in the legacy adapter |
|---|---|---|
| `workspace-navigation.mjs` | Tab order, focus after closing, folder menu state | Open tabs, DOM focus, storage |
| `recovery.mjs` | Boot copy selection, tree validation, recovery format, view migration, snapshot ownership, rekeying, eviction and foreign-slot detection | Folding active edits, reading view and file state, clocks, locks and storage I/O |
| `workspace-sync.mjs` | Decisions from timestamps, sizes, identities and serialized copies | Reading files, writing, prompting and recording versions |
| `delimited.mjs` | Detecting tables and splitting quoted rows | Converting cells to properties and building points |
| `bibtex.mjs` | Detecting entries, parsing fields and reporting skipped constructs | Formatting citations and importing footnotes |

The corresponding files in `tests/unit/` exercise the assembled app. For example,
a change to BibTeX detection needs both the standalone parser checks and the VM
test that verifies BibTeX runs before table detection in the Import dialog.

### Grammar boundary

`grammar-syntax.mjs` owns the text half of the grammar: splitting and matching braces,
finding inline code spans, and reading alternatives and rule lines, strictly for a pill
or line by line for a data pack. It is one module because the rule parser needs the
splitter and core modules cannot import each other. Rule maps have no prototype, so
`constructor` and `__proto__` are ordinary rule names. Picking, weights that read
variables and expansion stay in [grammar-expansion.js](../src/legacy/engines/grammar-expansion.js). Use
`tests/core/grammar-syntax.test.mjs` for standalone logic, and the grammar-rules and
rule-weights groups in `tests/unit/` for what ships.

### Table boundaries

| Core module | Owns |
|---|---|
| `markdown-table.mjs` | Pipe rows, escaping, alignment and serialization |
| `table-references.mjs` | Org coordinates and TBLFM target parsing |
| `table-assignments.mjs` | Formula editing, footer aggregates and labels |
| `query-base.mjs` | Sort state, writable fields, scope, movement and focus after deletion |

Formula evaluation and table promotion remain in
[table-evaluation.js](../src/legacy/markdown-generators-tables/table-evaluation.js) and
[table-creation-and-references.js](../src/legacy/markdown-generators-tables/table-creation-and-references.js), respectively.
The grid, keyboard handlers and changes to the underlying points remain in the app.
Use `tests/core/tables.test.mjs` and `tests/core/query-base.test.mjs` for standalone
logic. The assembled behavior is covered by the table and query-base groups in
`tests/unit/` and the interactive grid cases in `tests/browser/table-view.mjs`.

See [the dependency ratchet](dependency-ratchet.md) for current comparison rules, diagnostics and review.

## Dependency baseline at `35ca2fe`

The 17 existing DOMAIN banners are useful cut points, not independent modules.
The first migration splits the HTML and CSS further for a total of 28 parts.
Reassembly matched all 3,607,008 bytes of the original (SHA-256
`afb22b9387851e67a81538bff9b2ea8079410106d27e77ca45b5ad2a3e1f0c32`).
This proves packaging feasibility, not independent execution. Keep one strict classic
script until its global bindings and startup sequence have explicit replacements.

The scope-aware scan found:

| Observation | Consequence |
|---|---|
| 2,446 script bindings: 1,775 functions, 379 const, 290 let, 2 var | The 2,394-entry navigation index is not a binding inventory. For example, the declaration of vlist also binds vTop and vBot. |
| 6,706 of 12,515 application references cross a banner | Moving files alone leaves over half of references crossing the same boundaries. |
| 94 of the 136 domain pairs reference each other in both directions | Do not generate one ES module per banner. |
| 7 nontrivial strongly connected groups; the largest joins 315 bindings in 15 domains | render, markDirty, focusNode, adoptDoc, writeH and flushWorkspaceFile are mutually reachable. Extracting the whole save or render path first would drag in unrelated UI. |
| 223 cross-domain writes to 85 bindings, excluding initializers | Assign owners before converting these variables to imported bindings. |
| 242 non-declaration top-level statements, excluding directives | Preserve boot order. Also inspect initializers: cache registration and root creation are not captured by the statement count. |

### Reproduce or investigate a change

From the repository root, install the existing locked development tools if needed:

```sh
npm ci --prefix tools/ci --ignore-scripts --no-audit --no-fund
node --test tools/architecture-map.test.mjs tools/core-boundaries.test.mjs
node tools/architecture-map.mjs
node tools/architecture-map.mjs fileBinding
node tools/architecture-map.mjs --json > /tmp/pointliner-map.json
```

The JSON contains zero-based domain IDs, symbol ownership, all reference edges, a
matrix (row references column), cyclic groups, top-level statements and external
names. The symbol command shows direct dependencies, consumers and assignments.
`@top:N` groups references not attributed to a single declaration, including event
callbacks registered at top level. A reference is not necessarily a call. Nested
closures count against their enclosing declaration. ESLint scope resolution excludes
shadowed locals. Property mutation, dynamic lookup, HTML handlers, browser globals
accessed through window, and runtime event ordering are not resolved. Acyclic does
not imply pure. This measures the **legacy script**; once bundling rewrites it,
measure source modules instead of treating generated identifiers as stable APIs.

### Recognition and calendar boundaries

The December 29 audit used the assembled script at `ddfd8b0`. The scope-aware map
found 2,539 bindings and 7,091 cross-domain references among 13,016 edges.
There were 137 cross-domain writes to 76 bindings. Moving a declaration to a
core makes its dependencies testable; it does **not** remove edges from the
assembled script. The largest cycle still contains 324 bindings. Use these counts as a
snapshot, not a target.

| Task | Standalone source | What stays in the application |
|---|---|---|
| Build an undirected link graph | [graph-model.mjs](../src/core/graph-model.mjs) | Collect links, resolve point titles and choose how to display broken links. |
| Add inferred connections without changing explicit degrees | [graph-mentions.mjs](../src/core/graph-mentions.mjs) | Scan display text and match names. That scan sits between the two graph imports; each keeps its original execution position. |
| Group dated points by month | [timeline.mjs](../src/core/timeline.mjs) | Supply the month callback for each item, including mixed calendars. |
| Validate a fixed calendar and convert days, eras and labels | [calendar-arithmetic.mjs](../src/core/calendar-arithmetic.mjs) | Choose the active calendar and handle Gregorian dates in the legacy adapter. |

Run [direct tests](../tests/core/recognition.test.mjs) for these contracts. The
assembled-script checks now live in [recognition](../tests/unit/recognition.mjs)
and [calendar arithmetic](../tests/unit/calendar-arithmetic.mjs). The core
boundary allows direct `new Map()` construction, not a reference to the
constructor, prototype or static methods.

### File menu and conversion boundaries

| Change | Edit here |
|---|---|
| Unit ratios, nested `convert()`, argument splitting or error markers | [unit-conversion.mjs](../src/core/unit-conversion.mjs). The evaluator and unit table are arguments. Built-ins, declarations and table construction stay in [units.js](../src/legacy/units-appearance-dates/units.js). |
| File extensions, display names or sanitization | [file-names.mjs](../src/core/file-names.mjs). The document model still owns the actual filename. |
| Elapsed time or which warning takes priority | [save-status.mjs](../src/core/save-status.mjs) formats a supplied snapshot. [save-status.js](../src/legacy/chrome-boot-builder-autosave/save-status.js) reads live state and updates the chip in place. |
| What the File menu says Save will do | [file-menu-summary.js](../src/legacy/chrome-boot-builder-autosave/file-menu-summary.js) formats the supplied route. The architecture test allows just one outside name: `displayName`. This stays a classic-script adapter because cores cannot import one another. |
| Menu interactions | [file-menu-search.js](../src/legacy/chrome-boot-builder-autosave/file-menu-search.js) handles categories and filtering. [file-menu.js](../src/legacy/chrome-boot-builder-autosave/file-menu.js) supplies the live route, updates the summary, and owns opening, keyboard navigation and focus return. |

Direct tests live in `tests/core/unit-conversion.test.mjs` and
`tests/core/save-status.test.mjs`. The assembled app is still covered by
`tests/unit/unit-conversion.mjs`, `save-routing.mjs`, `file-names.mjs` and
`save-status.mjs` through the shared test runner.

### Graph layout

[graph-layout.mjs](../src/core/graph-layout.mjs) owns connected components,
canvas subdivision, seeded layout, fitting, separation, hit radii and label
placement. Fit before separating: fitting rescales distances. On crowded
canvases, size hit circles from actual gaps, not the desired spacing.
A zero span is real for centering; use a fallback only for division.
Keep the tap diameter in one place (`GRAPH_TAP_MIN`); layout adds the gutter
locally. The core boundary allows `Infinity` for unbounded distances.

Use [direct tests](../tests/core/graph-layout.test.mjs) for geometry and
the Chromium graph checks for rendered labels and hit circles. The unrelated
[CSS tap audit](../tests/unit/tap-floor.mjs) runs only in tests against the
assembled page.

### Editing and command boundaries

- [Bullet menu](../src/legacy/input-interaction/bullet-menu.js) commits only
  the targeted point and resolves the anchor again before collecting pills.
  [Point actions](../src/legacy/input-interaction/bullet-actions.js) supply
  commands and their undo behavior. [Menu policy](../src/core/bullet-menu.mjs)
  decides what to show and in what order. Keep keyboard focus and dismissal
  in the menu, not in the section filter.
- [Event registration](../src/legacy/search-caret/content-events.js) registers
  keyboard, pointer and context-menu listeners together. [Point routing](../src/legacy/search-caret/point-press.js)
  handles primary gestures in order: links before embedded pills, selection
  before entering edit mode. Secondary presses leave actions to contextmenu.
- [Edit session](../src/legacy/search-caret/edit-session.js) owns prose
  commit order, caret offsets and undo. [Base commit](../src/legacy/search-caret/base-edit.js)
  reads block text and records history **after** per-cell promotion and
  normalization. [Reader refresh](../src/legacy/search-caret/computed-repaint.js)
  updates mirrors of the edited point and its ancestors, then computed values.

Check [menu policy](../tests/core/bullet-menu.test.mjs), [editing regressions](../tests/browser/edit-boundaries.mjs)
and [selection and focus](../tests/browser/selection.mjs). The three entry
points now reference 22, 67 and 54 distinct bindings respectively, down
from 82, 78 and 76. The command callbacks still have 65 dependencies;
moving them out of rendering does not make them pure.

### All commands and brace precedence

- [Command pool](../src/legacy/chrome-boot-builder-autosave/command-builder.js)
  keeps rows in section order and uses the same slash parser as inline commands.
  [Ranking](../src/core/builder-ranking.mjs) selects an index without reordering.
- [Builder dialog](../src/legacy/chrome-boot-builder-autosave/builder-dialog.js)
  owns search, navigation, focus and announcements. Preview and apply both use
  `builderPaneKind` and [one form lookup](../src/legacy/chrome-boot-builder-autosave/builder-forms.js).
  A callable is a document name, even if it shares a command ID like `link`.
  Save a draft before replacing its pane, not when returning to that same form.
- [Builder commit](../src/legacy/chrome-boot-builder-autosave/builder-commit.js)
  owns trigger restoration, nested dialog setup, direct inserts, recipes and
  cancellation. Splice the model text in folded coordinates, never the rendered
  row. Pass the original state object: entering edit can rebase its offset.
  Delegate slash commands before stripping text; slashApply does its own strip.
- [Brace helpers](../src/legacy/engines/brace-kind-helpers.js) must load
  before [the registry](../src/legacy/engines/brace-kinds.js). Keep the
  39 declarations together in precedence order. [Dispatch](../src/legacy/engines/brace-dispatch.js)
  passes this table and attempt defaults to the [ordered walk](../src/core/brace-walk.mjs).
  Only an undefined answer declines a claim. A null promotion keeps literal text.

Run the [direct policy tests](../tests/core/builder-routing.test.mjs), the
ordered ID and four-walk checks in `tests/test.mjs`, and the [browser routing
cases](../tests/browser/builder-routing.mjs). The registry references 115 application bindings and four
built-ins. Only `braceMarker`, `keywordKindReason` and `templateReason` are read
directly during registry initialization. The other dependencies occur inside
callbacks. Keep the session generator lookup lazy so reseeding takes effect. Splitting callbacks into separate lists would obscure precedence.
Likewise, do not split guide entries or starter document data just for line counts.

## Test modules

Keep `tests/test.mjs` and `tests/browser.mjs` as the two runner entry points. Run them, not
the individual modules. They own the shared VM fixtures and browser lifecycle respectively.
A module registers synchronously **at the original location**: browser shard selection
uses the registration ordinal. Never register through a top-level await or a dynamic import.

For repository checks, see `tests/unit/symbol-index.mjs` (generated map),
`mutation-registry.mjs` (mutant targets and named tests) and `ci-shards.mjs`
(suite coverage, shard membership and verdicts). These run through the unit
entry point on Linux and Windows without requiring Bash.

For storage changes, start in `tests/unit/`:

- `document-id` covers portable OPML identity. `document-location` covers names, provenance and save handles; `file-versions` covers the disk state they refer to.
- `document-edits`, `folder-write-safety` and `workspace-reopen` check writes across edits and reconnects. `previous-versions` and `document-restore` check recovery.
- Import tests are split by format and feedback. For HTML, `embedded-document` covers the runnable copy and `readonly-export` the static page. `untrusted-files` exercises malformed input.

For real browser behavior, run the corresponding groups under `tests/browser/` through the browser runner:

- `file-binding` checks save destinations and delayed permissions. `document-updates` and `autosave-scheduling` check when edits reach storage.
- `connect-existing`, `folder-conflicts`, `folder-reopen` and `folder-reconnect` cover folder access, external edits and recovery. `folder-creation`, `folder-delete` and `journal-files` exercise concurrent changes across tabs.
- `document-swap`, `storage-handoff` and `storage-failures` cover document replacement, competing tabs and failed writes.

Registrars run before Chromium launches. Inject `newTestContext` to create a context during the test
and `getPageErrors` to read the current page's errors, not a stale array from registration time.

CI runs the browser suite in two round-robin halves. The required `browser-smoke`
check passes only if both succeed. To reproduce one worker with Playwright installed,
run `POINTLINER_REQUIRE_BROWSER=1 POINTLINER_BROWSER_SHARD=1/2 node --test tests/browser.mjs`
(or `2/2`). Omit the shard variable to run all cases.

- Put one related group in `tests/unit/<name>.mjs` or `tests/browser/<name>.mjs` with
  a lowercase kebab-case filename. See `unit/duration.mjs` and `browser/standalone-save.mjs`.
- Statically import its exported `register…Tests` function in the entry point. Replace
  the original group with a call like
  `browserModules.register('standalone-save', registerStandaloneSaveTests, { skip, fresh });`.
  Inject any fixtures and helpers the group uses. Never import the entry point or
  `node:test` in a module. The injected test function preserves filtering and sharding.
- Keep the signature on one line and each test at two spaces with a single-quoted
  literal title. Unit cases take a title and handler; browser cases also pass
  `{ skip: skip() }`. Preserve titles: mutation checks select guards by name.
- `tests/suite-modules.mjs` inventories each directory for both registration and source
  checks. Registration order comes from explicit calls, **not** directory order.
  The runner rejects missing, duplicate or inert registrations. The late-binding
  check scans each file separately, including fixtures inside the registrar.
- Run `node --test tests/suite-modules.test.mjs` and the full unit suite. Compare ordered
  registrations before/after moves, including each browser shard. Exercise moved
  guards in isolation and verify relevant mutants via `node tools/mutation-check.mjs
  --only <id>` in an isolated, clean checkout.

## Next steps (not part of assembly)

Continue moving cohesive groups as their shared helpers become available. The
original runners still contain most tests. Keep the existing entry paths stable.

### Give shared state a single owner

| Boundary | First intervention | Behavior to preserve |
|---|---|---|
| Dialog lifecycle (done) | `dialogSession` in [dialog-controls.js](../src/legacy/command-menus-dialog-shell/dialog-controls.js) alone holds the cancel, the focus target, the backdrop and the form inside All commands. Dialogs call it; `closeIo()` stays the way to close. A test fails on any other writer. | Cancel, nested dialogs, focus return and keyboard dismissal. |
| Selection and zoom (done) | `pointSelection` and `zoomRoot`, in `selection.js` and `view-state.js` respectively, hold the picked points with their anchor and row cursor, and the point the page is opened on. Saved work still calls the zoom `focusedId`. Tests fail on any other writer. DOM focus and the text caret are not part of either. | Range selection, zoom, undo and document replacement. |
| File binding (handles private) | `fileBinding` in `bindings.js` owns the manual and folder save targets. Read them through `handle` and `folderHandle`; change them through standalone, folder, release or leaveFolder. The handle is distinct from the name and origin of the document. | Failure and retry, deletion, Save As, reconnect and edits during writes. |
| Document location | `docLocation` in `bindings.js` owns the filename, active or pending directory, folder identity and autosave keys. Use `folderFile` for a folder rename and `rename` for a display name alone. The portable `root.docId` belongs to the outline and is not evidence that a file is safe to replace. | Same-named copies, Save As, rename, restore and reconnect. |
| Workspace link index | [workspaceLinks](../src/legacy/persistence-workspace-formats/workspace-link-index.js) alone publishes `workspaceIndex`. Every folder revision clears the active scan, cached roots and delayed refresh, not the generation counter. A scan reads a private snapshot; only the newest scan can publish, including any concurrent saves. | [Delayed-read tests](../tests/unit/workspace-index.mjs) cover switching between files with identical metadata, reconnect, overlapping scans, failures and throttled saves. |
| Disk versions | [fileVersions](../src/legacy/persistence-workspace-formats/file-versions.js) keeps the active folder timestamp and size together. Disconnect retains that snapshot for manual saves. Successful manual writes replace it with exact text per handle. Reconnect consumes the lost-access timestamp once. | External edits, disconnect during a write, same-time changes of size, retry and reconnect. |
| Document updates (edit and saved state) | `documentEdits` owns the dirty flag and edit generation behind read-only getters. Only `edit()` advances the generation and invalidates the cache; `saved()` and `missingFromFile()` change only the flag. `markDirty` records the edit before refreshing indicators and scheduling autosave and panel updates. Document replacement still resets caches without recording an edit. | Exactly one undo step, cache invalidation and no stale clean status. |

Stack related commits on one PR per milestone. Keep each ownership change
reviewable as a commit. Establish behavior tests first; replace outside
assignments, then make the state private. Do not substitute a shared mutable
application object or generic event bus. Compose storage, UI and document operations
at startup. Pure code must not import the DOM or storage; feature modules may use
only public entry points. Check import direction and cycles on migrated source,
excluding the explicit legacy adapter, rather than grandfathering new cycles.

## Compatibility gates throughout

- Keep the compiled app under the existing Node, browser, mutation, undefined-name,
  symbol-index and font checks. Preserve the separate service worker and hosted paths.
- Exercise cold offline file opening, editing, save/reload, OPML round-trip and
  shareable HTML export/reopen. The latter embeds a document in the application:
  preserve the pl-embedded-doc island, script escaping and CSP.
- Before changing script layout, audit tests/load-cores.mjs (VM globals),
  tests/test.mjs (source pins), tools/symbol-index.py (declaration scanner) and
  tools/render-benchmark.mjs (compares root HTML). Do not weaken these checks to
  make a new layout pass. Compare render timings against the preceding commit.

Stop at the first failed compatibility gate. Revert the affected extraction as
a unit; never hand-patch the generated application.
