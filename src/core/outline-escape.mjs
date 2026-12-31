function outlineEscape({ prevented, targetId, palette, cells, selected }) {
  // Search blurs before bubbling, so activeElement alone can look like a stranded row.
  if (prevented || targetId === 'search-box') return null;
  if (palette) return 'closePalette';
  if (cells) return 'clearCells';
  return selected ? 'clear' : 'tryZoom';
}

export { outlineEscape };
