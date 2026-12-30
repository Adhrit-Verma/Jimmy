"""Jimmy's map (D92): what the agent and the Map tab can ask, and what Jimmy says about it.

Each function returns (what to say, what to show). The sentences are written here from what the
map services answered (jimmy/maps.py): no model writes a distance, a time or an opening hour.
"""
from __future__ import annotations

import re
import time
from typing import Callable

from jimmy import maps, overture

READ_S, READ_EVERY_S = 12.0, 1.0            # how long Google Maps gets to show its times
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
    try:
        rows = maps.matches(q, origin)
    except maps.MapError:
        if kind and (rows := maps.nearby(kind, origin)):
            return rows
        raise
    rows = [{**r, "km": round(maps.km(origin, r), 1)} for r in rows]
    if rows[0].get("kind") in ("city", "town", "state", "country", "village", "district", "administrative"):
        return rows
    same = [r for r in rows if r["name"].lower() == rows[0]["name"].lower() or r.get("score", 0) >= rows[0].get("score", 0)]     # several branches: the nearest
    return sorted(same, key=lambda r: r["km"]) + [r for r in rows if r not in same]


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
    rows = _places(to, start)
    if not rows:
        raise maps.MapError(f"I couldn't find {to} on the map.")
    end, mode = rows[0], maps.mode_of(str(a.get("by") or ""))
    if maps.km(start, end) < 0.05:
        raise maps.MapError(f"You're at {end.get('called') or end['name']} already." if start["name"] == "you" else "Those are the same place.")
    r = maps.route([start, end], mode)
    now = maps.traffic([start, end]) if mode == "car" else None
    r["now"] = now
    said = (f"{end['name']} is {r['km']} km from {start['name']}, about {maps.span((now or r)['min'])} {BY[mode]}"
            + (f", by {r['via'].split(',')[0]}" if r["via"] and not (now and abs(now["km"] - r["km"]) > r["km"] * 0.15) else "")
            + (_slow(now) if now else ", without traffic." if mode == "car" else "."))
    if end.get("left_out"):
        said += f" That's {end['name']}: I couldn't find {end['left_out']} itself."
    if mode == "car" and (walk := round(maps.km(end, {"lon": r["line"][-1][0], "lat": r["line"][-1][1]}) * 100) * 10) >= 150:
        said += f" The road stops {walk} m from it." if walk < 1000 else f" The road stops {walk / 1000:.1f} km from it."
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
    """Keep the user's home, or their office, gym...: only the place they said. When the map knows its
    area but not the building, it says so; another building is never taken instead (D96)."""
    said, what = str(a.get("place") or ""), maps.key_of(str(a.get("name") or "home")) or "home"
    p = dict(maps.place(said, area=True))
    if p.get("source") in ("ip", "home", "own"):
        raise maps.MapError(f"Which area and city is your {what} in?")
    if p.get("source") == "gps":
        p["name"] = what.capitalize()
    maps.set_own(what, p)
    if p.get("kind") == "point" and re.match(r"-?\d", p["name"]):
        p["name"] = what.capitalize()
    where = ", ".join(x for x in (p["name"], str(p.get("label") or "").split(",")[0]) if x)
    line = f"Saved as your {what}: " + ("where you are now." if p.get("source") == "gps" else f"{where}.")
    if p.get("left_out"):
        line += f" The map doesn't have {p['left_out']}, so distances start from there."
    return line, {"kind": "places", "title": what.capitalize(), "origin": p, "places": [{**p, "km": 0}]}


_COPIED = re.compile(r"\b(?:copied|clipboard|pasted?)\b", re.I)
_SHOWN = re.compile(r"^(?:this|that|it|this one|(?:the |this |that )?(?:place|address|location|page|pin|one)(?: (?:here|on|in) (?:the |my )?(?:screen|map|page|google maps))?)$", re.I)


TOOLS: dict[str, Callable[[dict], tuple[str, dict | None]]] = {
    "find_place": find_place, "directions": directions, "plan_trip": plan_trip, "weather": weather, "set_home": set_home}
_NEEDS = {"find_place": ("query", "What place are you looking for?"), "directions": ("to", "Where to?"),
          "plan_trip": ("where", "Which city or area?"), "set_home": ("place", "Which area and city is your home in?")}


