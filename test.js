// node --test    (only invented data)
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const TOOL = require('./tool.js');
for (const f of ['kit-text', 'kit', 'read', 'calc', 'figure', 'example', 'text']) require(`./${f}.js`);
const read = (f) => fs.readFileSync(`${__dirname}/${f}`, 'utf8');

// ---------- files, made here byte by byte ----------

const near = (a, b, by = 1e-6) => assert.ok(Math.abs(a - b) <= by, `${a} is not ${b}`);
const bytes = (s) => new TextEncoder().encode(s);
const open = async (name, content) => (await Read.file(name, typeof content === 'string' ? bytes(content) : content))[0];
const refused = (name, content, code) => assert.rejects(Read.file(name, typeof content === 'string' ? bytes(content) : content), (e) => e instanceof ReadError && e.code === code);
const blank = (size) => { const b = new Uint8Array(size); return { b, d: new DataView(b.buffer) }; };
const pascal = ({ b, d }, at, s, wide) => { b[at] = s.length; [...s].forEach((c, i) => (wide ? d.setUint16(at + 1 + 2 * i, c.charCodeAt(0), true) : (b[at + 1 + i] = c.charCodeAt(0)))); };
const join = (...parts) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out; };
const u16 = (n) => [n >> 8 & 255, n & 255], i32 = (n) => [n >>> 24, n >> 16 & 255, n >> 8 & 255, n & 255], le = (list) => [...list].reverse();

function ch(version, data, { blocks = 13, from = 0, to = 60000, factor = 0.5, zero = 0 } = {}) {
  const f = blank(6144), wide = version.length === 3;
  pascal(f, 0, version, false);
  pascal(f, wide ? 858 : 24, 'Mix 1', wide); pascal(f, wide ? 4172 : 580, 'pA', wide); pascal(f, wide ? 4213 : 596, 'FID1A', wide);
  f.d.setInt32(264, blocks);
  for (const [at, v] of [[282, from], [286, to]]) ['8', '30', '130'].includes(version) ? f.d.setInt32(at, v) : f.d.setFloat32(at, v);
  f.d.setFloat64(wide ? 4732 : 644, factor); f.d.setFloat64(wide ? 4724 : 636, zero);
  return join(f.b.subarray(0, wide ? 6144 : (blocks - 1) * 512), Uint8Array.from(data));
}

test('Agilent .ch: steps, steps of steps and plain numbers', async () => {
  const stepped = [0x10, 4, ...u16(100), ...u16(-30), ...u16(-32768), ...i32(100000), ...u16(5)];
  const run = await open('a.ch', ch('130', stepped));
  const [s] = run.signals;
  assert.deepEqual([run.name, s.name, s.unit, [...s.y], s.t[0], s.t.at(-1)], ['Mix 1', 'FID1A', 'pA', [50, 35, 50000, 50002.5], 0, 1]);
  assert.deepEqual([...(await open('a.ch', ch('30', stepped, { blocks: 3 }))).signals[0].y], [50, 35, 50000, 50002.5]);
  const twice = [...u16(32767), 0, 0, ...i32(1000), ...u16(10), ...u16(5), ...u16(-20)];
  assert.deepEqual([...(await open('a.ch', ch('181', twice, { zero: 2 }))).signals[0].y], [502, 507, 514.5, 512]);
  assert.deepEqual([...(await open('a.ch', ch('81', twice, { blocks: 3 }))).signals[0].y], [500, 505, 512.5, 510]);
  const plain = new Uint8Array(new Float64Array([1, 2.5, 4]).buffer);
  for (const blocks of [13, 9]) assert.deepEqual([...(await open('a.ch', ch('179', plain, { blocks }))).signals[0].y], [0.5, 1.25, 2], 'some headers point to the wrong place');
});

