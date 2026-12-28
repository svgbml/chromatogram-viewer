'use strict';
// The screen. Reading is in read.js, peaks in calc.js and the drawing in figure.js.
const runs = [], lines = []; // a line is one signal of a run, with everything the person chose for it
let chosen = null, message = null, errors = [], range = null, low = null, high = null, drawn = null, nextId = 1, exampleOpen = false;
const look = { mode: 'overlay', gap: 100, scale: null, labels: 'best', smallest: 1 };
const fig = { title: '', width: 16, height: 9, font: 9, legend: true, bw: false, grid: false, ...recall('figure', {}) };

const shown = () => lines.filter((l) => l.on);
const decimal = (s) => { const v = Kit.number(s); return v !== null && Number.isFinite(v) ? v : null; };
const fixed = (v, d) => v.toLocaleString(lang === 'nl' ? 'nl-NL' : 'en-GB', { minimumFractionDigits: d, maximumFractionDigits: d, useGrouping: false }).replace(/^-(?=[0.,]*$)/, '');
const amount = (v) => fixed(v, Math.max(0, Math.min(6, 3 - Math.floor(Math.log10(Math.abs(v) || 1)))));
const plainNumber = (v) => (v === null ? '' : String(Number(v.toPrecision(5))).replace('.', lang === 'nl' ? ',' : '.'));

// ---------- names and colours ----------
function short(name) { // 'DAD1A,Sig=210,4  Ref=off' becomes 'DAD1A 210 nm'
  const m = name.match(/^([^,=]*?)\s*,?\s*Sig=(\d+(?:\.\d+)?)/);
  return m ? `${m[1]} ${Number(m[2])} nm`.trim() : name;
}
function label(line) {
  if (line.label) return line.label;
  const on = line.on ? shown() : [...shown(), line], several = new Set(on.map((l) => l.run)).size > 1;
  if (!several) return on.length > 1 ? short(line.name) : line.run.name;
  const twice = on.some((l) => l !== line && l.run === line.run) || on.some((l) => l !== line && l.run.name === line.run.name) || new Set(on.map((l) => short(l.name))).size > 1;
  return twice ? `${line.run.name}, ${short(line.name)}` : line.run.name;
}
function turn(line, on) {
  line.on = on;
  if (on && line.slot === null) { const used = lines.map((l) => l.slot); let s = 0; while (used.includes(s)) s++; line.slot = s; }
  if (on && !chosen) chosen = line;
  if (!on && chosen === line) chosen = shown()[0] ?? null;
}
function addLine(run, signal) {
  const line = { id: nextId++, run, name: signal.name, unit: signal.unit, t: signal.t, y: signal.y, given: [...(signal.names ?? [])], removed: [], label: '', shift: 0, on: false, slot: null };
  lines.push(line);
  return line;
}

