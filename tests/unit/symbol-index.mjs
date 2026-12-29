import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

export function registerSymbolIndexTests({ test, _codeIndex, _src, between, nonEmpty }) {
  // ── #1430: the symbol index, and the two ways a generated map goes quietly wrong ────────────────
  // tools/symbol-index.py emits guidance/code-index.md: every top-level declaration grouped by the
  // section marker it sits under. CI regenerates it and fails on drift, so STALENESS is covered there.
  // What CI's byte-compare cannot see is whether the index is meaningful, which fails two ways:
  //   - it silently stops covering things (a registry the index does not know about)
  //   - a section marker is deleted or renamed, and its declarations merge into the section above
  //     with no diff anywhere that says a region of the file lost its name
  // Both are pinned here, against the two real files.
  const _loadCoresSrc = readFileSync(new URL('../load-cores.mjs', import.meta.url), 'utf8');
  const _symTool = readFileSync(new URL('../../tools/symbol-index.py', import.meta.url), 'utf8');

  test('#1430 the symbol index covers every pure core the test suite already knows about', () => {
    // Cross-registry parity. `need[]` in load-cores.mjs is the OTHER symbol registry in this repo,
    // and two registries that do not agree are worse than one: a name in `need[]` but absent from the
    // index means the extractor is missing a declaration FORM, not that the function does not exist.
    // #1584: and its `wired` list, the DOM-touching names it loads for tests under the same lookup
    const needBlock = between(_loadCoresSrc, 'const need = [', '\n  ];') + between(_loadCoresSrc, 'const wired = [', '\n  ];');
    const names = nonEmpty([...needBlock.matchAll(/'([A-Za-z_$][\w$]*)'/g)].map(m => m[1]), 'load-cores need[] + wired[]');
    const indexed = new Set([...nonEmpty([..._codeIndex.matchAll(/^- `([^`]+)`/gm)], 'index entries')]
      .map(m => m[1]));
    const missing = names.filter(n => !indexed.has(n));
    assert.deepEqual(missing, [],
      'every pure core in load-cores need[] must appear in the generated index — a gap here means the ' +
      'extractor cannot see a declaration form, so the map is silently partial');
  });

  test('#1430 a section losing its marker cannot pass unnoticed', () => {
    // A deleted or renamed marker does not fail the byte-compare in any visible way: the declarations
    // just move under the previous heading and the index still regenerates cleanly. This is the census
    // ratchet for that. Named, not counted -- a count stays green while the wrong sections pass.
    const heads = new Set(nonEmpty([..._codeIndex.matchAll(/^## (.+)$/gm)], 'index sections')
      .map(m => m[1].trim()));
    assert.ok(heads.size >= 120, `expected the file's section markers, found ${heads.size}`);
    for (const want of ['model', 'search', 'markdown', 'doc-cache registry', 'backlinks panel'])
      assert.ok(heads.has(want), `the "${want}" section lost its marker — its declarations have ` +
        'silently merged into the section above it');
    // And the index must actually be grouped: one giant section would regenerate and byte-compare
    // happily while telling a reader nothing.
    const biggest = Math.max(...[...heads].map(h =>
      (between(_codeIndex + '\n## \0', `## ${h}\n`, '\n## ').match(/^- `/gm) || []).length));
    assert.ok(biggest < 200, `one section holds ${biggest} declarations; the index has stopped grouping`);
  });

  // #1431: the COARSE tier. The issue asked for banner sections plus a parity check that "every
  // top-level declaration lives inside a bannered region". That check, as specified, cannot fail: the
  // first banner precedes the first declaration, so every declaration inherits a region by
  // construction, and a check that cannot fail is not a check (#1133).
  //
  // What CAN fail is the inverse, and it is what these pin:
  //   - a DOMAIN banner is deleted or renamed, and its sections silently merge into the domain above
  //   - a new section lands above the first banner, outside the spine entirely
  //   - the tier stops partitioning: one domain swallowing the file regenerates and byte-compares
  //     happily while telling a reader nothing, exactly as one giant section would
  // Section-to-domain MOVES are caught by CI's byte-compare of the regenerated index, which is what
  // makes placing new code a deliberate act rather than a silent inheritance -- the outcome #1431
  // actually wanted.
  test('#1431 the domain spine partitions the file, and a domain cannot lose its name', () => {
    const doms = nonEmpty([..._codeIndex.matchAll(/^# (?!Code index$)(.+)$/gm)], 'index domains')
      .map(m => m[1].trim());
    assert.equal(new Set(doms).size, doms.length,
      'a domain heading appears twice, so its sections are not contiguous — the spine has interleaved');
    assert.ok(doms.length >= 12 && doms.length <= 30,
      `${doms.length} domains: the coarse tier is meant to be scannable in one screen`);
    // Named, not counted. A count stays green while the wrong domains pass.
    for (const want of ['Document model & caches', 'Render & bases', 'Tree editing & history',
                        'Persistence, workspace & import/export'])
      assert.ok(doms.includes(want), `the "${want}" domain lost its banner — its sections have ` +
        'silently merged into the domain above it');
    // Nothing outside the spine. The extractor labels such sections "(no domain)" rather than
    // hiding them, so this reads that label instead of trusting the banners to cover everything.
    assert.ok(!doms.includes('(no domain)'),
      'a section sits above the first DOMAIN banner, so its declarations are outside the spine');
    // And the tier must actually partition: sections spread across domains, not pooled in one.
    const perDomain = doms.map(d =>
      (between(_codeIndex + '\n#  ', `# ${d}\n`, '\n# ').match(/^## /gm) || []).length);
    assert.ok(Math.min(...perDomain) >= 1, 'a domain holds no sections at all');
    assert.ok(Math.max(...perDomain) <= 40,
      `one domain holds ${Math.max(...perDomain)} sections; the coarse tier has stopped grouping`);
  });

  test('#1431 the banner spine in index.html is the source the index reads', () => {
    // The generated file could agree with itself forever while index.html carried no banners at all.
    // These read the APP, so the spine has to exist where a person opening the file would see it.
    const banners = nonEmpty([..._src.matchAll(/^\/\/ ═+ DOMAIN: (.+?) ═+$/gm)], 'DOMAIN banners in index.html')
      .map(m => m[1].trim());
    assert.ok(banners.length >= 12, `only ${banners.length} DOMAIN banners in index.html`);
    const doms = new Set(nonEmpty([..._codeIndex.matchAll(/^# (?!Code index$)(.+)$/gm)], 'index domains')
      .map(m => m[1].trim()));
    const drifted = banners.filter(b => !doms.has(b));
    assert.deepEqual(drifted, [],
      'a DOMAIN banner in index.html is absent from the generated index — regenerate it');
    // The two tiers must stay visually distinct, or the spine is unreadable and the regexes collide.
    assert.ok(!/^\/\/ ─+ DOMAIN:/m.test(_src),
      'a DOMAIN banner was written with the fine tier\'s ─ rule; the coarse tier uses ═');
  });

  test('each code index entry links to the editable file declaring that symbol', () => {
    const declarations = new Map();
    let source;
    for (const line of _codeIndex.split('\n')) {
      if (line.startsWith('#')) source = null;
      const link = /^\[`(src\/(?:core|legacy(?:\/[a-z0-9-]+)?)\/[a-z0-9-]+\.m?js)`\]\(\.\.\/\1\)$/.exec(line);
      if (link) {
        source = link[1];
        if (!declarations.has(source)) {
          const code = readFileSync(new URL('../../' + source, import.meta.url), 'utf8');
          const names = code.matchAll(/^(?:async\s+)?(?:function\*?|const|let|var|class)\s+([\w$]+)/gm);
          declarations.set(source, new Set([...names].map(m => m[1])));
        }
      }
      const entry = /^- `([^`]+)`/.exec(line);
      if (entry) assert.ok(declarations.get(source)?.has(entry[1]), entry[1] + ' not declared in ' + source);
    }
    assert.ok(declarations.size > 0);
  });

  test('#1430 the index tool reads the same app block as load-cores, and commits no line numbers', () => {
    // Two tools disagreeing about which <script> is the app is a bug neither would report, so the
    // block signature is pinned to match load-cores.mjs exactly.
    assert.ok(/use strict/.test(_symTool) && /function\\s\+mkNode/.test(_symTool),
      'the extractor must select the app block by the same signature load-cores uses');
    // The repo's navigation doctrine: names, never line numbers, because line numbers drift and names
    // do not. `--with-lines` exists for editing and must stay stdout-only.
    assert.ok(/--with-lines/.test(_symTool), 'the line-number mode exists for local jump-to-symbol');
    assert.ok(!/\(line \d+\)/.test(_codeIndex),
      'the COMMITTED index must carry no line numbers — they drift every edit (architecture-reference)');
    assert.ok(/Do not edit by hand/.test(_codeIndex), 'and it must say it is generated');
  });
}