function uv() {
  const head = blank(4096), body = blank(22);
  pascal(head, 0, '131', false); pascal(head, 858, 'Extract', true); head.d.setUint32(278, 2); head.d.setFloat64(3085, 0.1);
  body.d.setUint16(8, 200 * 20, true); body.d.setUint16(10, 204 * 20, true); body.d.setUint16(12, 2 * 20, true);
  const row = (ms, list) => { const h = body.b.slice(); new DataView(h.buffer).setUint32(4, ms, true); return join(h, Uint8Array.from(list)); };
  return join(head.b, row(0, [...le(u16(10)), ...le(u16(20)), ...le(u16(-5))]), row(60000, [...le(u16(-32768)), ...le(i32(70000)), ...le(u16(1)), ...le(u16(1))]));
}
test('Agilent .uv: one wavelength out of the spectra, the nearest one', async () => {
  const { spectra, name } = await open('DAD1.uv', uv());
  assert.equal(name, 'Extract');
  assert.deepEqual([...spectra.axis], [200, 202, 204]);
  const line = Read.slice(spectra, 202.6);
  assert.equal(line.at, 202);
  near(line.y[0], 3); near(line.y[1], 7000.1, 0.001); assert.deepEqual([...line.t], [0, 1]);
});

test('Agilent .ms: total and one m/z, with the packed numbers', async () => {
  const head = blank(512);
  head.b.set([1, 50, 0, 0]); pascal(head, 4, 'GC / MS Data File', false); pascal(head, 24, 'Oil', false);
  head.d.setUint16(322, 2, true); head.d.setUint16(266, 257);
  const scan = (ms, list) => { const n = list.length, w = 14 + 2 * n, s = blank(w * 2); s.d.setUint16(0, w); s.d.setInt32(2, ms); s.d.setUint16(12, n); list.forEach(([m, i], k) => { s.d.setUint16(18 + 4 * k, m * 20); s.d.setUint16(20 + 4 * k, i); }); s.d.setUint32(w * 2 - 4, 1000 + ms); return s.b; };
  const file = join(head.b, scan(0, [[91.1, 500], [57, 20]]), scan(60000, [[91, 0x4000 | 300]]));
  const run = await open('data.ms', file);
  assert.deepEqual([run.name, [...run.signals[0].y]], ['Oil', [1000, 61000]]);
  assert.deepEqual([...Read.slice(run.spectra, 91, 0.5).y], [500, 2400]);
  await refused('data.ms', file.subarray(0, 520), 'empty');
});

test('Agilent .dx: the names and units come from the list inside', async () => {
  const id = '0a1b', xml = `<ACMD><InjectionInfo><SampleName>A &amp; B</SampleName></InjectionInfo><Signals><Signal type="x"><TraceId>0A1B</TraceId><Description>DAD1A 254 nm</Description><Units>mAU</Units></Signal></Signals></ACMD>`;
  const files = [['injection.acmd', bytes(xml)], [`${id}.CH`, ch('179', new Uint8Array(new Float64Array([1, 2]).buffer))]], out = [], list = [];
  let at = 0;
  for (const [name, content] of files) {
    const n = bytes(name), l = blank(30), c = blank(46);
    l.d.setUint32(0, 0x04034b50, true); l.d.setUint16(26, n.length, true);
    c.d.setUint32(0, 0x02014b50, true); c.d.setUint32(20, content.length, true); c.d.setUint32(24, content.length, true); c.d.setUint16(28, n.length, true); c.d.setUint32(42, at, true);
    out.push(l.b, n, content); list.push(c.b, n); at += 30 + n.length + content.length;
  }
  const end = blank(22); end.d.setUint32(0, 0x06054b50, true); end.d.setUint16(10, 2, true); end.d.setUint32(16, at, true);
  const run = await open('a.dx', join(...out, ...list, end.b));
  assert.deepEqual([run.name, run.signals[0].name, run.signals[0].unit], ['A & B', 'DAD1A 254 nm', 'mAU']);
});

