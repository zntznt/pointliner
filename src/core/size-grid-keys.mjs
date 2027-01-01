function gridDelegates(e) {
  if (e.key === 'F6') return !e.ctrlKey && !e.metaKey && !e.altKey;
  if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Enter', 'Tab', 'Escape'].includes(e.key)) return false;
  return !!(e.ctrlKey || e.metaKey || e.altKey);
}
export { gridDelegates };
