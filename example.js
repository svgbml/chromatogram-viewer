'use strict';
// Invented GC-FID runs for the example button. The retention times and amounts are made up.
globalThis.Example = {
  runs(lang) {
    const names = lang === 'nl' ? ['tolueen', 'ethylbenzeen', 'm/p-xyleen', 'o-xyleen', '1,2,4-trimethylbenzeen', 'naftaleen'] : ['toluene', 'ethylbenzene', 'm/p-xylene', 'o-xylene', '1,2,4-trimethylbenzene', 'naphthalene'];
    const at = [3.42, 5.18, 5.37, 5.86, 7.94, 11.63];
    const make = (name, seed, amounts, extra) => {
      let s = seed;
      const random = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
      const n = 7201, t = Float64Array.from({ length: n }, (_, i) => i / 480), y = new Float64Array(n);
      const peaks = [[1.62, 900, 0.022, 0.05], ...at.map((a, i) => [a, amounts[i], 0.016 + a * 0.0016, 0.012]), ...extra];
      for (let i = 0; i < n; i++) {
        y[i] = 12 + 0.35 * t[i] + (random() + random() + random() - 1.5) * 0.5;
        for (const [m, h, w, tail] of peaks) { const d = t[i] - m; if (d > -6 * w && d < 6 * w + 12 * tail) y[i] += h * Math.exp(-0.5 * (d / (d > 0 ? w + tail * Math.min(1, d / (8 * w)) : w)) ** 2); }
      }
      return { name, file: '', format: 'GC-FID', sample: name, date: '', method: '', note: null, spectra: null, signals: [{ name: 'FID', unit: 'pA', t, y, names: [] }] };
    };
    const [standard, sample, blank] = lang === 'nl' ? ['Standaardmengsel', 'Monster A', 'Blanco'] : ['Standard mixture', 'Sample A', 'Blank'];
    const runs = [make(standard, 11, [310, 280, 420, 260, 300, 240], []), make(sample, 23, [190, 60, 145, 75, 210, 95], [[6.71, 70, 0.028, 0.012], [9.12, 130, 0.031, 0.012], [10.3, 48, 0.033, 0.012]]), make(blank, 37, [0, 0, 0, 0, 0, 0], [[9.12, 9, 0.031, 0.012]])];
    runs[0].signals[0].names = names.map((name, i) => ({ t: at[i], name }));
    return runs;
  },
  // Five standards, two samples and an internal standard, for the calibration curve. All invented; the amount that is injected varies a little.
  calibration(lang) {
    const nl = lang === 'nl', names = nl ? ['tolueen', 'fluorbenzeen (IS)', 'ethylbenzeen'] : ['toluene', 'fluorobenzene (IS)', 'ethylbenzene'], at = [3.42, 4.21, 5.18];
    const make = (name, seed, toluene, ethyl, dose) => {
      let s = seed;
      const random = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
      const n = 3361, t = Float64Array.from({ length: n }, (_, i) => i / 480), y = new Float64Array(n);
      const peaks = [[1.62, 900, 0.022], [at[0], 21 * toluene, 0.022], [at[1], 160, 0.023], [at[2], 19 * ethyl, 0.025]];
      for (let i = 0; i < n; i++) {
        y[i] = 12 + 0.35 * t[i] + (random() + random() + random() - 1.5) * 0.5;
        for (const [m, h, w] of peaks) y[i] += dose * h * Math.exp(-0.5 * ((t[i] - m) / w) ** 2);
      }
      return { name, file: '', format: 'GC-FID', sample: name, date: '', method: '', note: null, spectra: null, signals: [{ name: 'FID', unit: 'pA', t, y, names: [] }] };
    };
    const std = nl ? 'Standaard' : 'Standard', sample = nl ? 'Monster' : 'Sample';
    const runs = [[1, 0.97], [2, 1.05], [5, 0.94], [10, 1.02], [20, 0.99]].map(([c, dose], i) => make(`${std} ${c} mg/L`, 101 + i * 13, c, c * 0.5, dose));
    runs.push(make(`${sample} A`, 211, 7.3, 1.9, 1.06), make(`${sample} B (1:5)`, 223, 3.1, 6.2, 0.95));
    runs[0].signals[0].names = names.map((name, i) => ({ t: at[i], name }));
    return { runs, conc: [1, 2, 5, 10, 20], dilution: [1, 5], target: { name: names[0], t: at[0] }, internal: { name: names[1], t: at[1] }, second: { name: names[2], t: at[2] } };
  },
  // The line on the start screen: every peak is a kind of file.
  formats() {
    const list = [['.D', 1.1, 60], ['.ch', 2.05, 92], ['.uv', 2.75, 48], ['.ms', 3.6, 74], ['.dx', 4.9, 100], ['.cdf', 6.0, 66], ['.mzML', 6.95, 84], ['.arw', 7.7, 38], ['.txt', 8.6, 56], ['.csv', 9.25, 30]];
    const t = Float64Array.from({ length: 2001 }, (_, i) => i / 200);
    return { t, y: t.map((x) => list.reduce((s, [, m, h]) => s + h * Math.exp(-0.5 * ((x - m) / (x > m ? 0.085 : 0.055)) ** 2), 1.5 + 0.25 * x)), list };
  },
};