// A netCDF-3 file with fixed sizes only.
function cdf(about, vars) {
  const pad = (a) => [...a, ...Array((4 - a.length % 4) % 4).fill(0)], word = (s) => [...i32(s.length), ...pad(bytes(s))];
  const dims = vars.flatMap((v) => v.dims), wide = { 2: 1, 4: 4, 5: 4, 6: 8 };
  const attributes = [...i32(12), ...i32(Object.keys(about).length), ...Object.entries(about).flatMap(([k, v]) => [...word(k), ...i32(2), ...word(v)])];
  const build = (start) => {
    let at = start, dim = 0;
    const list = vars.flatMap((v) => { const size = Math.ceil(v.data.length * wide[v.type] / 4) * 4, r = [...word(v.name), ...i32(v.dims.length), ...v.dims.flatMap(() => i32(dim++)), ...i32(0), ...i32(0), ...i32(v.type), ...i32(size), ...i32(at)]; at += size; return r; });
    return [67, 68, 70, 1, ...i32(0), ...i32(10), ...i32(dims.length), ...dims.flatMap((n, i) => [...word(`d${i}`), ...i32(n)]), ...attributes, ...i32(11), ...i32(vars.length), ...list];
  };
  const number = (type, v) => { const f = blank(wide[type]); type === 4 ? f.d.setInt32(0, v) : type === 5 ? f.d.setFloat32(0, v) : f.d.setFloat64(0, v); return [...f.b]; };
  return Uint8Array.from([...build(build(0).length), ...vars.flatMap((v) => pad(v.type === 2 ? bytes(v.data) : v.data.flatMap((n) => number(v.type, n))))]);
}
test('AIA .cdf of a detector: seconds become minutes, and named peaks come along', async () => {
  const file = (unit) => cdf({ sample_name: 'Std', detector_unit: 'mV', retention_unit: unit, injection_date_time_stamp: '20260514093000+0200' }, [
    { name: 'ordinate_values', dims: [4], type: 5, data: [1, 2, 8, 2] }, { name: 'actual_sampling_interval', dims: [], type: 5, data: [30] }, { name: 'actual_delay_time', dims: [], type: 5, data: [60] },
    { name: 'peak_retention_time', dims: [1], type: 5, data: [120] }, { name: 'peak_name', dims: [1, 8], type: 2, data: 'toluene\0' }]);
  const run = await open('a.cdf', file('Seconds')), [s] = run.signals;
  assert.deepEqual([run.name, run.date, s.unit, [...s.t], [...s.y], s.names], ['Std', '2026-05-14 09:30', 'mV', [1, 1.5, 2, 2.5], [1, 2, 8, 2], [{ t: 2, name: 'toluene' }]]);
  assert.equal((await open('a.cdf', file('minutes'))).signals[0].t[0], 60);
  await refused('a.cdf', file('Seconds').subarray(0, 300), 'cutOff');
});
test('AIA .cdf of a mass spectrometer', async () => {
  const run = await open('ms.cdf', cdf({ experiment_title: 'Fire debris' }, [
    { name: 'scan_acquisition_time', dims: [2], type: 6, data: [60, 120] }, { name: 'total_intensity', dims: [2], type: 6, data: [30, 5] }, { name: 'scan_index', dims: [2], type: 4, data: [0, 2] },
    { name: 'point_count', dims: [2], type: 4, data: [2, 1] }, { name: 'mass_values', dims: [3], type: 5, data: [91, 105, 91] }, { name: 'intensity_values', dims: [3], type: 5, data: [10, 20, 5] }]));
  assert.deepEqual([[...run.signals[0].t], [...run.signals[0].y], [...Read.slice(run.spectra, 91, 0.5).y]], [[1, 2], [30, 5], [10, 5]]);
});

test('mzML: MS1 only, with and without zlib, seconds and minutes', async () => {
  const { deflateSync } = require('node:zlib');
  const list = (id, a, zip) => { const raw = Buffer.from(new Float64Array(a).buffer); return `<binaryDataArray encodedLength="0"><cvParam cvRef="MS" accession="MS:1000523"/>${zip ? '<cvParam cvRef="MS" accession="MS:1000574"/>' : ''}<cvParam cvRef="MS" accession="${id}"/><binary>${(zip ? deflateSync(raw) : raw).toString('base64')}</binary></binaryDataArray>`; };
  const spectrum = (level, time, unit, mz, int, zip) => `<spectrum index="0"><cvParam cvRef="MS" accession="MS:1000511" value="${level}"/><cvParam cvRef="MS" accession="MS:1000016" value="${time}" unitAccession="${unit}"/>${list('MS:1000514', mz, zip)}${list('MS:1000515', int, zip)}</spectrum>`;
  const file = `<?xml version="1.0"?><mzML><run id="r"><spectrumList count="3">${spectrum(1, 60, 'UO:0000010', [57, 91], [1, 2], true)}${spectrum(2, 61, 'UO:0000010', [57], [99])}${spectrum(1, 2, 'UO:0000031', [91], [7])}</spectrumList></run></mzML>`;
  const run = await open('x.mzML', file);
  assert.deepEqual([run.name, [...run.signals[0].t], [...run.signals[0].y], [...Read.slice(run.spectra, 91, 0.1).y]], ['x', [1, 2], [3, 7], [2, 7]]);
  await refused('x.mzML', file.replace('MS:1000574', 'MS:1002312'), 'numpress');
});

