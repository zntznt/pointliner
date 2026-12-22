// #1666: an h:mm or h:mm:ss duration as decimal HOURS, the unit of its leading field, so a log's
// 8:45 is 8.75 and compares to an 11-hour limit directly. Minutes and seconds are two digits 00-59
// (ISO 8601, HTML time strings); hours may pass 24, as a spreadsheet's [h]:mm does. A VALUE reader
// only: evalMath never sees `1:15`, because its whitespace-free `c?1:30` is a ternary
// (guidance/duration-proposal.md). Pure; null when the text is not a duration.
function parseDuration(raw) {
  const m = /^(-?)(\d+):([0-5]\d)(?::([0-5]\d))?$/.exec(String(raw ?? '').trim());
  if (!m) return null;
  const h = Number(m[2]) + Number(m[3]) / 60 + Number(m[4] || 0) / 3600;
  return m[1] ? -h : h;
}
// #1733: THE answer to "is this text a number, and which number", for every value reader (base cells
// for Calculate and Sort, properties, search key:>N, import, the CSV guard), so they agree by
// construction. It only unifies shapes the app already accepted somewhere: a plain decimal (Number()'s
// grammar, minus hex/binary/octal and Infinity), strict thousands grouping (1,000; never 1,2 or the
// European 1.000,5), a leading $ EUR GBP or YEN sign, a trailing % read as its number (45% is 45, as
// import always read it), and an h:mm duration as hours (parseDuration). Dates are not numbers here;
// a reader that wants a date's epoch-day asks parseDueDate after this. Pure; null when not a number.
function readNumber(raw) {
  const s = String(raw ?? '').trim();
  const d = parseDuration(s);
  if (d !== null) return d;
  const m = /^([-+]?)[$€£¥]?\s*(\d{1,3}(?:,\d{3})+(?:\.\d+)?|(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)\s*%?$/i.exec(s);
  if (!m) return null;
  const n = Number(m[1] + m[2].replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;   // a 400-digit string overflows to Infinity, which is not a reading
}
// The display half: decimal hours as h:mm, with :ss only when the value has seconds once rounded to
// the second (so 1:15 + 0:50 reads 2:05, never 2:04:59). Hours unpadded, as Intl.DurationFormat's
// digital style. Pure.
function formatDuration(h) {
  const t = Math.round(Math.abs(h) * 3600), ss = t % 60, p2 = x => String(x).padStart(2, '0');
  return (h < 0 && t ? '-' : '') + Math.floor(t / 3600) + ':' + p2(Math.floor(t / 60) % 60) + (ss ? ':' + p2(ss) : '');
}
export { parseDuration, readNumber, formatDuration };
