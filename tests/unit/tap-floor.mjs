import assert from 'node:assert/strict';

export function registerTapFloorTests({ test, _src }) {
  test('UXP-249 tapFloorCandidates: the static tap-floor proxy, seeded', () => {
    // Static CSS check. `cursor:pointer` is the stand-in for "tappable"; covered = an explicit
    // >=24px height/min-height anywhere, or ANY rule inside an @media(hover:none) block.
    const css = `
      .a{cursor:pointer;font-size:12px}
      .b{cursor:pointer;min-height:36px}
      .c{cursor:pointer}
      .d{font-size:12px}
      @media(hover:none){ .a{position:relative} .a::after{content:'';position:absolute;inset:-8px} }
    `;
    const r = tapFloorCandidates(css);
    assert.deepEqual(r.tappable, ['a', 'b', 'c'], 'only cursor:pointer classes count as tappable');
    assert.ok(r.covered.includes('a'), 'a rule inside @media(hover:none) counts as a treatment');
    assert.ok(r.covered.includes('b'), 'an intrinsic min-height >= 24px counts');
    assert.ok(r.uncovered.includes('c'), 'neither treatment nor size = uncovered');
    assert.ok(!r.tappable.includes('d'), 'a non-tappable class is never considered');
    // covered and uncovered must partition tappable — a class cannot be both or neither
    assert.equal(r.covered.length + r.uncovered.length, r.tappable.length, 'the split must partition');
    assert.ok(!r.covered.some(x => r.uncovered.includes(x)), 'no class may appear on both sides');
    // A hover:none block containing NESTED braces must not end the slice early, or classes after
    // the nested rule would be read as untreated.
    const nested = `.z{cursor:pointer}\n@media(hover:none){ .y{color:red} .z{padding:9px} }`;
    assert.ok(tapFloorCandidates(nested).covered.includes('z'), 'the block walk must survive nesting');
    // A treatment OUTSIDE any hover:none block must not count — that is a desktop rule.
    const outside = `.q{cursor:pointer}\n.q{padding:9px}`;
    assert.ok(tapFloorCandidates(outside).uncovered.includes('q'), 'a desktop-only rule is not a touch treatment');
  });

  test('UXP-249 ratchet: tappable classes with NO touch treatment may only ever decrease', () => {
    // UXP-248 fixed nine controls under the 24px floor and pinned those nine BY NAME; nothing stopped
    // the tenth. This is the guard. It is a STATIC PROXY, and its limits are stated so a green run is
    // not mistaken for a measured floor: it catches 8 of the 9 UXP-248 found by driving (the miss is
    // .fm-title, cursor:text), and it is blind to an overlay CLIPPED by an ancestor and to a target
    // SHAVED by a neighbour — both real UXP-248 findings. The hit-test driver stays the periodic audit.
    const { tappable, uncovered } = tapFloorCandidates(_src);
    assert.ok(tappable.length > 0, 'the audit must find tappable classes in the assembled page');
    // Measured in a browser under hover:none and found to clear the floor on their own padding, so
    // they need no explicit treatment. Effective hit area, not bounding box.
    const MEASURED_OK = {
      'bm-item': '61x49', 'lp-item': '61x33', 'sh-chip': '61x24',
    };
    const rest = uncovered.filter(x => !(x in MEASURED_OK));
    // 19 = classes carrying no explicit touch treatment and not yet measured. It may only ever be
    // LOWERED — either by giving a control a treatment, or by measuring it and adding it above with
    // its size. Never raised to admit a new untreated control.
    const MAX = 19;
    assert.ok(rest.length <= MAX,
      `a tappable class has no touch treatment (${rest.length} > ${MAX}): ${rest.join(', ')}. ` +
      'Give it one under @media(hover:none) (the ::after overlay recipe), or measure it in a browser ' +
      'and add it to MEASURED_OK with its effective size.');
    // the UXP-249 fix itself must stay put
    assert.ok(_src.includes(".bm-help::after{content:'';position:absolute;inset:-5px}"),
      'the brace-menu help glyph keeps its lifted hit area (measured 16x17 -> 24x25)');
  });
}

function tapFloorCandidates(cssText) {
  const src = String(cssText || '');
  // every class whose OWN rule declares cursor:pointer — the static stand-in for "tappable"
  const tappable = new Set();
  for (const m of src.matchAll(/\.([a-zA-Z][\w-]*)\{([^}]*)\}/g)) {
    if (m[2].includes('cursor:pointer')) tappable.add(m[1]);
  }
  // everything inside any @media(hover:none) block — where a touch treatment must live
  let touch = '';
  for (const m of src.matchAll(/@media\(hover:none\)\{/g)) {
    // walk braces from the block open so a nested rule cannot end the slice early
    let i = m.index + m[0].length, depth = 1;
    while (i < src.length && depth > 0) { const ch = src[i]; if (ch === '{') depth++; else if (ch === '}') depth--; i++; }
    touch += src.slice(m.index, i);
  }
  const covered = [], uncovered = [];
  for (const cls of [...tappable].sort()) {
    const own = new RegExp('\\.' + cls.replace(/[-]/g, '\\-') + '(?![\\w-])');
    // covered = an intrinsic >=24px height/min-height anywhere, or ANY rule under hover:none
    const intrinsic = new RegExp('\\.' + cls.replace(/[-]/g, '\\-') + '(?![\\w-])[^{]*\\{[^}]*(?:min-height|height):\\s*(?:2[4-9]|[3-9]\\d|\\d{3,})px').test(src);
    (intrinsic || own.test(touch) ? covered : uncovered).push(cls);
  }
  return { tappable: [...tappable].sort(), covered, uncovered };
}