// ---------- opening ----------
function addRun(run) {
  const same = shown().map((l) => short(l.name)); // the signals that are on in the runs that are already open
  runs.push(run);
  let mine = run.signals.map((s) => addLine(run, s));
  if (!mine.length) {
    const s = run.spectra[0], full = s.kind === 'uv' && !(s.axis[0] <= 254 && s.axis.at(-1) >= 254);
    mine = [addSlice(run, s, full ? s.axis[s.axis.length >> 1] : 254, 0)];
  }
  const alike = mine.filter((l) => same.includes(short(l.name)));
  for (const l of alike.length ? alike : mine.slice(0, 1)) turn(l, true);
}
function addSlice(run, spectra, at, margin) {
  const s = Read.slice(spectra, at, margin);
  const line = addLine(run, { name: spectra.kind === 'uv' ? `${Number(s.at.toFixed(1))} nm` : `m/z ${Number(at.toFixed(4))}`, unit: spectra.kind === 'uv' ? spectra.unit : '', t: s.t, y: s.y });
  line.slice = { kind: spectra.kind, at, margin }; // so that the calibration can take the same slice from other runs
  return line;
}
const pause = () => new Promise((r) => { setTimeout(r); });
async function open(list, fromFolder = false) {
  if (exampleOpen) { runs.length = lines.length = 0; chosen = null; range = low = high = null; exampleOpen = false; forgetCal(); }
  errors = [];
  const before = runs.length, together = new Map();
  for (const file of list) {
    const path = file.where || file.webkitRelativePath || file.name, dir = path.split('/').slice(0, -1), d = dir.findIndex((p) => /\.d$/i.test(p));
    // In a .D folder only the signals count, not the methods and reports next to them.
    if (d >= 0 && (d !== dir.length - 1 || !/\.(ch|uv|ms)$/i.test(file.name))) continue;
    if (fromFolder && d < 0 && !/\.(ch|uv|ms|dx|cdf|mzml|arw|txt|csv|tsv|asc)$/i.test(file.name)) continue;
    message = ['reading', { name: file.name }];
    $('status').textContent = t(...message);
    await pause();
    let found;
    try { found = await Read.file(file.name, new Uint8Array(await file.arrayBuffer())); } catch (e) {
      // A folder can hold anything, so only mention files that are chromatograms but cannot be opened.
      if (!fromFolder || !['unknown', 'noTable', 'noTime', 'empty'].includes(e.code)) errors.push([file.name, `e_${e instanceof ReadError ? e.code : 'other'}`]);
      continue;
    }
    for (const run of found) {
      run.spectra = run.spectra ? [run.spectra] : [];
      // The channels of one injection belong together: same .D folder, or same sample and moment.
      const key = d >= 0 ? dir.join('/') : /\.(ch|uv)/.test(run.format) && run.date ? [run.sample, run.date, run.method].join('|') : null, other = key && together.get(key);
      if (other) { other.signals.push(...run.signals); other.spectra.push(...run.spectra); if (!other.sample && run.sample) other.name = other.sample = run.sample; continue; }
      if (d >= 0 && !run.sample) run.name = dir.at(-1).replace(/\.d$/i, '');
      if (d >= 0) run.file = dir.at(-1);
      if (key) together.set(key, run); else together.set(run, run);
    }
  }
  for (const run of together.values()) { run.signals.sort((a, b) => (a.name < b.name ? -1 : 1)); addRun(run); }
  if (fromFolder && !together.size && !errors.length) errors.push([list[0] ? (list[0].where || list[0].webkitRelativePath || list[0].name).split('/')[0] : '', 'e_folder']);
  const n = runs.length;
  message = n > before || n ? [n === 1 ? 'openedOne' : 'opened', { n }] : null;
  if (look.labels === 'best' && runs.length === before + together.size && !before) range = null;
  render();
}
// Dropped folders do not come through as files. The browser only lets us look at them during the drop itself.
let dropped = null;
async function unfold(entry, dir = '') {
  if (entry.kind === 'file') { const f = await entry.getFile(); f.where = dir + entry.name; return [f]; }
  if (entry.kind === 'directory') { const out = []; for await (const e of entry.values()) out.push(...await unfold(e, `${dir}${entry.name}/`)); return out; }
  if (entry.isFile) { const f = await new Promise((yes, no) => { entry.file(yes, no); }); f.where = dir + entry.name; return [f]; }
  const reader = entry.createReader(), all = [];
  for (;;) { const some = await new Promise((yes, no) => { reader.readEntries(yes, no); }); if (!some.length) break; all.push(...some); }
  const out = [];
  for (const e of all) out.push(...await unfold(e, `${dir}${entry.name}/`));
  return out;
}
addEventListener('drop', (e) => {
  const items = [...(e.dataTransfer?.items ?? [])], entries = items.map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
  // Chrome cannot list a dropped folder with the old way on a page that was opened from disk; the new way does work there.
  dropped = entries.some((x) => x.isDirectory) ? { entries, handles: items.map((i) => i.getAsFileSystemHandle?.()) } : null;
}, true);
onFiles(async (files) => {
  if (!dropped) return open(files);
  const { entries, handles } = dropped, list = [];
  dropped = null;
  const ready = (await Promise.all(handles).catch(() => [])).filter(Boolean);
  for (const e of ready.length ? ready : entries) list.push(...await unfold(e));
  await open(list, true);
});
$('folder').onchange = async (e) => { const list = [...e.target.files]; e.target.value = ''; if (list.length) { seal(); await open(list, true); } };

