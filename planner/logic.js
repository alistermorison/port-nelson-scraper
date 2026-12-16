// Wednesday course planner: pure model code (no DOM).
// Times inside the model are "wall minutes": minutes since 1970 of the NZ local clock,
// so LINZ tide times (local) and race times (local) compare directly.

const D = Math.PI / 180;
export const REF_RATING = 0.88; // rating that the base speeds (Course guide col C) apply to

export const DEFAULTS = {
  decide: '17:20', start1: '17:55', start2: '18:00',
  limitFirst: 100, limitOther: 120,      // NOR: first boat 100 min, other boats 120 min
  target: 0.95,
  win1: [80, 90], win2: [75, 85],       // target first-boat time (min) for Div 1 / Div 2
  reachMax: 0.65,                        // courses with this share of reaching or more are never recommended
  // Course guide col C: speed of a 0.88-rated boat in wind bands <8, 8-12, 12+, 15+
  bandSpeeds: [4, 5, 6, 7],
  upA: 42, upV: 1.10, reachV: 1.20, dnA: 150, dnV: 1.05,   // polar shape, relative to band speed
  upQ: 60, dnQ: 130,                     // true wind angle limits for "upwind" / "downwind" legs
  ebbMax: 2.0, refRange: 3.0,            // harbour channel stream (kn) at a 3.0 m range
  pace: 0.93,                            // fleet pace vs col C; back-test of the logged races gave ~0.93
  sims: 400, qualityBand: 0.10,
  sigmaLight: 0.08, sigmaFresh: 0.04,    // boat scatter (log) below 4 kn / above 8 kn, from TBCC results
};

// ---------- geometry ----------
export function leg(a, b) {
  const lat0 = (a.lat + b.lat) / 2 * D;
  const dy = (b.lat - a.lat) * 60, dx = (b.lon - a.lon) * 60 * Math.cos(lat0);
  return { dist: Math.hypot(dx, dy), brg: (Math.atan2(dx, dy) / D + 360) % 360 };
}
export const twa = (twd, brg) => Math.abs(((twd - brg + 540) % 360) - 180);

// Build the legs of a course: Start (Pile 6) -> out via Pile 0 -> marks -> Pile 0 -> Finish (Pile 5).
export function buildCourse(data, id) {
  const m = id.match(/^([A-Z])(?:\+(\d))?$/);
  if (!m) return null;
  const hc = data.harbourCourses.find(c => c.id === id);
  if (hc) {
    const h = hc.card / 2;
    return { id, harbour: true, card: hc.card, dist: hc.card, note: hc.note, marks: ['P6', 'P0', 'P5'],
      legs: [{ dist: h, brg: 290, zone: 'harbour', dir: 'out', to: 'P0' }, { dist: h, brg: 110, zone: 'harbour', dir: 'in', to: 'P5' }] };
  }
  const base = data.courses.find(c => c.id === m[1]);
  if (!base) return null;
  const seq = [...base.marks];
  if (m[2]) {
    if (!'ABCDEFGHI'.includes(m[1])) return null;
    seq.push(...data.extensions[m[2]]);
  }
  const pts = ['P6', 'P0', ...seq, 'P0', 'P5'].filter((p, i, a) => i === 0 || p !== a[i - 1]);
  const legs = [];
  for (let i = 1; i < pts.length; i++) {
    const g = leg(data.marks[pts[i - 1]], data.marks[pts[i]]);
    const harbourLeg = i === 1 || i === pts.length - 1;
    legs.push({ ...g, zone: harbourLeg ? 'harbour' : 'out', dir: i === 1 ? 'out' : (i === pts.length - 1 ? 'in' : null), from: pts[i - 1], to: pts[i] });
  }
  // Scale outside legs so the total matches the course card where one exists (roundings, clearances).
  const scale = courseScale(data);
  const outGeom = legs.filter(l => l.zone === 'out').reduce((s, l) => s + l.dist, 0);
  const harb = legs.filter(l => l.zone === 'harbour').reduce((s, l) => s + l.dist, 0);
  const f = (!m[2] && base.card) ? (base.card - harb) / outGeom : scale;
  legs.forEach(l => { if (l.zone === 'out') l.dist *= f; });
  return { id, harbour: false, ext: m[2] || null, base: m[1], marks: pts, legs,
    dist: legs.reduce((s, l) => s + l.dist, 0), card: (!m[2] && base.card) || null };
}
let _scale = null;
function courseScale(data) {
  if (_scale) return _scale;
  const fs = [];
  for (const c of data.courses) {
    if (!c.card) continue;
    const pts = ['P6', 'P0', ...c.marks, 'P0', 'P5'].filter((p, i, a) => i === 0 || p !== a[i - 1]);
    let out = 0, harb = 0;
    for (let i = 1; i < pts.length; i++) {
      const d = leg(data.marks[pts[i - 1]], data.marks[pts[i]]).dist;
      if (i === 1 || i === pts.length - 1) harb += d; else out += d;
    }
    fs.push((c.card - harb) / out);
  }
  return (_scale = fs.reduce((a, b) => a + b, 0) / fs.length);
}
export function allCourseIds(data) {
  const ids = data.courses.map(c => c.id);
  for (const b of 'ABCDEFGHI') for (const e of Object.keys(data.extensions)) ids.push(`${b}+${e}`);
  return [...ids, ...data.harbourCourses.map(c => c.id)];
}

