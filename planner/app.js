import { DATA } from './data.js';
import * as M from './logic.js';

const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } },
};
const SUPABASE_URL = 'https://sffjznjsxcnhetmiipui.supabase.co';
const SUPABASE_KEY = 'sb_publishable_-XGKiGcqbPJP7G-W_6VdlQ_ScHG37Pu'; // read-only harbour_conditions
const FC_POINT = { lat: -41.15, lon: 173.30 };
const HISTORY_URLS = ['https://raw.githubusercontent.com/alistermorison/port-nelson-scraper/main/planner/evening.json', './evening.json'];
let H = null;               // evening history

const DIVS = ['1', '2'];
const tide = M.makeTide(DATA.tides);
let S = { ...M.DEFAULTS, ...store.get('wcp-settings', {}) };
let fleets = null, fleetNote = '', seriesId = null;
let fc = [];               // [{t: wall min, s, d}]
let windTouched = false;
let last = { 1: null, 2: null };  // latest results per division

// Fleet = entries of the Wednesday series the race date falls in; before that series has results
// (or between series) the previous Wednesday series. Only include/rating/spread can be changed.
function seriesFor(ds) {
  const have = DATA.series.filter(x => x.fleets);
  const cur = DATA.series.find(x => ds >= x.start && ds <= x.end);
  if (cur && cur.fleets) return { se: cur, note: `${cur.name} entries` };
  const prev = have.filter(x => x.start <= ds).sort((a, b) => b.start.localeCompare(a.start))[0] || have[have.length - 1];
  return { se: prev, note: cur ? `${cur.name} has no results yet, so these are the ${prev.name} entries` : `Between series: ${prev.name} entries` };
}
function loadFleets() {
  const { se, note } = seriesFor($('date').value);
  seriesId = se.id; fleetNote = note;
  const ov = store.get(`wcp-fleet-${se.id}`, {});
  fleets = {};
  for (const d of DIVS) fleets[d] = (se.fleets[d] || []).map(b => ({ ...b, include: !DATA.excluded.includes(b.name), ...(ov[`${d}|${b.name}`] || {}) }));
}
function saveFleets() {
  const ov = {};
  for (const d of DIVS) for (const b of fleets[d]) ov[`${d}|${b.name}`] = { include: b.include, rating: b.rating, k: b.k };
  store.set(`wcp-fleet-${seriesId}`, ov); schedule();
}

// ---------- NZ clock helpers ----------
function nzNow() {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-NZ', { timeZone: 'Pacific/Auckland', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()).map(x => [x.type, x.value]));
  return { y: +p.year, mo: +p.month, d: +p.day, h: +p.hour, mi: +p.minute };
}
function tzHours(y, mo, d) {
  try {
    const s = new Intl.DateTimeFormat('en-NZ', { timeZone: 'Pacific/Auckland', timeZoneName: 'shortOffset' }).formatToParts(new Date(Date.UTC(y, mo - 1, d, 6))).find(x => x.type === 'timeZoneName').value;
    const m = s.match(/([+-]\d+)/); return m ? +m[1] : 13;
  } catch { return 13; }
}
function raceDate() { const [y, mo, d] = $('date').value.split('-').map(Number); return { y, mo, d }; }
function wallAt(hm) { const { y, mo, d } = raceDate(); const [h, mi] = hm.split(':').map(Number); return M.wallMin(y, mo, d, h, mi); }
function nowWall() { const n = nzNow(); return M.wallMin(n.y, n.mo, n.d, n.h, n.mi); }

// ---------- conditions ----------
function conditions() {
  const { y, mo, d } = raceDate();
  const t0 = wallAt(S.decide);   // the wind entered is the wind when the RO decides
  const sd = $('shiftDir').value;
  const tws = Math.max(0, parseFloat($('tws').value) || 0);
  const hist = H ? M.historyCurve(H, mo, tws) : null;
  let trend = $('trend').value;
  if (trend === 'forecast' && !fc.length) trend = 'steady';
  if (trend === 'history' && !hist) trend = 'steady';
  return {
    tws, twd: ((parseFloat($('twd').value) || 0) % 360 + 360) % 360,
    trend, hist: hist ? { ...hist, origin: wallAt(H.origin || '17:20') } : null,
    shiftDir: sd === '' ? null : +sd, shiftAt: sd === '' ? null : wallAt($('shiftAt').value || '18:45'),
    sunset: M.sunsetWall(y, mo, d, -41.25, 173.28, tzHours(y, mo, d)), fc, t0,
  };
}
const winFor = d => d === '1' ? S.win1 : S.win2;
const boatsFor = d => fleets[d].filter(b => b.name && b.rating > 0).map(b => ({ ...b, k: b.k || 1 }));