// ---------- what is on the chart ----------
function whole() {
  const on = shown();
  return on.length ? { from: Math.min(...on.map((l) => l.t[0] + l.shift)), to: Math.max(...on.map((l) => l.t.at(-1) + l.shift)) } : { from: 0, to: 1 };
}
const units = () => [...new Set(shown().map((l) => l.unit))];
const scale = () => look.scale ?? (units().length > 1 ? 'pct' : 'raw');
const view = () => ({ ...(range ?? whole()), low, high, mode: look.mode, gap: look.gap, scale: scale() });
const near = (list, p) => list.find((g) => Math.abs((g.t ?? g) - p.t) <= Math.max(0.02, p.width / 2));
function peaksOf(line) {
  const { from, to } = range ?? whole(), key = [from - line.shift, to - line.shift, look.smallest].join();
  if (line.key !== key) { line.key = key; line.found = Calc.peaks(line.t, line.y, { from: from - line.shift, to: to - line.shift, smallest: look.smallest }); }
  return line.found.map((p) => ({ ...p, name: near(line.given, p)?.name ?? '', out: !!near(line.removed, p) }));
}
function tag(p) {
  const time = fixed(p.t, 2), kind = look.labels;
  return kind === 'none' ? '' : kind === 'time' ? time : kind === 'name' ? p.name : kind === 'both' ? (p.name ? `${p.name} ${time}` : time) : p.name || time;
}
function traces(screen) {
  return shown().map((l) => ({ t: l.t, y: l.y, shift: l.shift, slot: l.slot, name: label(l),
    // Over each other only the chosen line gets labels; stacked, every line has room for its own.
    peaks: look.mode === 'stack' || l === chosen ? peaksOf(l).filter((p) => !p.out).map((p) => ({ t: p.t, top: p.top, label: tag(p), base: screen && l === chosen ? p.base : null, id: p.t })) : [] }));
}
function words() {
  const u = units(), signal = scale() === 'pct' ? t('axisPct') : `${t('axisSignal')}${u.length === 1 && u[0] ? ` (${u[0]})` : ''}`;
  return { xTitle: t('axisTime'), yTitle: look.mode === 'stack' && shown().length > 1 ? t('axisStack') : signal, number: fixed, alt: t('alt', { n: shown().length }) };
}
const dark = () => { const own = document.documentElement.dataset.theme; return own ? own === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches; };
function draw() {
  if (!runs.length) return;
  const on = shown(), box = $('plot'), W = box.clientWidth, H = box.clientHeight, d = dark();
  if (!W) return;
  $('mixed').hidden = !(units().length > 1 && scale() === 'raw' && look.mode === 'overlay');
  drawn = on.length ? Figure.draw(traces(true), view(), { W, H, font: W < 600 ? 11 : 13, line: 1.5, ink: d ? '#efefef' : '#191919', dim: d ? '#9c9c9c' : '#666', rule: d ? '#2f2f2f' : '#e6e6e6', surface: d ? '#191919' : '#fff',
    colors: d ? Figure.DARK : Figure.LIGHT, grid: true, legend: true, family: 'Segoe UI, system-ui, sans-serif', id: 'Screen', ...words() }) : null;
  $('chart').innerHTML = drawn?.svg ?? ''; // figure.js escapes every name
  $('under').textContent = !on.length ? t('nothingOn') : (drawn.hidden ? t('hiddenLabels', { n: drawn.hidden }) + ' ' : '') + t('hintZoom');
  const v = view();
  for (const [id, value] of [['from', Math.round(v.from * 100) / 100], ['until', Math.round(v.to * 100) / 100], ['low', low], ['high', high]]) if (document.activeElement !== $(id)) $(id).value = plainNumber(value);
}

