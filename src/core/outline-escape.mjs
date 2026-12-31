function outlineEscape({ prevented, targetId, selected }) {
  // Search blurs before bubbling, so activeElement alone can look like a stranded row.
  if (prevented || targetId === 'search-box') return null;
  return selected ? 'clear' : 'tryZoom';
}

export { outlineEscape };
