// Reads food barcodes (EAN-13, and UPC-A, which is EAN-13 with a leading 0) from the camera.
// No libraries: where the browser has a built-in BarcodeDetector (Chrome on Android) it's used;
// iPhone Safari has none, so camera frames are decoded here. A few horizontal lines across the
// middle of the picture are turned into bar widths and matched against the EAN digit patterns.

// Widths (in modules) of the 4 bars/spaces of each digit. L codes start with a space, R codes with
// a bar but have the same widths; G codes are L codes mirrored.
const L = ['3211', '2221', '2122', '1411', '1132', '1231', '1114', '1312', '1213', '3112'].map(p => [...p].map(Number));
const G = L.map(p => p.slice().reverse());
// The first digit isn't drawn: it's coded by which left-half digits use G instead of L.
const PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLG', 'LGLGLG', 'LGLGGL', 'LGGLGL'];

/** True if the last digit is the right check digit (EAN-8, UPC-A or EAN-13). */
export function checksumOk(code) {
  if (!/^\d{8}$|^\d{12,13}$/.test(code)) return false;
  const d = [...code].map(Number), n = d.length;
  let sum = 0;
  for (let i = 0; i < n - 1; i++) sum += d[i] * ((n - 1 - i) % 2 ? 3 : 1); // weights 3,1,3… from the right
  return (10 - (sum % 10)) % 10 === d[n - 1];
}

function matchDigit(runs, at, right) {
  const w = runs[at] + runs[at + 1] + runs[at + 2] + runs[at + 3];
  if (!(w > 0)) return null;
  let best = null, bestErr = Infinity;
  const tables = right ? [['R', L]] : [['L', L], ['G', G]];
  for (const [tag, table] of tables) {
    table.forEach((p, d) => {
      let err = 0;
      for (let k = 0; k < 4; k++) err += Math.abs(runs[at + k] * 7 / w - p[k]);
      if (err < bestErr) { bestErr = err; best = { d, tag }; }
    });
  }
  return bestErr < 1.6 ? best : null;
}

function guardOk(runs, at, n, m) {
  for (let k = 0; k < n; k++) { const r = runs[at + k] / m; if (!(r > 0.35 && r < 2.1)) return false; }
  return true;
}

/** Bar/space widths starting with a bar → 13-digit code, or null. */
function decodeRuns(runs) {
  for (let i = 0; i + 59 <= runs.length; i += 2) {
    let total = 0;
    for (let k = 0; k < 59; k++) total += runs[i + k];
    const m = total / 95;
    if (i > 0 && runs[i - 1] < 3 * m) continue; // needs a light margin before the start
    if (!guardOk(runs, i, 3, m)) continue;
    let at = i + 3, parity = '', digits = '', ok = true;
    for (let k = 0; k < 6 && ok; k++, at += 4) {
      const r = matchDigit(runs, at, false);
      if (r) { digits += r.d; parity += r.tag; } else ok = false;
    }
    if (!ok || !guardOk(runs, at, 5, m)) continue;
    at += 5;
    for (let k = 0; k < 6 && ok; k++, at += 4) {
      const r = matchDigit(runs, at, true);
      if (r) digits += r.d; else ok = false;
    }
    if (!ok || !guardOk(runs, at, 3, m)) continue;
    const first = PARITY.indexOf(parity);
    if (first < 0) continue;
    const code = first + digits;
    if (checksumOk(code)) return code;
  }
  return null;
}