// ---------- the lists ----------
const pic = (line) => { const p = Figure.pen(line.slot ?? 0, { colors: dark() ? Figure.DARK : Figure.LIGHT }), span = el('span'); span.innerHTML = `<svg viewBox="0 0 35 12" aria-hidden="true"><path d="M0 6h35" stroke="${p.color}" stroke-width="3" stroke-dasharray="${p.dash}"/></svg>`; return span.firstChild; };
function renderRuns() {
  $('runs').replaceChildren(...runs.map((run) => {
    const mine = lines.filter((l) => l.run === run), on = mine.filter((l) => l.on), off = mine.filter((l) => !l.on);
    const about = [run.file, run.format, run.date, run.method].filter((s, i, a) => s && a.indexOf(s) === i).join('; ');
    const box = el('div', { className: 'run' }, el('div', { className: 'head' }, el('div', {}, el('h3', {}, run.name), el('div', { className: 'dim' }, about)),
      el('button', { type: 'button', className: 'small', onclick: () => { runs.splice(runs.indexOf(run), 1); for (const l of mine) { turn(l, false); lines.splice(lines.indexOf(l), 1); } message = runs.length ? [runs.length === 1 ? 'openedOne' : 'opened', { n: runs.length }] : null; if (!runs.length) { range = low = high = null; } render(); } }, t('remove'))));
    if (run.note) box.append(el('div', { className: 'more' }, el('span', { className: 'warn' }, t(run.note)), el('button', { type: 'button', className: 'small', onclick: () => {
      const f = run.note === 'guessSeconds' ? 60 : 1 / 60, times = new Set([...mine.map((l) => l.t), ...run.spectra.map((s) => s.t)]);
      for (const a of times) for (let i = 0; i < a.length; i++) a[i] *= f;
      for (const l of mine) { l.key = l.wholeKey = null; l.given = l.given.map((g) => ({ ...g, t: g.t * f })); l.removed = []; }
      run.note = run.note === 'guessSeconds' ? 'guessMinutes' : 'guessSeconds'; range = null; render();
    } }, t('swapUnit'))));
    for (const l of on) {
      const name = el('input', { type: 'text', value: l.label, placeholder: label(l), oninput: (e) => { l.label = e.target.value.trim(); draw(); renderTitle(); } });
      name.setAttribute('aria-label', t('lineName'));
      const shift = el('input', { type: 'text', inputMode: 'decimal', className: 'shift', value: plainNumber(l.shift), onchange: (e) => { l.shift = decimal(e.target.value) ?? 0; e.target.value = plainNumber(l.shift); draw(); renderPeaks(); if (cal.on) renderCal(); },
        onkeydown: (e) => { const d = { ArrowUp: 0.01, ArrowDown: -0.01 }[e.key]; if (d) { e.preventDefault(); l.shift = Math.round(((decimal(e.target.value) ?? 0) + d) * 1000) / 1000; e.target.value = plainNumber(l.shift); draw(); renderPeaks(); if (cal.on) renderCal(); } } });
      shift.setAttribute('aria-label', t('shiftLabel', { name: label(l) }));
      const check = el('input', { type: 'checkbox', checked: true, onchange: () => { turn(l, false); render(); } });
      check.setAttribute('aria-label', t('showLine', { name: label(l) }));
      const pick = el('button', { type: 'button', className: 'small', onclick: () => { chosen = l; render(); $('peaks').scrollIntoView({ block: 'nearest' }); } }, t('pickPeaks'));
      pick.setAttribute('aria-pressed', String(l === chosen));
      box.append(el('div', { className: `line${l === chosen ? ' chosen' : ''}` }, check, pic(l), name, el('label', { className: 'move' }, t('shift'), shift), pick));
    }
    if (off.length) box.append(el('div', { className: 'off' }, ...off.map((l) => el('button', { type: 'button', onclick: () => { turn(l, true); render(); } }, `+ ${short(l.name)}`))));
    for (const s of run.spectra) {
      const uv = s.kind === 'uv', at = el('input', { type: 'text', inputMode: 'decimal' }), margin = el('input', { type: 'text', inputMode: 'decimal', value: plainNumber(0.5) });
      at.setAttribute('aria-label', t(uv ? 'addWave' : 'addMass')); margin.setAttribute('aria-label', t('plusMinus'));
      const add = () => { const v = decimal(at.value), m = decimal(margin.value) ?? 0.5; if (v === null || v <= 0) return at.focus(); turn(addSlice(run, s, v, Math.abs(m)), true); render(); };
      at.onkeydown = margin.onkeydown = (e) => { if (e.key === 'Enter') add(); };
      box.append(el('div', { className: 'more' }, el('span', {}, uv ? t('spectraUv', { a: num(s.axis[0], 0), b: num(s.axis.at(-1), 0) }) : t('spectraMs')), at, ...(uv ? ['nm'] : ['±', margin]), el('button', { type: 'button', className: 'small', onclick: add }, t('add'))));
    }
    return box;
  }));
}
function renderTitle() { $('peaksTitle').textContent = chosen ? t('peaksOf', { name: label(chosen) }) : ''; }
function renderPeaks() {
  $('peaks').hidden = !chosen;
  renderTitle();
  if (!chosen) return;
  const list = peaksOf(chosen), sum = list.reduce((s, p) => s + (p.out ? 0 : p.area), 0);
  $('areaHead').textContent = `${t('area')} (${chosen.unit ? chosen.unit + '·' : ''}s)`;
  $('noPeaks').hidden = list.length > 0;
  $('share').disabled = !list.some((p) => p.name) || shown().length < 2;
  $('savePeaks').disabled = !shown().length;
  $('rows').replaceChildren(...list.map((p) => {
    const at = fixed(p.t, 3), check = el('input', { type: 'checkbox', checked: !p.out, onchange: () => { flip(chosen, p); } });
    check.setAttribute('aria-label', t('peakShow', { t: at }));
    const name = el('input', { type: 'text', value: p.name, oninput: (e) => { rename(chosen, p, e.target.value.trim()); draw(); if (cal.on) calSoon(); $('share').disabled = !peaksOf(chosen).some((q) => q.name) || shown().length < 2; } });
    name.setAttribute('aria-label', t('peakName', { t: at }));
    return el('tr', { className: p.out ? 'out' : '' }, el('td', {}, check), el('td', { className: 'n' }, at), el('td', {}, name), ...[amount(p.height), amount(p.area), p.out ? '' : fixed(p.area / sum * 100, 1), fixed(p.width, 3)].map((s) => el('td', { className: 'n' }, s)));
  }));
}
function rename(line, p, name) {
  line.given = line.given.filter((g) => !near([g], p)); if (name) line.given.push({ t: p.t, name });
  const g = cal.targets.find((q) => q.signal === short(line.name) && Math.abs(q.t - p.t - line.shift) <= cal.margin);
  if (g) g.name = name;
}
function flip(line, p) {
  const back = near(line.removed, p) !== undefined;
  line.removed = back ? line.removed.filter((r) => !near([r], p)) : [...line.removed, p.t];
  draw(); renderPeaks();
}
function render() { // called at the start and after every larger change; also by kit.js after a change of language
  const some = runs.length > 0;
  $('start').hidden = some;
  $('work').hidden = !some;
  $('clear').disabled = !some && !errors.length;
  $('status').textContent = message ? t(...message) : '';
  $('errors').hidden = !errors.length;
  $('errors').replaceChildren(...errors.map(([name, why]) => el('li', {}, `${name}: ${t(why)}`)));
  for (const id of ['use', 'kinds']) $(id).replaceChildren(...TEXT[lang][id === 'use' ? 'use' : 'kinds'].map((s) => el('li', {}, s)));
  if (!some) return renderStart();
  for (const r of document.querySelectorAll('[name=mode]')) r.checked = r.value === look.mode;
  for (const r of document.querySelectorAll('[name=scale]')) r.checked = r.value === scale();
  $('gap').value = look.gap;
  $('gapField').hidden = look.mode !== 'stack';
  $('labels').replaceChildren(...['best', 'time', 'name', 'both', 'none'].map((k) => el('option', { value: k, selected: k === look.labels }, t('label_' + k))));
  $('smallest').value = plainNumber(look.smallest);
  draw(); renderRuns(); renderPeaks(); renderCal();
  if ($('export').open) preview();
}
function renderStart() {
  const { t: x, y, list } = Example.formats(), W = Math.max(360, $('formats').clientWidth || 1200), H = W < 700 ? 190 : 270, X = (v) => v / 10 * W, Y = (v) => H - 14 - v / 128 * (H - 20), size = W < 700 ? 12 : 19;
  $('formats').innerHTML = `<svg viewBox="0 0 ${W} ${H}" font-size="${size}"><path class="draw" pathLength="1" d="${[...x].map((v, i) => `${i ? 'L' : 'M'}${X(v).toFixed(1)} ${Y(y[i]).toFixed(1)}`).join('')}" fill="none" stroke="var(--pen)" stroke-width="2.2" stroke-linejoin="round"/>${list.map(([s, m, h]) => `<text x="${X(m).toFixed(1)}" y="${(Y(h + 2) - size * 0.5).toFixed(1)}" text-anchor="middle" fill="var(--ink)">${s}</text>`).join('')}</svg>`;
}