// ---------- boat speed ----------
export function baseSpeed(tws, S) {
  const b = S.bandSpeeds; // at 6, 10, 13.5, 17.5 kn
  const pts = [[0, 0], [2, b[0] * 0.4], [4, b[0] * 0.75], [6, b[0]], [10, b[1]], [13.5, b[2]], [17.5, b[3]], [30, b[3]]];
  if (tws <= 0) return 0;
  for (let i = 1; i < pts.length; i++) {
    if (tws <= pts[i][0]) {
      const [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
      return y0 + (y1 - y0) * (tws - x0) / (x1 - x0);
    }
  }
  return b[3];
}
// Speed made good along a leg, relative to band speed, for a leg at true wind angle a.
export function vmc(a, S) {
  if (a <= S.upA) return S.upV * Math.cos(S.upA * D) / Math.cos(a * D);
  if (a >= S.dnA) return S.dnV * Math.cos((180 - S.dnA) * D) / Math.cos((180 - a) * D);
  if (a <= 90) return S.upV + (S.reachV - S.upV) * (a - S.upA) / (90 - S.upA);
  return S.reachV + (S.dnV - S.reachV) * (a - 90) / (S.dnA - 90);
}
export const legClass = (a, S) => a <= S.upQ ? 'up' : (a >= S.dnQ ? 'down' : 'reach');
export function sigmaFor(tws, S) {
  if (tws <= 4) return S.sigmaLight;
  if (tws >= 8) return S.sigmaFresh;
  return S.sigmaLight + (S.sigmaFresh - S.sigmaLight) * (tws - 4) / 4;
}

// ---------- time and tide ----------
export const wallMin = (y, mo, d, h = 0, mi = 0) => Date.UTC(y, mo - 1, d, h, mi) / 60000;
export function parseHM(s) { const [h, m] = s.split(':').map(Number); return h * 60 + m; }
export function fmtClock(wm) {
  const d = new Date(Math.round(wm) * 60000);
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
}
export function makeTide(events) {
  const ev = events.map(([t, h]) => {
    const [ds, ts] = t.split('T'); const [y, mo, d] = ds.split('-').map(Number); const [hh, mm] = ts.split(':').map(Number);
    return { t: wallMin(y, mo, d, hh, mm), h };
  }).sort((a, b) => a.t - b.t);
  function bracket(t) {
    let lo = 0, hi = ev.length - 1;
    if (t < ev[0].t || t > ev[hi].t) return null;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (ev[mid].t <= t) lo = mid; else hi = mid; }
    return [ev[lo], ev[hi]];
  }
  return {
    events: ev,
    height(t) { const b = bracket(t); if (!b) return null; const [a, c] = b; const f = (t - a.t) / (c.t - a.t); return a.h + (c.h - a.h) * (1 - Math.cos(Math.PI * f)) / 2; },
    // Harbour channel stream, kn: positive = ebb (out of harbour), negative = flood.
    stream(t, S) {
      const b = bracket(t); if (!b) return 0; const [a, c] = b;
      const f = (t - a.t) / (c.t - a.t), range = Math.abs(a.h - c.h);
      const sgn = a.h > c.h ? 1 : -1; // falling = ebb
      return sgn * S.ebbMax * (range / S.refRange) * Math.sin(Math.PI * f);
    },
    around(t, n = 2) { const i = ev.findIndex(e => e.t > t); return ev.slice(Math.max(0, i - n), i + n); },
  };
}