// ---------- planning ----------
const IDS = M.allCourseIds(DATA);
const COURSES = Object.fromEntries(IDS.map(id => [id, M.buildCourse(DATA, id)]));
function plan() {
  const cond = conditions();
  for (const d of DIVS) {
    const start = wallAt(d === '1' ? S.start1 : S.start2);
    const boats = boatsFor(d);
    const res = IDS.map(id => M.evaluate(COURSES[id], boats, start, cond, tide, S));
    const win = winFor(d);
    const rec = M.recommend(res, S, win);
    // How does the pick stand up if the breeze dies?
    let dying = null;
    if (cond.trend !== 'dying') {
      const r = M.evaluate(COURSES[rec.id], boats, start, { ...cond, trend: 'dying' }, tide, S);
      dying = { P: r.P, Pshort: r.Pshort };
    }
    last[d] = { res, rec, win, dying, start, cond, boats };
  }
  render();
}
let timer = null;
function schedule() { clearTimeout(timer); $('recTitle').textContent = 'Recommended courses (working…)'; timer = setTimeout(plan, 250); }

// ---------- rendering ----------
const pctTxt = p => `${Math.round(p * 100)}%`;
const minTxt = m => isFinite(m) ? `${Math.round(m)} min` : 'cannot finish';
const clock = (start, m) => isFinite(m) ? M.fmtClock(start + m) : '–';
function qualityBar(q) {
  const w = x => `${Math.round(x * 100)}%`;
  return `<div class="bar" aria-hidden="true"><span class="up" style="width:${w(q.up)}"></span><span class="re" style="width:${w(q.reach)}"></span><span class="dn" style="width:${w(q.down)}"></span></div>
  <div class="legend">Upwind ${w(q.up)} · reach ${w(q.reach)} · downwind ${w(q.down)}</div>`;
}
function courseLabel(id) {
  const c = COURSES[id];
  if (c.harbour) return `${id} (harbour)`;
  return c.ext ? `${c.base} + Extended ${c.ext}` : id;
}
function render() {
  $('recTitle').textContent = 'Recommended courses';
  const cond = conditions();
  renderHistory(cond);
  $('recs').innerHTML = DIVS.map(d => {
    const L = last[d]; if (!L) return '';
    const r = L.rec, tgt = pctTxt(S.target);
    const head = { full: `<span class="ok">${pctTxt(r.P)} chance all finish</span>`, short: `<span class="warn">Plan to shorten at the NYC–Pile 0 line: ${pctTxt(r.Pshort)} chance all finish</span>`,
      harbour: `<span class="warn">Only a harbour course reaches ${tgt}</span>`, none: `<span class="warn">No course reaches ${tgt}. Best is ${pctTxt(r.P)}</span>` }[r.mode];
    const limiting = r.limiting ? `Slowest finisher is usually <b>${esc(r.limiting)}</b>.` : '';
    let advice = '';
    const w = `${L.win[0]}–${L.win[1]} min`;
    const fit = { in: `First boat inside the ${w} target.`, short: `<span class="warn">Nothing passes inside the ${w} target: this is the longest course that does.</span>`,
      long: `<span class="warn">Every course that passes takes the first boat past ${L.win[1]} min.</span>` }[r.fit] || '';
    if (r.mode === 'full' && L.dying) {
      advice = L.dying.P >= S.target ? 'Still fine if the breeze dies.' :
        L.dying.Pshort >= S.target ? `If the breeze dies, shorten at the NYC–Pile 0 line (${pctTxt(L.dying.Pshort)} then, ${pctTxt(L.dying.P)} if you don't).` :
        `If the breeze dies even shortening only gives ${pctTxt(L.dying.Pshort)}: watch it closely.`;
    }
    const excl = L.boats.filter(b => !b.include).map(b => {
      const pb = r.perBoat.find(x => x.name === b.name); return `${esc(b.name)} ${pb ? pctTxt(pb.P) : ''}`;
    });
    return `<div class="card">
      <h3>Division ${d} · start ${M.fmtClock(L.start)}</h3>
      <svg class="map" id="map${d}" viewBox="0 0 600 420" role="img" aria-label="Division ${d} course ${esc(courseLabel(r.id))}"></svg>
      <div class="legend">Course ${esc(courseLabel(r.id))} in magenta, sailed in mark order from Pile 6. Arrow: wind blowing down the course.</div>
      <div class="rec" style="margin-top:8px"><div class="big">${esc(courseLabel(r.id))}</div>
        <div class="kv"><span>Distance</span><b>${r.dist.toFixed(1)} nm</b>
          <span>First boat</span><b>${clock(L.start, r.leaderMed)} (${minTxt(r.leaderMed)})</b>
          <span>Last boat</span><b>${clock(L.start, r.lastMed)}, 1 in 20 after ${clock(L.start, r.last95)}</b></div></div>
      <div style="margin-top:8px">${head}</div><div class="note">${fit}</div>
      ${r.course.harbour ? '' : qualityBar(r.q)}
      <div class="note" style="margin-top:6px">${limiting}${excl.length ? ` Not counted: ${excl.join(', ')} (chance of finishing).` : ''}</div>
      ${advice ? `<div class="advice">${advice}</div>` : ''}
    </div>`;
  }).join('');
  renderOptions();
  renderLogForm();
  for (const d of DIVS) if (last[d]) renderMap($(`map${d}`), last[d].rec.id, cond);
  renderLive();
}
function renderOptions() {
  const d = $('optDiv').value, L = last[d]; if (!L) return;
  const g = { in: [], out: [], reach: [] };
  for (const r of L.res) { const k = M.groupOf(r, S, L.win); (g[k === 'harbour' ? 'out' : k]).push(r); }
  const mid = (L.win[0] + L.win[1]) / 2;
  const byQ = (a, b) => (a.course.harbour - b.course.harbour) || b.wl - a.wl || Math.abs(a.leaderMed - mid) - Math.abs(b.leaderMed - mid);
  const why = r => r.course.harbour ? 'harbour course' : (r.P < S.target ? `chance ${pctTxt(r.P)}` : (r.leaderMed < L.win[0] ? 'too short' : 'too long'));
  const head = (extra) => `<thead><tr><th>Course</th><th class="n">nm</th><th class="n">First</th><th class="n">Last (1 in 20)</th><th class="n">Chance</th><th class="n">Shortened</th><th>Up / reach / down</th>${extra ? '<th>Why outside</th>' : ''}</tr></thead>`;
  const row = (r, extra) => `<tr class="${r.id === L.rec.id ? 'pick' : ''}"><td>${esc(courseLabel(r.id))}</td><td class="n">${r.dist.toFixed(1)}</td><td class="n">${minTxt(r.leaderMed)}</td><td class="n">${minTxt(r.last95)}</td>
      <td class="n ${r.P >= S.target ? 'ok' : ''}">${pctTxt(r.P)}</td><td class="n">${pctTxt(r.Pshort)}</td>
      <td>${r.course.harbour ? '–' : `${Math.round(r.q.up * 100)} / ${Math.round(r.q.reach * 100)} / ${Math.round(r.q.down * 100)}`}</td>${extra ? `<td>${why(r)}</td>` : ''}</tr>`;
  const w = `${L.win[0]}–${L.win[1]} min`;
  $('optIn').textContent = `Inside the target: first boat ${w}, chance ${pctTxt(S.target)} or more (${g.in.length})`;
  $('opts').innerHTML = g.in.length ? head(false) + '<tbody>' + g.in.sort(byQ).map(r => row(r, false)).join('') + '</tbody>' : '<tbody><tr><td>No course tonight.</td></tr></tbody>';
  $('optOut').textContent = `Outside the target (${g.out.length})`;
  $('opts2').innerHTML = head(true) + '<tbody>' + g.out.sort(byQ).map(r => row(r, true)).join('') + '</tbody>';
  $('optReach').textContent = `Reaching courses, ${Math.round(S.reachMax * 100)}% or more reaching: never recommended (${g.reach.length})`;
  $('opts3').innerHTML = head(false) + '<tbody>' + g.reach.sort(byQ).map(r => row(r, false)).join('') + '</tbody>';
}

