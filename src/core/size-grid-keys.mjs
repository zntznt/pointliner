function gridDelegates(e) {
  if (e.key === 'F6') return !e.ctrlKey && !e.metaKey && !e.altKey;
  if (!e.ctrlKey && !e.metaKey) return false;
  return ['s', 'o', 'f', '/'].includes(e.key)
    || (!e.shiftKey && !e.altKey && (e.key === 'k' || e.key === 'K'))
    || (!!e.shiftKey && ['?', '.', '>', ',', '<'].includes(e.key));
}
export { gridDelegates };