const rows = (n, line) => Array.from({ length: n }, (_, i) => line(i)).join('\r\n');
test('text: decimal commas, units, wavelength tables and a missing unit', async () => {
  const dutch = await open('a.txt', `Tijd (min)\tSignaal (mAU)\r\n${rows(12, (i) => `${i},5\t-${i},25`)}`);
  assert.deepEqual([dutch.note, dutch.signals[0].unit, dutch.signals[0].t[1], dutch.signals[0].y[1]], [null, 'mAU', 1.5, -1.25]);
  const seconds = await open('a.csv', `time (s),FID1 (pA),FID2 (pA)\n${rows(12, (i) => `${i * 30},${i}.5,1e${i % 3}`)}`);
  assert.deepEqual([seconds.signals.map((s) => s.name), seconds.signals[0].t[2], seconds.signals[1].y[2]], [['FID1', 'FID2'], 1, 100]);
  assert.equal((await open('a.csv', rows(12, (i) => `${i},${i}`))).note, 'guessMinutes');
  const guessed = await open('a.csv', rows(12, (i) => `${i * 60},${i}`));
  assert.deepEqual([guessed.note, guessed.signals[0].t[2]], ['guessSeconds', 2]);
  const table = await open('d.csv', `Time (min),220,240,260,280,300\n${rows(12, (i) => `${i},1,2,${i},4,5`)}`);
  assert.deepEqual([[...table.spectra.axis], Read.slice(table.spectra, 260).y[5]], [[220, 240, 260, 280, 300], 5]);
});
test('Shimadzu ASCII: every channel, with its multiplier', async () => {
  const part = (n, nm) => `[LC Chromatogram(Detector A-Ch${n})]\r\nIntensity Units\tmV\r\nIntensity Multiplier\t0,001\r\nWavelength(nm)\t${nm}\r\nR.Time (min)\tIntensity\r\n0,00\t1000\r\n0,01\t2500\r\n\r\n`;
  const run = await open('s.txt', `[Header]\r\nApplication Name\tLabSolutions\r\n\r\n[Sample Information]\r\nSample Name\tCola\r\n\r\n${part(1, 254)}${part(2, 280)}`);
  assert.deepEqual([run.name, run.signals.map((s) => s.name), [...run.signals[1].y]], ['Cola', ['Detector A-Ch1 254 nm', 'Detector A-Ch2 280 nm'], [1, 2.5]]);
});
test('files that cannot be read say why', async () => {
  await refused('a.txt', '', 'empty');
  await refused('a.txt', 'dear diary\nno numbers here\n', 'noTable');
  await refused('a.txt', rows(12, (i) => `${-i}\t${i}`), 'noTime');
  await refused('a.lcd', Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0, 0, 0]), 'shimadzuRaw');
  await refused('a.raw', Uint8Array.from([1, 0xa1, 70, 0, 105, 0, 110, 0]), 'thermoRaw');
  await refused('a.bin', Uint8Array.from([7, 0, 0, 0, 9]), 'unknown');
});

// ---------- peaks and figure ----------

