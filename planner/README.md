# Wednesday course planner · TBCC

A phone page for the Wednesday-night race officer. It recommends a course for each division
(Standard SIs v1.18, including Extended courses 1–3), so the first boat finishes in about 80–90 min
(Div 1) or 75–85 min (Div 2) with a 95% chance that every boat finishes inside the NOR limits, and it
says when to shorten at the NYC–Pile 0 line. It is published by Netlify at `/planner/` on the
port-nelson-weather site.

Where the numbers come from:

- **Wind at decision time** (17:20, a setting): the Port Nelson Fairway station (`harbor_conditions`) when its last reading is under
  20 minutes old, otherwise the Open-Meteo forecast. The RO always corrects it.
- **Expected change**: `evening.json`, which holds what the Fairway wind did from 17:20 (when the RO picks the course) to 20:20 on
  every evening with harbour data. The page pools evenings with tonight's start wind band from the
  nearest months (at least 8 of them) with the same wind at 17:20. Their median is the wind curve, and the spread of their
  race-average wind sets the uncertainty used by the Monte Carlo. The file is rebuilt every night by
  `.github/workflows/planner-history.yml` running `tools/build_evening.py`. The page reads it from
  GitHub, so that commit doesn't need a Netlify deploy.
- **Weather model warning**: when Open-Meteo expects the wind to change by 5 kn or more, or by 45° or
  more, within two hours of the start, the page warns and suggests "Follow the forecast".
- **Forecast log**: `forecast_logger.py` (hourly, `.github/workflows/forecast.yml`) stores the
  Open-Meteo forecast in Supabase `forecast_log`, next to `harbor_conditions`, so we can measure how
  well the model does on Tasman Bay evenings.
- **Tide**: LINZ Nelson tide tables, built into `data.js`.
- **Boats**: the current Wednesday series entry list from the TBCC results, with NewRating as relative
  speed. Absolute speed uses the old course guide's speeds for a 0.88-rated boat, scaled by a fleet
  pace of 0.93 from 18 logged races.
- **Race log**: kept on the phone. After three or more logged races it suggests a fleet pace from real
  first-boat times. It can be downloaded as a CSV.

To rebuild `data.js` (series fleets, tides), run `cd planner && python tools/build_data.py`. Add each new
series' Drive file IDs to `SERIES` in that script when its results appear.
