import assert from 'node:assert/strict';
import vm from 'node:vm';

export function registerReadonlyExportTests({ test, c, _src, fnBody }) {
  // ── #1282 read-only shareable web page (the OUT seam: a static page anyone opens in a browser) ──
  test('#1282 checkVerdictHtml: each verdict renders its own mark; nothing when there is no check', () => {
    assert.match(c.checkVerdictHtml('pass'), /ro-pass[^>]*>✓/, 'a pass is a check mark');
    assert.match(c.checkVerdictHtml('fail'), /ro-fail[^>]*>✗/, 'a fail is a cross');
    assert.match(c.checkVerdictHtml('error'), /ro-err[^>]*>⚠/, 'an unevaluable check warns');
    assert.equal(c.checkVerdictHtml(null), '', 'no check → nothing appended');
  });

  test('#1282 readonlyDocTitle: the first heading names the page, else a neutral fallback', () => {
    const r = c.mkNode(''); r.children.push(c.mkNode('intro'), c.mkNode('## The Big Day'));
    assert.equal(c.readonlyDocTitle(r), 'The Big Day', 'the first heading titles it, marker stripped');
    const r2 = c.mkNode(''); r2.children.push(c.mkNode('just a bullet'));
    assert.equal(c.readonlyDocTitle(r2), 'Shared document', 'no heading → a neutral fallback');
  });

  test('#1282 nodeToReadonlyHtml: nesting, heading render, a check verdict, and excluded points drop', () => {
    const head = c.mkNode('## Budget');
    const a = c.mkNode('Hall'); a.props.push({ key: 'cost', val: '600' });
    const b = c.mkNode('Food'); b.props.push({ key: 'cost', val: '500' });
    head.children.push(a, b);
    head.props.push({ key: 'check', val: 'sum(cost) <= 1000' });   // 1100 > 1000 → fail
    const html = c.nodeToReadonlyHtml(head, {});
    assert.match(html, /<div class="ro-pt nt-h2"[^>]*><h2[^>]*>Budget/, 'a heading point becomes an <h2> inside a point wrapper');
    assert.match(html, /ro-fail[^>]*>✗<\/span><\/h2>/, 'its failing check shows a verdict, right beside the heading');
    assert.match(html, /<div class="ro-kids">[\s\S]*Hall[\s\S]*Food/, 'children nest under it, in order');
    const ex = c.mkNode('scaffolding'); ex.noexport = true;
    assert.equal(c.nodeToReadonlyHtml(ex, {}), '', 'an Exclude-from-export point contributes nothing');
  });

  test('#1282 docToReadonlyHtml: a self-contained STATIC page — styled, titled, and NOT the live app', () => {
    const r = c.mkNode(''); r.children.push(c.mkNode('## Plan'), c.mkNode('a point'));
    const page = c.docToReadonlyHtml(r);
    assert.match(page, /^<!DOCTYPE html>/, 'a complete HTML document');
    assert.match(page, /<title>Plan<\/title>/, 'titled from the first heading');
    assert.ok(page.includes('<style>') && page.includes('ro-doc'), 'styling is inlined — self-contained, no external CSS');
    assert.ok(!/<script/i.test(page), 'the read-only page carries NO script, so it can never reopen as the app');
  });

  test('the shareable page is static: real lists, live links, footnotes with their text, and nothing to press', () => {
    const r = c.mkRoot();
    const mk = (t, type, x) => Object.assign(c.mkNode(t), type ? { type } : {}, x);
    const target = mk('Target'), gone = mk('Gone', '', { noexport: true });
    r.footnotes = [{ id: 'a', text: 'The *ledger*.' }];
    r.children.push(target, gone,
      mk(`Go to [[#${target.id}|here]], [[#${gone.id}|there]], [[#nosuch|nowhere]] or [out](https://example.org).`),
      mk('One', 'ol'), mk('Between', 'para'), mk('2. Two', 'ol'),
      mk('Cited[^a], again[^a], unwritten[^NONE] #tag'),
      mk('With', '', { props: [{ key: 'owner', val: 'Maren' }, { key: 'created', val: '2026-01-01' }] }),
      mk('- [x] Done', 'todo'), mk('| A | B |\n| --- | ---: |\n| x | 1 |', 'para'),
      mk('| Item | Cost |\n| --- | --- |\n| Roof | 1200 |\n| Hall | 300 |', 'base', { colRole: [null, 'number'], colFmt: [null, { decimals: 2, prefix: '$' }] }));
    c._context.__ro = r;
    vm.runInContext('root = __ro; buildIndex(root); resetDocCaches();', c._context);
    try {
      const html = c.docToReadonlyHtml(r), body = html.slice(html.indexOf('<body>'));
      assert.ok(body.includes(`<a href="#${target.id}">here</a>`) && body.includes(`<li class="ro-pt nt-ul" id="${target.id}">Target`), 'a link lands on its point, in the same tab');
      assert.ok(body.includes('</a>, there, nowhere or <a href="https://example.org" target="_blank"'), 'a target that is not on the page is just words: ' + body);
      assert.match(body, /<ol class="ro-list"><li[^>]*>One<\/li><\/ol><div[^>]*>Between<\/div><ol class="ro-list" start="2"><li[^>]*>Two</, 'numbers survive, past an interruption');
      assert.equal((body.match(/id="ref-1"/g) || []).length, 1, 'one anchor however often a note is cited');
      assert.match(body, /<li id="note-1" value="1">The <em>ledger<\/em>\. <a href="#ref-1"/, 'the note itself is on the page');
      assert.ok(!body.includes('NONE'), 'an unwritten marker is dropped');   // capitals: the random ids on the page are lowercase
      assert.match(body, /<span class="prop-key">owner<\/span><span class="prop-val">Maren</, 'a property is on the page');
      assert.ok(!body.includes('2026-01-01'), 'but not the app-kept timestamps');
      assert.match(body, /<td class="mt-cell mt-a-right">\$1,200\.00</, 'a base keeps its number format and alignment');
      assert.doesNotMatch(body, /<button|role="button"|contenteditable|tabindex|<input (?!disabled )/, 'nothing pretends to be a control');
    } finally { vm.runInContext('root = mkRoot(); buildIndex(root); resetDocCaches();', c._context); }
  });

  test('#1890 the shareable page carries its own CSP and no-referrer, and web images follow the document opt-in', () => {
    assert.equal(c.readonlyExportCsp(false), "default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data: blob:; base-uri 'none'; form-action 'none'");
    assert.equal(c.readonlyExportCsp(true), "default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data: blob: https:; base-uri 'none'; form-action 'none'");
    const r = c.mkNode(''); r.children.push(c.mkNode('a point'));
    const head = p => p.slice(0, p.indexOf('</head>'));
    const metas = p => head(p).match(/<meta http-equiv="Content-Security-Policy" content="[^"]*">/g) || [];
    assert.deepEqual(metas(c.docToReadonlyHtml(r)), [`<meta http-equiv="Content-Security-Policy" content="${c.readonlyExportCsp(false)}">`]);
    assert.ok(head(c.docToReadonlyHtml(r)).includes('<meta name="referrer" content="no-referrer">'));
    r.allowWebImages = true;
    assert.deepEqual(metas(c.docToReadonlyHtml(r)), [`<meta http-equiv="Content-Security-Policy" content="${c.readonlyExportCsp(true)}">`]);
    assert.ok(head(c.docToReadonlyHtml(r)).indexOf('Content-Security-Policy') < head(c.docToReadonlyHtml(r)).indexOf('<style>'), 'the policy precedes the content it governs');
  });

  test('#1282 the shareable page is wired into the File menu (its own one-way export)', () => {
    assert.ok(_src.includes('id="btn-export-share"'), 'a Shareable page item exists in the Export a copy menu');
    assert.match(_src, /getElementById\('btn-export-share'\)[\s\S]{0,90}exportReadonlyHtml\(\)/, 'the menu item runs the read-only export');
    const fn = fnBody(_src, 'exportReadonlyHtml');
    assert.ok(fn.includes('docToReadonlyHtml(root, readonlyThemeCss)') && fn.includes("'.html'"), 'it downloads the static page as .html');
  });
}
