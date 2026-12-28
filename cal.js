'use strict';
// The screen of the calibration curve. The arithmetic is in calc.js, the drawing in figure.js.
// A target is a substance or an internal standard: { signal, slice, unit, t, name }, with t on the shifted time axis.
const cal = { on: false, targets: [], target: null, internal: null, margin: 0.05, by: 'area', weight: 0, unit: 'mg/L', rows: new Map(), typed: new Map(), conc: new Map() };
const calRow = (run) => { if (!cal.rows.has(run)) cal.rows.set(run, { role: 'sample', dilution: 1 }); return cal.rows.get(run); };
const own = (map, run) => { if (!map.has(run)) map.set(run, new Map()); return map.get(run); };
const targetName = (g) => g.name || `${fixed(g.t, 2)} min`;
const sameTarget = (g, h) => g.signal === h.signal && ((g.name && g.name === h.name) || Math.abs(g.t - h.t) <= cal.margin);
const round2 = (v) => fixed(v, Math.max(0, Math.min(8, 1 - Math.floor(Math.log10(Math.abs(v) || 1))))); // two digits that count

// ---------- which peak in which run ----------
function lineFor(run, target) {
  const mine = lines.filter((l) => l.run === run);
  if (target.slice) {
    const { kind, at, margin } = target.slice, spectra = run.spectra.find((s) => s.kind === kind);
    return mine.find((l) => l.slice?.kind === kind && l.slice.at === at && l.slice.margin === margin) ?? (spectra ? addSlice(run, spectra, at, margin) : null);
  }
  const unit = mine.filter((l) => !l.slice && l.unit === target.unit);
  return unit.find((l) => short(l.name) === target.signal) ?? (run.signals.length === 1 ? unit[0] : null) ?? null; // with one signal per file the name does not matter
}
function measure(run, target) { // { value, typed, peak, why }
  const typed = own(cal.typed, run).get(target)?.[cal.by] ?? null, line = lineFor(run, target);
  let peak = null;
  if (line) {
    if (line.wholeKey !== look.smallest) { line.wholeKey = look.smallest; line.whole = Calc.peaks(line.t, line.y, { smallest: look.smallest }); }
    peak = Calc.peakAt(line.t, line.y, target.t - line.shift, cal.margin, look.smallest, line.whole);
  }
  return { value: typed ?? peak?.[cal.by] ?? null, typed, peak, why: peak ? null : line ? 'calNoPeak' : 'calNoSignal' };
}

// ---------- the result ----------
function calibrate() {
  const { target, internal } = cal, weigh = (x) => (cal.weight ? x ** -cal.weight : 1);
  const rows = runs.map((run) => {
    const { role, dilution } = calRow(run), a = measure(run, target), b = internal && measure(run, internal);
    const y = a.value === null || (b && !(b.value > 0)) ? null : b ? a.value / b.value : a.value;
    return { run, role, dilution, a, b, y, conc: own(cal.conc, run).get(target) ?? null };
  });
  const given = rows.filter((r) => r.role === 'standard' && r.conc !== null && r.y !== null), used = given.filter((r) => !cal.weight || r.conc > 0);
  const levels = new Set(used.map((r) => r.conc)).size, fit = levels >= 3 ? Calc.fit(used.map((r) => r.conc), used.map((r) => r.y), used.map((r) => weigh(r.conc))) : null;
  const out = { rows, used, fit: fit?.b > 0 ? fit : null, notes: [], groups: [] };
  if (!fit) { out.notes.push(['calNeed', { n: levels }]); return out; }
  if (!out.fit) { out.notes.push(['calFalling']); return out; }
  const lo = Math.min(...used.map((r) => r.conc)), hi = Math.max(...used.map((r) => r.conc)), read = (y, m) => { const x = (y - fit.a) / fit.b; return Calc.predict(fit, y, m, x > 0 ? weigh(x) : cal.weight ? NaN : 1); };
  Object.assign(out, { lo, hi, limit: cal.weight ? null : { lod: 3.3 * fit.s / fit.b, loq: 10 * fit.s / fit.b } });
  for (const r of rows) {
    if (r.y === null) continue;
    if (r.role === 'standard' && r.conc !== null) { r.back = (r.y - fit.a) / fit.b; r.off = r.conc > 0 ? (r.back / r.conc - 1) * 100 : null; }
    if (r.role === 'sample') Object.assign(r, read(r.y, 1), { outside: null });
    if (r.role === 'sample') r.outside = r.x > hi ? 'above' : r.x < lo ? 'below' : null;
  }
  const samples = rows.filter((r) => r.role === 'sample' && r.y !== null);
  for (const r of samples) {
    const twins = samples.filter((q) => q.run.name === r.run.name && q.dilution === r.dilution);
    if (twins.length > 1 && twins[0] === r) out.groups.push({ name: r.run.name, n: twins.length, dilution: r.dilution, ...read(twins.reduce((s, q) => s + q.y, 0) / twins.length, twins.length) });
  }
  if (given.length > used.length) out.notes.push(['calZero']);
  if (levels < 5) out.notes.push(['calFew', { n: levels }]);
  if (samples.some((r) => r.outside)) out.notes.push(['calOutside', { a: amount(lo), b: amount(hi), u: cal.unit }]);
  const all = [...used, ...samples].flatMap((r) => (r.b ? [r.a, r.b] : [r.a]));
  if (all.some((m) => m.typed !== null) && all.some((m) => m.typed === null)) out.notes.push(['calMixed']);
  return out;
}
const signalTitle = () => (cal.internal ? t('calRatio') : `${t(cal.by)}${cal.target.unit ? ` (${cal.target.unit}${cal.by === 'area' ? '·s' : ''})` : cal.by === 'area' ? ' (s)' : ''}`);
const tiny = (v) => (v !== 0 && Math.abs(v) < 0.001 ? v.toExponential(3).replace('.', lang === 'nl' ? ',' : '.') : amount(v));
const equation = (f) => `y = ${tiny(f.b)}·x ${f.a < 0 ? '−' : '+'} ${tiny(Math.abs(f.a))}`;
const quality = (f) => `R² = ${fixed(Math.floor(f.r2 * 1e5) / 1e5, 5)}; n = ${f.n}`;
function curveSvg(result, o) {
  const samples = result.rows.filter((r) => r.role === 'sample' && r.y !== null).map((r) => ({ x: r.x, y: r.y }));
  return Figure.curve(result.used.map((r) => ({ x: r.conc, y: r.y })), samples, result.fit, { number: fixed, xTitle: `${t('conc')}${cal.unit ? ` (${cal.unit})` : ''}`, yTitle: signalTitle(), about: [equation(result.fit), quality(result.fit)], names: [t('calStandards'), t('calSamples')], alt: t('calAlt', { name: targetName(cal.target) }), ...o });
}

