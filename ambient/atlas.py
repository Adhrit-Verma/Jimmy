"""Jimmy's map (D92): what the agent and the Map tab can ask, and what Jimmy says about it.

Each function returns (what to say, what to show). The sentences are written here from what the
map services answered (jimmy/maps.py): no model writes a distance, a time or an opening hour.
"""
from __future__ import annotations

import re
from typing import Callable

from jimmy import maps

from .desk import _norm

BY = {"car": "by car", "bike": "by bicycle", "walk": "on foot"}
_FILL = re.compile(r"\b(?:the|a|an|some|any|good|best|nearest|closest|nearby|near|me|here|around|by|in|at|to|find|show|places?|"
                   r"shops?|stores?|pumps?|stations?|stands?|spots?|centers?|centres?|for|please|my|open|now)\b", re.I)


def _rough(origin: dict) -> str:
    return "" if origin.get("source") != "ip" else (
        f" I'm measuring from {origin['name']}, where your internet connection is; say \u201cmy home is \u2026\u201d to make it exact.")


def _own_name(q: str, kind: str | None) -> str:
    """What's left of "the nearest Rameshwaram cafe" without the kind: a name, or nothing."""
    left = _FILL.sub(" ", re.sub(rf"\b{kind}s?\b", " ", q, flags=re.I) if kind else q)
    return " ".join(re.findall(r"\w+", left))


def _places(q: str, origin: dict) -> list[dict]:
    kind = maps.kind_of(q)
    name = _own_name(q, kind)
    if kind and not name:
        return maps.nearby(kind, origin)
    rows = maps.search(q, origin)
    for r in rows:
        r["km"] = round(maps.km(origin, r), 1)
    mine = [r for r in rows if _norm(name) and _norm(name) in _norm(r["name"])]      # one name, several branches: the nearest
    return sorted(mine, key=lambda r: r["km"]) + [r for r in rows if r not in mine] or (maps.nearby(kind, origin) if kind else [])


def find_place(a: dict) -> tuple[str, dict]:
    origin = maps.place(str(a.get("near") or ""))
    q = str(a.get("query") or "").strip()
    rows = _places(q, origin)
    if not rows:
        raise maps.MapError(f"I found no {q} around {origin['name']}.")
    first = rows[0]
    said = f"{first['name']}" + (f", {first['label']}" if first.get("label") else "") + f": {first['km']} km away"
    said += f", hours {first['hours']}" if first.get("hours") else ""
    said += f". {len(rows) - 1} more on the map." if len(rows) > 1 else "."
    return said + _rough(origin), {"kind": "places", "title": q, "origin": origin, "places": rows}


def _slow(now: dict) -> str:
    return f" with traffic now: {maps.span(now['delay'])} of that is the queues." if now["delay"] >= 3 else " with traffic now. The roads are clear."


def directions(a: dict) -> tuple[str, dict]:
    start = maps.place(str(a.get("from") or ""))
    to = str(a.get("to") or "").strip()
    rows = _places(to, start) if not re.fullmatch(r"(?:my )?home", to, re.I) else [maps.here()]
    if not rows:
        raise maps.MapError(f"I couldn't find {to} on the map.")
    end, mode = rows[0], maps.mode_of(str(a.get("by") or ""))
    r = maps.route([start, end], mode)
    now = maps.traffic([start, end]) if mode == "car" else None
    r["now"] = now
    said = (f"{end['name']} is {r['km']} km from {start['name']}, about {maps.span((now or r)['min'])} {BY[mode]}"
            + (f", by {r['via'].split(',')[0]}" if r["via"] and not (now and abs(now["km"] - r["km"]) > r["km"] * 0.15) else "")
            + (_slow(now) if now else ", without traffic." if mode == "car" else "."))
    if a.get("traffic") and mode == "car" and not now:
        said += " For live traffic, add a free TomTom key in Settings, Map; or press Google Maps on the way."
    return said + _rough(start), {"kind": "route", "title": f"{start['name']} to {end['name']}", "from": start, "to": end, "route": r,
                                  "link": maps.google_link([start, end], mode)}


