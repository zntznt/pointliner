
// {mean, p5, p50, p95} of a sample array (non-finite values dropped), or null.
// The sum runs over the SORTED array, which is not incidental: float addition is not associative,
// so summing in input order instead shifted the mean in its last bits (measured: 0.17723084039575354
// against 0.1772308403957733). Harmless numerically, but it would have moved a rendered readout for
// no reason, so the order is preserved deliberately rather than by luck.
function distSummary(samples) {
  if (!samples || !samples.length) return null;
  const xs = Array.prototype.filter.call(samples, Number.isFinite).sort((a, b) => a - b);
  if (!xs.length) return null;
  let s = 0; for (const x of xs) s += x;
  return { mean: s / xs.length, p5: quantileSorted(xs, 0.05), p50: quantileSorted(xs, 0.5), p95: quantileSorted(xs, 0.95) };
}

// A pure-string unicode histogram of a sample array (the export-safe inline viz).
// Buckets the p1..p99 mass into `buckets` bars mapped to the ▁..█ ramp.
function sparkline(samples, buckets = 20) {
  if (!samples || !samples.length) return '';
  const xs = samples.filter(Number.isFinite).sort((a, b) => a - b);
  if (!xs.length) return '';
  const qi = (p) => xs[Math.min(xs.length - 1, Math.max(0, Math.round((xs.length - 1) * p)))];
  const lo = qi(0.01), hi = qi(0.99);
  if (!(hi > lo)) return SPARK_RAMP[SPARK_RAMP.length - 1];   // a spike (constant) → one full bar
  const counts = new Array(buckets).fill(0);
  for (const x of xs) {
    if (x < lo || x > hi) continue;
    let b = Math.floor((x - lo) / (hi - lo) * buckets);
    if (b >= buckets) b = buckets - 1; else if (b < 0) b = 0;
    counts[b]++;
  }
  const max = Math.max(...counts);
  if (max === 0) return '';
  return counts.map(c => SPARK_RAMP[Math.min(7, Math.round(c / max * 7))]).join('');
}

// sparkline's drawn twin, for the screen; text exports keep the blocks. A smoothed density of the
// samples, everything in 0..1, with the three numbers distHeadline prints. Pure.
const CURVE_BINS = 32;
function distCurve(samples) {
  const sm = distSummary(samples);
  if (!sm) return null;
  const xs = Array.prototype.filter.call(samples, Number.isFinite).sort((a, b) => a - b);
  const sd = Math.sqrt(xs.reduce((s, x) => s + (x - sm.mean) ** 2, 0) / xs.length);
  const spread = Math.min(sd, (quantileSorted(xs, 0.75) - quantileSorted(xs, 0.25)) / 1.34 || sd);
  // Past the middle 99% only far enough for a tail to fade: one freak sample must not squash the rest.
  const lo = Math.max(xs[0], quantileSorted(xs, 0.005) - 0.7 * spread), hi = Math.min(xs[xs.length - 1], quantileSorted(xs, 0.995) + 0.7 * spread), w = hi - lo;
  if (!(w > 0)) return { ys: [], p5: 0.5, mean: 0.5, p95: 0.5 };   // one certain value: a line, no spread
  const at = v => Math.min(1, Math.max(0, (v - lo) / w)), n = CURVE_BINS, counts = new Array(n).fill(0);
  for (const x of xs) if (x >= lo && x <= hi) counts[Math.min(n - 1, Math.floor(at(x) * n))]++;
  // Silverman's rule, widened: at this size a wobble from 1000 samples reads as a feature.
  const h = Math.max(0.6, 1.5 * spread * xs.length ** -0.2 / w * n), r = Math.min(n - 1, Math.ceil(3 * h));
  const ys = counts.map((_, i) => {
    let s = 0;
    for (let d = -r; d <= r; d++) {
      const k = i + d;   // reflected at the ends, so an even spread stays level to its edge
      s += counts[k < 0 ? -k - 1 : k >= n ? 2 * n - k - 1 : k] * Math.exp(-0.5 * (d / h) ** 2);
    }
    return s;
  });
  const max = Math.max(...ys);
  return { ys: ys.map(y => y / max), p5: at(sm.p5), mean: at(sm.mean), p95: at(sm.p95) };
}
// The curve as SVG markup: the 90% range shaded, a line at the average. Attributes, not classes, so it
// draws the same wherever the pill's markup is carried.
function distCurveSvg(samples) {
  const c = distCurve(samples);
  if (!c) return '';
  const n = c.ys.length, X = x => (1 + 46 * x).toFixed(1), Y = y => (15 - 13 * y).toFixed(1);
  const yAt = x => { if (!n) return 1; const i = Math.min(n - 1, Math.max(0, x * n - 0.5)), a = Math.floor(i); return c.ys[a] + ((c.ys[a + 1] ?? c.ys[a]) - c.ys[a]) * (i - a); };
  const run = (a, b) => `M${X(a)},15 L` + [a, ...c.ys.map((_, i) => (i + 0.5) / n).filter(x => x > a && x < b), b].map(x => `${X(x)},${Y(yAt(x))}`).join(' ') + ` ${X(b)},15`;
  const pen = 'stroke="currentColor" vector-effect="non-scaling-stroke"';
  return '<svg class="est-curve" width="3.2em" height="1.07em" viewBox="0 0 48 16" aria-hidden="true">'
    + (n ? `<path d="${run(0, 1)}" fill="currentColor" fill-opacity=".16"/><path d="${run(c.p5, c.p95)}" fill="currentColor" fill-opacity=".36"/>`
         + `<path d="${run(0, 1)}" fill="none" ${pen} stroke-width="1.1" stroke-linejoin="round"/>` : '')
    + `<path d="M${X(c.mean)},15 V${Y(yAt(c.mean))}" ${pen} stroke-width="1.5"/></svg>`;
}