// ---------- on the page ----------
function choices() { // the peaks of the run that was chosen last (or, if it has none, of the first run that does), and every substance that was chosen before
  const list = [...cal.targets], on = shown(), from = [chosen?.run, ...runs].find((run) => on.some((l) => l.run === run && peaksOf(l).length));
  for (const l of on.filter((q) => q.run === from)) for (const p of peaksOf(l)) {
    const g = { signal: short(l.name), slice: l.slice ?? null, unit: l.unit, t: p.t + l.shift, name: p.name, size: p.height };
    const known = list.find((h) => sameTarget(g, h));
    if (!known) list.push(g); else if (g.name && !known.name) known.name = g.name;
  }
  return list.sort((a, b) => (a.signal === b.signal ? a.t - b.t : a.signal < b.signal ? -1 : 1));
}
function pickTarget(g) { if (g && !cal.targets.includes(g)) cal.targets.push(g); return g; }
let waiting = 0;
const calSoon = () => { clearTimeout(waiting); waiting = setTimeout(renderCal); }; // first the browser moves the focus to the next box
function box(key, value, props) {
  const e = el('input', { type: 'text', inputMode: 'decimal', value: value === null ? '' : plainNumber(value), ...props });
  e.dataset.k = key;
  return e;
}
function renderCal() {
  $('cal').hidden = false;
  $('calOpen').hidden = cal.on; $('calWork').hidden = !cal.on; $('calSave').hidden = !cal.on; $('calIntro').hidden = cal.on;
  if (!cal.on) return;
  const list = choices();
  if (!cal.target) cal.target = pickTarget(list.find((g) => g.name) ?? [...list].sort((a, b) => b.size - a.size)[0] ?? null);
  const several = new Set(list.map((g) => g.signal)).size > 1, option = (g, now) => el('option', { value: String(list.indexOf(g)), selected: g === now }, several ? `${targetName(g)}, ${g.signal}` : targetName(g));
  $('calTarget').replaceChildren(...list.filter((g) => g !== cal.internal).map((g) => option(g, cal.target)));
  $('calInternal').replaceChildren(el('option', { value: '', selected: !cal.internal }, t('calNone')), ...list.filter((g) => g !== cal.target).map((g) => option(g, cal.internal)));
  $('calTarget').onchange = () => { cal.target = pickTarget(list[$('calTarget').value]); renderCal(); };
  $('calInternal').onchange = () => { const v = $('calInternal').value; cal.internal = v === '' ? null : pickTarget(list[v]); renderCal(); };
  $('calBy').replaceChildren(...['area', 'height'].map((k) => el('option', { value: k, selected: k === cal.by }, t(k))));
  $('calWeight').replaceChildren(...[0, 1, 2].map((k) => el('option', { value: k, selected: k === cal.weight }, t('weight_' + k))));
  if (document.activeElement !== $('calUnit')) $('calUnit').value = cal.unit;
  $('calMargin').value = plainNumber(cal.margin);
  $('calEmpty').hidden = !!cal.target; $('calBody').hidden = !cal.target;
  $('calSave').disabled = $('calFigure').disabled = true;
  if (!cal.target) return;

  const result = calibrate(), focus = document.activeElement?.dataset?.k, IS = !!cal.internal, u = cal.unit;
  $('calHead').replaceChildren(...[['run'], ['calUse'], ['conc', u, 1], ['calDilution', '', 1], ['time', '', 1], [cal.by, '', 1], ...(IS ? [['calIsArea', '', 1]] : []), ['calResult', u, 1], ['calCheck', '', 1]].map(([k, unit, n]) => el('th', { className: n ? 'n' : '' }, t(k) + (unit ? ` (${unit})` : ''))));
  const cell = (kid, n = true) => el('td', { className: n ? 'n' : '' }, kid ?? '');
  $('calRows').replaceChildren(...result.rows.map((r, i) => {
    const row = calRow(r.run), role = el('select', { onchange: () => { row.role = role.value; calSoon(); } }, ...['standard', 'sample', 'off'].map((k) => el('option', { value: k, selected: k === r.role }, t('role_' + k))));
    role.dataset.k = `role${i}`; role.setAttribute('aria-label', `${t('calUse')}: ${r.run.name}`);
    const conc = box(`conc${i}`, r.conc, { onchange: () => { const v = decimal(conc.value); own(cal.conc, r.run).set(cal.target, v !== null && v >= 0 ? v : null); calSoon(); } });
    conc.setAttribute('aria-label', `${t('conc')}: ${r.run.name}`);
    const dilution = box(`dil${i}`, r.dilution, { onchange: () => { const v = decimal(dilution.value); row.dilution = v > 0 ? v : 1; calSoon(); } });
    dilution.setAttribute('aria-label', `${t('calDilution')}: ${r.run.name}`);
    const area = (m, target, key, label) => {
      const e = box(`${key}${i}`, m.typed, { placeholder: m.peak ? amount(m.peak[cal.by]) : t(m.why), onchange: () => { const v = decimal(e.value), map = own(cal.typed, r.run); map.set(target, { ...map.get(target), [cal.by]: v !== null && v >= 0 ? v : null }); calSoon(); } });
      e.setAttribute('aria-label', `${label}: ${r.run.name}`);
      return e;
    };
    const sample = r.role === 'sample' && r.x !== undefined, value = !sample ? r.back !== undefined ? amount(r.back) : '' : r.x <= 0 ? t('calBelowZero') : amount(r.x * r.dilution) + (Number.isFinite(r.half) ? ` ± ${round2(r.half * r.dilution)}` : '');
    const check = r.off !== undefined && r.off !== null ? `${Math.abs(r.off) < 0.05 ? '' : r.off < 0 ? '−' : '+'}${fixed(Math.abs(r.off), 1)}%` : sample && r.x > 0 ? result.limit && r.x < result.limit.lod ? '< LOD' : r.outside ? t('calSide_' + r.outside) : '' : '';
    return el('tr', { className: r.role === 'off' ? 'out' : '' }, el('td', {}, r.run.name), cell(role, false), cell(r.role === 'standard' ? conc : null), cell(r.role === 'sample' ? dilution : null),
      cell(r.a.peak ? fixed(r.a.peak.t, 3) : '–'), cell(r.role === 'off' ? null : area(r.a, cal.target, 'area', t(cal.by))), ...(IS ? [cell(r.role === 'off' ? null : area(r.b, cal.internal, 'is', t('calIsArea')))] : []),
      el('td', { className: `n${sample ? ' result' : ' dim'}` }, value), el('td', { className: `n${sample && check ? ' warn' : ''}` }, check));
  }));
  if (focus) { const e = $('calRows').querySelector(`[data-k="${focus}"]`); e?.focus(); if (e?.select) e.select(); }
  $('calGroups').hidden = !result.groups.length;
  $('calGroups').replaceChildren(...result.groups.map((g) => el('li', {}, t('calMean', { name: g.name, n: g.n, v: g.x > 0 ? `${amount(g.x * g.dilution)}${Number.isFinite(g.half) ? ` ± ${round2(g.half * g.dilution)}` : ''} ${u}` : t('calBelowZero') }))));
  $('calNotes').hidden = !result.notes.length;
  $('calNotes').replaceChildren(...result.notes.map((n) => el('li', {}, t(...n))));
  const f = result.fit;
  $('calSave').disabled = $('calFigure').disabled = !f;
  $('calChart').innerHTML = ''; $('calLine').replaceChildren();
  if (!f) return;
  const d = dark(), W = Math.max(260, $('calChart').clientWidth), H = Math.round(Math.min(420, Math.max(260, W * 0.68)));
  $('calChart').innerHTML = curveSvg(result, { W, H, font: 13, line: 1.6, ink: d ? '#efefef' : '#191919', dim: d ? '#9c9c9c' : '#666', rule: d ? '#2f2f2f' : '#e6e6e6', surface: d ? '#191919' : '#fff', colors: d ? Figure.DARK : Figure.LIGHT, grid: true, legend: true, family: 'Segoe UI, system-ui, sans-serif' }).svg;
  if (result.limit) $('calLine').append(el('li', {}, t('calLimits', { a: round2(result.limit.lod), b: round2(result.limit.loq), u })));
  $('calLine').append(el('li', {}, t('calInterval')));
}
$('calOpen').onclick = () => { cal.on = true; renderCal(); };
$('calBy').onchange = () => { cal.by = $('calBy').value; renderCal(); };
$('calWeight').onchange = () => { cal.weight = Number($('calWeight').value); renderCal(); };
$('calUnit').onchange = () => { cal.unit = $('calUnit').value.trim(); calSoon(); };
$('calMargin').onchange = () => { const v = decimal($('calMargin').value); if (v > 0) cal.margin = Math.min(5, v); calSoon(); };
$('calFigure').onclick = () => openExport('curve');
$('calSave').onclick = () => {
  const r = calibrate(), f = r.fit, u = cal.unit ? ` (${cal.unit})` : '', n = (v, d = 6) => (v === null || v === undefined || !Number.isFinite(v) ? '' : Number(v.toPrecision(d)));
  download(t('outCal'), Kit.toCsv([
    [t('calTarget'), targetName(cal.target)], [t('calInternal'), cal.internal ? targetName(cal.internal) : t('calNone')], [t('calWeight'), t('weight_' + cal.weight)], [t('calSlope'), n(f.b)], [t('calIntercept'), n(f.a)], ['R²', n(f.r2)], ['n', f.n],
    ...(r.limit ? [[`LOD${u}`, n(r.limit.lod, 4)], [`LOQ${u}`, n(r.limit.loq, 4)]] : []), [''],
    [t('run'), t('calUse'), `${t('conc')}${u}`, t('calDilution'), t('time'), t(cal.by), ...(cal.internal ? [t('calIsArea')] : []), t('calTyped'), t('calSignal'), `${t('calResult')}${u}`, `${t('calHalf')}${u}`, t('calOff'), t('calRemark')],
    ...r.rows.filter((q) => q.role !== 'off').map((q) => { const s = q.role === 'sample'; return [q.run.name, t('role_' + q.role), s ? '' : n(q.conc), s ? n(q.dilution) : '', n(q.a.peak?.t, 5), n(q.a.value), ...(cal.internal ? [n(q.b.value)] : []), q.a.typed !== null || (q.b?.typed ?? null) !== null ? t('yes') : '', n(q.y),
      s ? n(q.x * q.dilution) : n(q.back), s ? n(q.half * q.dilution, 3) : '', s ? '' : n(q.off, 3), s && q.outside ? t('calSide_' + q.outside) : '']; }),
    ...r.groups.map((g) => [t('calMeanRow', { name: g.name, n: g.n }), t('role_sample'), '', n(g.dilution), '', '', ...(cal.internal ? [''] : []), '', '', n(g.x * g.dilution), n(g.half * g.dilution, 3), '', '']),
  ], lang));
};
$('exampleCal').onclick = () => {
  const x = Example.calibration(lang);
  for (const r of x.runs) { r.spectra = []; addRun(r); }
  exampleOpen = true; message = ['exampleCalOpen']; look.mode = 'stack'; range = { from: 2.8, to: 5.8 };
  const make = (g) => pickTarget({ signal: 'FID', slice: null, unit: 'pA', ...g });
  Object.assign(cal, { on: true, target: make(x.target), internal: make(x.internal), unit: 'mg/L' });
  const second = make(x.second);
  runs.forEach((run, i) => { const standard = i < x.conc.length; Object.assign(calRow(run), { role: standard ? 'standard' : 'sample', dilution: standard ? 1 : x.dilution[i - x.conc.length] }); if (standard) own(cal.conc, run).set(cal.target, x.conc[i]).set(second, x.conc[i] / 2); });
  render();
};
function forgetCal() { Object.assign(cal, { on: false, targets: [], target: null, internal: null }); for (const m of [cal.rows, cal.typed, cal.conc]) m.clear(); }