// ---------- the controls above the chart ----------
for (const r of document.querySelectorAll('[name=mode]')) r.onchange = () => { look.mode = r.value; low = high = null; render(); };
for (const r of document.querySelectorAll('[name=scale]')) r.onchange = () => { look.scale = r.value; low = high = null; render(); };
$('gap').oninput = () => { look.gap = Number($('gap').value); draw(); };
function setRange(from, to) {
  const all = whole();
  from = Math.max(all.from, from); to = Math.min(all.to, to);
  if (to - from > (all.to - all.from) * 1e-4) range = from <= all.from && to >= all.to ? null : { from, to };
  draw(); renderPeaks();
}
$('from').onchange = $('until').onchange = () => { const v = view(); document.activeElement?.blur(); setRange(decimal($('from').value) ?? v.from, decimal($('until').value) ?? v.to); };
$('low').onchange = $('high').onchange = () => { low = decimal($('low').value); high = decimal($('high').value); if (low !== null && high !== null && high <= low) high = null; document.activeElement?.blur(); draw(); };
const reset = () => { range = low = high = null; draw(); renderPeaks(); };
$('whole').onclick = reset;
$('labels').onchange = () => { look.labels = $('labels').value; draw(); };
$('smallest').onchange = () => { look.smallest = Math.min(100, Math.max(0, decimal($('smallest').value) ?? 1)); $('smallest').value = plainNumber(look.smallest); draw(); renderPeaks(); if (cal.on) renderCal(); };
$('share').onclick = () => {
  const margin = 0.05, named = peaksOf(chosen).filter((p) => p.name && !p.out);
  let n = 0;
  for (const l of shown()) if (l !== chosen) for (const p of peaksOf(l)) {
    const q = named.filter((k) => Math.abs(k.t + chosen.shift - p.t - l.shift) <= margin).sort((a, b) => Math.abs(a.t + chosen.shift - p.t - l.shift) - Math.abs(b.t + chosen.shift - p.t - l.shift))[0];
    if (q && !p.name) { rename(l, p, q.name); n++; }
  }
  message = ['shared', { n, d: fixed(margin, 2) }];
  render();
};
$('savePeaks').onclick = () => download(t('outPeaks'), Kit.toCsv([['run', 'line', 'time', 'name', 'height', 'area', 'areaPct', 'width'].map((k) => t(k)), ...shown().flatMap((l) => {
  const list = peaksOf(l).filter((p) => !p.out), sum = list.reduce((s, p) => s + p.area, 0), r = (v, d) => Number(v.toPrecision(d));
  return list.map((p) => [l.run.name, short(l.name) + (l.unit ? ` (${l.unit})` : ''), Number(p.t.toFixed(4)), p.name, r(p.height, 6), r(p.area, 6), Number((p.area / sum * 100).toFixed(2)), Number(p.width.toFixed(4))]);
})], lang));

