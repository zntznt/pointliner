import assert from 'node:assert/strict';

export function registerRecognitionTests({ test, loadCores, nonEmpty }) {
  const c = loadCores();
  const host = (x) => JSON.parse(JSON.stringify(x));
  const mk = (text) => { const n = c.mkNode(''); n.text = text; return n; };

  test('collectLinks — a link records outgoing + backlink, no broken', () => {
    const a = mk(''), b = mk('target B');
    a.text = `see [[#${b.id}|B]]`;
    const root = c.mkRoot(); root.children.push(a, b);
    const idx = c.collectLinks(root);
    assert.deepEqual(host(idx.outgoing[a.id]), [{ target: b.id, label: 'B', mirror: false }]);
    assert.deepEqual(host(idx.backlinks[b.id]), [a.id]);
    assert.deepEqual(host(idx.broken), []);
  });

  test('collectLinks — label is optional', () => {
    const a = mk(''), b = mk('B');
    a.text = `[[#${b.id}]]`;
    const root = c.mkRoot(); root.children.push(a, b);
    assert.equal(c.collectLinks(root).outgoing[a.id][0].label, '');
  });

  test('collectLinks — mirror flag distinguishes [[#id|]] (mirror) from [[#id]] (plain) (C4)', () => {
    const a = mk(''), b = mk(''), t = mk('T');
    a.text = `[[#${t.id}|]]`;   // empty-pipe → mirror (transclusion form)
    b.text = `[[#${t.id}]]`;    // no pipe    → plain link
    const root = c.mkRoot(); root.children.push(a, b, t);
    const idx = c.collectLinks(root);
    const ra = idx.outgoing[a.id][0], rb = idx.outgoing[b.id][0];
    assert.equal(ra.mirror, true);
    assert.equal(rb.mirror, false);
    // both collapse label to '' — mirror is the ONLY field that tells them apart
    assert.equal(ra.label, ''); assert.equal(rb.label, '');
    assert.notDeepEqual(host(ra), host(rb));
    // a captioned link [[#id|text]] is a fixed caption, never a mirror
    const cnode = mk(''); cnode.text = `[[#${t.id}|see]]`;
    root.children.push(cnode);
    assert.equal(c.collectLinks(root).outgoing[cnode.id][0].mirror, false);
  });

  test('collectLinks — a missing target is flagged broken', () => {
    const a = mk('A'); a.text = `[[#deadbeef|gone]]`;
    const root = c.mkRoot(); root.children.push(a);
    const idx = c.collectLinks(root);
    assert.deepEqual(host(idx.backlinks['deadbeef']), [a.id]);
    assert.deepEqual(host(idx.broken), ['deadbeef']);
  });

  // ── broken-links report (backlog #4): same-doc + cross-doc enumeration ──
  test('collectBrokenLinks — same-doc: one entry per broken occurrence, with the source title', () => {
    const a = mk('Source A'); a.text = `Source A see [[#ghost|gone]] and [[#alive|ok]]`;
    const b = mk('alive');
    const alive = b.id;
    a.text = `Source A see [[#ghost|gone]] and [[#${alive}|ok]]`;
    const root = c.mkRoot(); root.children.push(a, b);
    const links = c.collectLinks(root);
    const titleOf = (id) => (id === a.id ? 'Source A' : id === alive ? 'alive' : '');
    const rep = c.collectBrokenLinks(links, titleOf, null, root.docId);
    assert.equal(rep.length, 1, 'only the ghost link is broken');
    assert.equal(rep[0].scope, 'same');
    assert.equal(rep[0].target, 'ghost');
    assert.equal(rep[0].srcTitle, 'Source A');
    assert.equal(rep[0].label, 'gone');
  });

  test('collectBrokenLinks — cross-doc: a link to a missing dst node/doc is flagged, present is not', () => {
    // no same-doc links; drive purely off a synthetic workspaceIndex
    const links = { outgoing: {}, broken: [] };
    const wsIndex = {
      titles: new Map([['docB', new Map([['present', 'Present Node']])]]),   // docB has 'present', not 'missing'; docC absent
      nameByDocId: new Map([['docB', 'notes-b.opml']]),
      outgoing: [
        { srcDocId: 'docA', srcNodeId: 's1', dstDocId: 'docB', dstNodeId: 'missing', label: 'dangling' },  // node gone → broken
        { srcDocId: 'docA', srcNodeId: 's2', dstDocId: 'docB', dstNodeId: 'present', label: 'fine' },       // present → NOT broken
        { srcDocId: 'docA', srcNodeId: 's3', dstDocId: 'docC', dstNodeId: 'x',       label: 'nodoc' },      // whole doc gone → broken
        { srcDocId: 'other', srcNodeId: 'z', dstDocId: 'docB', dstNodeId: 'missing', label: 'notme' },      // not our doc → skipped
      ],
    };
    const titleOf = (id) => ({ s1: 'One', s2: 'Two', s3: 'Three' }[id] || '');
    const rep = c.collectBrokenLinks(links, titleOf, wsIndex, 'docA');
    const targets = host(rep.map(r => r.target)).sort();   // host: cores run in a vm realm, so deepEqual on the raw array trips on the cross-realm prototype
    assert.deepEqual(targets, ['missing', 'x'], 'the two broken cross-doc targets, not the present one nor the other doc');
    const missing = rep.find(r => r.target === 'missing');
    assert.equal(missing.scope, 'cross');
    assert.equal(missing.dstDocName, 'notes-b.opml');
    assert.equal(rep.find(r => r.target === 'x').dstDocName, null, 'a missing doc has no name');
  });

  test('collectBrokenLinks — no links, no workspace: empty report, no throw', () => {
    assert.equal(c.collectBrokenLinks({ outgoing: {}, broken: [] }, () => '', null, 'd').length, 0);
    assert.equal(c.collectBrokenLinks(null, () => '', null, 'd').length, 0);
  });

  test('collectLinks — duplicate links: outgoing keeps both, backlink dedupes the source', () => {
    const a = mk(''), b = mk('B');
    a.text = `[[#${b.id}|one]] and again [[#${b.id}|two]]`;
    const root = c.mkRoot(); root.children.push(a, b);
    const idx = c.collectLinks(root);
    assert.equal(idx.outgoing[a.id].length, 2);
    assert.deepEqual(host(idx.backlinks[b.id]), [a.id]);
  });

  test('collectLinks — multiple sources to one target', () => {
    const a = mk(''), d = mk(''), b = mk('B');
    a.text = `[[#${b.id}]]`; d.text = `[[#${b.id}]]`;
    const root = c.mkRoot(); root.children.push(a, d, b);
    assert.deepEqual(host(c.collectLinks(root).backlinks[b.id]).sort(), [a.id, d.id].sort());
  });

  test('collectLinks — nested children; ignores artifact tokens and #hashtags', () => {
    const a = mk(''), b = mk('B');
    const parent = c.mkNode(''); parent.children.push(a);
    a.text = `nested [[#${b.id}]]`;
    parent.text = 'no link here, just #hashtag and [[dice:abc]]';
    const root = c.mkRoot(); root.children.push(parent, b);
    const idx = c.collectLinks(root);
    assert.deepEqual(host(idx.backlinks[b.id]), [a.id]);
    assert.equal(idx.outgoing[parent.id], undefined);
  });

  test('collectLinks — empty doc yields an empty index', () => {
    const idx = c.collectLinks(c.mkRoot());
    assert.deepEqual(host(idx.outgoing), {});
    assert.deepEqual(host(idx.backlinks), {});
    assert.deepEqual(host(idx.broken), []);
  });

  // ── #516 relationship graph pure cores ──────────────────────────────────────
  const titleOf = (id) => ({ a: 'Alpha', b: 'Beta', c: 'Gamma', d: 'Delta' }[id] || id);

  test('#1140 graphNodeLabel — a pill on the canvas reads as its VALUE, not its token', () => {
    // The link rule requires a `#`, so a colon-form artifact token matched nothing and reached the
    // graph and Cards as raw source. MEASURED before: a point reading `Session cost 2d6 = 7` was
    // labelled `Session cost [[dice:r0xp9ugu]]`. The resolver is injected for the same reason
    // resolveLink is - flattenArtifacts needs a varMap, and this stays a pure string function.
    const flat = (text) => text
      .replace(/\[\[dice:([a-z0-9]+)\]\]/gi, '2d6 = 7')
      .replace(/\[\[est:([a-z0-9]+)\]\]/gi, '600 to 900 = 742');
    assert.equal(c.graphNodeLabel('Session cost [[dice:r0]]', undefined, flat), 'Session cost 2d6 = 7');
    assert.equal(c.graphNodeLabel('Budget [[est:u6]]', undefined, flat), 'Budget 600 to 900 = 742');
    // with no resolver the old behaviour stands, so every non-canvas caller is untouched
    assert.equal(c.graphNodeLabel('Session cost [[dice:r0]]'), 'Session cost [[dice:r0]]');
  });

  test('#1140 the three inline forms the label chain never had, plus footnotes and tags', () => {
    // MEASURED against what the point READS as (displayText), which is the only bar that matters:
    // the outline showed `A highlighted claim and text (http://x)` while the canvas showed
    // `A ==highlighted== claim and [text](http://x)`.
    assert.equal(c.graphNodeLabel('A ==highlighted== claim'), 'A highlighted claim');
    assert.equal(c.graphNodeLabel('see [text](http://x) here'), 'see text here', 'a link keeps its words, drops the URL');
    assert.equal(c.graphNodeLabel('![alt text](img.png)'), 'alt text', 'an image becomes its alt');
    // #943 strips hashtags at every other caption sink; the graph and Cards were the two that never
    // got it. A footnote marker is an annotation on a word, not part of the name (the UXP-237 rule).
    assert.equal(c.graphNodeLabel('Atomic notes #zettelkasten/principle'), 'Atomic notes');
    assert.equal(c.graphNodeLabel('Hagger 2016[^k] refutes it'), 'Hagger 2016 refutes it');

    // THE COMPLEMENTARY-CHAIN TRAP, pinned so nobody "simplifies" this into stripInlineMd.
    // MEASURED: stripInlineMd leaves `___Ancient One___` as `_Ancient One_` because it has no
    // single-underscore rule, and adding one there would eat `snake_case` in backlink rows and the
    // plain-text export. The two chains overlap; neither contains the other.
    assert.equal(c.graphNodeLabel('___Ancient One___'), 'Ancient One');
    assert.equal(c.graphNodeLabel('***Dragon Lord***'), 'Dragon Lord');
  });

  test('graphNodeLabel — a caption-less link resolves to the target, it is not deleted (#1110)', () => {
    // REVERSAL, recorded deliberately. This test used to be named "link tokens collapsed not
    // expanded" and asserted the deletion as intent, on the argument that expanding a mirror is
    // noise ("The Prior" would read "The Prior Torn Letter"). Two personas independently put the
    // consequence in their top three findings, because a point whose text is mostly links is
    // precisely a point the graph exists to show. MEASURED on the pre-fix build:
    //   `[[#maren|]] and [[#josse|]]: not speaking since March` -> `and : not speaking since Ma…`
    //   `The honest read: [[#hag|]] does not refute [[#baum|]]` -> `The honest read: does not r…`
    // The outline shows the resolved text, so the graph disagreed with the document about what a
    // point is called. Truncation, not deletion, is what keeps a label short.
    const R = (id, docId) => (docId === 'doc7' ? { n3: 'Voss of Ashguild' }[id] : { bye80c35: 'The Torn Letter', x9: 'Rusty', y2: 'Mara', maren: 'Maren Oskarsdottir', josse: 'Josse the fence' }[id]) || '';
    assert.equal(c.graphNodeLabel('The Prior [[#bye80c35|]]', R), 'The Prior The Torn Letter');
    assert.equal(c.graphNodeLabel('The Fence [[#x9|]] [[#y2|]]', R), 'The Fence Rusty Mara');
    // the novelist's point, verbatim
    assert.equal(c.graphNodeLabel('[[#maren|]] and [[#josse|]]: not speaking since March', R),
      'Maren Oskarsdottir and Josse the fence: not speaking since March');
    // the plain form (no pipe at all) resolves identically — one rule, not two
    assert.equal(c.graphNodeLabel('[[#maren]] and [[#josse]]', R), 'Maren Oskarsdottir and Josse the fence');
    // a caption still WINS over the resolver: an author who wrote a caption chose those words
    assert.equal(c.graphNodeLabel('see [[#bye80c35|the letter]]', R), 'see the letter');
    // cross-doc resolves through the docId arm
    assert.equal(c.graphNodeLabel('Voss [[doc7#n3|]]', R), 'Voss Voss of Ashguild');
    // UNRESOLVABLE still yields nothing, not a bare hex id: a broken target already gets its own
    // red node in the view, so an id on the label would be noise on top of a signal that exists.
    assert.equal(c.graphNodeLabel('The Prior [[#gone99|]]', R), 'The Prior');
    assert.equal(c.graphNodeLabel('The Prior [[#bye80c35|]]'), 'The Prior', 'no resolver → the old behaviour');

    // block prefixes and emphasis strip
    assert.equal(c.graphNodeLabel('## Ashguild'), 'Ashguild');
    assert.equal(c.graphNodeLabel('- [ ] find **the fence**'), 'find the fence');
    assert.equal(c.graphNodeLabel('> a quoted lead'), 'a quoted lead');
    // #635: combined ***bold-italic*** / ___both___ strips CLEANLY (no stray marker left)
    assert.equal(c.graphNodeLabel('***Dragon Lord***'), 'Dragon Lord');
    assert.equal(c.graphNodeLabel('___Ancient One___'), 'Ancient One');
    assert.equal(c.graphNodeLabel('The *sly* ++Fence++ and `Rusty`'), 'The sly Fence and Rusty');
    assert.equal(c.graphNodeLabel(''), '');
  });

  test('graphNodeLabel — one level of resolution, so an A<->B link cycle cannot hang (#1110)', () => {
    // The recursion guard is STRUCTURAL, not a depth counter: the resolver resolves by calling
    // graphNodeLabel WITHOUT a resolver, so a link inside a resolved title cannot re-enter. This
    // pins that the callers' shape terminates — two points that link to each other are ordinary
    // (a character pair, a claim and its rebuttal) and must not lock the view up.
    const text = { a: 'The Prior [[#b|]]', b: 'The Fence [[#a|]]' };
    const inner = (id) => c.graphNodeLabel(text[id] || '');          // no resolver → one level
    assert.equal(c.graphNodeLabel(text.a, inner), 'The Prior The Fence');
    assert.equal(c.graphNodeLabel(text.b, inner), 'The Fence The Prior');
    // a point that is NOTHING but links stops being '(untitled)' — the researcher's terminal case
    assert.equal(c.graphNodeLabel('[[#a|]] [[#b|]]', inner), 'The Prior The Fence');
  });

  test('graphModel — builds undirected nodes+edges from the link index; only linked points appear', () => {
    const links = { outgoing: { a: [{ target: 'b' }], b: [{ target: 'c' }] }, backlinks: {}, broken: [] };
    const g = c.graphModel(links, titleOf);
    assert.deepEqual(host(g.nodes.map(n => n.id).sort()), ['a', 'b', 'c']);   // 'd' is isolated → excluded
    assert.equal(g.edges.length, 2);
    // undirected + deduped: a-b once, b-c once
    const edgeKeys = host(g.edges).map(e => [e.a, e.b].sort().join('-')).sort();
    assert.deepEqual(edgeKeys, ['a-b', 'b-c']);
    // degree: b is the hub (2 connections)
    assert.equal(g.nodes.find(n => n.id === 'b').deg, 2);
    assert.equal(g.nodes.find(n => n.id === 'a').deg, 1);
    // titles resolved
    assert.equal(g.nodes.find(n => n.id === 'a').title, 'Alpha');
  });

  test('graphModel — reciprocal + repeated links collapse to one undirected edge', () => {
    const links = { outgoing: { a: [{ target: 'b' }, { target: 'b' }], b: [{ target: 'a' }] }, backlinks: {}, broken: [] };
    const g = c.graphModel(links, titleOf);
    assert.equal(g.edges.length, 1);              // a→b twice + b→a = ONE edge
    assert.equal(g.nodes.length, 2);
  });

  test('graphModel — self-loops are dropped', () => {
    const links = { outgoing: { a: [{ target: 'a' }, { target: 'b' }] }, backlinks: {}, broken: [] };
    const g = c.graphModel(links, titleOf);
    assert.equal(g.edges.length, 1);              // a→a dropped, a→b kept
    assert.deepEqual(host(g.edges[0]), { a: 'a', b: 'b' });
  });

  test('graphModel — a broken target is a flagged node, not silently dropped', () => {
    const links = { outgoing: { a: [{ target: 'gone' }] }, backlinks: {}, broken: ['gone'] };
    const g = c.graphModel(links, titleOf);
    const brokenNode = g.nodes.find(n => n.id === 'gone');
    assert.ok(brokenNode, 'broken target must appear as a node');
    assert.equal(brokenNode.broken, true);
    assert.equal(brokenNode.title, '(untitled)');   // no title lookup for a missing node
  });

  test('graphModel — empty index yields an empty graph', () => {
    const g = c.graphModel({ outgoing: {}, backlinks: {}, broken: [] }, titleOf);
    assert.deepEqual(host(g.nodes), []);
    assert.deepEqual(host(g.edges), []);
  });

  test('graphLayout — deterministic: same model lays out to the exact same coordinates', () => {
    const links = { outgoing: { a: [{ target: 'b' }], b: [{ target: 'c' }], c: [{ target: 'a' }] }, backlinks: {}, broken: [] };
    const g = c.graphModel(links, titleOf);
    const l1 = c.graphLayout(g, { width: 400, height: 300, iterations: 120 });
    const l2 = c.graphLayout(g, { width: 400, height: 300, iterations: 120 });
    for (const id of ['a', 'b', 'c']) {
      assert.equal(l1.get(id).x, l2.get(id).x, `x for ${id} must be deterministic`);
      assert.equal(l1.get(id).y, l2.get(id).y, `y for ${id} must be deterministic`);
    }
  });

  test('graphLayout — every node lands inside the [margin, dim-margin] box', () => {
    const links = { outgoing: { a: [{ target: 'b' }], b: [{ target: 'c' }], c: [{ target: 'd' }], d: [{ target: 'a' }] }, backlinks: {}, broken: [] };
    const g = c.graphModel(links, titleOf);
    const W = 500, H = 400, M = 24;
    const pos = c.graphLayout(g, { width: W, height: H, margin: M, iterations: 150 });
    for (const p of pos.values()) {
      assert.ok(p.x >= M - 0.5 && p.x <= W - M + 0.5, `x ${p.x} within margins`);
      assert.ok(p.y >= M - 0.5 && p.y <= H - M + 0.5, `y ${p.y} within margins`);
      assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y), 'coordinates finite');
    }
  });

  test('#1139 clampPositions preserves SHAPE - one scale for both axes, then centre', () => {
    // It divided spanX and spanY separately, so the two axes were stretched by different factors
    // while the comment above it claimed "preserving the layout's shape (a uniform-per-axis fit)".
    // MEASURED on the old code: three points 200 wide and 40 tall (5:1, near-horizontal) came out
    // as 720 x 520 - a 1.38:1 corner-to-corner diagonal. The shape was not preserved, it was fitted.
    const wide = new Map([['a', { x: 100, y: 100 }], ['b', { x: 200, y: 120 }], ['c', { x: 300, y: 140 }]]);
    const out = c.clampPositions(wide, 800, 600, 40);
    const pts = [...out.values()];
    const spanX = Math.max(...pts.map(p => p.x)) - Math.min(...pts.map(p => p.x));
    const spanY = Math.max(...pts.map(p => p.y)) - Math.min(...pts.map(p => p.y));
    assert.ok(Math.abs(spanX / spanY - 5) < 0.01, `the 5:1 input must stay 5:1, got ${(spanX / spanY).toFixed(2)}:1`);
    // and it is CENTRED in the leftover space, not pushed against a margin
    const midY = (Math.max(...pts.map(p => p.y)) + Math.min(...pts.map(p => p.y))) / 2;
    assert.ok(Math.abs(midY - 300) < 0.5, `the short axis centres (got ${midY.toFixed(1)}, canvas mid 300)`);
  });

  test('#1139 a node is no longer GUARANTEED on all four edges of the canvas', () => {
    // The old fit mapped min->margin and max->(dim - margin) on BOTH axes, so with few nodes the
    // extremes were always pinned to the corners. That is the researcher's 7-point graph "in one
    // corner with two nodes stranded": one outlier pair defined the box and the main component was
    // squeezed into what was left. Measured: 4 of 7 nodes on an edge before, 2 of 7 after.
    const model = {
      nodes: ['a', 'b', 'c', 'd', 'e', 'y', 'z'].map(id => ({ id, deg: 2, broken: false })),
      edges: [['a', 'b'], ['b', 'c'], ['c', 'd'], ['d', 'e'], ['a', 'c'], ['y', 'z']].map(([a, b]) => ({ a, b })),
    };
    const W = 800, H = 600, M = 40;
    const pos = c.graphLayout(model, { width: W, height: H, margin: M, iterations: 320 });
    const pts = nonEmpty([...pos.values()], 'the laid-out nodes');
    const eps = 0.5;
    const onEdge = pts.filter(p => Math.abs(p.x - M) < eps || Math.abs(p.x - (W - M)) < eps
                                || Math.abs(p.y - M) < eps || Math.abs(p.y - (H - M)) < eps).length;
    assert.ok(onEdge <= 2, `at most one axis may touch its bounds (got ${onEdge} of ${pts.length} on an edge)`);
    // the giveaway of the old transform: BOTH axes filling their box exactly. Read off the connected
    // part alone: a second group now takes its own share of the canvas, so the pair fills more of it.
    const main = { nodes: model.nodes.slice(0, 5), edges: model.edges.slice(0, 5) };
    const wideW = 1600, wideH = 300;   // no layout is naturally this wide, so only a stretch could fill both axes
    const one = [...c.graphLayout(main, { width: wideW, height: wideH, margin: M, iterations: 320 }).values()];
    const fill = k => (Math.max(...one.map(p => p[k])) - Math.min(...one.map(p => p[k]))) / ((k === 'x' ? wideW : wideH) - 2 * M);
    assert.ok(Math.min(fill('x'), fill('y')) < 0.95,
      `one axis fits the box and the other keeps the shape (filled ${(fill('x') * 100).toFixed(0)}% by ${(fill('y') * 100).toFixed(0)}%)`);
  });

  test('graphLayout — a single node centers; empty model yields an empty map', () => {
    const one = c.graphModel({ outgoing: { a: [{ target: 'a' }] }, backlinks: {}, broken: [] }, titleOf);
    // a→a self-loop drops the edge but 'a' still has no partner → no nodes participate
    assert.equal(one.nodes.length, 0);
    const empty = c.graphLayout({ nodes: [], edges: [] }, { width: 400, height: 300 });
    assert.equal(empty.size, 0);
    // a genuine single connected node (a↔b, then lay out just 'a' via a hand-built model)
    const solo = c.graphLayout({ nodes: [{ id: 'a', title: 'Alpha', deg: 1 }], edges: [] }, { width: 400, height: 300, margin: 24 });
    assert.equal(solo.size, 1);
    assert.ok(Number.isFinite(solo.get('a').x) && Number.isFinite(solo.get('a').y));
  });

  test('graphLayout — connected nodes settle closer than the layout diameter (spring works)', () => {
    // two linked nodes should not sit at opposite corners after settling
    const links = { outgoing: { a: [{ target: 'b' }] }, backlinks: {}, broken: [] };
    const g = c.graphModel(links, titleOf);
    const pos = c.graphLayout(g, { width: 600, height: 600, iterations: 300 });
    const pa = pos.get('a'), pb = pos.get('b');
    const dist = Math.hypot(pa.x - pb.x, pa.y - pb.y);
    // after clamping a 2-node graph spans the box on one axis; assert they are not maximally far
    assert.ok(dist <= Math.hypot(600, 600) * 0.95, 'linked nodes are pulled together, not flung to opposite corners');
  });

  // ── graph unlinked (textual-match) edges: matchableNodeNames / graphUnlinkedEdges / mergeUnlinkedEdges ──
  test('matchableNodeNames — behavior-preserving extraction (title+aliases, tag-stripped, min-length)', () => {
    const n = c.mkNode('Dragon Lord #beast/major'); n.id = 'dl';
    assert.deepEqual(host(c.matchableNodeNames(n)), ['Dragon Lord']);   // tag stripped (#943 rule)
    const withAlias = c.mkNode('DLo'); withAlias.id = 'dl2'; withAlias.props = [{ key: 'aliases', val: 'Dragon Lord' }];
    assert.deepEqual(host(c.matchableNodeNames(withAlias)).sort(), ['DLo', 'Dragon Lord'].sort());
    const tooShort = c.mkNode('ab'); tooShort.id = 'sh';
    assert.deepEqual(host(c.matchableNodeNames(tooShort)), []);   // below UNLINKED_MIN_LEN
    // precomputed displayTitle arg is honored (avoids a second displayText call)
    assert.deepEqual(host(c.matchableNodeNames(n, 'Dragon Lord')), ['Dragon Lord']);
  });

  function graphRefTree() {
    const root3 = c.mkRoot();
    const a = c.mkNode('Dragon Lord'); a.id = 'a';
    const b = c.mkNode('the dragon lord awakens'); b.id = 'b';   // unlinked mention of a, case-insensitive
    const linked = c.mkNode('[[#a|]] guards the hoard'); linked.id = 'linked';   // real link to a → excluded
    const noMatch = c.mkNode('nothing relevant here'); noMatch.id = 'nm';
    const shortTitle = c.mkNode('hi'); shortTitle.id = 'sh';   // below UNLINKED_MIN_LEN
    const mentionsShort = c.mkNode('hi there, general greeting'); mentionsShort.id = 'ms';
    root3.children.push(a, b, linked, noMatch, shortTitle, mentionsShort);
    return { root3, a, b, linked, noMatch, shortTitle, mentionsShort };
  }

  test('graphUnlinkedEdges — basic prose mention produces an edge, case-insensitive', () => {
    const { root3, a, b } = graphRefTree();
    const links = c.collectLinks(root3);
    const { edges, total, capped } = c.graphUnlinkedEdges(root3, links, 100);
    const keys = host(edges).map(e => [e.a, e.b].sort().join('-'));
    assert.ok(keys.includes([a.id, b.id].sort().join('-')), 'unlinked mention must produce an edge');
    assert.equal(capped, false);
    assert.ok(total >= 1);
  });

  test('graphUnlinkedEdges — a real link (either direction) suppresses the unlinked edge', () => {
    const { root3, a, linked } = graphRefTree();
    const links = c.collectLinks(root3);
    const { edges } = c.graphUnlinkedEdges(root3, links, 100);
    const key = [a.id, linked.id].sort().join('-');
    assert.ok(!host(edges).some(e => [e.a, e.b].sort().join('-') === key), 'already-linked pair must not also get a dashed edge');
  });

  test('graphUnlinkedEdges — self-match and sub-UNLINKED_MIN_LEN titles are excluded', () => {
    const { root3, shortTitle, mentionsShort } = graphRefTree();
    const links = c.collectLinks(root3);
    const { edges } = c.graphUnlinkedEdges(root3, links, 100);
    const key = [shortTitle.id, mentionsShort.id].sort().join('-');
    assert.ok(!host(edges).some(e => [e.a, e.b].sort().join('-') === key), 'a 2-char title must never produce noise edges');
    // no node ever edges to itself
    assert.ok(!host(edges).some(e => e.a === e.b));
  });

  test('graphUnlinkedEdges — a tagged title is matched on the title only (#976 rule)', () => {
    const root3 = c.mkRoot();
    const target = c.mkNode('Torn Letter #thread/major'); target.id = 't1';
    const mention = c.mkNode('found the torn letter in the drawer'); mention.id = 'm1';
    root3.children.push(target, mention);
    const links = c.collectLinks(root3);
    const { edges } = c.graphUnlinkedEdges(root3, links, 100);
    assert.equal(edges.length, 1);
    assert.deepEqual([edges[0].a, edges[0].b].sort(), [target.id, mention.id].sort());
  });

  test('graphUnlinkedEdges — mutual mentions dedup to ONE edge', () => {
    // A node's registered "name" is its ENTIRE display text, so two nodes can only mention each
    // other in BOTH directions via a short alias distinct from their own prose (the same
    // decoupling collectUnlinkedRefs already relies on for alias matching) — otherwise each
    // node's own full-sentence "name" would need to appear verbatim inside the other's text.
    const p1 = c.mkNode("A tale of two keeps, guarded by Belltower's watch."); p1.id = 'p1';
    p1.props = [{ key: 'aliases', val: 'Ashkeep' }];
    const p2 = c.mkNode("Belltower stands watch over Ashkeep's gates."); p2.id = 'p2';
    p2.props = [{ key: 'aliases', val: 'Belltower' }];
    const root4 = c.mkRoot(); root4.children.push(p1, p2);
    const links4 = c.collectLinks(root4);
    const { edges, total } = c.graphUnlinkedEdges(root4, links4, 100);
    const key = [p1.id, p2.id].sort().join('-');
    const matching = host(edges).filter(e => [e.a, e.b].sort().join('-') === key);
    assert.equal(matching.length, 1, 'a mutual mention must dedup to exactly one edge');
    assert.equal(total, matching.length, 'total must count the deduped edge once, not twice');
  });

  test('graphUnlinkedEdges — cap is honest: total keeps counting past the returned edges', () => {
    // one hub whose title every other point mentions — N unlinked edges, capped low
    const root3 = c.mkRoot();
    const hub = c.mkNode('Central Hub'); hub.id = 'hub';
    root3.children.push(hub);
    const N = 12;
    for (let i = 0; i < N; i++) {
      const p = c.mkNode(`point ${i} mentions Central Hub`); p.id = 'p' + i;
      root3.children.push(p);
    }
    const links = c.collectLinks(root3);
    const cap = 5;
    const { edges, total, capped } = c.graphUnlinkedEdges(root3, links, cap);
    assert.equal(edges.length, cap);
    assert.equal(total, N);
    assert.equal(capped, true);
  });

  test('graphUnlinkedEdges — fewer than 2 matchable nodes yields an empty result', () => {
    const root3 = c.mkRoot();
    root3.children.push(c.mkNode('Solo Title'));
    const links = c.collectLinks(root3);
    const { edges, total, capped } = c.graphUnlinkedEdges(root3, links, 100);
    assert.deepEqual(host(edges), []);
    assert.equal(total, 0);
    assert.equal(capped, false);
  });

  test('mergeUnlinkedEdges — adds unlinked-only nodes, tags edges, leaves real deg untouched', () => {
    const links = { outgoing: { a: [{ target: 'b' }] }, backlinks: {}, broken: [] };
    const model = c.graphModel(links, titleOf);   // nodes: a, b (deg 1 each)
    const unlTitleOf = (id) => ({ c: 'Gamma', d: 'Delta' }[id] || id);
    const merged = c.mergeUnlinkedEdges(model, [{ a: 'b', b: 'c' }, { a: 'c', b: 'd' }], unlTitleOf);
    const ids = host(merged.nodes.map(n => n.id)).sort();
    assert.deepEqual(ids, ['a', 'b', 'c', 'd'], 'unlinked-only nodes (c, d) must still appear');
    const bNode = merged.nodes.find(n => n.id === 'b');
    assert.equal(bNode.deg, 1, 'real deg is untouched by unlinked edges');
    assert.equal(bNode.unlinkedDeg, 1);
    const cNode = merged.nodes.find(n => n.id === 'c');
    assert.equal(cNode.deg, 0, 'an unlinked-only node has zero real deg');
    assert.equal(cNode.unlinkedDeg, 2);
    assert.equal(cNode.title, 'Gamma');
    const unlEdges = merged.edges.filter(e => e.kind === 'unlinked');
    assert.equal(unlEdges.length, 2);
    assert.equal(merged.edges.length - unlEdges.length, model.edges.length, 'real edges are preserved unchanged');
  });

  // ── #516 timeline pure core ─────────────────────────────────────────────────
  // a monthOf callback that buckets by a fixed 30-day "month" so the test is
  // calendar-agnostic (the real callback wraps calComponents/calMonthTitle)
  const monthOf = (ep) => { const m = Math.floor(ep / 30); return { key: 'm' + m, label: 'Month ' + m, sort: m * 30 }; };

  test('timelineModel — groups items into chronological month buckets, ordered', () => {
    const items = [
      { id: 'c', epochDay: 65, done: false },  // month 2
      { id: 'a', epochDay: 5,  done: false },  // month 0
      { id: 'b', epochDay: 35, done: false },  // month 1
      { id: 'a2', epochDay: 2, done: false },  // month 0 (earlier)
    ];
    const groups = c.timelineModel(items, monthOf);
    assert.deepEqual(host(groups.map(g => g.key)), ['m0', 'm1', 'm2']);  // chronological
    // within month 0, the earlier date comes first
    assert.deepEqual(host(groups[0].items.map(i => i.id)), ['a2', 'a']);
    assert.equal(groups[0].label, 'Month 0');
  });

  test('timelineModel — undated / non-finite epochs are skipped, never grouped', () => {
    const items = [
      { id: 'ok', epochDay: 10, done: false },
      { id: 'nul', epochDay: null, done: false },
      { id: 'nan', epochDay: NaN, done: false },
      { id: 'inf', epochDay: Infinity, done: false },
    ];
    const groups = c.timelineModel(items, monthOf);
    const ids = host(groups.flatMap(g => g.items.map(i => i.id)));
    assert.deepEqual(ids, ['ok']);
  });

  test('timelineModel — within a month, done points sink under active ones at the same date', () => {
    const items = [
      { id: 'done1', epochDay: 10, done: true },
      { id: 'active', epochDay: 10, done: false },
    ];
    const groups = c.timelineModel(items, monthOf);
    assert.deepEqual(host(groups[0].items.map(i => i.id)), ['active', 'done1']);
  });

  test('timelineModel — empty input yields no groups', () => {
    assert.deepEqual(host(c.timelineModel([], monthOf)), []);
    assert.deepEqual(host(c.timelineModel(null, monthOf)), []);
  });

  // ── #519 depth-nudge pure predicates ────────────────────────────────────────
  const pnode = (props) => ({ props });

  test('nudgeSumKey — suggests the key only when a sibling shares the same numeric prop', () => {
    const a = pnode([{ key: 'cost', val: '5' }]);
    const b = pnode([{ key: 'cost', val: '3' }]);
    // a sibling shares 'cost' → the parent can sum it
    assert.equal(c.nudgeSumKey(a, [a, b], 'cost'), 'cost');
    // a lone numeric prop (no sibling with it) → nothing to total, stay silent
    assert.equal(c.nudgeSumKey(a, [a], 'cost'), null);
    // the edited point's value is not numeric → no nudge
    const t = pnode([{ key: 'cost', val: 'lots' }]);
    assert.equal(c.nudgeSumKey(t, [t, b], 'cost'), null);
  });

  test('nudgeSumKey — a child sharing the key also warrants the nudge (node can sum its children)', () => {
    const parentNode = { props: [{ key: 'hp', val: '10' }], children: [pnode([{ key: 'hp', val: '4' }])] };
    assert.equal(c.nudgeSumKey(parentNode, [parentNode], 'hp'), 'hp');
  });

  test('nudgeSumKey — reserved keys (due/start/check/repeat/aliases) never nudge', () => {
    for (const k of ['due', 'start', 'check', 'repeat', 'aliases']) {
      const a = pnode([{ key: k, val: '5' }]);
      const b = pnode([{ key: k, val: '3' }]);
      assert.equal(c.nudgeSumKey(a, [a, b], k), null, `${k} must not nudge`);
    }
  });

  test('nudgeRollTag — suggests the top tag once its roster reaches the threshold', () => {
    assert.equal(c.nudgeRollTag([{ name: 'npc', count: 5 }, { name: 'thread', count: 2 }], 3), 'npc');
    assert.equal(c.nudgeRollTag([{ name: 'npc', count: 2 }], 3), null);   // below threshold
    assert.equal(c.nudgeRollTag([], 3), null);
    assert.equal(c.nudgeRollTag(null, 3), null);
  });
}