def plan_trip(a: dict) -> tuple[str, dict]:
    t = maps.plan(str(a.get("where") or ""), int(float(a.get("days") or 1)), str(a.get("likes") or ""), str(a.get("start") or ""),
                  maps.mode_of(str(a.get("by") or "")))
    for d in t["days"]:
        stops = [s for s in d["stops"] if "lat" in s]
        d["link"] = maps.google_link([t["town"], *stops], t["mode"])
    maps.keep(t)
    days = [f"{d['title'].split()[0]}: " + ", ".join(s["name"] for s in d["stops"] if "lat" in s) for d in t["days"]]
    return f"{t['title']}. " + ". ".join(days[:3]) + ("." if len(days) <= 3 else f", and {len(days) - 3} more days.") + " It's on the map.", t


def weather(a: dict) -> tuple[str, None]:
    at, day = maps.place(str(a.get("where") or "")), maps.when(str(a.get("when") or ""))
    got = maps.weather(at, day, 1 if day else 3)
    if not got:
        raise maps.MapError("The forecast only reaches 16 days ahead.")
    from datetime import date
    return f"{at['name']}: " + "; ".join(f"{date.fromisoformat(d):%a} {w}" for d, w in got.items()) + ".", None


def set_home(a: dict) -> tuple[str, dict]:
    p = maps.place(str(a.get("place") or ""), area=True)
    if p.get("source"):
        raise maps.MapError("Which area and city is your home in?")
    p["name"] = re.sub(r"\b[a-z]", lambda m: m[0].upper(), str(a["place"]).split(",")[0].strip())      # their words for it, not the map's
    maps.set_home(p)
    return f"Home is {p['name']}. Kept on this PC.", \
        {"kind": "places", "title": "Home", "origin": p, "places": [{**p, "km": 0}]}


TOOLS: dict[str, Callable[[dict], tuple[str, dict | None]]] = {
    "find_place": find_place, "directions": directions, "plan_trip": plan_trip, "weather": weather, "set_home": set_home}
_NEEDS = {"find_place": ("query", "What place are you looking for?"), "directions": ("to", "Where to?"),
          "plan_trip": ("where", "Which city or area?"), "set_home": ("place", "Which area and city is your home in?")}


class Atlas:
    """The map's state: what's on it now, for the page and the agent."""

    def __init__(self, show: Callable[[], None], open_url: Callable[[str], str]):
        self.now: dict | None = None
        self.show, self.open_url = show, open_url

    def tool(self, name: str, args: dict) -> str:
        """For the agent: do it, show it on the map, say it. A question back ends in "?"."""
        try:
            if name == "book":
                return self._book(args)
            need = _NEEDS.get(name)
            if need and not str(args.get(need[0]) or "").strip():
                return need[1]
            said, view = TOOLS[name](args)
        except maps.MapError as exc:
            return str(exc)
        except (ValueError, KeyError, TypeError) as exc:
            print(f"[map] {name}: {type(exc).__name__}")
            return "The map gave an answer I couldn't read."
        if view:
            self.now = {**view, "said": said}
            self.show()
        return said

    def _book(self, a: dict) -> str:
        what, to = str(a.get("what") or ""), str(a.get("to") or "").strip()
        if not to and not re.search(r"train|movie|film|show|event", what, re.I):
            return "Where to?" if not re.search(r"hotel|stay|table|restaurant", what, re.I) else "In which place?"
        site, url, filled = maps.booking(what, to, str(a.get("from") or "").strip(), str(a.get("date") or ""), str(a.get("until") or ""),
                                         int(float(a.get("people") or 1)))
        self.open_url(url)
        return f"{site} is open" + (f" with {filled}" if filled else ": it takes no details from me, so fill in the trip there") + \
            ". Choose and pay there yourself; I don't touch payments."

    # --- the Map tab ---
    def get(self, p: dict) -> dict:
        return {"now": self.now, "home": maps.home(), "trips": maps.trips()}

    def do(self, p: dict) -> dict:
        """The tab's own search box and buttons: the same tools, without speech or a new window."""
        if p["tool"] not in TOOLS and p["tool"] != "book":
            raise ValueError(p["tool"])
        try:
            if p["tool"] == "book":
                return {"said": self._book(p), "view": None}
            said, view = TOOLS[p["tool"]](p)
        except maps.MapError as exc:
            return {"error": str(exc)}
        self.now = {**view, "said": said} if view else self.now
        return {"said": said, "view": view}

    def change(self, b: dict) -> dict:
        if b.get("drop"):
            maps.drop(int(b["drop"]))
        if b.get("forget_home"):
            maps.set_home(None)
        return self.get({})
