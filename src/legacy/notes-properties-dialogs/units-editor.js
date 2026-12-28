
// ─── the Custom units dialog (SR-6 / #875) ───────────────────────────────────
// File → Custom units. Text-first authoring on the same openInsertDialog scaffold as the
// calendar/seq/pack dialogs: one declaration textarea, a live preview naming what parsed and
// what didn't (P4). The declared units feed the evalMath-family primitive convert(x, from, to)
// and stack on top of the built-in ratio table. Two preset chips are the format tutorial (P2).
const UNIT_PRESETS = [
  { label: 'Example: coins', text: 'cp\nsp = 10 cp\ngp = 10 sp\npp = 10 gp' },
  { label: 'Example: distances', text: 'league = 3 mi\npace = 30 in\nrod = 16.5 ft' },
];
function openUnitsDialog() {
  const err = (msg) => '<span class="io-preview-bad">' + escHtml(msg) + '</span>';
  const ok  = (msg) => '<span class="io-preview-note">' + escHtml(msg) + '</span>';
  const declsPrev = v => {
    const { value, warnings } = parseUnitDecls(v);
    const names = Object.keys(value);
    const parts = [];
    if (names.length) {
      const dims = new Set(names.map(n => value[n].dim)).size;
      parts.push(ok(names.length + ' unit' + (names.length === 1 ? '' : 's') + ' across ' + dims + ' dimension' + (dims === 1 ? '' : 's') + '. Use like {= convert(10, ' + names[0] + ', ' + (names[1] || names[0]) + ')}'));
    } else if (v.trim()) {
      parts.push(ok('No units yet. One name per line; "name = number unit" to relate them.'));
    }
    if (warnings.length) parts.push(err(warnings[0]));
    return parts.join(' ');
  };
  const fillDecls = (preset) => {
    const inp = document.getElementById('io-fld-decls');
    if (inp) { inp.value = preset.text; inp.dispatchEvent(new Event('input', { bubbles: false })); }
  };
  const hasUnits = root.units && typeof root.units === 'object' && Object.keys(root.units).length;
  openInsertDialog({
    icon: { fa: 'fa-solid fa-scale-balanced', fb: '⇄' },
    title: 'Custom units',
    guideId: 'custom-units',
    submitLabel: hasUnits ? 'Save changes' : 'Define units',
    fields: [
      { key: 'decls', label: 'Units, one per line', type: 'textarea', rows: 7, value: unitsToText(root.units),
        placeholder: 'cp\nsp = 10 cp\ngp = 10 sp\nleague = 3 mi', preview: declsPrev,
        chips: UNIT_PRESETS.map(p => ({ label: p.label, title: 'Fill the field with this example', insert: () => fillDecls(p) })),
        hint: 'A bare name is a new base unit. "name = number unit" relates it to a built-in (m, kg, l, s, and their friends) or an earlier line. Convert with {= convert(x, from, to)}; same-dimension only.' },
    ],
    onSubmit: vals => applyUnitsChange(vals.decls),
  });
  // Editing existing units also offers clearing them, the calendar dialog's footer grammar.
  if (hasUnits) {
    const foot = ioCard.querySelector('.io-foot');
    const rm = document.createElement('button'); rm.type = 'button'; rm.className = 'io-btn danger'; rm.textContent = 'Clear units';
    rm.title = 'Remove every custom unit (the built-in ones stay)';
    rm.addEventListener('click', () => { closeIo(); applyUnitsChange(''); });
    foot.insertBefore(rm, foot.querySelector('.io-btn.primary'));
  }
}
// THE one path for every root.units change: parse, snapshot for undo, store the resolved table
// (or clear when empty), re-render so every convert() pill recomputes, and flash the outcome.
function applyUnitsChange(text) {
  const { value } = parseUnitDecls(text);
  const names = Object.keys(value);
  pushUndo();
  root.units = names.length ? Object.assign({}, value) : undefined;
  markDirty(); render();
  flashHint(names.length ? '✓ ' + names.length + ' custom unit' + (names.length === 1 ? '' : 's') + ' defined' : '✓ Custom units cleared');
}
