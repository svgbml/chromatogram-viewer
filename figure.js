'use strict';
// Draws the chromatograms as SVG text. The screen and the saved figure use the same code with other sizes and colours.
const Figure = (() => {
  const LIGHT = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647']; // checked for colour blindness in this order
  const DARK = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'];
  const DASH = ['', '6 3', '1.5 2.5', '9 3 1.5 3', '3 2', '12 4', '9 3 1.5 3 1.5 3', '4 4'];
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const wide = (s, font) => [...String(s)].reduce((w, c) => w + (/[ilj.,'|:;!()\s]/.test(c) ? 0.3 : /[mwMW%@]/.test(c) ? 0.86 : /[A-Z]/.test(c) ? 0.68 : 0.56), 0) * font; // about right for Arial
  const cut = (s, max, font) => { s = String(s); if (wide(s, font) <= max) return s; while (s.length > 1 && wide(s + '…', font) > max) s = s.slice(0, -1); return s + '…'; };
  const digits = (step) => Math.max(0, Math.min(6, -Math.floor(Math.log10(step) + 1e-9)));

  // The style of a line: after eight colours the dashes tell the lines apart; without colour they always do.
  const pen = (slot, o) => (o.bw ? { color: slot % 2 && slot > 7 ? '#777' : o.ink, dash: DASH[slot % 8] } : { color: o.colors[slot % 8], dash: DASH[Math.floor(slot / 8) % 8] });

  // How each signal is moved and stretched before it is drawn.
  function heights(traces, view) {
    const each = traces.map((r) => {
      const a = Calc.find(r.t, view.from - r.shift), b = Calc.find(r.t, view.to - r.shift + 1e-9);
      let lo = Infinity, hi = -Infinity;
      for (let i = a; i < b; i++) { if (r.y[i] < lo) lo = r.y[i]; if (r.y[i] > hi) hi = r.y[i]; }
      const some = [];
      for (let i = a, step = Math.max(1, Math.floor((b - a) / 5000)); i < b; i += step) some.push(r.y[i]);
      some.sort((p, q) => p - q);
      return { lo, hi, middle: some[some.length >> 1] ?? 0, some: b > a };
    });
    const pct = view.scale === 'pct', stack = view.mode === 'stack' && traces.length > 1;
    const moved = each.map((e) => ({ minus: pct || stack ? e.middle : 0, times: pct ? (e.hi > e.middle ? 100 / (e.hi - e.middle) : 1) : 1 }));
    const range = (list) => list.reduce((r, [a, b]) => [Math.min(r[0], a), Math.max(r[1], b)], [Infinity, -Infinity]);
    const spans = each.map((e, i) => (e.some ? [(e.lo - moved[i].minus) * moved[i].times, (e.hi - moved[i].minus) * moved[i].times] : [0, 0]));
    const tall = Math.max(...spans.map((s) => s[1])) || 1;
    moved.forEach((m, i) => { m.plus = stack ? (traces.length - 1 - i) * tall * view.gap / 100 : 0; m.at = (v) => (v - m.minus) * m.times + m.plus; });
    let [lo, hi] = range(spans.map((s, i) => [s[0] + moved[i].plus, s[1] + moved[i].plus]));
    if (!(hi > lo)) { lo -= 1; hi += 1; }
    return { moved, lo, hi, stack, pct };
  }

  // traces: [{ t, y, shift, slot, name, peaks: [{ t, top, label, base, id }] }]
  // view: { from, to, low, high, mode: 'overlay' or 'stack', gap: %, scale: 'raw' or 'pct' }; low and high may be null
  // o: { W, H, font, line, ink, dim, rule, surface, colors, bw, grid, title, xTitle, yTitle, legend, number(value, digits), family, alt }
  function draw(traces, view, o) {
    const f = o.font, out = [], h = heights(traces, view), text = (x, y, s, more = '') => `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" ${more}>${esc(s)}</text>`;
    let top = f * 0.8;
    if (o.title) top += f * 1.25;
    const titleY = top - f * 0.1;
    // legend, on as many rows as it needs
    const rows = [[]];
    if (o.legend && traces.length > 1) {
      const max = o.W - f * 2;
      let x = 0;
      for (const r of traces) {
        const name = cut(r.name, max - f * 3, f), w = f * 2.6 + wide(name, f) + f;
        if (x + w > max && rows.at(-1).length) { rows.push([]); x = 0; }
        rows.at(-1).push({ x, name, slot: r.slot }); x += w;
      }
      top += f * 0.4;
    }
    const legendTop = top;
    if (rows[0].length) top += rows.length * f * 1.45;

    // The top of the axis lies high enough for every label above its peak.
    const bottom = o.H - f * 3.4, tall = bottom - top, lo = view.low ?? h.lo - (h.hi - h.lo) * 0.03;
    const above = (v, size) => { const part = Math.min(0.6, size / tall); return (v - lo * part) / (1 - part); };
    let hi = view.high ?? Math.max(above(h.hi, f * 0.6), ...traces.flatMap((r, k) => r.peaks.map((p) => (p.label ? above(h.moved[k].at(p.top), wide(p.label, f * 0.9) + f) : -Infinity))));
    if (!(hi > lo)) hi = lo + 1;
    // A power of ten in the title keeps the numbers on the axis short.
    const big = Math.max(Math.abs(lo), Math.abs(hi)), ten = big >= 1e5 || big < 1e-2 ? Math.floor(Math.log10(big)) : 0, unit = 10 ** ten;
    const yt = Calc.ticks(lo / unit, hi / unit, Math.max(2, (bottom - top) / (f * 4.5))), yd = digits(yt.step), yLabels = yt.at.map((v) => o.number(v, yd));
    const left = h.stack ? f * 2.4 : f * 2.6 + Math.max(...yLabels.map((s) => wide(s, f))), right = o.W - f * 1.4;
    const X = (t) => left + (t - view.from) / (view.to - view.from) * (right - left), Y = (v) => bottom - (v - lo) / (hi - lo) * (bottom - top);
    out.push(`<rect width="${o.W}" height="${o.H}" fill="${o.surface}"/>`);
    if (o.title) out.push(text(o.W / 2, titleY, cut(o.title, o.W - 2 * f, f * 1.15), `text-anchor="middle" font-size="${(f * 1.15).toFixed(1)}" font-weight="bold" fill="${o.ink}"`));
    rows.forEach((row, k) => row.forEach((r) => {
      const p = pen(r.slot, o), y = legendTop + (k + 0.65) * f * 1.45, x = f + r.x;
      out.push(`<path d="M${x.toFixed(1)} ${(y - f * 0.32).toFixed(1)}h${(f * 2).toFixed(1)}" stroke="${p.color}" stroke-width="${o.line * 1.6}" stroke-dasharray="${p.dash}" fill="none"/>`, text(x + f * 2.5, y, r.name, `fill="${o.ink}"`));
    }));
    // axes
    const xt = Calc.ticks(view.from, view.to, Math.max(2, (right - left) / (f * 6))), xd = digits(xt.step), tick = f * 0.4;
    if (o.grid && !h.stack) out.push(`<path d="${yt.at.map((v) => `M${left.toFixed(1)} ${Y(v * unit).toFixed(1)}H${right.toFixed(1)}`).join('')}" stroke="${o.rule}" fill="none"/>`);
    out.push(`<path d="M${left.toFixed(1)} ${top.toFixed(1)}V${bottom.toFixed(1)}H${right.toFixed(1)}${xt.at.map((v) => `M${X(v).toFixed(1)} ${bottom.toFixed(1)}v${tick.toFixed(1)}`).join('')}${h.stack ? '' : yt.at.map((v) => `M${left.toFixed(1)} ${Y(v * unit).toFixed(1)}h${(-tick).toFixed(1)}`).join('')}" stroke="${o.dim}" fill="none"/>`);
    xt.at.forEach((v) => out.push(text(X(v), bottom + f * 1.5, o.number(v, xd), `text-anchor="middle" fill="${o.dim}"`)));
    if (!h.stack) yt.at.forEach((v, i) => out.push(text(left - f * 0.7, Y(v * unit) + f * 0.35, yLabels[i], `text-anchor="end" fill="${o.dim}"`)));
    out.push(text((left + right) / 2, o.H - f * 0.6, o.xTitle, `text-anchor="middle" fill="${o.ink}"`));
    const sup = [...String(ten)].map((c) => '⁰¹²³⁴⁵⁶⁷⁸⁹'[c] ?? '⁻').join(''), yTitle = o.yTitle + (ten && !h.stack ? ` × 10${sup}` : '');
    out.push(text(0, 0, yTitle, `text-anchor="middle" fill="${o.ink}" transform="translate(${(f * 1.15).toFixed(1)} ${((top + bottom) / 2).toFixed(1)}) rotate(-90)"`));
    // lines
    const clip = `clip${o.id ?? ''}`;
    out.push(`<clipPath id="${clip}"><rect x="${left.toFixed(1)}" y="${top.toFixed(1)}" width="${(right - left).toFixed(1)}" height="${(bottom - top + 1).toFixed(1)}"/></clipPath><g clip-path="url(#${clip})" fill="none" stroke-linejoin="round">`);
    const edge = (v) => Math.max(-o.H, Math.min(2 * o.H, v));
    [...traces.keys()].reverse().forEach((k) => { // the first run lies on top
      const r = traces[k], m = h.moved[k], p = pen(r.slot, o);
      for (const q of r.peaks) if (q.base) out.push(`<path d="${q.base.map((b, i) => `${i ? 'L' : 'M'}${X(b.t + r.shift).toFixed(1)} ${edge(Y(m.at(b.y))).toFixed(1)}`).join('')}" stroke="${o.dim}" stroke-dasharray="4 3"/>`);
      const d = Calc.thin(r.t, r.y, view.from - r.shift, view.to - r.shift, Math.ceil((right - left) * (o.fine ?? 1))).map((i, n) => `${n ? 'L' : 'M'}${X(r.t[i] + r.shift).toFixed(2)} ${edge(Y(m.at(r.y[i]))).toFixed(2)}`).join('');
      out.push(`<path d="${d}" stroke="${p.color}" stroke-width="${o.line}" stroke-dasharray="${p.dash}"/>`);
    });
    out.push('</g>');
    // peak labels: the highest first; a label moves aside a little if there is one already, or stays away
    const boxes = [], spots = [], lf = f * 0.9;
    let hidden = 0;
    const list = traces.flatMap((r, k) => r.peaks.map((p) => ({ p, k, x: X(p.t + r.shift), y: Y(h.moved[k].at(p.top)) }))).filter((q) => q.x >= left && q.x <= right && q.y >= top - 1 && q.y <= bottom + 1);
    for (const q of list) spots.push({ trace: q.k, id: q.p.id, x: q.x, y: q.y });
    for (const q of list.filter((v) => v.p.label).sort((a, b) => a.y - b.y)) {
      const long = wide(q.p.label, lf), y = Math.max(q.y - f * 0.6, top + long - f * 0.8);
      const free = (x) => x - lf / 2 >= left - lf / 2 && x + lf / 2 <= o.W && !boxes.some((b) => x - lf * 0.55 < b.x1 && x + lf * 0.55 > b.x0 && y - long < b.y1 && y > b.y0);
      const move = [0, 0.6, -0.6, 1.2, -1.2, 1.8, -1.8].find((d) => free(q.x + d * lf));
      if (move === undefined) { hidden++; continue; }
      const x = q.x + move * lf;
      boxes.push({ x0: x - lf * 0.55, x1: x + lf * 0.55, y0: y - long, y1: y });
      if (move || y < q.y - f) out.push(`<path d="M${q.x.toFixed(1)} ${(q.y - f * 0.1).toFixed(1)}L${x.toFixed(1)} ${(y + f * 0.1).toFixed(1)}" stroke="${o.dim}" stroke-width="0.6" fill="none"/>`);
      out.push(text(0, 0, q.p.label, `font-size="${lf.toFixed(1)}" fill="${o.ink}" stroke="${o.surface}" stroke-width="${(f * 0.22).toFixed(1)}" stroke-linejoin="round" paint-order="stroke" transform="translate(${(x + lf * 0.35).toFixed(1)} ${y.toFixed(1)}) rotate(-90)"`));
    }
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${o.W} ${o.H}" width="${o.size?.[0] ?? o.W}" height="${o.size?.[1] ?? o.H}" font-family="${esc(o.family)}" font-size="${f}" role="img" aria-label="${esc(o.alt ?? '')}">${out.join('')}</svg>`;
    return { svg, hidden, spots, left, right, top, bottom, lo, hi, toTime: (x) => view.from + (x - left) / (right - left) * (view.to - view.from), toValue: (y) => lo + (bottom - y) / (bottom - top) * (hi - lo), X, valueY: (k, v) => Y(h.moved[k].at(v)) };
  }

  // The calibration curve. points: [{ x, y }] the standards; samples: [{ x, y }] read from the line; fit: { a, b }; about: lines of text in the corner.
  function curve(points, samples, fit, o) {
    const f = o.font, out = [], all = [...points, ...samples], top = f * (o.title ? 3 : 1.2), bottom = o.H - f * 3.6;
    const text = (x, y, s, more = '') => `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" ${more}>${esc(s)}</text>`;
    const xEnd = Math.max(...all.map((p) => p.x)) * 1.06, yMax = Math.max(...all.map((p) => p.y), fit.a + fit.b * xEnd), yMin = Math.min(0, fit.a, ...all.map((p) => p.y)), yEnd = yMax + (yMax - yMin) * 0.04;
    const yt = Calc.ticks(yMin, yEnd, Math.max(3, (bottom - top) / (f * 4))), power = Math.max(Math.abs(yEnd), Math.abs(yMin)) >= 1e5 ? Math.floor(Math.log10(yEnd)) : 0, unit = 10 ** power, d = digits(yt.step / unit);
    const marks = yt.at.map((v) => o.number(v / unit, d)), left = f * 2.6 + Math.max(...marks.map((m) => wide(m, f))), right = o.W - f * 1.2;
    const X = (v) => left + v / xEnd * (right - left), Y = (v) => bottom - (v - yMin) / (yEnd - yMin) * (bottom - top), xt = Calc.ticks(0, xEnd, Math.max(3, (right - left) / (f * 6))), dx = digits(xt.step);
    const main = o.bw ? o.ink : o.colors[0], other = o.bw ? o.ink : o.colors[1];
    out.push(`<rect width="${o.W}" height="${o.H}" fill="${o.surface}"/>`);
    if (o.title) out.push(text(o.W / 2, f * 1.8, cut(o.title, o.W - f * 2, f * 1.15), `text-anchor="middle" font-weight="700" font-size="${(f * 1.15).toFixed(1)}" fill="${o.ink}"`));
    if (o.grid) for (const v of yt.at) out.push(`<path d="M${left.toFixed(1)} ${Y(v).toFixed(1)}H${right.toFixed(1)}" stroke="${o.rule}"/>`);
    out.push(`<path d="M${left.toFixed(1)} ${top.toFixed(1)}V${bottom.toFixed(1)}H${right.toFixed(1)}" fill="none" stroke="${o.dim}"/>`);
    yt.at.forEach((v, i) => out.push(`<path d="M${(left - f * 0.35).toFixed(1)} ${Y(v).toFixed(1)}H${left.toFixed(1)}" stroke="${o.dim}"/>`, text(left - f * 0.6, Y(v) + f * 0.35, marks[i], `text-anchor="end" fill="${o.dim}"`)));
    for (const v of xt.at) out.push(`<path d="M${X(v).toFixed(1)} ${bottom.toFixed(1)}v${(f * 0.35).toFixed(1)}" stroke="${o.dim}"/>`, text(X(v), bottom + f * 1.45, o.number(v, dx), `text-anchor="middle" fill="${o.dim}"`));
    out.push(text((left + right) / 2, o.H - f * 0.7, o.xTitle, `text-anchor="middle" fill="${o.ink}"`), text(0, 0, o.yTitle + (power ? ` × 10${[...String(power)].map((c) => '⁰¹²³⁴⁵⁶⁷⁸⁹'[c]).join('')}` : ''), `text-anchor="middle" fill="${o.ink}" transform="translate(${f.toFixed(1)} ${((top + bottom) / 2).toFixed(1)}) rotate(-90)"`));
    for (const p of samples) if (p.x > 0) out.push(`<path d="M${left.toFixed(1)} ${Y(p.y).toFixed(1)}H${X(p.x).toFixed(1)}V${bottom.toFixed(1)}" fill="none" stroke="${other}" stroke-width="1" stroke-dasharray="3 3"/>`);
    out.push(`<path d="M${X(0).toFixed(1)} ${Y(fit.a).toFixed(1)}L${X(xEnd).toFixed(1)} ${Y(fit.a + fit.b * xEnd).toFixed(1)}" stroke="${main}" stroke-width="${o.line}" fill="none"/>`);
    const r = f * 0.36;
    for (const p of points) out.push(`<circle cx="${X(p.x).toFixed(1)}" cy="${Y(p.y).toFixed(1)}" r="${r.toFixed(1)}" fill="${main}" stroke="${o.surface}"/>`);
    for (const p of samples) if (p.x >= 0) out.push(`<path d="M${X(p.x).toFixed(1)} ${(Y(p.y) - r * 1.35).toFixed(1)}l${(r * 1.35).toFixed(1)} ${(r * 1.35).toFixed(1)}l${(-r * 1.35).toFixed(1)} ${(r * 1.35).toFixed(1)}l${(-r * 1.35).toFixed(1)} ${(-r * 1.35).toFixed(1)}z" fill="${o.surface}" stroke="${other}" stroke-width="1.6"/>`);
    let y = top + f * 1.1;
    if (o.legend) {
      for (const line of o.about) { out.push(text(left + f, y, line, `fill="${o.ink}"`)); y += f * 1.5; }
      out.push(`<circle cx="${(left + f * 1.4).toFixed(1)}" cy="${(y - f * 0.35).toFixed(1)}" r="${r.toFixed(1)}" fill="${main}"/>`, text(left + f * 2.3, y, o.names[0], `fill="${o.ink}"`));
      if (samples.length) { y += f * 1.5; out.push(`<path d="M${(left + f * 1.4).toFixed(1)} ${(y - f * 0.35 - r * 1.35).toFixed(1)}l${(r * 1.35).toFixed(1)} ${(r * 1.35).toFixed(1)}l${(-r * 1.35).toFixed(1)} ${(r * 1.35).toFixed(1)}l${(-r * 1.35).toFixed(1)} ${(-r * 1.35).toFixed(1)}z" fill="${o.surface}" stroke="${other}" stroke-width="1.6"/>`, text(left + f * 2.3, y, o.names[1], `fill="${o.ink}"`)); }
    }
    return { svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${o.W} ${o.H}" width="${o.size?.[0] ?? o.W}" height="${o.size?.[1] ?? o.H}" font-family="${esc(o.family)}" font-size="${f}" role="img" aria-label="${esc(o.alt ?? '')}">${out.join('')}</svg>`, hidden: 0 };
  }

  // Tells Word and other programs how many centimetres wide the picture is.
  function pngSize(bytes, dpi) {
    const chunk = new Uint8Array(21), d = new DataView(chunk.buffer), perMeter = Math.round(dpi / 0.0254);
    d.setUint32(0, 9); chunk.set([112, 72, 89, 115], 4); d.setUint32(8, perMeter); d.setUint32(12, perMeter); chunk[16] = 1;
    let crc = ~0;
    for (let i = 4; i < 17; i++) { crc ^= chunk[i]; for (let k = 0; k < 8; k++) crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1; }
    d.setUint32(17, ~crc >>> 0);
    const out = new Uint8Array(bytes.length + 21); // after the signature and the IHDR chunk, together 33 bytes
    out.set(bytes.subarray(0, 33)); out.set(chunk, 33); out.set(bytes.subarray(33), 54);
    return out;
  }
  return { draw, curve, pngSize, pen, LIGHT, DARK };
})();
globalThis.Figure = Figure;