function renderHistory(cond) {
  $('twsLabel').textContent = `Wind at ${S.decide} (kn)`;
  $('reachBand').textContent = `Legs between ${S.upQ}° and ${S.dnQ}° are reaches.`;
  const h = cond.hist, MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  if (!H) { $('hist').textContent = 'Harbour history not loaded.'; }
  else if (!h) { $('hist').textContent = 'Not enough past evenings like this in the harbour history: using a steady wind.'; }
  else {
    const i = 5, at = M.fmtClock(h.origin + h.steps[i]), mo = raceDate().mo;
    const span = h.monthsAround ? `${MON[(mo + 11 - h.monthsAround) % 12]}–${MON[(mo - 1 + h.monthsAround) % 12]}` : MON[mo - 1];
    $('hist').textContent = `Harbour history: ${h.n} evenings (${span}, ${h.band[0]}–${h.band[1] > 50 ? '+' : h.band[1]} kn at ${H.origin || '17:20'}). By ${at} the wind is usually ${Math.round(h.ratio[i] * 100)}% of the wind at ${S.decide}; 1 evening in 10 it is below ${Math.round(h.p10[i] * 100)}%.${$('trend').value === 'history' ? '' : ' (Not in use: pick "Follow the harbour history".)'}`;
  }
  const span = wallAt(S.start1) + 120 - cond.t0, mc = M.modelChange(fc, cond.t0, span);
  const el = $('model');
  if (mc) {
    const sp = mc.ds <= -5 ? `drop ${Math.round(-mc.ds)} kn` : mc.ds >= 5 ? `rise ${Math.round(mc.ds)} kn` : '';
    const dr = Math.abs(mc.dd) >= 45 ? `${mc.dd > 0 ? 'veer' : 'back'} ${Math.round(Math.abs(mc.dd))}° to ${Math.round(mc.to.d)}°` : '';
    el.hidden = false;
    el.textContent = `The weather model expects the wind to ${[sp, dr].filter(Boolean).join(' and ')} by ${M.fmtClock(cond.t0 + span)} (${Math.round(mc.from.s)} kn from ${Math.round(mc.from.d)}° to ${Math.round(mc.to.s)} kn from ${Math.round(mc.to.d)}°). The harbour history doesn't know about fronts: consider "Follow the forecast".`;
  } else el.hidden = true;
}

