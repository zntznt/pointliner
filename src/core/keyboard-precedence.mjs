function commandKey(e) {
  return !(e.defaultPrevented || e.isComposing || e.keyCode === 229);
}
function popupKey(e, { asked, keyboard, inside, pill, windowOwns }) {
  if (/^(Control|Shift|Alt|AltGraph|Meta|CapsLock|NumLock|Fn)$/.test(e.key)) return 'ignore';
  if (!asked && !keyboard && !inside) return 'hover';
  if (windowOwns || !commandKey(e)) return 'ignore';
  if (inside) return 'pass';
  if (keyboard) return asked && e.key === 'Escape' ? 'dismiss' : 'pass';
  return e.key === 'Escape' || (pill && (e.key === 'Enter' || e.key === ' ')) ? 'dismiss' : 'lend';
}
export { commandKey, popupKey };