/** One line of brightness values → widths of dark and light stretches, starting with a dark one. */
function lineRuns(g) {
  const n = g.length;
  let min = 255, max = 0;
  for (let x = 0; x < n; x++) { if (g[x] < min) min = g[x]; if (g[x] > max) max = g[x]; }
  if (max - min < 35) return null;
  const mid = (min + max) / 2;
  // threshold: halfway between the line's midpoint and the local average (copes with uneven light)
  const win = Math.max(12, Math.round(n / 30)), pre = new Float64Array(n + 1);
  for (let x = 0; x < n; x++) pre[x + 1] = pre[x] + g[x];
  const thr = new Float64Array(n);
  for (let x = 0; x < n; x++) {
    const a = Math.max(0, x - win), b = Math.min(n, x + win + 1);
    thr[x] = (mid + (pre[b] - pre[a]) / (b - a)) / 2;
  }
  // edges with sub-pixel position, so thin bars measure accurately
  const edges = [];
  let dark = g[0] < thr[0];
  for (let x = 1; x < n; x++) {
    const d = g[x] < thr[x];
    if (d !== dark) {
      const a = g[x - 1] - thr[x - 1], b = g[x] - thr[x];
      edges.push({ at: x - 1 + (a === b ? 0.5 : a / (a - b)), dark: d });
      dark = d;
    }
  }
  const start = edges.findIndex(e => e.dark);
  if (start < 0) return null;
  const runs = [];
  for (let k = start; k + 1 < edges.length; k++) runs.push(edges[k + 1].at - edges[k].at);
  return runs;
}

/**
 * Same as lineRuns, but finds edges where brightness changes fastest. Copes better with blur,
 * where thin gaps between bars never get light enough to pass a fixed threshold.
 */
function edgeRuns(g) {
  const n = g.length, d = new Float32Array(n), sm = new Float32Array(n);
  for (let x = 1; x < n - 1; x++) sm[x] = (g[x - 1] + 2 * g[x] + g[x + 1]) / 4; // calm the sensor noise a little
  sm[0] = g[0]; sm[n - 1] = g[n - 1];
  for (let x = 1; x < n - 1; x++) d[x] = (sm[x + 1] - sm[x - 1]) / 2;
  let peak = 0;
  for (let x = 0; x < n; x++) peak = Math.max(peak, Math.abs(d[x]));
  if (peak < 8) return null;
  const T = peak * 0.12, edges = [];
  for (let x = 2; x < n - 2; x++) {
    const v = d[x];
    if (Math.abs(v) < T || Math.abs(v) < Math.abs(d[x - 1]) || Math.abs(v) <= Math.abs(d[x + 1])) continue;
    const a = Math.abs(d[x - 1]), b = Math.abs(v), c = Math.abs(d[x + 1]);
    const at = x + (a - 2 * b + c ? (a - c) / (2 * (a - 2 * b + c)) : 0); // parabola through the peak
    const dark = v < 0;                                                     // getting darker = a bar starts
    const prev = edges[edges.length - 1];
    if (prev && prev.dark === dark) { if (b > prev.s) edges[edges.length - 1] = { at, dark, s: b }; continue; }
    edges.push({ at, dark, s: b });
  }
  const start = edges.findIndex(e => e.dark);
  if (start < 0) return null;
  const runs = [];
  for (let k = start; k + 1 < edges.length; k++) runs.push(edges[k + 1].at - edges[k].at);
  return runs;
}

/** Try a few lines across the middle of the canvas; returns a code or null. */
export function scanCanvas(ctx, w, h) {
  for (const f of [0.5, 0.45, 0.55, 0.4, 0.6, 0.35, 0.65]) {
    const y = Math.min(h - 3, Math.max(0, Math.round(h * f) - 1));
    const px = ctx.getImageData(0, y, w, 3).data;
    const g = new Float32Array(w);
    for (let x = 0; x < w; x++) {
      let v = 0;
      for (let r = 0; r < 3; r++) { const i = (r * w + x) * 4; v += px[i] * 0.299 + px[i + 1] * 0.587 + px[i + 2] * 0.114; }
      g[x] = v / 3;
    }
    for (const line of [g, g.slice().reverse()]) {
      for (const find of [lineRuns, edgeRuns]) {
        const runs = find(line);
        const code = runs && runs.length >= 59 && decodeRuns(runs);
        if (code) return code;
      }
    }
  }
  return null;
}

/** The browser's own barcode reader, if it has one that knows EAN codes. */
export async function nativeDetector() {
  try {
    if (!('BarcodeDetector' in window)) return null;
    const have = await window.BarcodeDetector.getSupportedFormats();
    const formats = ['ean_13', 'upc_a', 'ean_8', 'upc_e'].filter(f => have.includes(f));
    return formats.length ? new window.BarcodeDetector({ formats }) : null;
  } catch { return null; }
}