// ---------- map ----------
function renderMap(svg, cid, cond) {
  const ms = DATA.marks; const W = 600, H = 420, pad = 40;
  const lats = Object.values(ms).map(m => m.lat), lons = Object.values(ms).map(m => m.lon);
  const k = Math.cos(41.25 * Math.PI / 180);
  const x0 = Math.min(...lons), x1 = Math.max(...lons), y0 = Math.min(...lats), y1 = Math.max(...lats);
  const sc = Math.min((W - 2 * pad) / ((x1 - x0) * k), (H - 2 * pad) / (y1 - y0));
  const P = m => [pad + (m.lon - x0) * k * sc, H - pad - (m.lat - y0) * sc];
  const route = (id, cls) => {
    const c = COURSES[id]; if (!c || c.harbour) return '';
    const pts = c.marks.map(p => P(ms[p]).map(v => v.toFixed(1)).join(',')).join(' ');
    return `<polyline points="${pts}" fill="none" class="${cls}"/>`;
  };
  const labels = Object.entries(ms).map(([key, m]) => {
    const [x, y] = P(m); const nm = { P6: 'Pile 6', P5: 'Pile 5', P0: 'Pile 0', BN: 'Boulder N', BC: 'Boulder C', BS: 'Boulder S', NCM: 'Fairway', P10: 'Pile 10' }[key];
    const dx = key === 'P5' ? -8 : 8, anchor = key === 'P5' ? 'end' : 'start', dy = key === 'P5' ? 14 : (key === 'P6' ? -6 : 4);
    return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="5" class="mk"/><text x="${(x + dx).toFixed(1)}" y="${(y + dy).toFixed(1)}" text-anchor="${anchor}" class="lb">${nm}</text>`;
  }).join('');
  // wind arrow (blowing towards), top-left
  const a = (cond.twd + 180) * Math.PI / 180, cx = 520, cy = 320, len = 30;
  const tx = cx + Math.sin(a) * len, ty = cy - Math.cos(a) * len, bx = cx - Math.sin(a) * len, by = cy + Math.cos(a) * len;
  // arrowhead at the downwind end (tip), 16 px long, 14 px wide
  const ux = Math.sin(a), uy = -Math.cos(a), px = -uy, py = ux;
  const hb = [tx - ux * 16, ty - uy * 16];
  const head = [[tx, ty], [hb[0] + px * 7, hb[1] + py * 7], [hb[0] - px * 7, hb[1] - py * 7]].map(p => p.map(v => v.toFixed(1)).join(',')).join(' ');
  svg.innerHTML = `<style>.r1{stroke:var(--route);stroke-width:4;stroke-linejoin:round}.mk{fill:#ffd23f;stroke:var(--ink);stroke-width:1.5}.lb{font:600 14px Overpass,sans-serif;fill:var(--ink)}.wa{stroke:var(--ink);stroke-width:3;fill:none}.wt{font:700 15px Overpass,sans-serif;fill:var(--ink)}</style>
    ${route(cid, 'r1')}${labels}
    <line x1="${bx.toFixed(1)}" y1="${by.toFixed(1)}" x2="${hb[0].toFixed(1)}" y2="${hb[1].toFixed(1)}" class="wa"/>
    <polygon points="${head}" fill="var(--ink)"/>
    <text x="${cx}" y="${cy + 52}" text-anchor="middle" class="wt">Wind ${Math.round(cond.tws)} kn from ${Math.round(cond.twd)}°</text>`;
}

// ---------- live re-check ----------
function renderLive() {
  const now = nowWall();
  $('live').innerHTML = DIVS.map(d => {
    const L = last[d]; if (!L) return '';
    const sel = store.get(`wcp-live-${d}`, {}).course || L.rec.id;
    const c = COURSES[sel] || COURSES[L.rec.id];
    const names = { P0: 'Pile 0', P5: 'Finish', BN: 'Boulder North', BC: 'Boulder Centre', BS: 'Boulder South', NCM: 'Fairway (North Cardinal)', P10: 'Pile 10' };
    const legOpts = c.legs.slice(0, -1).map((l, i) => `<option value="${i}">${i + 1}. ${names[l.to] || l.to}${i === 0 ? ' (going out)' : (i === c.legs.length - 2 ? ' (coming in)' : '')}</option>`).join('');
    const def = M.fmtClock(Math.min(now, L.start + 180));
    return `<div class="card" data-div="${d}">
      <h3>Division ${d}</h3>
      <div class="row" style="margin-top:8px">
        <div><label for="lc${d}">Course sailed</label><select id="lc${d}">${IDS.map(id => `<option value="${id}" ${id === c.id ? 'selected' : ''}>${esc(courseLabel(id))}</option>`).join('')}</select></div>
        <div><label for="lm${d}">Leader has rounded</label><select id="lm${d}">${legOpts}</select></div>
        <div><label for="lt${d}">At</label><input id="lt${d}" type="time" value="${def}"></div>
      </div>
      <button type="button" data-check="${d}">Re-check finish</button>
      <div id="lo${d}" class="status"></div>
    </div>`;
  }).join('');
}
function recheck(d) {
  const L = last[d]; if (!L) return;
  const c = COURSES[$(`lc${d}`).value]; const li = +$(`lm${d}`).value;
  store.set(`wcp-live-${d}`, { course: c.id });
  const elapsed = wallAt($(`lt${d}`).value) - L.start;
  const cond = conditions();
  const pace = M.paceFromRounding(c, L.boats, li, elapsed, L.start, cond, tide, S);
  const opts = { pace, sigmaW: 0.08 };
  const r = M.evaluate(c, L.boats, L.start, cond, tide, S, opts);
  let msg = `Leader is going at ${Math.round(pace * 100)}% of the predicted pace. Finish now: first ${clock(L.start, r.leaderMed)}, last ${clock(L.start, r.lastMed)} (1 in 20 after ${clock(L.start, r.last95)}). `;
  let adv;
  if (r.P < S.target) {
    adv = r.Pshort >= S.target ? `Shorten at the NYC–Pile 0 line: ${pctTxt(r.Pshort)} chance all finish, against ${pctTxt(r.P)} on the full course.`
      : `Shorten at the NYC–Pile 0 line. Even then only ${pctTxt(r.Pshort)} chance all finish.`;
  } else {
    adv = `Carry on: ${pctTxt(r.P)} chance all finish.`;
    const marksLeft = c.legs.length - 3 - li; // outside marks still to round before heading home
    if (!c.ext && !c.harbour && 'ABCDEFGHI'.includes(c.base) && marksLeft > 0) {
      const ex = Object.keys(DATA.extensions).map(e => ({ e, r: M.evaluate(COURSES[`${c.base}+${e}`], L.boats, L.start, cond, tide, S, opts) }))
        .filter(x => x.r.P >= S.target && x.r.leaderMed <= L.win[1] && !M.isReaching(x.r, S)).sort((a, b) => b.r.leaderMed - a.r.leaderMed);
      if (ex.length) adv += ` You could extend: Extended ${ex[0].e} (${COURSES[`${c.base}+${ex[0].e}`].dist.toFixed(1)} nm) still gives ${pctTxt(ex[0].r.P)}, first boat about ${clock(L.start, ex[0].r.leaderMed)}.`;
    }
  }
  $(`lo${d}`).innerHTML = `${esc(msg)}<div class="advice">${esc(adv)}</div>`;
}

// ---------- fleets ----------
function renderFleets() {
  $('fleetNote').textContent = `${fleetNote}. Ratings are the latest NewRating. Untick a boat to leave it out of the finishing check (Maya is out by default). Spread is how much the boat varies race to race: 1 is typical.`;
  $('fleets').innerHTML = DIVS.map(d => `<div class="card"><h3>Division ${d}</h3>
    <table class="fleet"><thead><tr><th>In</th><th>Boat</th><th class="n">Rating</th><th class="n">Spread</th></tr></thead><tbody>
    ${fleets[d].map((b, i) => `<tr data-d="${d}" data-i="${i}">
      <td><input type="checkbox" data-f="include" aria-label="Count ${esc(b.name)}" ${b.include ? 'checked' : ''}></td>
      <td>${esc(b.name)}</td>
      <td class="n"><input data-f="rating" type="number" step="0.001" value="${b.rating}" aria-label="Rating" style="width:86px"></td>
      <td class="n"><input data-f="k" type="number" step="0.1" value="${b.k ?? 1}" aria-label="Spread" style="width:64px"></td></tr>`).join('')}
    </tbody></table>
    <div style="margin-top:8px;display:flex;gap:8px;flex-wrap:wrap"><button class="ghost" type="button" data-resetfleet="${d}">Reset ratings and ticks</button></div></div>`).join('');
}

// ---------- settings ----------
const SET = [['s_decide', 'decide', 't'], ['s_start1', 'start1', 't'], ['s_start2', 'start2', 't'], ['s_limitFirst', 'limitFirst'], ['s_limitOther', 'limitOther'], ['s_target', 'target', 'pct'],
  ['s_pace', 'pace', 'pct'], ['s_ebbMax', 'ebbMax'], ['s_upQ', 'upQ'], ['s_dnQ', 'dnQ'], ['s_qualityBand', 'qualityBand', 'pct'], ['s_reachMax', 'reachMax', 'pct']];
const WINS = [['s_w1a', 'win1', 0], ['s_w1b', 'win1', 1], ['s_w2a', 'win2', 0], ['s_w2b', 'win2', 1]];
function fillSettings() {
  for (const [id, key, kind] of SET) $(id).value = kind === 'pct' ? Math.round(S[key] * 100) : S[key];
  S.bandSpeeds.forEach((v, i) => { $(`s_b${i}`).value = v; });
  for (const [id, key, i] of WINS) $(id).value = S[key][i];
}
function readSettings() {
  for (const [id, key, kind] of SET) {
    const v = $(id).value; if (v === '') continue;
    S[key] = kind === 't' ? v : (kind === 'pct' ? +v / 100 : +v);
  }
  S.bandSpeeds = [0, 1, 2, 3].map(i => +$(`s_b${i}`).value || M.DEFAULTS.bandSpeeds[i]);
  S.win1 = [...S.win1]; S.win2 = [...S.win2];
  for (const [id, key, i] of WINS) { const v = +$(id).value; if (v > 0) S[key][i] = v; }
  const keep = {}; for (const [, key] of SET) keep[key] = S[key]; keep.bandSpeeds = S.bandSpeeds; keep.win1 = S.win1; keep.win2 = S.win2;
  store.set('wcp-settings', keep);
}

// ---------- tide / light panel ----------
function renderTide() {
  const t0 = wallAt(S.start1), cond = conditions();
  const ev = tide.around(t0 + 60, 2);
  const rows = ev.map(e => `<span>${e.h > 2.3 ? 'High' : 'Low'}</span><b>${M.fmtClock(e.t)} · ${e.h.toFixed(1)} m</b>`).join('');
  const st = [0, 30, 60, 90, 120].map(m => tide.stream(t0 + m, S));
  const peak = st.reduce((a, b) => Math.abs(b) > Math.abs(a) ? b : a, 0);
  const desc = Math.abs(peak) < 0.3 ? 'Slack in the harbour channel during the race' :
    `${peak > 0 ? 'Ebb (out of harbour)' : 'Flood (into harbour)'}, up to ${Math.abs(peak).toFixed(1)} kn in the channel`;
  $('tide').innerHTML = rows + `<span>Racing</span><b class="${peak > 0.8 ? 'warn' : ''}">${desc}</b><span>Sunset</span><b>${M.fmtClock(cond.sunset)}</b>`;
}

// ---------- live data (works when hosted outside the Claude sandbox) ----------
async function loadHarbour() {
  const since = new Date(Date.now() - 40 * 60e3).toISOString();
  const url = `${SUPABASE_URL}/rest/v1/harbor_conditions?select=created_at,fairway_wind,fairway_dir&created_at=gte.${since}&order=created_at.asc`;
  const res = await fetch(url, { headers: { apikey: SUPABASE_KEY } });
  if (!res.ok) throw new Error(res.status);
  const rows = (await res.json()).filter(r => r.fairway_wind != null && r.fairway_dir != null);
  if (!rows.length) return null;
  let u = 0, v = 0, s = 0;
  for (const r of rows) { u += Math.sin(r.fairway_dir * Math.PI / 180); v += Math.cos(r.fairway_dir * Math.PI / 180); s += r.fairway_wind; }
  return { s: s / rows.length, d: (Math.atan2(u, v) * 180 / Math.PI + 360) % 360, at: rows.at(-1).created_at };
}
async function loadForecast() {
  const q = `latitude=${FC_POINT.lat}&longitude=${FC_POINT.lon}&hourly=wind_speed_10m,wind_direction_10m&wind_speed_unit=kn&timezone=Pacific%2FAuckland&forecast_days=8`;
  const res = await fetch(`https://api.open-meteo.com/v1/forecast?${q}`);
  if (!res.ok) throw new Error(res.status);
  const j = (await res.json()).hourly;
  return j.time.map((t, i) => { const [ds, ts] = t.split('T'); const [y, mo, d] = ds.split('-').map(Number); const [h] = ts.split(':').map(Number); return { t: M.wallMin(y, mo, d, h), s: j.wind_speed_10m[i], d: j.wind_direction_10m[i] }; });
}
let fcAll = [];
function pickForecast() {
  const t0 = wallAt('17:00'); fc = fcAll.filter(x => x.t >= t0 && x.t <= t0 + 240);
  $('fc').innerHTML = fc.length ? `<div class="kv">${fc.map(x => `<span>${M.fmtClock(x.t)}</span><b>${Math.round(x.s)} kn from ${Math.round(x.d)}°</b>`).join('')}</div>` : 'No forecast for this date.';
}
function fcAt(t) {
  if (!fcAll.length) return null;
  const i = fcAll.findIndex(x => x.t >= t); if (i <= 0) return i === 0 ? fcAll[0] : null;
  const a = fcAll[i - 1], b = fcAll[i], f = (t - a.t) / (b.t - a.t);
  return { s: a.s + (b.s - a.s) * f, d: (a.d + ((((b.d - a.d) + 540) % 360) - 180) * f + 360) % 360 };
}
function fillWindFromForecast() {
  const f = fcAt(wallAt(S.decide));
  if (!f) { $('src').textContent = 'No Open-Meteo forecast for this date (it covers the next 7 days): type in the wind you expect.'; return; }
  $('tws').value = Math.round(f.s * 2) / 2; $('twd').value = Math.round(f.d / 5) * 5;
  $('src').textContent = `Open-Meteo forecast for ${S.decide} in Tasman Bay. Change it to what you see on the water.`;
}
async function loadHistory() {
  for (const u of HISTORY_URLS) {
    try { const r = await fetch(u, { cache: 'no-cache' }); if (r.ok) { H = await r.json(); return; } } catch { /* next */ }
  }
}
let harbour = null;
async function liveData() {
  await loadHistory();
  try { fcAll = await loadForecast(); pickForecast(); } catch { fcAll = []; }
  if (!windTouched) {
    if (fcAll.length) fillWindFromForecast();
    else $('src').textContent = 'Open-Meteo is not reachable here: type in the wind you see.';
  }
  if (!fc.length && $('trend').value === 'forecast') $('trend').value = H ? 'history' : 'steady';
  // Port Nelson harbour stations: only offered when they are reporting (last reading under 20 min old).
  try { harbour = await loadHarbour(); } catch { harbour = null; }
  if (harbour && Date.now() - Date.parse(harbour.at) < 20 * 60e3) {
    $('harb').innerHTML = `Harbour Fairway station now: <b>${harbour.s.toFixed(1)} kn from ${Math.round(harbour.d)}°</b> <button class="ghost" type="button" id="useHarb">Use it</button>`;
    $('useHarb').addEventListener('click', () => { $('tws').value = harbour.s.toFixed(1); $('twd').value = Math.round(harbour.d); windTouched = true; $('src').textContent = 'Using the harbour Fairway wind (last 40 min).'; schedule(); });
  } else $('harb').textContent = 'Port Nelson harbour stations are not reporting.';
  schedule();
}

// ---------- race log (kept on this phone) ----------
const getLog = () => store.get('wcp-log', []);
let logPicked = false;      // the RO chose a course in the log form: stop following the recommendation
function renderLogForm() {
  const d = $('g_div').value, L = last[d];
  const cur = (logPicked && $('g_course').value) || (L && L.rec.id);
  $('g_course').innerHTML = IDS.map(id => `<option value="${id}" ${id === cur ? 'selected' : ''}>${esc(courseLabel(id))}</option>`).join('');
}
function renderLog() {
  const log = getLog();
  $('g_table').innerHTML = log.length ? `<thead><tr><th>Date</th><th>Div</th><th>Course</th><th class="n">First</th><th class="n">Predicted</th><th class="n">Last</th></tr></thead><tbody>` +
    log.slice().reverse().map(e => `<tr><td>${esc(e.date)}</td><td>${esc(e.div)}</td><td>${esc(e.course)}${e.shortened ? ' (short)' : ''}</td><td class="n">${esc(e.firstMin)} min</td><td class="n">${esc(e.predFirst)} min</td><td class="n">${esc(e.lastMin)} min</td></tr>`).join('') + '</tbody>'
    : '<tbody><tr><td>No races logged yet.</td></tr></tbody>';
  const usable = log.filter(e => e.predFirst > 0 && e.firstMin > 0);
  if (usable.length >= 3) {
    const r = usable.map(e => e.predFirst / e.firstMin * (e.pace || S.pace)).sort((a, b) => a - b);
    const sug = r[Math.floor(r.length / 2)];
    $('g_pace').innerHTML = `Your ${usable.length} logged races suggest a fleet pace of <b>${Math.round(sug * 100)}%</b> (now ${Math.round(S.pace * 100)}%). <button class="ghost" type="button" id="g_apply">Use it</button>`;
    $('g_apply').addEventListener('click', () => { S.pace = Math.round(sug * 100) / 100; fillSettings(); readSettings(); renderLog(); schedule(); });
  } else $('g_pace').textContent = `Log ${3 - usable.length} more race${usable.length === 2 ? '' : 's'} to get a suggested fleet pace.`;
}
function saveLog() {
  const d = $('g_div').value, L = last[d], id = $('g_course').value;
  const first = $('g_first').value, lastT = $('g_last').value;
  if (!first || !L) { $('g_msg').textContent = 'Enter at least the first boat finish time.'; return; }
  const start = wallAt(d === '1' ? S.start1 : S.start2), cond = conditions();
  const shortened = $('g_short').value === 'yes';
  // Predicted first-boat time for this course with tonight's entered wind, at pace 1 relative to the setting.
  const r = M.evaluate(COURSES[id], L.boats, start, cond, tide, S, { sims: 150 });
  const nl = COURSES[id].legs.length;
  const pred = shortened ? Math.min(...L.boats.map(b => M.boatRun(COURSES[id], b.rating, S.pace, 1, start, cond, tide, S)[nl - 2])) : r.leaderMed;
  const e = { date: $('date').value, div: d, course: id, shortened, firstMin: Math.round(wallAt(first) - start),
    lastMin: lastT ? Math.round(wallAt(lastT) - start) : null, dnf: +$('g_dnf').value || 0,
    predFirst: Math.round(pred), pace: S.pace, wind: cond.tws, dir: cond.twd, trend: cond.trend };
  const log = getLog().filter(x => !(x.date === e.date && x.div === e.div));
  log.push(e); store.set('wcp-log', log);
  $('g_msg').textContent = `Saved Division ${d}, ${courseLabel(id)}: first boat ${e.firstMin} min (predicted ${e.predFirst}).`;
  renderLog();
}
function logCsv() {
  const cols = ['date', 'div', 'course', 'shortened', 'firstMin', 'lastMin', 'dnf', 'predFirst', 'pace', 'wind', 'dir', 'trend'];
  return [cols.join(','), ...getLog().map(e => cols.map(c => e[c] ?? '').join(','))].join('\n');
}

// ---------- events ----------
function wire() {
  ['tws', 'twd'].forEach(id => $(id).addEventListener('input', () => { windTouched = true; $('src').textContent = 'Using the wind you entered.'; schedule(); }));
  ['trend', 'shiftDir', 'shiftAt'].forEach(id => $(id).addEventListener('change', schedule));
  $('date').addEventListener('change', () => { loadFleets(); renderFleets(); pickForecast(); if (!windTouched) fillWindFromForecast(); renderTide(); schedule(); });
  $('optDiv').addEventListener('change', renderOptions);
  document.querySelectorAll('[id^=s_]').forEach(el => el.addEventListener('change', () => { readSettings(); renderTide(); schedule(); }));
  $('reset').addEventListener('click', () => { S = { ...M.DEFAULTS }; store.set('wcp-settings', {}); fillSettings(); renderTide(); schedule(); });
  $('fleets').addEventListener('change', e => {
    const tr = e.target.closest('tr'); if (!tr) return; const b = fleets[tr.dataset.d][+tr.dataset.i]; const f = e.target.dataset.f;
    b[f] = f === 'include' ? e.target.checked : +e.target.value;
    saveFleets();
  });
  $('fleets').addEventListener('click', e => {
    const t = e.target;
    if (t.dataset.resetfleet) {
      const d = t.dataset.resetfleet, ov = store.get(`wcp-fleet-${seriesId}`, {});
      for (const k of Object.keys(ov)) if (k.startsWith(`${d}|`)) delete ov[k];
      store.set(`wcp-fleet-${seriesId}`, ov); loadFleets(); renderFleets(); schedule();
    }
  });
  $('g_div').addEventListener('change', () => { logPicked = false; renderLogForm(); });
  $('g_course').addEventListener('change', () => { logPicked = true; });
  $('g_save').addEventListener('click', saveLog);
  $('g_csv').addEventListener('click', () => {
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([logCsv()], { type: 'text/csv' }));
    a.download = 'wednesday-race-log.csv'; document.body.appendChild(a); a.click(); a.remove();
  });
  $('g_copy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(logCsv()); $('g_msg').textContent = 'Log copied.'; } catch { $('g_msg').textContent = 'Copy was blocked here: use Download.'; }
  });
  $('live').addEventListener('click', e => { const d = e.target.dataset.check; if (d) recheck(d); });
  $('live').addEventListener('change', e => {
    const m = e.target.id.match(/^lc(\d)$/); if (!m) return;
    store.set(`wcp-live-${m[1]}`, { course: e.target.value }); renderLive();
  });
}

// ---------- start ----------
{
  const n = nzNow();
  $('date').value = `${n.y}-${String(n.mo).padStart(2, '0')}-${String(n.d).padStart(2, '0')}`;
  $('tws').value = 10; $('twd').value = 340;
  $('src').textContent = 'Getting the Open-Meteo forecast…';
  $('hdr').textContent = `Tasman Bay Cruising Club · ${DATA.source.si} · ratings from ${DATA.source.ratings}`;
  $('trend').value = 'history';
  fillSettings(); loadFleets(); renderFleets(); renderTide(); wire(); renderLog(); plan();
  liveData();
}
