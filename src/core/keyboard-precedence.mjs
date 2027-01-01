function commandKey(e) {
  return !(e.defaultPrevented || e.isComposing || e.keyCode === 229);
}
function popupKey(e, { asked, keyboard, inside, pill }) {
  if (!commandKey(e) || /^(Control|Shift|Alt|AltGraph|Meta|CapsLock|NumLock|Fn)$/.test(e.key)) return 'ignore';
  if (keyboard || inside) return 'pass';
  if (!asked) return 'hover';
  return e.key === 'Escape' || (pill && (e.key === 'Enter' || e.key === ' ')) ? 'dismiss' : 'after';
}
export { commandKey, popupKey };
