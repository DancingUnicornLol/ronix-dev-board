#!/usr/bin/env python3
"""Refresh live.json (player counts, visits, fresh image urls) and history.json (trend) from the
Roblox API. Run by the GitHub Action every 30 minutes, or by hand: python3 update_live.py"""
import json, time, urllib.request
from pathlib import Path

HERE = Path(__file__).parent
UA = {"User-Agent": "Mozilla/5.0 (RonixDevBoard)"}
KEEP_SECONDS = 2 * 86400  # trend window


def get(url):
    last = None
    for attempt in range(6):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=25) as r:
                d = json.loads(r.read().decode())
            if isinstance(d, dict) and d.get("errors"):
                raise RuntimeError(d["errors"])
            return d
        except Exception as e:
            last = e
            time.sleep(4 * (attempt + 1))
    raise last


games = json.loads((HERE / "games.json").read_text(encoding="utf-8"))["games"]
ids = ",".join(str(g["universeId"]) for g in games)
now = int(time.time())

data = get(f"https://games.roblox.com/v1/games?universeIds={ids}")["data"]
live = {"at": now, "games": {str(g["id"]): {"playing": g["playing"], "visits": g["visits"]} for g in data}}
(HERE / "live.json").write_text(json.dumps(live, separators=(",", ":")), encoding="utf-8")

hp = HERE / "history.json"
try:
    hist = json.loads(hp.read_text(encoding="utf-8"))
except Exception:
    hist = {}
for uid, v in live["games"].items():
    pts = [p for p in hist.get(uid, []) if now - p[0] <= KEEP_SECONDS]
    pts.append([now, v["playing"]])
    hist[uid] = pts
hp.write_text(json.dumps(hist, separators=(",", ":")), encoding="utf-8")
print(f"live.json and history.json updated for {len(data)} games")