// ---------- wind scenario ----------
// cond: { tws, twd, trend, shiftDir, shiftAt (wall min), sunset (wall min), fc: [{t, s, d}], t0 (wall min of 17:55) }
export function windAt(t, cond) {
  const dt = t - cond.t0, c = x => Math.max(0, Math.min(1, x));
  let s = cond.tws, d = cond.twd;
  switch (cond.trend) {
    case 'building': s *= 1 + 0.4 * c(dt / 120); break;
    case 'dying': s *= 1 - 0.6 * c(dt / 120); break;
    case 'sunset': if (cond.sunset) s *= 1 - 0.7 * c((t - (cond.sunset - 75)) / 90); break;
    case 'history': if (cond.hist) {
      const h = cond.hist, x = t - h.origin;
      const r = interpSteps(h.steps, h.ratio, x), tu = interpSteps(h.steps, h.turn, x);
      if (r != null) s *= r;
      if (tu != null) d += tu;
    } break;
    case 'forecast': if (cond.fc && cond.fc.length) {
      const f = interpFc(cond.fc, t), f0 = interpFc(cond.fc, cond.t0);
      if (f && f0 && f0.s > 0.5) s *= Math.max(0.2, Math.min(2.5, f.s / f0.s));
      if (f && f0) d += ((f.d - f0.d + 540) % 360) - 180;
    } break;
  }
  if (cond.shiftDir != null && cond.shiftAt != null && t > cond.shiftAt) {
    const k = c((t - cond.shiftAt) / 20), delta = ((cond.shiftDir - d + 540) % 360) - 180;
    d += delta * k;
  }
  return { s: Math.max(0, s), d: (d + 360) % 360 };
}
function interpSteps(steps, vals, x) {
  const pts = steps.map((st, i) => [st, vals[i]]).filter(p => p[1] != null);
  if (!pts.length) return null;
  if (x <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) if (x <= pts[i][0]) {
    const [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
    return y0 + (y1 - y0) * (x - x0) / (x1 - x0);
  }
  return pts[pts.length - 1][1];
}

// ---------- evening history (harbour_conditions, built nightly into evening.json) ----------
// Pool evenings with tonight's start wind band from the nearest months until there are at least
// minEvenings, then take the median wind ratio / direction change at each step and the spread.
export function historyCurve(H, month, tws) {
  if (!H || !H.evenings || !H.evenings.length) return null;
  const band = H.bands.find(([lo, hi]) => tws >= lo && tws < hi) || H.bands[H.bands.length - 1];
  const md = (a, b) => Math.min(Math.abs(a - b), 12 - Math.abs(a - b));
  const inBand = H.evenings.filter(e => e[1] >= band[0] && e[1] < band[1]);
  let pool = [], k = 0;
  for (; k <= 6; k++) { pool = inBand.filter(e => md(e[0], month) <= k); if (pool.length >= H.minEvenings) break; }
  if (pool.length < 3) return null;
  const n = H.steps.length, q = (arr, p) => arr[Math.min(arr.length - 1, Math.floor(p * arr.length))];
  const ratio = [], p10 = [], p90 = [], turn = [];
  for (let i = 0; i < n; i++) {
    const rs = pool.map(e => e[2][i]).filter(v => v != null).sort((a, b) => a - b);
    const ts = pool.map(e => e[3][i]).filter(v => v != null).sort((a, b) => a - b);
    ratio.push(rs.length ? q(rs, 0.5) : null); p10.push(rs.length ? q(rs, 0.1) : null); p90.push(rs.length ? q(rs, 0.9) : null);
    turn.push(ts.length ? q(ts, 0.5) : null);
  }
  // Wind uncertainty for the Monte Carlo: the spread (10th-90th percentile, as a log sigma) of each
  // evening's average wind over the race (30-150 min after the decision), relative to its start wind.
  const avgs = pool.map(e => { const v = e[2].slice(1, 6).filter(x => x != null); return v.length ? v.reduce((a, b) => a + b) / v.length : null; })
    .filter(v => v > 0).sort((a, b) => a - b);
  const sigmaW = avgs.length >= 5 ? Math.max(0.1, Math.min(0.35, Math.log(q(avgs, 0.9) / q(avgs, 0.1)) / 2.56)) : 0.2;
  return { steps: H.steps, ratio, p10, p90, turn, n: pool.length, monthsAround: k, band, sigmaW };
}

// Big changes the weather model expects between the start and two hours later (gradient wind):
// returns null unless the speed changes by 5 kn or more or the direction by 45 degrees or more.
export function modelChange(fc, t0, span = 120) {
  if (!fc || fc.length < 2) return null;
  const a = interpFc(fc, t0), b = interpFc(fc, t0 + span);
  if (!a || !b) return null;
  const ds = b.s - a.s, dd = ((b.d - a.d + 540) % 360) - 180;
  if (Math.abs(ds) < 5 && Math.abs(dd) < 45) return null;
  return { from: a, to: b, ds, dd };
}

function interpFc(fc, t) {
  if (t <= fc[0].t) return fc[0];
  for (let i = 1; i < fc.length; i++) if (t <= fc[i].t) {
    const a = fc[i - 1], b = fc[i], f = (t - a.t) / (b.t - a.t);
    return { s: a.s + (b.s - a.s) * f, d: a.d + ((((b.d - a.d) + 540) % 360) - 180) * f };
  }
  return fc[fc.length - 1];
}

// ---------- one boat round one course ----------
// Returns cumulative minutes at the end of each leg (Infinity if it cannot make progress).
export function boatRun(course, rating, perf, wf, startWall, cond, tide, S, cls) {
  const out = []; let t = 0;
  for (const L of course.legs) {
    const n = Math.max(1, Math.ceil(L.dist / 0.4)), seg = L.dist / n;
    for (let i = 0; i < n; i++) {
      if (!isFinite(t)) break;
      const w = windAt(startWall + t, cond), tws = w.s * wf;
      const a = course.harbour ? 90 : twa(w.d, L.brg);
      let v = baseSpeed(tws, S) * (rating / REF_RATING) * perf * vmc(a, S);
      if (L.zone === 'harbour') { const c = tide ? tide.stream(startWall + t, S) : 0; v += L.dir === 'out' ? c : -c; }
      if (v < 0.15) { t = Infinity; break; }
      const dtm = seg / v * 60;
      if (cls && L.zone === 'out') cls[legClass(a, S)] += dtm;
      t += dtm;
    }
    out.push(t);
  }
  return out;
}

export function rng(seed) { // mulberry32 + Box-Muller
  let a = seed >>> 0;
  const u = () => { a |= 0; a = a + 0x6D2B79F5 | 0; let x = Math.imul(a ^ a >>> 15, 1 | a); x = x + Math.imul(x ^ x >>> 7, 61 | x) ^ x; return ((x ^ x >>> 14) >>> 0) / 4294967296; };
  return () => Math.sqrt(-2 * Math.log(u() + 1e-12)) * Math.cos(2 * Math.PI * u());
}
const pct = (arr, p) => { const a = [...arr].sort((x, y) => x - y); return a[Math.min(a.length - 1, Math.floor(p * a.length))]; };

// ---------- Monte Carlo for one course and one division ----------
// boats: [{name, rating, k, include}]; opts: { pace (speed multiplier), sigmaW }
export function evaluate(course, boats, startWall, cond, tide, S, opts = {}) {
  const N = opts.sims || S.sims, g = rng(opts.seed || 12345);
  const sigmaW = opts.sigmaW ?? (cond.trend === 'history' && cond.hist ? cond.hist.sigmaW :
    (['dying', 'sunset'].includes(cond.trend) || cond.shiftDir != null ? 0.25 : 0.15));
  const pace = (opts.pace || 1) * (S.pace || 1);
  const sig = sigmaFor(cond.tws, S);
  const nl = course.legs.length;
  let ok = 0, okShort = 0; const leaders = [], lasts = [], lastsShort = [];
  const limiting = {}; const perBoat = boats.map(() => 0);
  for (let s = 0; s < N; s++) {
    const wf = Math.exp(g() * sigmaW);
    let lead = Infinity, last = 0, leadS = Infinity, lastS = 0, who = null;
    boats.forEach((b, i) => {
      const perf = pace * Math.exp(g() * sig * (b.k || 1));
      const r = boatRun(course, b.rating, perf, wf, startWall, cond, tide, S);
      const tf = r[nl - 1], ts = r[nl - 2] ?? tf;
      if (tf <= S.limitOther) perBoat[i]++;
      lead = Math.min(lead, tf); leadS = Math.min(leadS, ts);
      if (!b.include) return;
      if (tf > last) { last = tf; who = b.name; }
      lastS = Math.max(lastS, ts);
    });
    leaders.push(lead); lasts.push(last); lastsShort.push(lastS);
    if (lead <= S.limitFirst && last <= S.limitOther) ok++;
    if (leadS <= S.limitFirst && lastS <= S.limitOther) okShort++;
    if (who) limiting[who] = (limiting[who] || 0) + 1;
  }
  // Median run for the course-quality split (0.88 boat, wind as expected).
  const cls = { up: 0, reach: 0, down: 0 };
  const med = boatRun(course, REF_RATING, pace, 1, startWall, cond, tide, S, cls);
  const tot = cls.up + cls.reach + cls.down;
  const q = tot > 0 ? { up: cls.up / tot, reach: cls.reach / tot, down: cls.down / tot } : { up: 0, reach: 0, down: 0 };
  const lim = Object.entries(limiting).sort((a, b) => b[1] - a[1])[0];
  return {
    id: course.id, course, dist: course.dist,
    P: ok / N, Pshort: okShort / N,
    leaderMed: pct(leaders, 0.5), lastMed: pct(lasts, 0.5), last95: pct(lasts, 0.95), lastShort95: pct(lastsShort, 0.95),
    q, wl: q.up + q.down, refTimes: med,
    limiting: lim ? lim[0] : null,
    perBoat: boats.map((b, i) => ({ name: b.name, P: perBoat[i] / N, include: b.include })),
  };
}

// ---------- pick a course ----------
export const isReaching = (r, S) => !r.course.harbour && r.q.reach >= S.reachMax;
export const inWindow = (r, win) => r.leaderMed >= win[0] && r.leaderMed <= win[1];
// Group for display and choice: 'in' (passes target, first boat inside the window), 'out', 'reach', 'harbour'.
export function groupOf(r, S, win) {
  if (r.course.harbour) return 'harbour';
  if (isReaching(r, S)) return 'reach';
  return r.P >= S.target && inWindow(r, win) ? 'in' : 'out';
}
// Inside the window: most upwind+downwind, then (within the quality band) the longest.
// Nothing inside: the longest passing course short of the window (quality breaks near-ties),
// then a course that passes only if shortened at NYC-Pile 0, then a harbour course.
export function recommend(results, S, win) {
  const pool = results.filter(r => !r.course.harbour && !isReaching(r, S));
  const byQ = arr => {
    if (!arr.length) return null;
    const best = Math.max(...arr.map(r => r.wl));
    return arr.filter(r => r.wl >= best - S.qualityBand).sort((a, b) => b.leaderMed - a.leaderMed)[0];
  };
  const byLen = arr => {
    if (!arr.length) return null;
    const top = Math.max(...arr.map(r => r.leaderMed));
    return arr.filter(r => r.leaderMed >= top - 8).sort((a, b) => b.wl - a.wl || b.leaderMed - a.leaderMed)[0];
  };
  let r = byQ(pool.filter(x => x.P >= S.target && inWindow(x, win)));
  if (r) return { ...r, mode: 'full', fit: 'in' };
  r = byLen(pool.filter(x => x.P >= S.target && x.leaderMed < win[0]));
  if (r) return { ...r, mode: 'full', fit: 'short' };
  r = pool.filter(x => x.P >= S.target).sort((a, b) => a.leaderMed - b.leaderMed)[0];
  if (r) return { ...r, mode: 'full', fit: 'long' };
  r = byLen(pool.filter(x => x.Pshort >= S.target && x.leaderMed <= win[1]));
  if (r) return { ...r, mode: 'short', fit: inWindow(r, win) ? 'in' : 'short' };
  r = results.filter(x => x.course.harbour && x.P >= S.target).sort((a, b) => b.leaderMed - a.leaderMed)[0];
  if (r) return { ...r, mode: 'harbour', fit: 'short' };
  const best = [...pool].sort((a, b) => b.P - a.P)[0] || results[0];
  return { ...best, mode: 'none', fit: 'short' };
}

// ---------- live re-check ----------
// legIndex: index of the leg the leader has just finished (rounded its end mark); elapsed: minutes since start.
export function paceFromRounding(course, boats, legIndex, elapsed, startWall, cond, tide, S) {
  const pred = Math.min(...boats.map(b => boatRun(course, b.rating, S.pace || 1, 1, startWall, cond, tide, S)[legIndex]));
  if (!isFinite(pred) || elapsed <= 0) return 1;
  return Math.max(0.3, Math.min(2.5, pred / elapsed));
}

// ---------- sunset (NOAA approximation), returned as wall minutes ----------
export function sunsetWall(y, mo, d, lat, lon, tzHours) {
  const N = Math.floor(Date.UTC(y, mo - 1, d) / 86400000 - Date.UTC(y, 0, 1) / 86400000) + 1;
  const g = 2 * Math.PI / 365 * (N - 1 + 0.5);
  const eq = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
  const decl = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
  const ha = Math.acos(Math.cos(90.833 * D) / (Math.cos(lat * D) * Math.cos(decl)) - Math.tan(lat * D) * Math.tan(decl)) / D;
  const utcMin = 720 - 4 * (lon - ha) - eq;
  return wallMin(y, mo, d) + utcMin + tzHours * 60;
}
