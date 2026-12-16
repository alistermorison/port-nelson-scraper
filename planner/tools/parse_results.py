"""Parse Sailwave text results (text-layer PDFs) into per-boat race rows."""
import re, glob, os, csv, sys
rows = []
for f in sorted(glob.glob('data/text/*.txt')):
    key = os.path.basename(f)[:-4]
    t = open(f, encoding='utf-8').read().replace('\n', ' ')
    if 'Elapsed' not in t: continue
    # split into race sections
    parts = re.split(r'(?:Race (\d+)|R(\d+)) - (\d{1,2}/\d{1,2}/\d{2})', t)
    # parts: [pre, raceA, raceB, date, body, ...]
    for i in range(1, len(parts) - 3, 4):
        rn = parts[i] or parts[i+1]; date = parts[i+2]; body = parts[i+3]
        st = re.search(r'Time: (\d{1,2}:\d{2})', body)
        for m in re.finditer(r'Division (\d) (.+?) (\S+) TBCC (.+?) (\.?\d?\.\d{3}) (\d\.\d{3}) (\d{1,2}:\d{2}:\d{2}) (\d:\d{2}:\d{2}) (\d:\d{2}:\d{2})', body):
            div, boat, sail, helm, rat, newr, fin, el, cor = m.groups()
            boat = re.sub(r'^\d+ ', '', boat.strip())
            rows.append(dict(key=key, race=rn, date=date, start=st.group(1) if st else '', div=div, boat=boat, sail=sail,
                             rating=float(rat if not rat.startswith('.') else '0'+rat), newrating=float(newr), finish=fin, elapsed=el, corrected=cor))
w = csv.DictWriter(open('data/results_parsed.csv', 'w', newline=''), fieldnames=list(rows[0]))
w.writeheader(); w.writerows(rows)
print(len(rows), 'rows')
from collections import Counter
print(Counter((r['key'], r['race']) for r in rows).most_common(60))
