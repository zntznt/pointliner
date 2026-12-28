import assert from 'node:assert/strict';

export function registerMarkdownBlocksTests({ test, _mdN, _mdOf }) {
  test('UXP-235: a bare block takes a marker only when it has children to hold', () => {
    const kid = p => { const n = _mdN('parent', 'para'); n.text = p; n.children.push(_mdN('the child')); return n; };
    // A para with children becomes a list item, because a list item is Markdown's ONLY native
    // container. Verified against markdown-it: this renders the child list INSIDE the item, where
    // before it was a top-level <ul> sibling and the outline lost a level.
    assert.match(_mdOf(kid('Intro paragraph.')), /- Intro paragraph\.\n {2}- the child/);
    // ...and the common case is untouched: childless prose stays bare, with no bullet.
    assert.match(_mdOf(_mdN('Just prose.', 'para')), /^Just prose\.\n$/);
    assert.ok(!_mdOf(_mdN('Just prose.', 'para')).includes('- '), 'childless prose gains no marker');
    // a quote follows the same rule, and `- > text` is the only way Markdown holds a subtree under a
    // quotation, so it comes BACK here on purpose where S3-PR5b removed it for the childless case
    const q = _mdN('> A quotation.', 'quote'); q.children.push(_mdN('a note'));
    assert.match(_mdOf(q), /- > A quotation\.\n {2}- a note/);
    assert.match(_mdOf(_mdN('> A quotation.', 'quote')), /^> A quotation\.\n$/, 'a childless quote is still bare');
  });

  test('UXP-235: a HEADING with children is deliberately left alone', () => {
    // Not an oversight, a decision: `## Section` followed by a list IS the idiomatic Markdown for a
    // section containing a list, the heading level already encodes the hierarchy, and `- ## Section`
    // would look broken in every renderer. Pinned so it is not re-opened as a gap.
    const h = _mdN('# The Report', 'h1'); h.children.push(_mdN('a bullet'));
    const md = _mdOf(h);
    assert.match(md, /^# The Report\n/, 'the heading keeps its own line and its #');
    assert.ok(!md.includes('- # '), 'no list marker is ever put on a heading');
    assert.match(md, /# The Report\n\n {2}- a bullet/, 'the child list follows it, separated');
  });

  test('toMarkdown — quote and code are bare blocks; a divider stays a list item', () => {
    // `- > text` was a list item wrapping a blockquote. Bare is correct at every depth for the same
    // reason para is: inside a list the `>` lands on the parent item's content column.
    assert.ok(!/- >/.test(_mdOf(_mdN('> Q', 'quote'))), 'a quote emits no list marker');
    // The divider deliberately KEEPS its marker: `- ---` is a list item, so it nests with its
    // siblings and its own children stay under it. A bare `---` would drop out of the list
    // structure. Pinned so the decision is not silently re-opened.
    assert.match(_mdOf(_mdN('---\nSection', 'divider')), /- ---/, 'a divider is still a list item');
    // #1493: a code point is NOT. It used to emit `- \`code here\`` — an inline span with every
    // newline replaced by a space, so multi-line code did not survive an export. A fence is a block,
    // so childless it stands on its own like a quote; the list-item form returns when it has children.
    const code = _mdOf(_mdN('```js\nconst x = 1;\nconsole.log(x);', 'code'));
    assert.doesNotMatch(code, /- `/, 'a childless code point emits no list marker');
    assert.match(code, /^```js$/m, 'it opens a real fence, carrying its language');
    assert.match(code, /^const x = 1;$/m, 'and its lines survive as lines');
    assert.match(code, /^console\.log\(x\);$/m);
    assert.match(code, /^```$/m, 'and it closes');
  });
}