// ---------- mouse and touch on the chart ----------
let drag = null;
const spot = (e) => { const b = $('plot').getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
$('plot').onpointerdown = (e) => { if (!drawn || e.button) return; const [x, y] = spot(e); drag = { x, y, moved: false }; $('plot').setPointerCapture(e.pointerId); };
$('plot').onpointermove = (e) => {
  if (!drawn) return;
  const [x, y] = spot(e), inside = x >= drawn.left && x <= drawn.right;
  if (drag) {
    if (Math.hypot(x - drag.x, y - drag.y) > 5) drag.moved = true;
    const clampX = (v) => Math.max(drawn.left, Math.min(drawn.right, v)), clampY = (v) => Math.max(drawn.top, Math.min(drawn.bottom, v)), flat = Math.abs(y - drag.y) < 40;
    const [a, b] = [clampX(Math.min(x, drag.x)), clampX(Math.max(x, drag.x))], [c, d] = flat ? [drawn.top, drawn.bottom] : [clampY(Math.min(y, drag.y)), clampY(Math.max(y, drag.y))];
    drag.box = { a, b, c, d, flat };
    $('band').hidden = !drag.moved;
    Object.assign($('band').style, { left: `${a}px`, width: `${b - a}px`, top: `${c}px`, height: `${d - c}px` });
    $('tip').hidden = true;
    return;
  }
  $('tip').hidden = !inside;
  if (!inside) return;
  const at = drawn.toTime(x);
  $('tip').style.left = `${x}px`;
  $('tip').classList.toggle('left', x > $('plot').clientWidth * 0.6);
  $('tip').replaceChildren(el('div', {}, el('b', {}, `${fixed(at, 3)} min`), ...shown().slice(0, 12).map((l) => {
    const own = at - l.shift, k = Calc.find(l.t, own), i = k > 0 && (k === l.t.length || own - l.t[k - 1] < l.t[k] - own) ? k - 1 : k, mark = el('i');
    mark.style.background = Figure.pen(l.slot, { colors: dark() ? Figure.DARK : Figure.LIGHT }).color;
    return el('div', {}, mark, own < l.t[0] || own > l.t.at(-1) ? `${label(l)}` : `${label(l)}: ${amount(l.y[i])} ${l.unit}`);
  })));
  for (const d of $('tip').querySelectorAll('div div')) d.style.cssText = 'position:static;border:0;padding:0;background:none';
};
$('plot').onpointerleave = () => { $('tip').hidden = true; };
$('plot').onpointercancel = () => { drag = null; $('band').hidden = true; };
$('plot').onpointerup = (e) => {
  const d = drag;
  drag = null;
  $('band').hidden = true;
  if (!d || !drawn) return;
  if (d.moved && d.box) {
    if (d.box.b - d.box.a < 4) return;
    if (!d.box.flat) { high = drawn.toValue(d.box.c); low = drawn.toValue(d.box.d); }
    return setRange(drawn.toTime(d.box.a), drawn.toTime(d.box.b));
  }
  if (e.detail > 1) return;
  const [x, y] = spot(e), on = shown(), hit = drawn.spots.map((s) => ({ s, d: Math.abs(s.x - x) + (y > s.y ? Math.max(0, y - s.y - 12) : 0) })).filter((h) => h.d < 9).sort((a, b) => a.d - b.d)[0];
  if (hit) { const l = on[hit.s.trace], p = peaksOf(l).find((q) => q.t === hit.s.id); if (p) flip(l, p); }
};
$('plot').ondblclick = reset;
new ResizeObserver(() => { if (!runs.length) return renderStart(); draw(); if (cal.on && !$('calRows').contains(document.activeElement)) renderCal(); }).observe($('plot').parentElement.parentElement.parentElement);
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => render());

