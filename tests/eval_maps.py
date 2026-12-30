"""D96, live (about a minute): does the map understand places as people say them? Famous public landmarks only,
from a fixed starting point: never the PC's location, never anything of the user's.

    .\\.venv\\Scripts\\python.exe -u tests\\eval_maps.py
"""
from __future__ import annotations

import math
import os
import sys
import tempfile
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
os.environ["JIMMY_DATA"] = tempfile.mkdtemp(prefix="jimmymaps")
sys.stdout.reconfigure(encoding="utf-8", errors="replace")

from ambient.atlas import Atlas  # noqa: E402
from jimmy import maps  # noqa: E402

maps.position = lambda: {"name": "Jaipur", "lat": 26.92, "lon": 75.82, "source": "gps"}
PLACES = (  # what is said (or how Whisper hears it), where it is, how far off is still right (km)
    ("Hawa Mahal", 26.924, 75.827, 1), ("Hava Mahal Jaipur", 26.924, 75.827, 1), ("the Hawa Mehal", 26.924, 75.827, 1),
    ("Amer Fort", 26.986, 75.851, 2), ("Amber Fort", 26.986, 75.851, 2), ("Jantar Mantar", 26.925, 75.824, 1), ("Albert Hall Museum", 26.912, 75.819, 1),
    ("Jaipur Junction railway station", 26.920, 75.788, 2), ("Jaipur airport", 26.824, 75.812, 3), ("Gateway of India, Mumbai", 18.922, 72.835, 1),
    ("Gateway of India in Bombay", 18.922, 72.835, 1), ("Charminar Hyderabad", 17.362, 78.475, 1), ("Marina Beach, Madras", 13.055, 80.283, 5),
    ("Victoria Memorial Calcutta", 22.545, 88.343, 1), ("Eiffel Tower", 48.858, 2.294, 1), ("Tower Bridge London", 51.505, -0.075, 1),
    ("Central Park New York", 40.782, -73.966, 4), ("48.8584, 2.2945", 48.858, 2.294, 0.2), ("8FW4V75V+8Q", 48.858, 2.294, 0.2),
    ("https://www.google.com/maps/@48.8584,2.2945,17z?q=48.8584,2.2945", 48.858, 2.294, 0.2), ("Room 4, Nowhere Wing, Hawa Mahal Road, Jaipur", 26.924, 75.827, 3))


def km(a, b, c, d):
    return math.hypot((a - c) * 111, (b - d) * 111 * math.cos(math.radians(a)))


ok = 0
t0 = time.time()
for words, la, lo, near in PLACES:
    t = time.time()
    try:
        p = maps.place(words, maps.here())
        off = km(p["lat"], p["lon"], la, lo)
        good, got = off <= near, f"{p['name']} ({off:.1f} km off)"
    except maps.MapError as exc:
        good, got = False, str(exc)
    ok += good
    print(f"{'ok  ' if good else 'MISS'} {time.time() - t:4.1f}s  {words[:48]:48} {got[:110]}")
a = Atlas(lambda: None, lambda u: "")
MORE = (("find_place", {"query": "Quokka Zebra Palace"}, lambda s: "couldn't find" in s.lower() or "nothing" in s.lower() or "no " in s.lower()),
        ("find_place", {"query": "pharmacy"}, lambda s: "km" in s or " m" in s), ("find_place", {"query": "coffee"}, lambda s: "km" in s or " m" in s),
        ("directions", {"to": "Amer Fort"}, lambda s: "min" in s), ("weather", {"where": "Jaipur"}, lambda s: "°" in s))
for tool, args, right in MORE:
    t, s = time.time(), a.tool(tool, args)
    ok += bool(right(s))
    print(f"{'ok  ' if right(s) else 'MISS'} {time.time() - t:4.1f}s  {tool} {str(args)[:44]:44} {s[:130]}")
print(f"{ok}/{len(PLACES) + len(MORE)} in {time.time() - t0:.0f} s")
