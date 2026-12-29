// A pill menu ignores hover density. Other menus lead with base commands and keep Delete last.
function bulletMenuSections(actions, { full, leanCollapsed, pillScope }) {
  const shown = pillScope ? actions.filter(a => a.sec === 'Pills')
    : full ? actions : (leanCollapsed ? actions.filter(a => a.lean) : actions.filter(a => a.prim));
  const order = ['Base', 'Navigate', 'Annotate', 'Pills', 'Organize', 'More', 'Danger'];
  const bySec = new Map();
  for (const a of shown) {
    if (!bySec.has(a.sec)) bySec.set(a.sec, []);
    bySec.get(a.sec).push(a);
  }
  const sections = order.filter(sec => bySec.has(sec)).map(sec => [sec, bySec.get(sec)]);
  return { sections, more: !full && !pillScope && shown.length < actions.length };
}
export { bulletMenuSections };