class Atlas:
    """The map's state: what's on it now, for the page and the agent."""

    def __init__(self, show: Callable[[], None], open_url: Callable[[str], str], clip: Callable[[], str] = lambda: "",
                 page: Callable[[], str] = lambda: "", read: Callable[[], str] = lambda: ""):
        """clip: the copied text; page: the address of the web page in front; read: the words of the window in front."""
        self.now: dict | None = None
        self.show, self.open_url, self.clip, self.page, self.read = show, open_url, clip, page, read

    def _meant(self, words: str) -> str:
        """"The address I copied" -> the copied text; "this place" -> the map page in front (D96)."""
        w = " ".join(words.split())
        if len(w) < 60 and _COPIED.search(w):
            text = ", ".join(x.strip(" ,") for x in self.clip().splitlines() if x.strip(" ,"))
            if not text:
                raise maps.MapError("There's no text copied.")
            if len(text) > 300:
                raise maps.MapError("What you copied is longer than an address.")
            return text
        if _SHOWN.match(w):
            url = self.page()
            if not maps._LINK.search(url or ""):
                raise maps.MapError("Which place? Open it in Google Maps, or say its area and city.")
            return url
        return words

    def _google(self, view: dict) -> str:
        """D96: live traffic without an account: Google Maps' own page, in the user's browser, read once it's there."""
        self.open_url(view["link"])
        end = time.monotonic() + READ_S
        while time.monotonic() < end:
            time.sleep(READ_EVERY_S)
            if got := maps.read_google(self.read()):
                return (f"{maps.span(got['min'])} to {view['to']['name']} with traffic now, {got['km']} km" + (f" via {got['via']}" if got["via"] else "")
                        + (f". {got['note'].capitalize()}." if got["note"] else ".") + " From Google Maps.")
        return "The live traffic is open in Google Maps."

    def _run(self, name: str, args: dict) -> tuple[str, dict | None]:
        """The tool. A place the open maps don't have is looked up once on Google Maps, in the user's browser: its
        address holds the exact point, and the way there is still drawn on Jimmy's own streets (D97)."""
        err, said, view = None, "", None
        try:
            said, view = TOOLS[name](args)
            miss = next((p["asked"] for k in ("origin", "from", "to") if (p := (view or {}).get(k)) and p.get("asked")), "")
        except maps.NotFound as exc:
            err, miss = exc, exc.q
        if not miss or name not in ("find_place", "directions", "set_home"):
            if err:
                raise err
            return said, view
        then = f"this is my {maps.key_of(str(args.get('name') or 'home')) or 'home'}" if name == "set_home" else "take me to this place"
        if p := self._look_up(miss):
            if overture.alike(p["name"], miss) >= 0.6:
                return TOOLS[name](args)
            if name == "set_home":                              # Google swaps in something near those words: never kept without the user
                raise maps.MapError(f"Google Maps has {p['name']} for that. If that's the one, say \u201c{then}\u201d.")
            said, view = TOOLS[name](args)
            return f"Google Maps has {p['name']} for that. {said}", view
        hint = f"Google Maps is open with it: pick the right one there and say \u201c{then}\u201d."
        if err:
            raise maps.MapError(f"{err} {hint}")
        return f"{said} {hint}", view

    def _look_up(self, q: str) -> dict | None:
        before = self.page()                                    # a place page that was already open isn't the answer
        self.open_url(maps.google_search(q))
        end, lists = time.monotonic() + READ_S, 0
        while time.monotonic() < end and lists < 3:             # a list of results that stays one is the user's to pick from
            time.sleep(READ_EVERY_S)
            if (url := self.page()) != before and (p := maps.learn_exact(q, url)):
                return p
            lists += "/maps/search/" in url and "/@" in url
        return None

    def tool(self, name: str, args: dict) -> str:
        """For the agent: do it, show it on the map, say it. A question back ends in "?"."""
        try:
            if name == "book":
                return self._book(args)
            need = _NEEDS.get(name)
            if need and not str(args.get(need[0]) or "").strip():
                return need[1]
            args = {**args, **{k: self._meant(str(args[k])) for k in ("place", "to", "from", "near", "where") if args.get(k)}}
            said, view = self._run(name, args)
            if name == "directions" and args.get("traffic") and view["route"]["mode"] == "car" and not view["route"]["now"]:
                self.now = {**view, "said": said}
                return self._google(view)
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
        return {"now": self.now, "home": maps.home(), "own": {k: v["name"] for k, v in maps.own_places().items()}, "trips": maps.trips()}

    def do(self, p: dict) -> dict:
        """The tab's own search box and buttons: the same tools, without speech or a new window."""
        if p["tool"] not in TOOLS and p["tool"] != "book":
            raise ValueError(p["tool"])
        try:
            if p["tool"] == "book":
                return {"said": self._book(p), "view": None}
            said, view = self._run(p["tool"], p)
        except maps.MapError as exc:
            return {"error": str(exc)}
        self.now = {**view, "said": said} if view else self.now
        return {"said": said, "view": view}

    def change(self, b: dict) -> dict:
        if b.get("drop"):
            maps.drop(int(b["drop"]))
        if b.get("forget_home"):
            maps.set_home(None)
        if b.get("forget"):
            maps.set_own(str(b["forget"]), None)
        return self.get({})
