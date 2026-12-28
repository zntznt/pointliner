import assert from 'node:assert/strict';

export function registerEmbeddedDocumentTests({ test, c, _src }) {
  // ── C1: self-contained HTML export (the data-island writer) ─────────────────────
  // #1584: the island's READER is the browser's HTML parser (restoreEmbeddedDoc takes its
  // textContent), so the round trip is driven in tests/browser.mjs. A regex model of that reader used
  // to live in the app as "the inverse" and was what these tests read back through; nothing called it.
  // What the writer owes the parser is checked here: the island holds exactly the OPML, and nothing in
  // the OPML can end the element early (the parser stops at the first `</script`, case-insensitive).
  const SHELL = '<!DOCTYPE html>\n<html><head><style>.x{}</style></head><body>\n'
    + '<script type="application/xml" id="pl-embedded-doc"></script>\n'
    + '<div id="outline"></div>\n<script>var z = 1;</script>\n</body></html>';

  test('embedOpmlIntoHtml injects OPML into the empty data-island, leaving the rest intact', () => {
    const opml = '<opml version="2.0"><body><outline text="hi"/></body></opml>';
    const out = c.embedOpmlIntoHtml(SHELL, opml);
    assert.ok(out.includes('id="pl-embedded-doc">' + opml + '</script>'), 'OPML not injected into island');
    assert.ok(out.includes('var z = 1;'), 'app script must be preserved');
    assert.ok(out.includes('<div id="outline"></div>'), 'shell structure must be preserved');
    assert.ok(out.startsWith('<!DOCTYPE html>'), 'doctype preserved');
  });

  test('embedOpmlIntoHtml writes a real document into the island, whole, and nothing that ends it early', () => {
    const opml = c.toOpml((() => { const r = c.mkRoot(); r.children.push(c.mkNode('point #tag')); return r; })());
    const out = c.embedOpmlIntoHtml(SHELL, opml);
    assert.ok(out.includes('id="pl-embedded-doc">' + opml + '</script>'), 'the island holds exactly the OPML');
    assert.ok(opml.includes('point #tag'), 'and the OPML carries the point');
    assert.ok(!/<\/script/i.test(opml), 'no `</script` inside it, so the parser reads all of it');
  });

  test('embed re-injects over an already-filled island (idempotent re-export)', () => {
    const first = c.embedOpmlIntoHtml(SHELL, '<opml><body><outline text="a"/></body></opml>');
    const second = c.embedOpmlIntoHtml(first, '<opml><body><outline text="b"/></body></opml>');
    assert.ok(second.includes('id="pl-embedded-doc"><opml><body><outline text="b"/></body></opml></script>'),
      'the island holds the new payload');
    assert.ok(!second.includes('text="a"'), 'stale payload must be replaced, not appended');
  });

  test('C1 front-door + hydrate wiring (src pins)', () => {
    assert.ok(_src.includes('id="pl-embedded-doc"'), 'data-island element missing');
    assert.ok(_src.includes('id="btn-export-html"'), 'export menu item missing');
    assert.ok(_src.includes("getElementById('btn-export-html').addEventListener"), 'export wiring missing');
    assert.ok(_src.includes('function exportSelfContainedHtml('), 'export function missing');
    assert.ok(_src.includes('function restoreEmbeddedDoc('), 'hydrate-on-load missing');
    assert.ok(_src.includes('if (loadedFromEmbed) return;'), 'embed-wins-over-autosave guard missing');
  });
}
