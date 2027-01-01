function rangeKeyAction(event, rangeActive, nativeOwner) {
  if (!rangeActive || nativeOwner || !event || event.defaultPrevented || event.isComposing || event.keyCode === 229) return null;
  const { key, ctrlKey, metaKey, altKey, shiftKey } = event;
  if (altKey || shiftKey) return null;
  if (key === 'Delete' || key === 'Backspace') return ctrlKey || metaKey ? null : 'clear';
  if ((key === 'c' || key === 'C') && !!ctrlKey !== !!metaKey) return 'copy';
  return null;
}
export { rangeKeyAction };
