"""Log the Open-Meteo forecast for Tasman Bay into Supabase (forecast_log), every hour.

Open-Meteo is a weather model (ECMWF, GFS, ICON blended as "best_match"), not a measurement, and its
grid is too coarse for the Tasman Bay sea breeze. Logging what it forecast, next to what the harbour
stations measured (harbor_conditions), lets the apps learn how far to trust it: in particular its
gradient wind changes (fronts, southerlies) on summer evenings.

Each run stores the next 36 hours, one row per hour, with lead_h = hours ahead of the fetch.
Run by .github/workflows/forecast.yml.
"""
import os
import sys
from datetime import datetime, timezone
import requests

POINT = {"latitude": -41.15, "longitude": 173.30}   # same point as both pages use
HOURS = 36


def main():
    r = requests.get("https://api.open-meteo.com/v1/forecast", timeout=30, params={
        **POINT, "hourly": "wind_speed_10m,wind_direction_10m,wind_gusts_10m,temperature_2m",
        "wind_speed_unit": "kn", "timezone": "UTC", "forecast_days": 3,
    })
    r.raise_for_status()
    h = r.json()["hourly"]
    now = datetime.now(timezone.utc).replace(second=0, microsecond=0)
    rows = []
    for i, t in enumerate(h["time"]):
        valid = datetime.fromisoformat(t).replace(tzinfo=timezone.utc)
        lead = (valid - now).total_seconds() / 3600
        if 0 <= lead <= HOURS:
            d = h["wind_direction_10m"][i]
            rows.append({"fetched_at": now.isoformat(), "model": "best_match", "valid_at": valid.isoformat(),
                         "lead_h": round(lead), "wind_kn": h["wind_speed_10m"][i], "gust_kn": h["wind_gusts_10m"][i],
                         "wind_dir": None if d is None else round(d) % 360, "temp_c": h["temperature_2m"][i]})
    if "--dry-run" in sys.argv:
        print(rows[:3], len(rows)); return
    from supabase import create_client
    sb = create_client(os.environ["SUPABASE_URL"], os.environ["SUPABASE_KEY"])
    sb.table("forecast_log").insert(rows).execute()
    print(f"Logged {len(rows)} forecast hours from {rows[0]['valid_at']} to {rows[-1]['valid_at']}")


if __name__ == "__main__":
    main()
