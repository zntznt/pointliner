function firstPointField(node, fields, stamps) {
  if (!node) return null;
  return fields.find(key => {
    const v = node[key];
    if (key === 'props' && stamps) return Array.isArray(v) && v.some(p => p && !stamps.has(String(p.key || '').trim().toLowerCase()));
    if (typeof v === 'string') return v.trim() !== '';
    if (Array.isArray(v)) return v.some(x => x != null);
    return !!v;
  }) ?? null;
}

function removalMessage(field) {
  if (!field) return null;
  if (field === 'note') return 'Point kept. Move or clear its note first.';
  if (field === 'props') return 'Point kept. Move or clear its properties first.';
  if (field === 'noexport') return 'Point kept. Excluded from export. Use the bullet menu to change that.';
  if (field === 'link') return 'Point kept. Change the links to this point first.';
  return 'Point kept. Its settings can’t be joined. To delete it, use the bullet menu.';
}
export { firstPointField, removalMessage };