const line = (list, n = 6001, base = () => 0) => { const t = Float64Array.from({ length: n }, (_, i) => i / 600); return { t, y: t.map((x) => list.reduce((s, [m, h, w]) => s + h * Math.exp(-0.5 * ((x - m) / w) ** 2), base(x))) }; };
const share = (a, b) => Math.abs(a / b - 1);
test('a peak of known shape gets the right time, height, area and width; on a sloping baseline the area is a little less exact', () => {
  for (const [slope, by] of [[0, 0.01], [2, 0.05]]) {
    const { t, y } = line([[4.0003, 100, 0.03], [7, 40, 0.05]], 6001, (x) => 20 + slope * x), found = Calc.peaks(t, y);
    assert.equal(found.length, 2);
    [[4.0003, 100, 0.03], [7, 40, 0.05]].forEach(([m, h, w], i) => {
      const p = found[i];
      near(p.t, m, 0.002);
      assert.ok(share(p.height, h) < 0.01 && share(p.area, h * w * Math.sqrt(2 * Math.PI) * 60) < by && share(p.width, 2.3548 * w) < 0.03, JSON.stringify(p));
    });
  }
});
test('overlapping peaks are split at the valley and share a baseline', () => {
  const { t, y } = line([[5, 100, 0.04], [5.15, 60, 0.04]]), [a, b, ...more] = Calc.peaks(t, y);
  assert.equal(more.length, 0);
  assert.equal(a.to, b.from);
  assert.deepEqual(a.base, b.base);
  assert.ok(share(a.area + b.area, 160 * 0.04 * Math.sqrt(2 * Math.PI) * 60) < 0.01);
});
test('noise is not a peak: the example has six, nine and one', () => {
  assert.deepEqual(Example.runs('nl').map((r) => Calc.peaks(r.signals[0].t, r.signals[0].y, { from: 2.5, to: 13 }).length), [6, 9, 1]);
  const [{ signals: [blank] }] = Example.runs('en').slice(2);
  assert.equal(Calc.peaks(blank.t, blank.y, { from: 4, to: 6 }).length, 0);
  assert.deepEqual(Calc.peaks([0, 1, 2], [1, 2, 1]), []);
});
test('axis numbers are round, and thinning a long run keeps its highest point', () => {
  assert.deepEqual(Calc.ticks(0, 10, 5).at, [0, 2, 4, 6, 8, 10]);
  const { t, y } = line([[5.0017, 100, 0.002]]), kept = Calc.thin(t, y, 0, 10, 50);
  assert.ok(kept.length <= 220);
  assert.equal(Math.max(...kept.map((i) => y[i])), Math.max(...y));
});
test('calibration line: the published results of the R package chemCal, with and without weights', () => {
  const x = [0, 10, 20, 30, 40, 50], six = (v) => Number(v.toPrecision(7));
  const one = Calc.fit(x, [4, 21.2, 44.6, 61.8, 78, 105.2]), all = (p) => [p.x, p.se, p.half].map(six);
  assert.deepEqual(all(Calc.predict(one, 15)), [6.09381, 1.767278, 4.906751]);
  assert.deepEqual(all(Calc.predict(one, 90)), [43.93983, 1.767747, 4.908053]);
  assert.deepEqual(all(Calc.predict(one, 90, 5)), [43.93983, 1.141204, 3.168489]);
  const groups = [[4, 3, 4, 5, 4], [22, 20, 21, 22, 21], [44, 46, 45, 44, 44], [60, 63, 60, 63, 63], [75, 81, 79, 78, 77], [104, 109, 107, 101, 105]], mean = (a) => a.reduce((p, q) => p + q) / a.length;
  const weights = groups.map((g) => { const m = mean(g), s = Number(Math.sqrt(g.reduce((p, v) => p + (v - m) ** 2, 0) / 4).toFixed(2)); return Number((1 / s ** 2).toFixed(3)); });
  const weighted = Calc.fit(x, groups.map(mean), weights);
  assert.deepEqual(all(Calc.predict(weighted, 15, 1, 1.67)), [5.865367, 0.8926109, 2.478285]);
  assert.deepEqual(all(Calc.predict(weighted, 90, 1, 0.145)), [44.06025, 2.829162, 7.855012]);
  assert.deepEqual([1, 2, 3, 5, 10, 30].map((n) => Number(Calc.student(n).toFixed(3))), [12.706, 4.303, 3.182, 2.571, 2.228, 2.042]);
  assert.equal(Calc.fit([1, 1, 1], [1, 2, 3]), null);
});
test('calibration example: from the curve back to the invented amounts, better with the internal standard', () => {
  const { runs: list, conc, dilution, target, internal } = Example.calibration('nl');
  const areas = (g) => list.map((r) => Calc.peakAt(r.signals[0].t, r.signals[0].y, g.t, 0.05, 1).area), a = areas(target), b = areas(internal);
  const off = (y) => { const f = Calc.fit(conc, y.slice(0, 5)); return [7.3, 3.1].map((c, i) => Math.abs(Calc.predict(f, y[5 + i]).x / c - 1)); };
  const plain = off(a), ratio = off(a.map((v, i) => v / b[i]));
  assert.deepEqual(dilution, [1, 5]);
  assert.ok(Math.max(...ratio) < 0.02 && Math.max(...plain) > 0.03, JSON.stringify({ plain, ratio }));
});
test('a small peak next to a very high one is still found, and only near the right time', () => {
  const { t, y } = line([[2, 10000, 0.03], [5, 20, 0.03]]);
  assert.equal(Calc.peaks(t, y).length, 1);
  assert.ok(share(Calc.peakAt(t, y, 5.02, 0.05, 1).height, 20) < 0.01);
  assert.equal(Calc.peakAt(t, y, 5.2, 0.05, 1), null);
});
test('figure: names are escaped, a click finds the time, and PNG carries its size', () => {
  const { t, y } = line([[5, 100, 0.05]]);
  const f = Figure.draw([{ t, y, shift: 0, slot: 0, name: '<b>&"', peaks: [{ t: 5, top: 100, label: '<i>', base: null, id: 0 }] }], { from: 0, to: 10, low: null, high: null, mode: 'overlay', gap: 100, scale: 'raw' },
    { W: 600, H: 300, font: 12, line: 1, ink: '#000', dim: '#555', rule: '#ddd', surface: '#fff', colors: Figure.LIGHT, legend: true, title: 'a<b', xTitle: 't', yTitle: 'y', number: (v, d) => v.toFixed(d), family: 'Arial' });
  assert.doesNotMatch(f.svg, /<b>|<i>|NaN|undefined/);
  assert.match(f.svg, /&lt;i&gt;/);
  near(f.toTime(f.spots[0].x), 5, 1e-6);
  const png = Figure.pngSize(new Uint8Array(40), 300);
  assert.equal(png.length, 61);
  assert.equal(new DataView(png.buffer).getUint32(41), 11811); // points per metre
});

