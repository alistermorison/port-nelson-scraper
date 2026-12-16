"""Build planner/data.js (run from the planner folder: cd planner && python tools/build_data.py): marks (SI v1.18 App. D), courses (App. A), fleets (Spring 2026 NewRating), Nelson tides (LINZ)."""
import csv, json, glob, re
def dm(d, m): return round(d + m / 60, 6)
marks = {  # lat (negative = S), lon
 'P6': (-dm(41,15.65), dm(173,15.9)), 'P5': (-dm(41,15.75), dm(173,15.85)), 'P0': (-dm(41,15.44), dm(173,15.18)),
 'BN': (-dm(41,14.208), dm(173,17.135)), 'BC': (-dm(41,14.655), dm(173,16.533)), 'BS': (-dm(41,15.004), dm(173,16.057)),
 'NCM': (-dm(41,14.0), dm(173,14.2)), 'P10': (-dm(41,15.37), dm(173,16.40)),
}
names = {'P6':'Pile 6 (start)','P5':'Pile 5 (finish)','P0':'Pile 0','BN':'Boulder North','BC':'Boulder Centre','BS':'Boulder South','NCM':'North Cardinal (Fairway)','P10':'Pile 10'}
# outside marks only; harbour exit/entry via Pile 0 is added by the app. card = course card nm (Course guide.xlsx)
courses = [
 ('A',['BN'],5.0),('B',['BC'],3.8),('C',['BS'],2.6),('D',['BC','BS','BC'],5.0),('E',['BN','BC','BN'],6.2),
 ('F',['BN','BS','BN'],7.4),('G',['BS','NCM'],5.9),('H',['BC','NCM'],6.7),('I',['BN','NCM'],7.7),('J',['NCM'],4.4),
 ('K',['NCM','P0','NCM'],8.5),('M',['BC','P0','BC'],None),
]
ext = {'1':['BS','BC'],'2':['BS','BN'],'3':['BC','BN']}
harbour = [('L',2.8,'Pile 10 / Mark 2 harbour course'),('N',2.7,'Out to Pile 0 and back')]
# Fleets = entries of each Wednesday series, read from its Sailwave results (Drive PDFs with a text layer).
# The app uses the series the race date falls in, or the previous Wednesday series until results exist.
import os, subprocess, statistics, math
from collections import defaultdict
SERIES = [
 {'id': '2026spring', 'name': 'Heaphy Vineyard Spring Series 2026', 'start': '2026-09-30', 'end': '2026-12-16',
  'files': {'1': '16Thu4xMSxG5JSK_L9Dj7Q_zUT3k_otiB', '2': '1sPsgeLdRuoEhwaqefix_ZfyMl-aaaF06'}},
 {'id': '2027summer', 'name': 'Burnsco Summer Series 2027', 'start': '2027-01-20', 'end': '2027-03-31', 'files': {}},
]
def series_text(fid):
    import pypdf, urllib.request
    os.makedirs('data/raw', exist_ok=True)
    path = f'data/raw/series_{fid}.pdf'
    if not os.path.exists(path):
        urllib.request.urlretrieve(f'https://drive.google.com/uc?export=download&id={fid}', path)
    return '\n'.join((pg.extract_text() or '') for pg in pypdf.PdfReader(path).pages)
# race-to-race spread per boat (log corrected time vs race median), from all text-layer results
spread = defaultdict(list)
if os.path.exists('data/results_parsed.csv'):
    rows = list(csv.DictReader(open('data/results_parsed.csv')))
    sec = lambda x: sum(int(a) * b for a, b in zip(x.split(':'), (3600, 60, 1)))
    races = defaultdict(list)
    for r in rows: races[(r['key'], r['race'])].append(r)
    for rs in races.values():
        if len(rs) < 3: continue
        med = statistics.median(sec(r['corrected']) for r in rs)
        for r in rs: spread[r['boat']].append(math.log(sec(r['corrected']) / med))
def kfor(name):
    v = spread.get(name, [])
    return round(min(1.6, max(0.7, statistics.pstdev(v) / 0.073)), 2) if len(v) >= 5 else 1.0
for se in SERIES:
    fl = {}
    for div, fid in se['files'].items():
        t = series_text(fid)
        cut = t.find('Race 1 -'); ov = (t[:cut] if cut > 0 else t).replace('\n', ' ')
        fl[div] = [{'name': m.group(3).strip(), 'sail': m.group(4), 'rating': float(m.group(7)), 'k': kfor(m.group(3).strip())}
                   for m in re.finditer(r'(\d+(?:st|nd|rd|th)) Division (\d) (.+?) (\S+) TBCC (.+?) (\.\d{3}|\d\.\d{3}) (\d\.\d{3})', ov)]
    se['fleets'] = fl or None
    del se['files']
    print(se['id'], {d: [(b['name'], b['rating'], b['k']) for b in v] for d, v in fl.items()})
excluded = ['Maya']
tides = []
for y in (2026, 2027):
    for row in csv.reader(open(f'data/tide/nelson_{y}.csv', encoding='utf-8-sig')):
        if len(row) < 6 or not row[0].strip().isdigit(): continue
        d, mo, yr = int(row[0]), int(row[2]), int(row[3])
        for i in range(4, len(row) - 1, 2):
            if row[i].strip():
                tides.append([f'{yr}-{mo:02d}-{d:02d}T{row[i].strip()}', float(row[i+1])])
out = {
 'source': {'si': 'TBCC Standard Sailing Instructions v1.18 (Sept 2026)', 'ratings': 'NewRating from the Wednesday series results',
            'tides': 'LINZ Nelson tide predictions 2026-2027 (local time)'},
 'marks': {k: {'lat': v[0], 'lon': v[1], 'name': names[k]} for k, v in marks.items()},
 'courses': [{'id': c, 'marks': m, 'card': d} for c, m, d in courses],
 'extensions': ext, 'harbourCourses': [{'id': c, 'card': d, 'note': n} for c, d, n in harbour],
 'series': SERIES,
 'excluded': excluded, 'tides': tides,
}
s = 'export const DATA = ' + json.dumps(out, separators=(',', ':')) + ';\n'
open('data.js', 'w', encoding='utf-8').write(s)
print(len(tides), 'tide events', len(s), 'bytes')
