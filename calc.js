'use strict';
// Finding and measuring peaks, and the numbers on the axes. No screen here, so test.js can run it.
const Calc = {
  // Moving average, twice, over 2r+1 points: keeps the place of a peak and removes the noise on it.
  smooth(y, r) {
    if (r < 1) return Float64Array.from(y);
    const once = (a) => {
      const n = a.length, out = new Float64Array(n), sum = new Float64Array(n + 1);
      for (let i = 0; i < n; i++) sum[i + 1] = sum[i] + a[i];
      for (let i = 0; i < n; i++) { const k = Math.min(r, i, n - 1 - i); out[i] = (sum[i + k + 1] - sum[i - k]) / (2 * k + 1); }
      return out;
    };
    return once(once(y));
  },
  noise(y) { // spread of the steps between neighbours; peaks hardly count, because the median ignores them
    const steps = [];
    const every = Math.max(1, Math.floor(y.length / 20000));
    for (let i = 1; i < y.length; i += every) steps.push(Math.abs(y[i] - y[i - 1]));
    steps.sort((a, b) => a - b);
    return (steps[steps.length >> 1] ?? 0) / 0.954;
  },
  // Every local maximum with its prominence: how far you must go down before you can climb to something higher.
  maxima(y) {
    const tops = [], n = y.length;
    for (let i = 1; i < n - 1; i++) {
      if (y[i] <= y[i - 1]) continue;
      let j = i;
      while (j < n - 1 && y[j + 1] === y[i]) j++;
      if (j < n - 1 && y[j + 1] < y[i]) tops.push((i + j) >> 1);
      i = j;
    }
    const side = (from, to, step) => {
      const low = new Map(), stack = [];
      let min = Infinity, k = from;
      for (let i = step > 0 ? 0 : n - 1; i !== (step > 0 ? n : -1); i += step) {
        min = Math.min(min, y[i]);
        if (i !== tops[k]) continue;
        let m = min;
        while (stack.length && stack.at(-1).y <= y[i]) m = Math.min(m, stack.pop().m);
        low.set(i, m); stack.push({ y: y[i], m });
        min = Infinity; k += step;
      }
      return low;
    };
    const left = side(0, tops.length, 1), right = side(tops.length - 1, -1, -1);
    return tops.map((i) => ({ i, up: y[i] - Math.max(left.get(i), right.get(i)) }));
  },
  // t in minutes, y the signal. smallest: percentage of the highest peak between from and to.
  // Returns peaks with t, height, area (signal x seconds), width at half height (minutes), and the baseline under them.
  peaks(t, y, { from = -Infinity, to = Infinity, smallest = 1 } = {}) {
    const n = y.length;
    if (n < 7) return [];
    const inView = (p) => t[p.i] >= from && t[p.i] <= to;
    const highest = (list) => list.reduce((a, b) => (b.up > (a?.up ?? 0) ? b : a), null);
    const wide = (s, p) => { let a = p.i, b = p.i; const half = s[p.i] - p.up / 2; while (a > 0 && s[a] > half) a--; while (b < n - 1 && s[b] > half) b++; return b - a; };
    let s = Calc.smooth(y, 1), top = highest(Calc.maxima(s).filter(inView));
    if (!top) return [];
    const r = Math.min(50, Math.floor(wide(s, top) / 10));
    if (r > 1) { s = Calc.smooth(y, r); top = highest(Calc.maxima(s).filter(inView)); if (!top) return []; }
    // In a long signal most of the maxima are noise, so the median one shows how high the noise reaches.
    const all = Calc.maxima(s), ups = all.map((p) => p.up).sort((a, b) => a - b), ripple = all.length > 60 ? 3 * ups[ups.length >> 1] : 0;
    // White noise that is left after smoothing: the weights of the double average have a sum of squares of about 2 / (3 x width).
    const white = 8 * Calc.noise(y) * Math.sqrt(2 / (3 * (2 * Math.max(1, r) + 1)));
    const least = Math.max(top.up * smallest / 100, 6 * Calc.noise(s), ripple, white);
    const found = all.filter((p) => p.up >= least && p.up > 0 && inView(p));
    // Walk down from each top until the signal no longer falls over the width of the peak, or the next peak begins.
    found.forEach((p, k) => {
      const reach = Math.max(3, Math.round(wide(s, p))), flat = Math.max(p.up * 0.002, Calc.noise(s));
      const walk = (step, end) => {
        let i = p.i;
        while (i !== end) {
          let low = s[i], at = i;
          for (let j = 1; j <= reach && i + step * j >= 0 && i + step * j < n; j++) { const q = i + step * j; if (s[q] < low) { low = s[q]; at = q; } if (q === end) break; }
          if (at === i || (s[i] - low <= flat && s[p.i] - s[i] > p.up * 0.5)) break;
          i += step;
        }
        return end > 0 && end < n - 1 && Math.abs(end - i) <= reach / 4 ? end : i; // nearly at the valley: no gap between the peaks
      };
      const valley = (a, b) => { let m = a; for (let i = a; i <= b; i++) if (s[i] < s[m]) m = i; return m; };
      p.a = walk(-1, k ? valley(found[k - 1].i, p.i) : 0);
      p.b = walk(1, k < found.length - 1 ? valley(p.i, found[k + 1].i) : n - 1);
    });
    // Peaks that touch share one baseline, unless the valley between them reaches that line.
    const line = (a, b, i) => (b === a ? s[a] : s[a] + (s[b] - s[a]) * (t[i] - t[a]) / (t[b] - t[a]));
    const base = (list) => {
      const a = list[0].a, b = list.at(-1).b;
      let cut = -1, depth = 0;
      list.slice(1).forEach((p, k) => { const over = s[p.a] - line(a, b, p.a), up = Math.min(list[k].up, p.up); if (over < up * 0.02 && over - up * 0.02 < depth) { depth = over - up * 0.02; cut = k + 1; } });
      if (cut > 0) { base(list.slice(0, cut)); base(list.slice(cut)); } else for (const p of list) p.line = [a, b];
    };
    let group = [];
    for (const p of found) { if (group.length && group.at(-1).b < p.a) { base(group); group = []; } group.push(p); }
    if (group.length) base(group);
    return found.map((p) => {
      const under = (i) => line(...p.line, i);
      let i = p.i; // the top of the signal itself, close to the top of the smoothed line
      for (let k = Math.max(1, p.i - r - 1); k <= Math.min(n - 2, p.i + r + 1); k++) if (y[k] > y[i]) i = k;
      const [u, v, w] = [y[i - 1], y[i], y[i + 1]], bend = u - 2 * v + w, shift = r < 2 && bend < 0 ? Math.max(-0.5, Math.min(0.5, (u - w) / (2 * bend))) : 0;
      const at = r < 2 ? i : p.i; // with many points the smoothed top is steadier than the highest single point
      let area = 0;
      for (let k = p.a; k < p.b; k++) area += (y[k] - under(k) + y[k + 1] - under(k + 1)) / 2 * (t[k + 1] - t[k]) * 60;
      const half = under(p.i) + (s[p.i] - under(p.i)) / 2;
      const cross = (step, end) => { let k = p.i; while (k !== end && s[k] > half) k += step; const q = k - step; return s[k] > half || s[q] === s[k] ? t[k] : t[k] + (t[q] - t[k]) * (half - s[k]) / (s[q] - s[k]); };
      return { i: at, t: t[at] + shift * (shift > 0 ? t[at + 1] - t[at] : t[at] - t[at - 1]), top: y[i], height: y[i] - under(i), area, width: cross(1, p.b) - cross(-1, p.a),
        from: t[p.a], to: t[p.b], base: p.line.map((k) => ({ t: t[k], y: s[k] })) };
    }).filter((p) => p.area > 0 && p.height > 0);
  },
  // Round numbers for an axis.
  ticks(lo, hi, about) {
    const span = hi - lo;
    if (!(span > 0)) return { step: 1, at: [lo] };
    const raw = span / about, ten = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 5, 10].find((m) => m * ten >= raw * 0.999) * ten;
    const at = [];
    for (let k = Math.ceil(lo / step - 1e-9); k * step <= hi + step * 1e-9; k++) at.push(k * step || 0);
    return { step, at };
  },
  // First index with t[i] >= x.
  find(t, x) { let a = 0, b = t.length; while (a < b) { const m = (a + b) >> 1; if (t[m] < x) a = m + 1; else b = m; } return a; },
  // The lowest and highest point per pixel column, so that a long run stays light without losing a peak.
  thin(t, y, from, to, columns) {
    const a = Math.max(0, Calc.find(t, from) - 1), b = Math.min(t.length - 1, Calc.find(t, to));
    const out = [];
    if (b - a <= columns * 4) { for (let i = a; i <= b; i++) out.push(i); return out; }
    const width = (to - from) / columns;
    for (let i = a; i <= b;) {
      const c = Math.floor((t[i] - from) / width);
      let lo = i, hi = i, j = i;
      for (; j <= b && Math.floor((t[j] - from) / width) === c; j++) { if (y[j] < y[lo]) lo = j; if (y[j] > y[hi]) hi = j; }
      out.push(...new Set([i, Math.min(lo, hi), Math.max(lo, hi), j - 1]));
      i = j;
    }
    return out;
  },
  // The peak nearest to a known time, looked for in the whole run, so that zooming in does not change a result.
  // A peak that is too small next to the highest one of the run gets a second chance among its neighbours.
  peakAt(t, y, at, margin, smallest, all = Calc.peaks(t, y, { smallest })) {
    const nearest = (list) => list.filter((p) => Math.abs(p.t - at) <= margin).sort((p, q) => Math.abs(p.t - at) - Math.abs(q.t - at))[0] ?? null;
    return nearest(all) ?? nearest(Calc.peaks(t, y, { from: at - 10 * margin, to: at + 10 * margin, smallest }));
  },

  // ---------- calibration ----------
  // Least squares line y = a + b x with a weight per point.
  fit(x, y, w = x.map(() => 1)) {
    const n = x.length, sum = (f) => x.reduce((s, _, i) => s + f(i), 0), W = sum((i) => w[i]), mx = sum((i) => w[i] * x[i]) / W, my = sum((i) => w[i] * y[i]) / W;
    const sxx = sum((i) => w[i] * (x[i] - mx) ** 2), sxy = sum((i) => w[i] * (x[i] - mx) * (y[i] - my)), syy = sum((i) => w[i] * (y[i] - my) ** 2);
    if (n < 3 || !(sxx > 0)) return null;
    const b = sxy / sxx, a = my - b * mx, rest = sum((i) => w[i] * (y[i] - a - b * x[i]) ** 2);
    return { a, b, n, W, my, sxx, r2: syy > 0 ? 1 - rest / syy : 1, s: Math.sqrt(rest / (n - 2)) };
  },
  // The concentration that belongs to the mean signal of m injections, with its standard error and 95% interval.
  // ws is the weight that a standard with this concentration would have had.
  predict(f, y, m = 1, ws = 1) {
    const x = (y - f.a) / f.b, se = f.s / Math.abs(f.b) * Math.sqrt(1 / (ws * m) + 1 / f.W + (y - f.my) ** 2 / (f.b ** 2 * f.sxx));
    return { x, se, half: Calc.student(f.n - 2) * se };
  },
  // Two-sided 95% value of Student's t for a whole number of degrees of freedom.
  student(df) {
    const inside = (t) => { // chance between -t and t (Abramowitz and Stegun 26.7.3 and 26.7.4)
      const angle = Math.atan(t / Math.sqrt(df)), c = Math.cos(angle) ** 2, odd = df % 2;
      let term = odd ? Math.cos(angle) : 1, sum = df === 1 ? 0 : term;
      for (let k = odd ? 3 : 2; k <= df - 2; k += 2) { term *= c * (k - 1) / k; sum += term; }
      return odd ? 2 / Math.PI * (angle + Math.sin(angle) * sum) : Math.sin(angle) * sum;
    };
    let lo = 0, hi = 13;
    for (let i = 0; i < 60; i++) { const mid = (lo + hi) / 2; if (inside(mid) < 0.95) lo = mid; else hi = mid; }
    return hi;
  },
};
globalThis.Calc = Calc;