// Shared number formatter (concise, finite-safe) so the pill, preview and export
// agree on how a mean/percentile reads.
// An estimate's number, ready to put in front of a client (#1115): large values group thousands
// (`700,000`, never `7.00e+5`) via the shared formatNumDisplay, which also brings the `fmt` record
// ({decimals, prefix, suffix}) the math pill and base columns use.
//
// Kept deliberately: the SMALL-number scientific branch (|x| < 0.001), where 1.2e-7 is readable and
// 0.00000012 is not; and the adaptive default decimals (2 below 10, 1 below 1000, else 0), which is
// what makes `5 (4.1 – 5.9)` read well. An explicit fmt.decimals overrides that.
function estNumFmt(x, fmt) {
  if (!Number.isFinite(x)) return x > 0 ? '∞' : x < 0 ? '-∞' : 'NaN';
  // THE EXPLICIT FORMAT IS CHECKED FIRST, and that ordering is load-bearing (#1177): the magnitude
  // escape below would otherwise ignore a perfectly reasonable `decimals: 2` on 0.253.
  if (fmt && ((Number.isInteger(fmt.decimals) && fmt.decimals >= 0) || Number.isInteger(fmt.sigfigs) || fmt.time))
    return formatNumDisplay(x, fmt);
  const a = Math.abs(x);
  // ONE rule below 1 (#1177): three significant figures, trailing zeros trimmed. `toFixed(2)` only
  // carries three significant figures once |x| >= 1, so it would print 0.0124 as `0.01` and a
  // `{0.00212 to 0.00294}` as `0 (0 – 0)`.
  //
  // `String(+…)` is the trim: the DEFAULT path trims (`5`, never `5.00`), while an explicit
  // decimals/sigfigs keeps its zeros because the author asked for exactly that many (#1115 / #1175).
  //
  // The scientific tail is deliberate: #1115 pins `estNumFmt(0.00000012)` as scientific ("a genuinely
  // tiny number stays scientific"), and String(+(1.2e-7).toPrecision(3)) is still `1.2e-7`.
  if (a !== 0 && a < 1) return (fmt?.prefix || '') + String(+x.toPrecision(3)) + (fmt?.suffix || '');
  // Otherwise keep the adaptive default AND its trailing-zero trim: `String(+x.toFixed(2))` is what
  // makes a small estimate read `5 (4.1 – 5.9)` rather than `5.00 (4.10 – 5.90)`. formatNumDisplay's
  // decimals path would lose the trim, so group and affix it here instead.
  const trimmed = String(+x.toFixed(a < 10 ? 2 : a < 1000 ? 1 : 0));
  return (fmt?.prefix || '') + groupThousands(trimmed) + (fmt?.suffix || '');
}

// The `mean (p5 – p95)` headline, in ONE place, so a format threads through every caller at once.
function distHeadline(sm, fmt) {
  return sm ? `${estNumFmt(sm.mean, fmt)} (${estNumFmt(sm.p5, fmt)} – ${estNumFmt(sm.p95, fmt)})` : null;
}

// "mean (p5 – p95) ▁▂▄▆█…" — the frozen headline display. Pure + export-safe.
function formatDist(samples, fmt) {
  const sm = distSummary(samples);
  if (!sm) return '#ERR';
  return `${distHeadline(sm, fmt)} ${sparkline(samples, 11)}`;
}
