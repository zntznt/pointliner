// Points and table cells take text but use document history. A rebuilt strip delegates until its first edit.
function nativeFieldOwnsHistory({ tag, takesText, strip, typed }) {
  if (tag === 'TEXTAREA') return !strip || typed === true;
  return tag === 'INPUT' && takesText === true;
}
export { nativeFieldOwnsHistory };
