import assert from 'node:assert/strict';
import vm from 'node:vm';

export function registerUntrustedFilesTests({ test, c, fnBody, _src, nonEmpty }) {
  // ─── untrusted-file hardening: a shared OPML's sidecar records are attacker-shaped ───────────────
  // arrAttr used to check only "is an array", so every record inside reached the pill renderers as
  // the file wrote it. Each test below is a shape that, before its fix, injected markup or threw out
  // of render() (and an autosave of that tree then threw on every boot).
  const HOSTILE = '"><img src=x onerror=alert(1)>';
  test('untrusted file: a contest pill escapes the totals it reads from _vars into its aria-label', () => {
    const html = c.renderVarPill('k', { key: 'k', kind: 'pick', name: 'a', rolled: '1', versus: { leftTotal: HOSTILE, rightTotal: 1, margin: 0 } });
    assert.doesNotMatch(html, /<img/, 'no element may be injected');
    assert.match(html, / aria-label="Contest a: &quot;&gt;&lt;img /, 'escaped once at the sink');
    // the parts that were already escaped must not be escaped twice
    const plain = c.renderVarPill('k', { key: 'k', kind: 'pick', name: 'a&b', rolled: 'x<y' });
    assert.match(plain, / aria-label="Random variable a&amp;b = x&lt;y\. Click to re-roll"/);
  });
  test('untrusted file: a deck pill escapes its card count in title and aria-label', () => {
    const html = c.renderSeqGenPill('k', { key: 'k', mode: 'shuffle', anon: true, items: { length: HOSTILE }, bag: [1], result: 'x' });
    assert.doesNotMatch(html, /<img/, 'no element may be injected');
    assert.equal(html.match(/1 of &quot;&gt;&lt;img/g)?.length, 2, 'both title and aria-label carry the escaped count');
  });
  test('untrusted file: toOpml escapes _type, so it can neither end the HTML data island nor break the XML', () => {
    const r = c.mkRoot();
    const a = c.mkNode('a'); a.type = '</script><script>alert(1)</script>';
    const b = c.mkNode('b'); b.type = 'a&b';
    r.children.push(a, b);
    const opml = c.toOpml(r);
    assert.ok(!opml.includes('</script'), 'the self-contained export embeds this raw inside a <script>');
    assert.match(opml, /_type="a&amp;b"/);
    assert.match(opml, /_type="&lt;\/script&gt;/);
  });
  test('untrusted file: arrAttr keeps only object records with a string key', () => {
    const el = v => ({ getAttribute: () => v });
    const arr = (v, name) => JSON.parse(JSON.stringify(c.arrAttr(el(v), name)));   // out of the vm realm
    assert.deepEqual(arr('[null, 1, "s", {}, {"key": 2}, {"key": "k", "expr": "2d6"}]', '_dice'), [{ key: 'k', expr: '2d6' }]);
    assert.deepEqual(arr('[{"key": "", "val": ""}]', '_props'), [{ key: '', val: '' }], 'an empty prop row is a real record');
    assert.deepEqual(arr('{"key": "k"}', '_dice'), [], 'the #448 non-array guard still holds');
    assert.match(fnBody(_src, 'fromOpml'), /const freshId = \(raw\) => \{ let id = raw && !\/\["\\\\\\x00-\\x1f\]\/\.test\(raw\) \? raw : uid\(\);/,
      'an id that cannot sit inside the raw [data-id="…"] selectors is reassigned');
  });
  // #1889: opening a large OPML spent its time on ~30 getAttribute calls per point and a whole-tree
  // querySelector('parsererror'). The attributes are now read once; the parse error is looked for where
  // engines put it. fromOpml needs a real DOMParser, so the helpers are tested here and the call sites pinned.
  test('#1889 fromOpml reads each point\'s attributes once and finds a parse error without a tree search', () => {
    const a = c.opmlAttrs({ attributes: [{ name: 'text', value: '' }, { name: '_id', value: 'n1' }, { name: '_x', value: 'v' }] });
    assert.equal(a.getAttribute('_id'), 'n1');
    assert.equal(a.getAttribute('text'), '', 'an empty attribute is still present, as getAttribute says');
    assert.equal(a.getAttribute('_note'), null, 'absent reads null, as getAttribute does');
    assert.equal(a.getAttribute('toString'), null, 'no inherited name leaks through');
    assert.deepEqual(JSON.parse(JSON.stringify(a.pairs)), [['text', ''], ['_id', 'n1'], ['_x', 'v']], 'opmlExtras gets every pair in order');
    assert.deepEqual(JSON.parse(JSON.stringify(c.arrAttr(a, '_dice', () => assert.fail('an absent sidecar is not a drop')))), []);
    // Shapes measured in Chromium (root's first child; html > body when nothing parsed) and Firefox (the root).
    const e = (localName, first = null) => ({ localName, firstElementChild: first });
    const failed = root => c.xmlParseFailed({ documentElement: root });
    assert.equal(failed(e('parsererror')), true, 'Firefox: the error is the root');
    assert.equal(failed(e('opml', e('parsererror'))), true, 'Chromium: the error is the root\'s first child');
    assert.equal(failed(e('html', e('body', e('parsererror')))), true, 'Chromium, nothing parsed: html > body > error');
    assert.equal(failed(null), true, 'no root at all');
    assert.equal(failed(e('opml', e('head', e('title')))), false, 'a valid OPML');
    assert.equal(failed(e('opml', e('body', e('outline')))), false, 'a valid OPML with no head');
    const fn = fnBody(_src, 'fromOpml');
    assert.ok(fn.includes("if (xmlParseFailed(doc)) throw new Error('Invalid OPML');"), 'File > Open still rejects a malformed file');
    assert.ok(!fn.includes("querySelector('parsererror')"), 'no whole-document search');
    assert.ok(fn.includes('function po(node, depth = 0) {\n    const el = opmlAttrs(node);'), 'every point reads through the one-pass view');
    assert.ok(fn.includes('opmlExtras(el.pairs, OPML_KNOWN_ATTRS)'), 'unknown attributes come from the same pass');
  });
  test('untrusted file: a throwing pill renderer costs one row its pills, never the whole render', () => {
    const ctx = c._context;
    const setRoot = vm.runInContext('(r) => { root = r; buildIndex(root, null); resetDocCaches(); }', ctx);
    const shapes = [
      ['[[dice:k]]', 'dice', [{ key: 'k' }]], ['[[dice:k]]', 'dice', [null]], ['[[math:k]]', 'math', [null]],
      ['[[est:k]]', 'est', [null]], ['[[query:k]]', 'query', [null]], ['[[markov:k]]', 'markov', [{ key: 'k' }]],
      ['[[seq:k]]', 'seq', [{ key: 'k' }]], ['[[var:k]]', 'vars', [null]], ['[[grammar:k]]', 'grammar', [null]],
      ['[[seq:k]]', 'seq', [null]],
    ];
    const err = console.error; console.error = () => {};
    try {
      for (const [tok, field, recs] of nonEmpty(shapes, 'hostile shapes')) {
        const r = c.mkRoot(); const n = c.mkNode(tok + ' a<b'); n[field] = recs; r.children.push(n);
        setRoot(r);
        let html;
        assert.doesNotThrow(() => { html = c.renderContentHTML(n); }, `${field} ${JSON.stringify(recs)}`);
        assert.ok(typeof html === 'string' && !html.includes('a<b'), `${field}: the row text is still escaped`);
      }
    } finally { console.error = err; setRoot(c.mkRoot()); }
    // render() reads collectSequences through parseTodo outside the row boundary
    assert.doesNotThrow(() => c.collectSequences({ children: [{ text: '[[seq:k]]', seq: [null], children: [] }] }));
    assert.equal(c.formatNumDisplay(2, { sigfigs: 0 }), '2', 'an out-of-range sigfigs from a file falls back, not RangeError');
    assert.equal(c.formatNumDisplay(2.5, { sigfigs: 3 }), '2.50');
  });
  test('untrusted file: a 5000-deep brace line is not walked quadratically', () => {
    assert.equal(c.braceDepthExceeds('{a {b {c {d}}}}'), false, 'the guide nests 4 deep');
    assert.equal(c.braceDepthExceeds('{'.repeat(32) + '}'.repeat(32)), false);
    assert.equal(c.braceDepthExceeds('{'.repeat(33)), true, 'unclosed braces count too: matchBrace scans to the end for each');
    assert.equal(c.braceDepthExceeds('{}'.repeat(5000)), false, 'many flat pills are not deep');
    const deep = '{'.repeat(5000) + '}'.repeat(5000);
    const ctx = c._context, real = ctx.matchBrace;
    let scanned = 0;
    ctx.matchBrace = (s, i) => { const j = real(s, i); scanned += (j < 0 ? s.length : j) - i; return j; };
    try {
      c.mdInline(deep);
      const r = c.mkRoot(); r.children.push(c.mkNode(deep));
      c.promoteLoadedShorthand(r, () => {});
      assert.ok(scanned < 100000, `matchBrace scanned ${scanned} chars for a 10000-char line (it was ~25M before the cap)`);
      scanned = 0;
      c.mdInline('{= junk {2d6} +}');
      assert.ok(scanned > 0, 'a shallow nested line still gets the nested pass');
    } finally { ctx.matchBrace = real; }
    assert.match(fnBody(_src, 'mdInline'), /if \(\/\\\{\[\^\{\}\]\*\\\{\/\.test\(s\) && !braceDepthExceeds\(s\)\) \{/);
    assert.match(fnBody(_src, 'promoteInlineShorthand'), /if \(text\.indexOf\('\{'\) < 0 \|\| braceDepthExceeds\(text\)\) return false;/);
  });
}