// ---------- the figure for the report ----------
const CM = 96 / 2.54;
let subject = 'runs'; // or 'curve'
function figureSvg() {
  const W = fig.width * CM, H = fig.height * CM, o = { W: Math.round(W * 10) / 10, H: Math.round(H * 10) / 10, size: [`${fig.width}cm`, `${fig.height}cm`], font: fig.font * 96 / 72, line: 1.2, ink: '#191919', dim: '#444', rule: '#ddd', surface: '#fff', colors: Figure.LIGHT, bw: fig.bw, grid: fig.grid, legend: fig.legend, title: fig.title, family: 'Arial, Helvetica, sans-serif', fine: 3, id: 'Figure' };
  return subject === 'curve' ? curveSvg(calibrate(), o) : Figure.draw(traces(false), view(), { ...o, ...words() });
}
function preview() {
  const { svg, hidden } = figureSvg();
  $('preview').innerHTML = svg;
  $('exportState').textContent = hidden ? t('hiddenLabels', { n: hidden }) : '';
}
function openExport(what) {
  subject = what;
  $('figLegendText').textContent = t(what === 'curve' ? 'figEquation' : 'figLegend');
  for (const [id, k] of [['figWidth', 'width'], ['figHeight', 'height'], ['figFont', 'font']]) $(id).value = plainNumber(fig[k]);
  $('figTitle').value = fig.title; $('figLegend').checked = fig.legend; $('figBw').checked = fig.bw; $('figGrid').checked = fig.grid;
  preview();
  $('copyPng').hidden = !(navigator.clipboard?.write && globalThis.ClipboardItem);
  $('export').showModal();
}
$('figure').onclick = () => openExport('runs');
const keep = () => { const { title, ...rest } = fig; remember('figure', rest); preview(); }; // a title can be private, so it is not stored
$('figTitle').oninput = () => { fig.title = $('figTitle').value.trim(); preview(); };
for (const [id, k, min, max] of [['figWidth', 'width', 6, 60], ['figHeight', 'height', 4, 60], ['figFont', 'font', 5, 30]]) $(id).onchange = () => { fig[k] = Math.min(max, Math.max(min, decimal($(id).value) ?? fig[k])); $(id).value = plainNumber(fig[k]); keep(); };
for (const [id, k] of [['figLegend', 'legend'], ['figBw', 'bw'], ['figGrid', 'grid']]) $(id).onchange = () => { fig[k] = $(id).checked; keep(); };
async function png() {
  const dpi = 300, image = new Image(), canvas = el('canvas', { width: Math.round(fig.width / 2.54 * dpi), height: Math.round(fig.height / 2.54 * dpi) }), c = canvas.getContext('2d');
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(figureSvg().svg)}`;
  await image.decode();
  c.fillStyle = '#fff'; c.fillRect(0, 0, canvas.width, canvas.height); c.drawImage(image, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise((r) => { canvas.toBlob(r, 'image/png'); });
  return new Blob([Figure.pngSize(new Uint8Array(await blob.arrayBuffer()), dpi)], { type: 'image/png' });
}
const done = (name) => { $('exportState').textContent = t('saved', { name }); };
$('savePng').onclick = async () => { const name = `${t(subject === 'curve' ? 'outCurve' : 'outFigure')}.png`; download(name, await png(), 'image/png'); done(name); };
$('saveSvg').onclick = () => { const name = `${t(subject === 'curve' ? 'outCurve' : 'outFigure')}.svg`; download(name, figureSvg().svg, 'image/svg+xml'); done(name); };
$('copyPng').onclick = async () => { try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': png() })]); $('exportState').textContent = t('copied'); } catch { $('exportState').textContent = t('copyFail'); } };

$('example').onclick = () => { for (const r of Example.runs(lang)) { r.spectra = []; addRun(r); } exampleOpen = true; message = ['exampleOpen']; look.mode = 'stack'; range = { from: 2.5, to: 13 }; render(); };
