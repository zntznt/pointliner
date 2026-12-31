function classifyPointText(text, rules) {
  if (!text) return null;
  if (text.startsWith('###### ')) return 'h6';
  if (text.startsWith('##### '))  return 'h5';
  if (text.startsWith('#### '))   return 'h4';
  if (text.startsWith('### ')) return 'h3';
  if (text.startsWith('## '))  return 'h2';
  if (text.startsWith('# '))   return 'h1';
  if (text.startsWith('> '))   return 'quote';
  if (text.startsWith('```'))  return 'code';
  const firstLine = text.split('\n', 1)[0];
  if (rules.isDivider(firstLine)) return 'divider';
  if (rules.isTask(text) || rules.hasStatus(text)) return 'todo';
  if (rules.isOrdered(firstLine)) return 'ol';
  return null;
}
export { classifyPointText };
