"""Build planner/evening.json: what the Fairway wind did on summer evenings, from harbour_conditions.

For each evening, the Fairway wind is averaged over 17:05-17:35 NZ time (the wind when the RO
chooses the course, 17:20) and in 30-minute steps to 20:20. The file keeps one row per evening (month, start wind, wind / start wind
and direction change at each step). The planner pools evenings like tonight (same start wind band,
nearest months, at least MIN_EVENINGS of them) and uses their median as the "expected change",
with their spread setting how uncertain the evening is.

Run nightly by .github/workflows/planner-history.yml; locally: python planner/tools/build_evening.py
Reads with the publishable (read-only) key, the same one the pages use.
"""
import json, math, statistics, sys, urllib.request, urllib.parse
from collections import defaultdict
from datetime import datetime, timezone, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

URL = 'https://sffjznjsxcnhetmiipui.supabase.co/rest/v1/harbor_conditions'
KEY = 'sb_publishable_-XGKiGcqbPJP7G-W_6VdlQ_ScHG37Pu'
NZ = ZoneInfo('Pacific/Auckland')
OUT = Path(__file__).resolve().parents[1] / 'evening.json'
ORIGIN = (17, 20)                         # course decision time (NZ), before sign-on
STEPS = [0, 30, 60, 90, 120, 150, 180]   # minutes after ORIGIN, to 20:20
BANDS = [(0, 6, '<6'), (6, 10, '6-10'), (10, 15, '10-15'), (15, 99, '15+')]
MIN_EVENINGS = 8                          # a group needs this many evenings to stand on its own


def fetch_rows():
    rows, start, page = [], 0, 1000
    while True:
        q = urllib.parse.urlencode({'select': 'created_at,fairway_wind,fairway_dir', 'order': 'created_at.asc',
                                    'fairway_wind': 'not.is.null', 'fairway_dir': 'not.is.null'})
        req = urllib.request.Request(f'{URL}?{q}', headers={'apikey': KEY, 'Range': f'{start}-{start + page - 1}'})
        with urllib.request.urlopen(req, timeout=60) as r:
            chunk = json.load(r)
        rows += chunk
        if len(chunk) < page:
            return rows
        start += page


def vec_mean(pts):
    if not pts:
        return None
    s = statistics.mean(p[0] for p in pts)
    u = sum(math.sin(math.radians(p[1])) for p in pts); v = sum(math.cos(math.radians(p[1])) for p in pts)
    return s, (math.degrees(math.atan2(u, v)) + 360) % 360


def dturn(a, b):
    return ((b - a + 540) % 360) - 180


def main(argv):
    rows = fetch_rows()
    by_day = defaultdict(list)
    for r in rows:
        t = datetime.fromisoformat(r['created_at'].replace('Z', '+00:00')).astimezone(NZ)
        m = t.hour * 60 + t.minute - (ORIGIN[0] * 60 + ORIGIN[1])
        if -15 <= m < STEPS[-1] + 15:
            by_day[t.date()].append((m, float(r['fairway_wind']), float(r['fairway_dir'])))
    evenings = []
    for day, pts in sorted(by_day.items()):
        means = []
        for st in STEPS:
            w = [(s, d) for m, s, d in pts if st - 15 <= m < st + 15]
            means.append(vec_mean(w) if len(w) >= 3 else None)
        if means[0] is None or means[0][0] < 1.5 or sum(x is not None for x in means) < 4:
            continue
        s0, d0 = means[0]
        evenings.append({'date': day.isoformat(), 'month': day.month, 's0': round(s0, 1), 'd0': round(d0),
                         'ratio': [None if x is None else round(x[0] / s0, 3) for x in means],
                         'turn': [None if x is None else round(dturn(d0, x[1])) for x in means]})
    out = {'steps': STEPS, 'origin': f'{ORIGIN[0]:02d}:{ORIGIN[1]:02d}',
           'bands': [[lo, hi] for lo, hi, _ in BANDS], 'minEvenings': MIN_EVENINGS,
           'range': [evenings[0]['date'], evenings[-1]['date']] if evenings else None,
           # one row per evening: [month, start wind, ratios at each step, direction change at each step]
           'evenings': [[e['month'], e['s0'], e['ratio'], e['turn']] for e in evenings]}
    text = json.dumps(out, separators=(',', ':'))
    if '--dry-run' in argv:
        print(text[:600]); print(len(evenings), 'evenings'); return
    OUT.write_text(text + '\n', encoding='utf-8')
    print(f'{len(evenings)} evenings -> {OUT}')


if __name__ == '__main__':
    main(sys.argv)