// ---------- the same in every tool: keep these ----------

test('tables: separators, quotes and numbers', () => {
  assert.deepEqual(Kit.parseCsv('\uFEFFa;b\r\n"x;1";"say ""hi"""\r\n\r\n'), [['a', 'b'], ['x;1', 'say "hi"']]);
  assert.deepEqual(Kit.parseCsv('a,b\n1,\n'), [['a', 'b'], ['1', '']]);
  assert.deepEqual(['12,4', '1.234,5', '1,234.5', '1.234.567', '-0.5', '1e-3', 'A1', '', '1,2,3'].map(Kit.number), [12.4, 1234.5, 1234.5, 1234567, -0.5, 0.001, null, null, null]);
  assert.equal(Kit.toCsv([['a;b', 1.5, '=1+1', '-3', null]], 'nl'), `\uFEFF"a;b";1,5;'=1+1;-3;\r\n`);
  assert.ok(Kit.isNewer('1.10.0', '1.9.3') && !Kit.isNewer('1.0.0', '1.0.0') && !Kit.isNewer('0.9.9', '1.0.0'));
});

test('Dutch and English have the same texts, and every text that is used exists', () => {
  const gaps = (s) => [...JSON.stringify(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
  for (const T of [TEXT, KIT_TEXT]) {
    assert.deepEqual(Object.keys(T.nl).sort(), Object.keys(T.en).sort());
    for (const k of Object.keys(T.nl)) {
      assert.deepEqual(gaps(T.nl[k]), gaps(T.en[k]), k);
      assert.equal(Array.isArray(T.nl[k]) && T.nl[k].length, Array.isArray(T.en[k]) && T.en[k].length, k);
    }
  }
  const source = read('index.html') + read('app.js') + read('cal.js') + read('kit.js');
  for (const [, k] of source.matchAll(/(?:data-t="|\bt\(')(\w+)["']/g)) if (!k.endsWith('_')) assert.ok(k in TEXT.nl || k in KIT_TEXT.nl, k);
});

test('every element that the code asks for is on the page', () => {
  const html = read('index.html');
  for (const [, id] of (read('app.js') + read('cal.js') + read('kit.js')).matchAll(/\$\('([\w-]+)'\)/g)) assert.ok(html.includes(`id="${id}"`), id);
});

test('the build is one file that loads nothing from elsewhere', () => {
  execFileSync(process.execPath, [`${__dirname}/build.js`]);
  const html = read(`dist/${TOOL.file}`);
  assert.match(html, /Content-Security-Policy" content="default-src 'none'/);
  assert.doesNotMatch(html, /<script[^>]+src=|<link[^>]+href="(?!data:)|@import/);
});
