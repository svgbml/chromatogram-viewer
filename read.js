'use strict';
// Reads chromatogram files. Everything here works on bytes and names, without a screen, so test.js can run it.
// A run is { name, format, sample, date, method, note, signals, spectra }.
//   signals: [{ name, unit, t, y, names }]   t in minutes; names: peaks that the instrument software already named
//   spectra: null, { kind:'uv', t, axis, data, unit } or { kind:'ms', t, start, mz, int }, from which one wavelength or m/z can be drawn
// ReadError.code is the name of a text in text.js.
class ReadError extends Error { constructor(code) { super(code); this.code = code; } }
const Read = (() => {
  const fail = (code) => { throw new ReadError(code); };
  const latin = (b, from, to) => { let s = ''; for (let i = from; i < to; i++) s += String.fromCharCode(b[i]); return s; };
  const view = (b) => new DataView(b.buffer, b.byteOffset, b.byteLength);
  const ramp = (from, to, n) => Float64Array.from({ length: n }, (_, i) => (n > 1 ? from + (to - from) * i / (n - 1) : from));
  const clean = (s) => String(s ?? '').replace(/\0/g, '').trim();

  // ---------- Agilent ChemStation and OpenLab: .ch, .uv, .ms ----------
  // A length byte, then the text: one byte per character in the old versions, two in the new ones.
  function pascal(b, at, wide) {
    if (at >= b.length) return '';
    const n = b[at], from = at + 1;
    if (from + n * (wide ? 2 : 1) > b.length) return '';
    return clean(wide ? new TextDecoder('utf-16le').decode(b.subarray(from, from + n * 2)) : latin(b, from, from + n));
  }
  const NEW = { wide: true, sample: 858, date: 2391, method: 2574, unit: 4172, signal: 4213, offset: 4724, factor: 4732 };
  const OLD = { wide: false, sample: 24, date: 178, method: 228, unit: 580, signal: 596, offset: 636, factor: 644 };

  // 16-bit steps from the previous value; -32768 announces a full 32-bit value.
  function steps(d, at) {
    const out = [];
    let v = 0;
    while (at + 2 <= d.byteLength && d.getUint8(at) === 0x10) {
      let n = d.getUint8(at + 1);
      for (at += 2; n > 0; n--) {
        if (at + 2 > d.byteLength) return out; // cut off
        const s = d.getInt16(at); at += 2;
        if (s === -32768) { if (at + 4 > d.byteLength) return out; v = d.getInt32(at); at += 4; } else v += s;
        out.push(v);
      }
    }
    return out;
  }
  // Steps of steps; 32767 announces a full 48-bit value.
  function doubleSteps(d, at) {
    const out = [];
    let v = 0, slope = 0;
    while (at + 2 <= d.byteLength) {
      const s = d.getInt16(at); at += 2;
      if (s === 32767) { if (at + 6 > d.byteLength) break; v = d.getInt16(at) * 4294967296 + d.getUint32(at + 2); slope = 0; at += 6; } else { slope += s; v += slope; }
      out.push(v);
    }
    return out;
  }
  function agilentCh(b, version) {
    const d = view(b), F = version.length === 3 ? NEW : OLD;
    if (b.length < 1024) fail('cutOff');
    // Some GC files say 4096, but the header of the new versions always runs to 6144.
    const at = Math.max((d.getInt32(264) - 1) * 512, F === NEW ? 6144 : 0);
    if (at < 512 || at > b.length) fail('cutOff');
    let y;
    if (version === '179') y = Float64Array.from({ length: Math.floor((b.length - at) / 8) }, (_, i) => d.getFloat64(at + i * 8, true));
    else y = Float64Array.from((version === '81' || version === '181' ? doubleSteps : steps)(d, at));
    if (y.length < 2) fail('empty');
    const whole = ['8', '30', '130'].includes(version);
    const [from, to] = [282, 286].map((o) => (whole ? d.getInt32(o) : d.getFloat32(o)) / 60000);
    let factor = d.getFloat64(F.factor);
    if (version === '8' && [1, 2, 3].includes(d.getInt32(542))) factor = 1.33321110047553;
    if (!Number.isFinite(factor) || factor === 0) factor = 1;
    // Version 130 keeps other data at the place where the newer versions keep the zero offset.
    let zero = version === '130' ? 0 : d.getFloat64(F.offset);
    if (!Number.isFinite(zero) || (zero !== 0 && Math.abs(zero) < 1e-12)) zero = 0;
    y = y.map((v) => v * factor + zero);
    const text = (k) => pascal(b, F[k], F.wide);
    return { format: `Agilent .ch (${version})`, sample: text('sample'), date: text('date'), method: text('method'),
      signals: [{ name: text('signal') || 'Signal', unit: text('unit'), t: ramp(from, to, y.length), y }], spectra: null };
  }
  function agilentUv(b, version, shift = 1) {
    const d = view(b), wide = version === '131', start = wide ? 4096 : 512;
    if (b.length < start + 22) fail('cutOff');
    const doubles = wide && pascal(b, 347, true).startsWith('OL');
    const [lo, hi, step] = [8, 10, 12].map((o) => d.getUint16(start + o, true) / 20);
    if (!(step > 0 && hi >= lo)) fail('empty');
    const w = Math.floor((hi - lo) / step + 1e-6) + 1, axis = Float64Array.from({ length: w }, (_, i) => lo + i * step);
    const factor = d.getFloat64(wide ? 3085 : 318) * shift;
    const claimed = d.getUint32(278), t = [], rows = [];
    for (let at = start; at + 22 <= b.length && (!claimed || t.length < claimed);) { // an interrupted run claims 0 spectra
      const time = d.getUint32(at + 4, true) / 60000, row = new Float32Array(w);
      at += 22;
      let v = 0, i = 0;
      for (; i < w; i++) {
        if (doubles) { if (at + 8 > b.length) break; v = d.getFloat64(at, true); at += 8; } else {
          if (at + 2 > b.length) break;
          const s = d.getInt16(at, true); at += 2;
          if (s === -32768) { if (at + 4 > b.length) break; v = d.getInt32(at, true); at += 4; } else v += s;
        }
        row[i] = v * factor;
      }
      if (i < w) break;
      t.push(time); rows.push(row);
    }
    if (t.length < 2) fail('empty');
    const data = new Float32Array(t.length * w);
    rows.forEach((r, i) => data.set(r, i * w));
    return { format: `Agilent .uv (${version})`, sample: pascal(b, wide ? 858 : 24, wide), date: pascal(b, wide ? 2391 : 178, wide), method: pascal(b, wide ? 2574 : 228, wide),
      signals: [], spectra: { kind: 'uv', t: Float64Array.from(t), axis, data, unit: 'mAU' } };
  }
  function agilentMs(b) {
    const d = view(b);
    if (b.length < 512) fail('cutOff');
    const lc = pascal(b, 4, false) === 'MSD Spectral File';
    const claimed = lc ? d.getUint32(278) : d.getUint16(322, true);
    const t = [], tic = [], start = [0], mz = [], int = [];
    let at = d.getUint16(266) * 2 - 2;
    while (t.length < claimed && at + 28 <= b.length) {
      const words = d.getUint16(at), n = d.getUint16(at + 12);
      if (words !== 14 + 2 * n || at + words * 2 > b.length) break;
      t.push(d.getInt32(at + 2) / 60000);
      for (let i = 0, p = at + 18; i < n; i++, p += 4) {
        const c = d.getUint16(p + 2);
        mz.push(d.getUint16(p) / 20); int.push((c & 0x3fff) * 8 ** (c >> 14)); // two bits hold a power of eight
      }
      start.push(mz.length);
      tic.push(d.getUint32(at + words * 2 - 4));
      at += words * 2;
    }
    if (t.length < 2) fail('empty');
    const time = Float64Array.from(t);
    return { format: 'Agilent .ms', sample: pascal(b, 24, false), date: pascal(b, 178, false), method: pascal(b, 228, false),
      signals: [{ name: 'TIC', unit: '', t: time, y: Float64Array.from(tic) }],
      spectra: { kind: 'ms', t: time, start: Uint32Array.from(start), mz: Float32Array.from(mz), int: Float32Array.from(int) } };
  }

  // ---------- Agilent OpenLab .dx: a zip file with the formats above ----------
  async function inflate(bytes, how) {
    const out = new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream(how)));
    try { return new Uint8Array(await out.arrayBuffer()); } catch { return fail('cutOff'); }
  }
  function zipList(b) {
    const d = view(b);
    let end = b.length - 22;
    while (end >= 0 && d.getUint32(end, true) !== 0x06054b50) end--;
    if (end < 0) fail('cutOff');
    const files = new Map();
    let at = d.getUint32(end + 16, true);
    for (let i = d.getUint16(end + 10, true); i > 0 && at + 46 <= b.length; i--) {
      const n = d.getUint16(at + 28, true), how = d.getUint16(at + 10, true), size = d.getUint32(at + 20, true), from = d.getUint32(at + 42, true);
      files.set(new TextDecoder().decode(b.subarray(at + 46, at + 46 + n)), async () => {
        const body = from + 30 + d.getUint16(from + 26, true) + d.getUint16(from + 28, true), raw = b.subarray(body, body + size);
        return how === 0 ? raw : how === 8 ? inflate(raw, 'deflate-raw') : fail('unknown');
      });
      at += 46 + n + d.getUint16(at + 30, true) + d.getUint16(at + 32, true);
    }
    return files;
  }
  const unxml = (s) => s.replace(/&(lt|gt|quot|apos|amp|#\d+|#x[\da-f]+);/gi, (_, e) => ({ lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' })[e.toLowerCase()]
    ?? String.fromCodePoint(/^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1))));
  const inner = (xml, tag) => clean(unxml(xml.match(new RegExp(`<(?:\\w+:)?${tag}(?:\\s[^>]*)?>([^<]*)<`))?.[1] ?? ''));
  async function agilentDx(b) {
    const zip = zipList(b), manifest = [...zip.keys()].find((n) => /(^|\/)injection\.acmd$/i.test(n));
    if (!manifest) fail('unknown');
    const xml = new TextDecoder().decode(await zip.get(manifest)()), about = new Map();
    for (const [, s] of xml.matchAll(/<(?:\w+:)?Signal(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?Signal>/g)) about.set(inner(s, 'TraceId').toLowerCase(), s);
    const info = xml.match(/<(?:\w+:)?InjectionInfo[\s\S]*?<\/(?:\w+:)?InjectionInfo>/)?.[0] ?? '';
    const run = { format: 'Agilent OpenLab .dx', sample: inner(info, 'SampleName'), date: inner(info, 'RunDateTime'), method: inner(info, 'AcquisitionMethod').split(/[\\/]/).pop(), signals: [], spectra: null };
    for (const [name, get] of zip) { // .it files hold pressure and temperature and are left out
      const [, id, ext] = name.toLowerCase().match(/([^/\\]+)\.(ch|uv)$/) ?? [];
      if (!ext) continue;
      const s = about.get(id) ?? '', bytes = await get(), version = pascal(bytes, 0, false);
      if (ext === 'uv') {
        const factor = Number(inner(s, 'ScaleFactor')); // this file format keeps part of the scale in the list of signals
        if (!run.spectra) run.spectra = agilentUv(bytes, version, factor > 0 ? factor : 1000 * 2 ** -27).spectra;
      } else {
        const [one] = agilentCh(bytes, version).signals;
        run.signals.push({ ...one, name: inner(s, 'Description') || one.name, unit: inner(s, 'Units') || one.unit });
      }
    }
    if (!run.signals.length && !run.spectra) fail('empty');
    run.signals.sort((p, q) => (p.name < q.name ? -1 : 1));
    return run;
  }

  // ---------- AIA / ANDI: a netCDF-3 file, for a detector (ASTM E1947) or a mass spectrometer (ASTM E2077) ----------
  function netcdf(b) {
    const d = view(b), sizes = [0, 1, 1, 2, 4, 4, 8];
    let at = 4;
    const u32 = () => { at += 4; return d.getUint32(at - 4); };
    const skip = (n) => { at += Math.ceil(n / 4) * 4; };
    const word = () => { const n = u32(), s = latin(b, at, at + n); skip(n); return s; };
    const text = (from, n) => { const s = b.subarray(from, from + n), z = s.indexOf(0), c = z < 0 ? s : s.subarray(0, z); try { return new TextDecoder('utf-8', { fatal: true }).decode(c).trim(); } catch { return latin(c, 0, c.length).trim(); } };
    const one = (type, p) => (type === 1 ? d.getInt8(p) : type === 3 ? d.getInt16(p) : type === 4 ? d.getInt32(p) : type === 5 ? d.getFloat32(p) : d.getFloat64(p));
    const list = (tag, each) => { const found = u32(), n = u32(); if (found !== tag && (found || n)) fail('cutOff'); return Array.from({ length: n }, each); };
    const attributes = () => Object.fromEntries(list(12, () => { const k = word(), type = u32(), n = u32(), v = type === 2 ? text(at, n) : n ? one(type, at) : null; skip(n * sizes[type]); return [k, v]; }));
    let records = u32();
    const dims = list(10, () => { word(); return u32(); });
    const about = attributes();
    const vars = list(11, () => {
      const v = { name: word() }, n = u32();
      v.dims = Array.from({ length: n }, () => dims[u32()]);
      Object.assign(v, { about: attributes(), type: u32(), size: u32() });
      if (b[3] === 2) at += 4; // 64-bit offsets; a file over 4 GB cannot be opened here anyway
      v.from = u32();
      return v;
    });
    const recordVars = vars.filter((v) => v.dims[0] === 0), stride = recordVars.length === 1
      ? recordVars[0].dims.slice(1).reduce((p, q) => p * q, sizes[recordVars[0].type]) : recordVars.reduce((s, v) => s + v.size, 0);
    if (records === 0xffffffff) records = stride ? Math.floor((b.length - Math.min(...recordVars.map((v) => v.from))) / stride) : 0;
    const find = (name) => vars.find((v) => v.name === name);
    return { about, attr: (name, key) => find(name)?.about[key],
      numbers(name) {
        const v = find(name);
        if (!v || v.type === 2) return null;
        const inRecord = v.dims[0] === 0, per = (inRecord ? v.dims.slice(1) : v.dims).reduce((p, q) => p * q, 1), n = inRecord ? records * per : per;
        const place = (i) => v.from + (inRecord ? Math.floor(i / per) * stride + (i % per) * sizes[v.type] : i * sizes[v.type]);
        if (n && place(n - 1) + sizes[v.type] > b.length) fail('cutOff');
        return Float64Array.from({ length: n }, (_, i) => one(v.type, place(i)));
      },
      texts(name) {
        const v = find(name);
        if (!v || v.type !== 2) return null;
        const width = v.dims.at(-1), inRecord = v.dims[0] === 0, n = inRecord ? records : v.dims.slice(0, -1).reduce((p, q) => p * q, 1);
        return Array.from({ length: n }, (_, i) => text(v.from + i * (inRecord ? stride : width), width));
      } };
  }
  function stamp(s) { // 20260514093000+0200
    const m = clean(s).match(/^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)/);
    return m ? `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}` : clean(s);
  }
  const plain = (a) => !!a?.length && a.every((v, i) => Number.isFinite(v) && Math.abs(v) < 9e36 && (i === 0 || v >= a[i - 1]));
  function aia(b) {
    const f = netcdf(b), scans = f.numbers('scan_acquisition_time');
    const run = { format: 'AIA .cdf', sample: clean(f.about.sample_name || f.about.experiment_title), date: stamp(f.about.injection_date_time_stamp || f.about.experiment_date_time_stamp), method: clean(f.about.detection_method_name || f.about.administrative_comments), signals: [], spectra: null };
    if (scans) {
      const t = scans.map((s) => s / 60), mz = f.numbers('mass_values'), index = f.numbers('scan_index'), count = f.numbers('point_count');
      let int = f.numbers('intensity_values'), tic = f.numbers('total_intensity');
      if (!plain(t) || t.length < 2) fail('empty');
      const factor = (name) => f.attr(name, 'scale_factor') || 1;
      if (mz && int && count && mz.length === int.length) {
        const mzFactor = factor('mass_values'), intFactor = factor('intensity_values');
        int = int.map((v) => v * intFactor);
        const start = new Uint32Array(t.length + 1), kept = [], keptInt = [];
        for (let s = 0, next = 0; s < t.length; s++) {
          const from = index?.[s] >= 0 ? index[s] : next;
          for (let i = from; i < Math.min(from + count[s], mz.length); i++) { kept.push(mz[i] * mzFactor); keptInt.push(int[i]); }
          next = from + count[s];
          start[s + 1] = kept.length;
        }
        run.spectra = { kind: 'ms', t, start, mz: Float32Array.from(kept), int: Float32Array.from(keptInt) };
      }
      if (!tic || tic.length !== t.length || !tic.some((v) => v > 0)) tic = run.spectra ? total(run.spectra) : fail('empty');
      run.signals.push({ name: 'TIC', unit: '', t, y: tic.map((v) => (Math.abs(v) < 9e36 ? v : 0)) });
      return run;
    }
    const y = f.numbers('ordinate_values');
    if (!y || y.length < 2) fail('empty');
    const unit = clean(f.about.retention_unit).toLowerCase(), minutes = unit.startsWith('min') ? 1 : /^(ms|msec|milli)/.test(unit) ? 1 / 60000 : 1 / 60; // the standard says seconds
    let t = f.numbers('raw_data_retention');
    if (t?.length !== y.length || !plain(t) || t.at(-1) <= t[0]) {
      const step = f.numbers('actual_sampling_interval')?.[0], delay = f.numbers('actual_delay_time')?.[0];
      if (!(step > 0 && step < 9e36)) fail('noTime');
      t = y.map((_, i) => (Math.abs(delay) < 9e36 ? delay : 0) + i * step);
    }
    const at = f.numbers('peak_retention_time'), names = f.texts('peak_name') ?? [];
    run.signals.push({ name: clean(f.about.detector_name) || 'Signal', unit: clean(f.about.detector_unit), t: t.map((v) => v * minutes), y,
      names: at ? names.map((name, i) => ({ t: at[i] * minutes, name })).filter((p) => p.name && Number.isFinite(p.t)) : [] });
    return run;
  }
  function total(s) {
    return Float64Array.from({ length: s.t.length }, (_, i) => { let sum = 0; for (let k = s.start[i]; k < s.start[i + 1]; k++) sum += s.int[k]; return sum; });
  }

  // ---------- mzML ----------
  const fromBase64 = (s) => (Uint8Array.fromBase64 ? Uint8Array.fromBase64(s) : Uint8Array.from(atob(s.replace(/\s/g, '')), (c) => c.charCodeAt(0)));
  const TIME = { 'UO:0000010': 1 / 60, 'UO:0000028': 1 / 60000, 'UO:0000031': 1, 'MS:1000038': 1 };
  async function mzml(text) {
    const groups = new Map([...text.slice(0, text.search(/<(spectrumList|chromatogramList)\b/)).matchAll(/<referenceableParamGroup [^>]*id="([^"]*)"[^>]*>([\s\S]*?)<\/referenceableParamGroup>/g)].map((m) => [m[1], m[2]]));
    const whole = (s) => s.replace(/<referenceableParamGroupRef [^>]*ref="([^"]*)"[^>]*>/g, (_, id) => groups.get(id) ?? '');
    const has = (s, id) => s.includes(`accession="${id}"`) && new RegExp(`<cvParam[^>]*\\saccession="${id}"`).test(s);
    const param = (s, id) => { const tag = s.match(new RegExp(`<cvParam[^>]*\\saccession="${id}"[^>]*>`))?.[0]; return tag && { value: Number(tag.match(/\svalue="([^"]*)"/)?.[1]), unit: tag.match(/unitAccession="([^"]*)"/)?.[1] }; };
    async function array(s) {
      if (/MS:10023(12|13|14)|MS:1002746|MS:1002747|MS:1002748/.test(s)) fail('numpress');
      let bytes = fromBase64(s.match(/<binary>([^<]*)</)?.[1] ?? '');
      if (has(s, 'MS:1000574') && bytes.length) bytes = await inflate(bytes, 'deflate');
      const d = view(bytes);
      return has(s, 'MS:1000521') ? Float64Array.from({ length: bytes.length >> 2 }, (_, i) => d.getFloat32(i * 4, true)) : Float64Array.from({ length: bytes.length >> 3 }, (_, i) => d.getFloat64(i * 8, true));
    }
    const arrays = (s) => [...s.matchAll(/<binaryDataArray [\s\S]*?<\/binaryDataArray>/g)].map((m) => m[0]);
    function* parts(tag) { for (let at = text.indexOf(`<${tag} `); at >= 0;) { const end = text.indexOf(`</${tag}>`, at); if (end < 0) return; yield whole(text.slice(at, end)); at = text.indexOf(`<${tag} `, end); } }
    const t = [], tic = [], start = [0], mz = [], int = [];
    let centroid = true;
    for (const s of parts('spectrum')) {
      if ((param(s, 'MS:1000511')?.value ?? 1) > 1) continue; // fragment spectra are no part of the total
      const time = param(s, 'MS:1000016');
      if (!time) continue;
      const list = arrays(s), m = list.find((a) => has(a, 'MS:1000514')), i = list.find((a) => has(a, 'MS:1000515'));
      if (!m || !i) continue;
      const [mv, iv] = [await array(m), await array(i)];
      let sum = 0;
      for (let k = 0; k < Math.min(mv.length, iv.length); k++) { if (iv[k] > 0) { mz.push(mv[k]); int.push(iv[k]); sum += iv[k]; } }
      if (has(s, 'MS:1000128')) centroid = false;
      t.push(time.value * (TIME[time.unit] ?? 1)); tic.push(param(s, 'MS:1000285')?.value || sum); start.push(mz.length);
    }
    const run = { format: 'mzML', sample: unxml(text.match(/<sample [^>]*\sname="([^"]*)"/)?.[1] ?? ''), date: clean(text.match(/<run [^>]*startTimeStamp="([^"]*)"/)?.[1]).replace('T', ' ').replace('Z', ' UTC'), method: '', signals: [], spectra: null };
    if (t.length > 1 && plain(t)) {
      const time = Float64Array.from(t);
      run.spectra = { kind: 'ms', t: time, start: Uint32Array.from(start), mz: Float64Array.from(mz), int: Float32Array.from(int), centroid };
      run.signals.push({ name: 'TIC', unit: '', t: time, y: Float64Array.from(tic) });
    }
    for (const s of parts('chromatogram')) {
      if (run.signals.length >= 200) break;
      const list = arrays(s), ta = list.find((a) => has(a, 'MS:1000595')), ya = list.find((a) => a !== ta && (has(a, 'MS:1000515') || /unitAccession="MS:1000515"/.test(a)));
      if (!ta || !ya) continue;
      const isTic = has(s, 'MS:1000235'), name = unxml(s.match(/\sid="([^"]*)"/)?.[1] ?? '') || 'TIC';
      if (run.spectra && (isTic || /^TIC$/i.test(name))) continue; // already there
      const tv = await array(ta), yv = await array(ya), unit = ta.match(/<cvParam[^>]*\saccession="MS:1000595"[^>]*>/)[0].match(/unitAccession="([^"]*)"/)?.[1];
      if (tv.length < 2 || tv.length !== yv.length || !plain(tv)) continue;
      run.signals.push({ name: isTic ? 'TIC' : name, unit: '', t: tv.map((v) => v * (TIME[unit] ?? 1)), y: yv });
    }
    if (!run.signals.length) fail('empty');
    return run;
  }

  // ---------- text ----------
  function decode(b) {
    if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b);
    if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b);
    if (b.subarray(0, 4096).includes(0)) fail('unknown');
    try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return new TextDecoder('windows-1252').decode(b); }
  }
  // The comma is the decimal sign unless it separates the columns.
  const value = (s, comma) => { s = s.trim().replace(/^"(.*)"$/, '$1').trim(); if (!s) return NaN; return Number(comma ? s.replace(',', '.') : s); };
  const perMinute = (head) => (/\b(ms|msec|milliseconds?)\b/i.test(head) ? 1 / 60000 : /\b(s|sec|secs|seconds?|seconden)\b/i.test(head) ? 1 / 60 : /\b(min|mins|minutes?|minuten)\b/i.test(head) ? 1 : null);

  // Shimadzu LabSolutions and GCsolution: named sections between square brackets.
  function shimadzu(lines) {
    const runs = [];
    let run = null;
    for (let i = 0; i < lines.length; i++) {
      const title = lines[i].match(/^\[(.+)\]\s*$/)?.[1];
      if (title === 'Header' || (title && !run)) runs.push(run = { format: 'Shimadzu ASCII', sample: '', date: '', method: '', signals: [], spectra: null });
      if (!title) continue;
      const isChrom = /Chromatogram/i.test(title), about = {};
      let j = i + 1, sep = '\t';
      for (; j < lines.length && !lines[j].startsWith('[') && !/^(R|Ret)\.\s?Time/i.test(lines[j]); j++) {
        const m = lines[j].match(/^([^\t,]+)([\t,])(.*)$/);
        if (m) { about[m[1].trim()] = m[3].trim(); sep = m[2]; }
      }
      if (title === 'Sample Information') { run.sample = about['Sample Name'] ?? ''; run.date = about.Acquired ?? ''; }
      if (!isChrom || !/^(R|Ret)\.\s?Time/i.test(lines[j] ?? '')) continue;
      const comma = sep !== ',', t = [], y = [], factor = value(about['Intensity Multiplier'] ?? '1', comma) || 1;
      for (j++; j < lines.length; j++) {
        const c = lines[j].split(sep), a = value(c[0], comma), v = value(c[1] ?? '', comma);
        if (Number.isNaN(a) || Number.isNaN(v)) break;
        t.push(a); y.push(v * factor);
      }
      const nm = value(about['Wavelength(nm)'] ?? '', comma);
      if (t.length > 1) run.signals.push({ name: (title.match(/\((.+)\)/)?.[1] ?? title) + (nm ? ` ${nm} nm` : ''), unit: about['Intensity Units'] ?? '', t: Float64Array.from(t), y: Float64Array.from(y) });
      i = j - 1;
    }
    const good = runs.filter((r) => r.signals.length);
    if (!good.length) fail('empty');
    return good;
  }
  // Any table with a time column: Chromeleon, Empower .arw, ChemStation .csv, Excel exports.
  function table(lines) {
    const seps = ['\t', ';', ',', /\s+/];
    const cellsOf = (line, sep) => { const c = (sep instanceof RegExp ? line.trim() : line).split(sep); while (c.length > 1 && !c.at(-1).trim()) c.pop(); return c; };
    const isRow = (c, comma) => c.length > 1 && !Number.isNaN(value(c[0], comma)) && c.slice(1).every((s) => /^\s*("?n\.?a\.?"?|)\s*$/i.test(s) || !Number.isNaN(value(s, comma))) && c.slice(1).some((s) => !Number.isNaN(value(s, comma)));
    const sample = lines.filter((_, i) => i >= lines.length * 0.4 && i < lines.length * 0.4 + 60);
    const [score, sep] = seps.map((s) => [sample.filter((l) => isRow(cellsOf(l, s), s !== ',')).length, s]).reduce((p, q) => (q[0] > p[0] ? q : p));
    if (!score) fail('noTable');
    const comma = sep !== ',';
    let best = [0, 0], from = -1, cols = 0; // the longest stretch of rows with the same number of columns
    for (let i = 0; i <= lines.length; i++) {
      const c = i < lines.length ? cellsOf(lines[i], sep) : [], ok = isRow(c, comma);
      if (from >= 0 && (!ok || c.length !== cols)) { if (i - from > best[1] - best[0]) best = [from, i]; from = -1; }
      if (ok && from < 0) { from = i; cols = c.length; }
    }
    const rows = lines.slice(...best).map((l) => cellsOf(l, sep)), n = rows[0].length;
    if (rows.length < 10) fail('noTable');
    const unquote = (s) => clean(s).replace(/^"(.*)"$/, '$1');
    const heads = [1, 2, 3].map((k) => lines[best[0] - k]).filter((l) => l !== undefined).map((l) => cellsOf(l, sep).map(unquote)).filter((c) => c.length === n);
    const spectral = heads.find((c) => c.slice(2).length >= 4 && c.slice(2).every((s) => { const v = value(s, comma); return v >= 150 && v <= 1200; }));
    const head = spectral ?? heads[0] ?? [];
    const column = (k) => Float64Array.from(rows, (r) => value(r[k], comma));
    let time = head.findIndex((h) => /time|tijd|minut|^rt\b|^min/i.test(h) && !/integr|step/i.test(h));
    if (time < 0) time = 0;
    let t = column(time), unit = perMinute((head[time] ?? '').replace(/[()[\]_/]/g, ' ')), note = null;
    if (!plain(t) || t.at(-1) <= t[0]) fail('noTime');
    if (!unit) { const seconds = t.at(-1) > 240; unit = seconds ? 1 / 60 : 1; note = seconds ? 'guessSeconds' : 'guessMinutes'; }
    t = t.map((v) => v * unit);
    // Chromeleon and Empower put their details above the table.
    const about = {};
    for (const l of lines.slice(0, best[0])) { const c = cellsOf(l, sep).map(unquote); if (c.length === 2) about[c[0].toLowerCase()] ??= c[1]; }
    if (/^"?SampleName|"Channel"|"Det\. Units"/.test(lines[0])) cellsOf(lines[0], sep).forEach((k, i) => { about[unquote(k).toLowerCase()] = unquote(cellsOf(lines[1], sep)[i] ?? ''); });
    const run = { format: 'Text', sample: about.samplename ?? about.injection ?? about.name ?? '', date: [about['injection date'], about['injection time']].filter(Boolean).join(' ') || about['inject time'] || '', method: about['instrument method'] ?? '', note, signals: [], spectra: null };
    const others = rows[0].map((_, k) => k).filter((k) => k !== time && !/^(step|integr|#|index|scan|no\.?$|nr\.?$)/i.test(head[k] ?? ''));
    if (spectral) {
      const axis = others.map((k) => value(head[k], comma)), keep = others.filter((_, i) => axis[i] >= 150), data = new Float32Array(rows.length * keep.length);
      rows.forEach((r, i) => keep.forEach((k, j) => { data[i * keep.length + j] = value(r[k], comma) || 0; }));
      run.spectra = { kind: 'uv', t, axis: Float64Array.from(axis.filter((v) => v >= 150)), data, unit: about['det. units'] ?? about['signal unit'] ?? (lines.slice(0, best[0]).join('').includes('(mAU)') ? 'mAU' : '') };
      return run;
    }
    for (const k of others) {
      const y = column(k);
      let last = 0;
      for (let i = 0; i < y.length; i++) { if (Number.isNaN(y[i])) y[i] = last; else last = y[i]; }
      let [, label, unitText] = (head[k] ?? '').match(/^(.*?)\s*[([]([^)\]]+)[)\]]$/) ?? [null, head[k] ?? '', ''];
      const nm = Number(label);
      if (label && nm >= 150 && nm <= 1200) label = `${nm} nm`; // ChemStation exports put only the wavelength above the column
      const generic = !label || /^(value|intensity|signal|waarde|signaal)$/i.test(label);
      run.signals.push({ name: (generic && others.length === 1 ? about.channel : '') || label || `Signal ${run.signals.length + 1}`, unit: unitText || about['det. units'] || about['signal unit'] || '', t, y });
    }
    if (!run.signals.length) fail('noTable');
    return run;
  }

  // ---------- which kind of file ----------
  async function parse(b) {
    if (!b.length) fail('empty');
    const head = latin(b, 0, Math.min(b.length, 600)), version = pascal(b, 0, false);
    if (head.startsWith('CDF') && (b[3] === 1 || b[3] === 2)) return [aia(b)];
    if (head.startsWith('PK\x03\x04')) return [await agilentDx(b)];
    if (head.startsWith('\x012\0\0')) return [agilentMs(b)];
    if (/^(8|81|30|130|179|181)$/.test(version) && b.length > 1024 && b[version.length + 1] < 32) return [agilentCh(b, version)];
    if (/^(31|131)$/.test(version) && b[version.length + 1] < 32) return [agilentUv(b, version)];
    if (head.startsWith('\xd0\xcf\x11\xe0')) fail('shimadzuRaw');
    if (head.startsWith('\x01\xa1F\0i\0n\0')) fail('thermoRaw');
    if (head.startsWith('\x89HDF')) fail('unknown');
    if (b.length > 5e8) fail('tooBig'); // browsers cannot hold a longer text
    const text = decode(b).replace(/^\uFEFF/, '');
    if (/<(indexed)?mzML\b/.test(text.slice(0, 2000))) return [await mzml(text)];
    if (/^\s*<|^\s*\{/.test(text)) fail('unknown');
    const lines = text.split(/\r\n|\r|\n/);
    if (lines.slice(0, 200).some((l) => /^\[(Header|.*Chromatogram.*)\]\s*$/.test(l))) return shimadzu(lines);
    return [table(lines)];
  }
  async function file(name, bytes) {
    let runs;
    try { runs = await parse(bytes); } catch (e) { if (e instanceof RangeError) fail('cutOff'); throw e; } // a read past the end
    return runs.map((r) => ({ name: r.sample || name.replace(/\.[^.]+$/, ''), file: name, note: null, ...r }));
  }

  // ---------- one wavelength or m/z out of the spectra ----------
  function slice(s, at, tolerance) {
    if (s.kind === 'uv') {
      const w = s.axis.length;
      let k = 0;
      for (let i = 1; i < w; i++) if (Math.abs(s.axis[i] - at) < Math.abs(s.axis[k] - at)) k = i;
      return { at: s.axis[k], t: s.t, y: Float64Array.from({ length: s.t.length }, (_, i) => s.data[i * w + k]) };
    }
    return { at, t: s.t, y: Float64Array.from({ length: s.t.length }, (_, i) => { let sum = 0; for (let k = s.start[i]; k < s.start[i + 1]; k++) if (Math.abs(s.mz[k] - at) <= tolerance + 1e-6) sum += s.int[k]; return sum; }) };
  }
  return { file, slice, netcdf };
})();
Object.assign(globalThis, { Read, ReadError });
