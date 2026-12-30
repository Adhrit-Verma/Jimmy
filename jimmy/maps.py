"""D92: places, routes, trips and booking pages, for Jimmy's own map.

Free services with no key, all built on OpenStreetMap: Photon (or Nominatim) finds places, OSRM
draws routes, Overpass knows what is where, open-meteo has the weather. None promises to be up, so
each has a second one, and one that failed rests five minutes. They're run for everyone: Jimmy asks
only when you do, one request a second at most to each, keeps the answer while it runs, and says
what it is. What leaves the PC: the place names and coordinates of that request, nothing captured.

Everything said about a place or a route comes from what they answered; no model writes it.
Booking: Jimmy opens the page with your details filled in. It never pays (ambient/policy.py).
"""
from __future__ import annotations

import json
import math
import re
import struct
import subprocess
import threading
import time
from collections import OrderedDict
from datetime import date, datetime, timedelta
from urllib.parse import quote, quote_plus, unquote_plus, urlencode, urlsplit

import httpx

from . import config, overture, vault

PHOTON, NOMINATIM = "https://photon.komoot.io/api/", "https://nominatim.openstreetmap.org/search"
OVERPASS = ("https://overpass-api.de/api/interpreter", "https://overpass.private.coffee/api/interpreter")    # the second when the first is busy
_FOSSGIS = "https://routing.openstreetmap.de/"
ROUTER = {"car": ("https://router.project-osrm.org/route/v1/driving/", _FOSSGIS + "routed-car/route/v1/driving/"),
          "bike": (_FOSSGIS + "routed-bike/route/v1/bike/",), "walk": (_FOSSGIS + "routed-foot/route/v1/foot/",)}
TOMTOM, TRAFFIC_KEY = "https://api.tomtom.com/routing/1/calculateRoute/", "TOMTOM_API_KEY"
METEO = "https://api.open-meteo.com/v1/forecast"
TRIPS = config.DATA_DIR / "trips.bin"
EVERY_S = 1.0
REST_S = 300
NOWHERE = "I couldn't find that place."


class MapError(Exception):
    """In words for the user."""


class NotFound(MapError):
    """The open maps don't have it. `q`: the words, for one look on Google Maps (D97)."""

    def __init__(self, said: str, q: str):
        super().__init__(said)
        self.q = q


_http: httpx.Client | None = None
_lock, _last, _down, _cache = threading.Lock(), {}, {}, OrderedDict()


def client(transport: httpx.BaseTransport | None = None) -> httpx.Client:
    global _http
    if _http is None or transport is not None:
        _http = httpx.Client(transport=transport, timeout=httpx.Timeout(14, connect=5), follow_redirects=True,
                             headers={"User-Agent": "Jimmy-desktop-assistant/2.9 (open source; only on a user's request)"})
        _cache.clear()
        _exact.clear()
        _down.clear()
        overture.reset()
    return _http


def _get(url: str, params: dict | None = None, data: dict | None = None, fresh: bool = False):
    key = (url, json.dumps(params or data or {}, sort_keys=True))
    with _lock:                                             # one at a time, a second apart per service, answers kept
        if key in _cache and not fresh:
            return _cache[key]
        host = urlsplit(url).netloc
        wait = EVERY_S - (time.monotonic() - _last.get(host, -9.0))
        if wait > 0:
            time.sleep(wait)
        try:
            r = client().post(url, data=data) if data else client().get(url, params=params)
            _last[host] = time.monotonic()
            r.raise_for_status()
            out = r.json()
        except httpx.HTTPStatusError as exc:
            busy = exc.response.status_code in (429, 500, 502, 503, 504)
            if busy or exc.response.status_code == 403:
                _down[host] = time.monotonic() + REST_S
            raise MapError("The map service is busy. Try again in a minute." if busy else "The map service said no.") from None
        except (httpx.HTTPError, ValueError):
            _down[host] = time.monotonic() + REST_S
            raise MapError("I can't reach the map service: is the internet on?") from None
        _cache[key] = out
        while len(_cache) > 200:
            _cache.popitem(last=False)
        return out


def _first(*calls: tuple) -> object:
    """The first of these (url, params, data) that answers; one that failed lately is asked last."""
    late = lambda c: _down.get(urlsplit(c[0]).netloc, 0) > time.monotonic()                       # noqa: E731
    err = None
    for url, params, data in sorted(calls, key=late):
        try:
            got = _get(url, params, data)
            if isinstance(got, dict) and "error" in str(got.get("remark")):     # Overpass: 200, "runtime error: ... timed out", nothing in it
                raise MapError("The map service is busy. Try again in a minute.")
            return got
        except MapError as exc:
            err = err or exc
    raise err


# --- where ------------------------------------------------------------------------------------
def km(a: dict, b: dict) -> float:
    la1, lo1, la2, lo2 = (math.radians(v) for v in (a["lat"], a["lon"], b["lat"], b["lon"]))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 12742 * math.asin(math.sqrt(h))


_PS_HERE = r"""
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$G=[Windows.Devices.Geolocation.Geolocator,Windows.Devices.Geolocation,ContentType=WindowsRuntime]
$P=[Windows.Devices.Geolocation.Geoposition,Windows.Devices.Geolocation,ContentType=WindowsRuntime]
$as=([System.WindowsRuntimeSystemExtensions].GetMethods()|?{$_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'})[0]
$g=New-Object $G
$k=$as.MakeGenericMethod($P).Invoke($null,@($g.GetGeopositionAsync([TimeSpan]::FromMinutes(15),[TimeSpan]::FromSeconds(6))))
if($k.Wait(7000)){$c=$k.Result.Coordinate; $i=[Globalization.CultureInfo]::InvariantCulture
 [string]::Format($i,'{0} {1} {2}',$c.Point.Position.Latitude,$c.Point.Position.Longitude,$c.Accuracy)}
"""
_here: tuple[float, dict | None] = (-1e9, None)


def _may_locate() -> bool:
    """Windows' own switches (Settings, Privacy, Location) are on. Never asked for: no prompt pops up."""
    base = r"Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\location"
    try:
        import winreg
        return all(winreg.QueryValueEx(winreg.OpenKey(root, base + sub), "Value")[0] == "Allow" for root, sub in (
            (winreg.HKEY_LOCAL_MACHINE, ""), (winreg.HKEY_CURRENT_USER, ""), (winreg.HKEY_CURRENT_USER, r"\NonPackaged")))
    except (OSError, ImportError):
        return False


def position() -> dict | None:
    """Where this PC is, from Windows (Wi-Fi: about 100 m), kept ten minutes in memory only. None: switched
    off in Windows, or too vague to use."""
    global _here
    if time.monotonic() - _here[0] < 600:
        return _here[1]
    got = None
    try:
        if _may_locate():
            out = subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-Command", _PS_HERE], capture_output=True, text=True, timeout=12)
            la, lo, acc = (float(v) for v in out.stdout.split())
            # 3 decimals, about 100 m: as good as the reading, and no finer than needed in what goes out
            got = {"name": "you", "label": "", "lat": round(la, 3), "lon": round(lo, 3), "source": "gps"} if acc <= 3000 else None
    except (OSError, ValueError, subprocess.SubprocessError):
        pass
    _here = (time.monotonic(), got)
    return got


def here() -> dict:
    """Where the user is now: Windows' location, else the home they set, else the city their internet connection is in."""
    if now := position():
        return dict(now)
    if mine := home():
        return {**mine, "source": "home"}
    for url, la, lo in (("https://ipwho.is/", "latitude", "longitude"), ("https://get.geojs.io/v1/ip/geo.json", "latitude", "longitude")):
        try:
            g = _get(url)
            return {"name": str(g.get("city") or "your area"), "lat": float(g[la]), "lon": float(g[lo]), "source": "ip"}
        except (MapError, KeyError, TypeError, ValueError):
            continue
    raise MapError("I don't know where you are. Say \u201cmy home is \u2026\u201d with your area and city.")


_HERE = re.compile(r"^(?:from )?(?:right )?(?:here|me|(?:my |the )?(?:current |present |exact )?(?:location|position|spot)|where i am(?: now)?|"
                   r"near me|near ?by|around here|)$", re.I)
_MINE = re.compile(r"^(home|house|ghar|office|work|workplace|gym|college|school|university|shop|hostel|pg|flat|studio|clinic)(?: place| address| location)?$", re.I)
_SAME = {"house": "home", "ghar": "home", "flat": "home", "place": "home", "workplace": "office", "work": "office", "university": "college"}


def key_of(words: str) -> str:
    """The word a place of the user's own is kept under: "my house" -> "home"."""
    w = re.sub(r"^(?:my|our)\s+", "", " ".join((words or "").lower().split()).strip(" .?"))
    m = _MINE.match(w)
    w = m[1].lower() if m else w
    return _SAME.get(w, w)


def point_in(text: str) -> dict | None:
    """The exact point in a pasted Google Maps or OpenStreetMap link, or in bare coordinates."""
    num = r"(-?\d{1,3}\.\d{3,})"
    m = (re.search(rf"!3d{num}!4d{num}", text) or re.search(rf"[?&](?:q|query|ll|destination|daddr|sll)=(?:loc:)?{num}(?:,|%2C)\s*\+?{num}", text)
         or re.search(rf"@{num},{num}", text) or re.search(rf"#map=[\d.]+/{num}/{num}", text)
         or re.fullmatch(r"\(?(-?\d{1,2}\.\d+)\s*,\s*(-?\d{1,3}\.\d+)\)?", text.strip()))
    if not m or abs(float(m[1])) > 90 or abs(float(m[2])) > 180:
        return None
    name = re.search(r"/(?:place|search)/([^/@?]+)", text)
    name = unquote_plus(name[1]).split(",")[0].strip() if name else ""
    return {"name": name or f"{float(m[1]):.4f}, {float(m[2]):.4f}", "label": "", "lat": float(m[1]), "lon": float(m[2]), "kind": "point"}


_LINK = re.compile(r"https://(?:maps\.app\.goo\.gl|goo\.gl/maps|(?:www\.)?google\.(?:com|co\.[a-z]{2}|[a-z]{2})/maps|maps\.google\.(?:com|co\.[a-z]{2}|[a-z]{2})|"
                   r"maps\.apple\.com|www\.openstreetmap\.org)(?=[/?#])\S*", re.I)


def from_link(text: str) -> dict | None:
    """The place behind a map link. A short one is opened to see where it leads; a search is searched."""
    m = _LINK.search(text)
    if not m:
        return None
    url = m[0]
    if "goo.gl" in url:
        try:
            url = str(client().get(url).url)
        except httpx.HTTPError:
            raise MapError("I couldn't open that map link.") from None
    if p := point_in(url):
        return p
    q = re.search(r"/(?:place|search)/([^/@?]+)|[?&](?:q|query|daddr|destination)=([^&]+)", url)
    if not q:
        raise MapError("That link doesn't say which place it is. Open the place, then share its link.")
    return place(unquote_plus(q[1] or q[2]))


_ABC = "23456789CFGHJMPQRVWX"
_CODE = re.compile(rf"(?<![\w+])([{_ABC}]{{4}}|[{_ABC}]{{6}}|[{_ABC}]{{8}})\+([{_ABC}]{{2,3}})(?!\w)", re.I)


def plus_code(text: str, near: dict | None = None) -> dict | None:
    """"V75V+8Q Paris": the point a Google "plus code" stands for. A short one needs its town, or `near`."""
    m = _CODE.search(text)
    if not m:
        return None
    head, tail = m[1].upper(), m[2].upper()[:2]
    if len(head) == 8:
        return {"name": m[0].upper(), "label": "", "kind": "point", **_plus(head + tail)}
    town = (text[:m.start()] + text[m.end():]).strip(" ,")
    ref = place(town, area=True) if town else near or here()
    la, lo, size, start = ref["lat"] + 90, ref["lon"] + 180, 400.0, ""
    for _ in range((8 - len(head)) // 2):                           # the first pairs, taken from the town
        size /= 20
        start += _ABC[int(la / size) % 20] + _ABC[int(lo / size) % 20]
    p = _plus(start + head + tail)
    for k, at in (("lat", ref["lat"]), ("lon", ref["lon"])):       # over the edge of its cell: the nearer one is meant
        p[k] += size if at - p[k] > size / 2 else -size if p[k] - at > size / 2 else 0
    return {"name": m[0].upper(), "label": town, "kind": "point", **p}


def _plus(code: str) -> dict:
    la, lo, size = -90.0, -180.0, 400.0
    for i in range(0, 10, 2):
        size /= 20
        la, lo = la + _ABC.index(code[i]) * size, lo + _ABC.index(code[i + 1]) * size
    return {"lat": round(la + size / 2, 6), "lon": round(lo + size / 2, 6)}


# --- Overture's open places: what OpenStreetMap doesn't have (jimmy/overture.py) ------------------------------
STAC, OVERTURE = "https://stac.overturemaps.org/catalog.json", "https://tiles.overturemaps.org/{}/places.pmtiles"
_UNREAD = (ValueError, KeyError, IndexError, TypeError, OSError, EOFError, struct.error)


def _bytes(offset: int, length: int) -> bytes:
    url = OVERTURE.format(_get(STAC)["latest"])
    try:
        r = client().get(url, headers={"Range": f"bytes={offset}-{offset + length - 1}"})
    except httpx.HTTPError:
        raise MapError("I can't reach the map service: is the internet on?") from None
    if r.status_code != 206:
        raise MapError("The places file isn't answering.")
    return r.content


def businesses(name: str, near: dict) -> list[dict]:
    """Places called this around a point, sound and spelling forgiven; [] when that file can't be read."""
    try:
        got = [{**r, "score": min(r["score"], _fits(name, r))} for r in overture.named(name, near, _bytes)]
        return sorted(got, key=lambda r: -r["score"])
    except (MapError, *_UNREAD) as exc:
        print(f"[map] places file: {type(exc).__name__}")
        return []


# --- what was meant --------------------------------------------------------------------------------------------
GOOD = 0.72                     # below this a match is offered, never taken
_BUILDING = re.compile(r"\b(?:flat|floor|block|wing|tower|door|plot|shop|apt|apartments?|unit|room|level|h\.? ?no|no)\b|#|^\W*[\w/-]{0,6}\d[\w/-]*\W*$", re.I)


_NOW_CALLED = {"bangalore": "bengaluru", "bombay": "mumbai", "calcutta": "kolkata", "madras": "chennai", "gurgaon": "gurugram", "poona": "pune",
               "mysore": "mysuru", "trivandrum": "thiruvananthapuram", "cochin": "kochi", "pondicherry": "puducherry", "allahabad": "prayagraj",
               "banaras": "varanasi", "benares": "varanasi", "baroda": "vadodara", "vizag": "visakhapatnam", "simla": "shimla", "mangalore": "mangaluru"}
_OLD_NAME = re.compile(rf"\b(?:{'|'.join(_NOW_CALLED)})\b", re.I)


def _fits(q: str, r: dict) -> float:
    """How well a result answers the words, 0..1: what was asked for is its name, the rest says where."""
    if not re.search(r"[a-z0-9]", q, re.I):
        return GOOD                                                       # Hindi script against English names: the service matched it
    new = lambda s: _OLD_NAME.sub(lambda m: _NOW_CALLED[m[0].lower()], s)  # noqa: E731
    q, name = new(q), new(r["name"])
    head, everything = q.split(",")[0], overture.alike(q, new(f"{name} {r.get('label', '')} {r.get('post', '')}"))
    if re.fullmatch(r"\d{5,6}", q):
        return 1.0 if q in (r.get("post"), name) else 0.0                 # a PIN code
    named = max(overture.alike(head, name), overture.alike(name, head))   # "Marine Drive Mumbai" and "Marine Drive"
    fit = min(named, everything + 0.1)
    first = next((w for w in overture.words(head) if len(w) > 2 and not w.isdigit()), "")
    if first and not overture.alike(first, f"{name} {r.get('label', '')}"):
        fit = min(fit, 0.6)                                               # "Hava Mahal" isn't Jal Mahal: the first word names it
    return round(fit, 3)


def find(text: str, near: dict | None = None, area: bool = False) -> list[dict]:
    """Places these words may mean, best first, each with `score` (0..1). An address the map doesn't have
    is tried without its flat, then its building, down to its area: `left_out` says what was dropped."""
    q = " ".join((text or "").split()).strip(" .?,")
    out = [{**r, "score": _fits(q, r)} for r in (search(q, near, area=True) if area else [])]
    if not any(r["score"] >= GOOD for r in out):
        out += [{**r, "score": _fits(q, r)} for r in search(q, near)]
    if any(r["score"] >= GOOD for r in out):
        return sorted(out, key=lambda r: -r["score"])
    if "," not in q and (m := re.match(r"(.{3,}?)\s+(?:in|near|at|around|opposite|opp|behind|beside|next to)\s+(.{3,})$", q, re.I)):
        q = f"{m[1]}, {m[2]}"                                             # "Blue Tokai in Bani Park"
    parts = [x.strip() for x in q.split(",") if x.strip()]
    for i in range(1, min(len(parts), 8)):
        if _BUILDING.search(parts[i]) and i < len(parts) - 1:
            continue
        tail = ", ".join(parts[i:])
        spot = next((r for r in search(tail, near, area=True) or search(tail, near) if _fits(tail, r) >= GOOD), None)
        if not spot:
            continue
        for name in (x for x in parts[:i] if len(x) > 3 and not re.fullmatch(r"[\W\d]*", x)):          # its shop or building, around that area
            if close := [b for b in businesses(name, spot) if b["score"] >= GOOD]:
                return close + out
        out.insert(0, {**spot, "score": 0.8, "left_out": ", ".join(parts[:i])})
        break
    if len(parts) == 1 and not area:                                     # a shop or a building, somewhere around
        out += businesses(q, near or here())
    return sorted(out, key=lambda r: -r["score"])


def place(text: str, near: dict | None = None, area: bool = False) -> dict:
    return matches(text, near, area)[0]


def matches(text: str, near: dict | None = None, area: bool = False) -> list[dict]:
    """The place these words mean, first: {name, label, lat, lon, kind}. "here" and "" are `here()`; "home" and
    the user's other places are what they said. Never something that only resembles it: then the closest are
    named in the error, for the user to pick. `area`: a neighbourhood or street, not a shop named after it."""
    q = " ".join((text or "").split()).strip(" .?")
    if _HERE.match(q):
        return [here()]
    if mine := own(q):
        return [mine]
    if _MINE.match(re.sub(r"^(?:my|our) ", "", q, flags=re.I)) or q.lower() == "my place":
        w = key_of(q)
        raise MapError(f"I don't know where your {w} is yet. Say \u201cmy {w} is \u2026\u201d, or open it in Google Maps and say \u201cthis is my {w}\u201d.")
    if p := point_in(q) or from_link(q) or plus_code(q, near):
        return [p]
    if p := _exact.get(q.lower()):
        return [p]
    got = find(q, near, area)
    if good := [r for r in got if r["score"] >= GOOD]:
        return [{**r, "asked": q} if r.get("left_out") else r for r in good]
    close = list(dict.fromkeys(r["name"] + (f" ({r['label'].split(',')[0]})" if r.get("label") else "") for r in got if r["score"] >= 0.45))[:3]
    raise NotFound(f"I couldn't find {q[:80]} on the map." + (f" The closest I have: {'; '.join(close)}." if close else ""), q)


def search(q: str, near: dict | None = None, most: int = 6, area: bool = False) -> list[dict]:
    p, n = {"q": q[:160], "limit": most, "lang": "en"}, {"q": q[:160], "limit": most, "accept-language": "en", "format": "jsonv2"}
    if near:                                                              # rounded: about 1 km is enough
        la, lo = round(near["lat"], 2), round(near["lon"], 2)
        p.update(lat=la, lon=lo, zoom=9)
        n["viewbox"] = f"{lo - 0.4:.2f},{la + 0.4:.2f},{lo + 0.4:.2f},{la - 0.4:.2f}"
    if area:
        p["layer"], n["layer"] = ["street", "locality", "district", "city"], "address"
    got = _first((PHOTON, p, None), (NOMINATIM, n, None))
    if isinstance(got, dict) and not got.get("features") and _down.get(urlsplit(NOMINATIM).netloc, 0) <= time.monotonic():
        try:
            got = _get(NOMINATIM, n)                                      # nothing there: the other reads addresses its own way
        except MapError:
            pass
    out = []
    if isinstance(got, list):                                             # Nominatim's shape
        for r in got:
            name = r.get("name") or r["display_name"].split(",")[0]
            parts = [x.strip() for x in r["display_name"].split(",") if not re.search(r"\d{4,}", x) and x.strip() != name]
            out.append({"name": name, "label": ", ".join(dict.fromkeys(parts[:1] + parts[-3:])), "lat": float(r["lat"]), "lon": float(r["lon"]),
                        "kind": str(r.get("type") or "").replace("_", " ")})
        return out
    for f in got.get("features") or []:
        a, (lon, lat) = f.get("properties") or {}, f["geometry"]["coordinates"][:2]
        name = a.get("name") or " ".join(x for x in (a.get("street"), a.get("housenumber")) if x) or a.get("city") or q
        parts = [a.get(k) for k in ("street", "district", "city", "state", "country")]
        out.append({"name": name, "label": ", ".join(dict.fromkeys(x for x in parts if x and x != name)), "lat": lat, "lon": lon,
                    "kind": str(a.get("osm_value") or "").replace("_", " "), "post": str(a.get("postcode") or "")})
    return out


# What people ask for -> what OpenStreetMap calls it.
KINDS = {"airport": '["aeroway"="aerodrome"]["iata"]',       # with a code: flights leave from it (airfields don't have one)
         "cafe": "amenity=cafe", "coffee": "amenity=cafe", "restaurant": "amenity=restaurant", "food": "amenity~restaurant|fast_food|food_court",
         "eat": "amenity~restaurant|fast_food", "fast food": "amenity=fast_food", "bar": "amenity~bar|pub", "pub": "amenity~bar|pub",
         "hospital": "amenity=hospital", "clinic": "amenity~clinic|doctors", "doctor": "amenity~clinic|doctors", "pharmacy": "amenity=pharmacy",
         "medical": "amenity=pharmacy", "chemist": "amenity=pharmacy", "atm": "amenity=atm", "bank": "amenity=bank",
         "petrol": "amenity=fuel", "fuel": "amenity=fuel", "gas station": "amenity=fuel", "charging": "amenity=charging_station",
         "parking": "amenity=parking", "hotel": "tourism~hotel|guest_house|hostel", "stay": "tourism~hotel|guest_house|hostel",
         "park": "leisure=park", "garden": "leisure~park|garden", "gym": "leisure~fitness_centre|sports_centre", "cinema": "amenity=cinema",
         "movie": "amenity=cinema", "museum": "tourism=museum", "library": "amenity=library", "school": "amenity=school",
         "college": "amenity~college|university", "police": "amenity=police", "post office": "amenity=post_office",
         "supermarket": "shop~supermarket|convenience", "grocery": "shop~supermarket|convenience", "mall": "shop=mall",
         "temple": "amenity=place_of_worship", "church": "amenity=place_of_worship", "mosque": "amenity=place_of_worship",
         "bus stop": "highway=bus_stop", "bus station": "amenity=bus_station", "metro": "station=subway", "train station": "railway=station",
         "railway": "railway=station", "salon": "shop~hairdresser|beauty", "bakery": "shop=bakery",
         "attraction": "tourism~attraction|museum|viewpoint", "sight": "tourism~attraction|museum|viewpoint", "beach": "natural=beach"}


_ALSO = {"cafe": "cafe|coffee shop", "coffee": "cafe|coffee shop", "restaurant": "restaurant|.* restaurant", "food": "restaurant|.* restaurant",
         "eat": "restaurant|.* restaurant", "fast food": "fast food restaurant", "bar": "bar|pub", "pub": "bar|pub", "clinic": "clinic|doctor|medical clinic",
         "doctor": "doctor|clinic|medical clinic", "pharmacy": "pharmacy", "medical": "pharmacy", "chemist": "pharmacy", "atm": "atm", "bank": "bank.*",
         "petrol": "gas station", "fuel": "gas station", "gas station": "gas station", "charging": "ev charging station", "hotel": "hotel|lodging", "stay": "hotel|lodging",
         "gym": "gym.*|fitness.*", "salon": ".*salon", "bakery": "bakery", "supermarket": "supermarket|grocery store|convenience store",
         "grocery": "supermarket|grocery store|convenience store", "cinema": "movie theater", "movie": "movie theater", "hospital": "hospital"}


def kind_of(text: str) -> str | None:
    low = re.sub(r"[^a-z ]", " ", (text or "").lower())
    return next((k for k in sorted(KINDS, key=len, reverse=True) if re.search(rf"\b{k}s?\b", low)), None)


def _rows(q: str) -> list[dict]:
    out = []
    got = _first(*((url, None, {"data": f"[out:json][timeout:12];{q}"}) for url in OVERPASS))
    for e in got.get("elements") or []:
        t, c = e.get("tags") or {}, e.get("center") or e
        name = t.get("name:en") or t.get("name")
        if name and "lat" in c:
            out.append({"name": name, "lat": c["lat"], "lon": c["lon"], "tags": t})
    return out


def _filter(tag: str) -> str:
    if tag.startswith("["):
        return tag
    k, op, v = re.match(r"(\w+)([=~])(.+)", tag).groups()
    return f'["{k}"="{v}"]' if op == "=" else f'["{k}"~"^({v})$"]'


def _card(r: dict, origin: dict) -> dict:
    t = r["tags"]
    street = " ".join(x for x in (t.get("addr:housenumber"), t.get("addr:street")) if x)
    return {"name": r["name"], "lat": r["lat"], "lon": r["lon"], "km": round(km(origin, r), 1),
            "label": ", ".join(x for x in (street, t.get("addr:suburb"), t.get("addr:city")) if x),
            "kind": next((t[k].replace("_", " ") for k in ("cuisine", "tourism", "historic", "amenity", "leisure", "shop") if t.get(k)), "").split(";")[0],
            "hours": t.get("opening_hours", "")[:80], "phone": t.get("phone") or t.get("contact:phone") or "",
            "site": t.get("website") or t.get("contact:website") or ""}


def nearby(kind: str, origin: dict, most: int = 12) -> list[dict]:
    """Places of a kind around a point, nearest first: 2.5 km, then 12 km if there are few (airports: 150)."""
    rows: list[dict] = []
    for r in (150_000,) if kind == "airport" else (2500, 12000):
        rows = _rows(f'nwr{_filter(KINDS[kind])}["name"](around:{r},{origin["lat"]:.5f},{origin["lon"]:.5f});out tags center 80;')
        if len(rows) >= 3:
            break
    seen, out = set(), []
    for c in sorted((_card(r, origin) for r in rows), key=lambda c: c["km"]):
        if (c["name"], c["km"]) not in seen:
            seen.add((c["name"], c["km"]))
            out.append(c)
    if len(out) < 6 and kind in _ALSO:                                    # D96: OpenStreetMap knows few shops in many towns
        try:
            want = re.compile(rf"(?:{_ALSO[kind]})")
            more = [{**r, "km": round(km(origin, r), 1), "hours": ""} for rows in overture.around(origin, _bytes) for r in rows if want.fullmatch(r["kind"])]
        except (MapError, *_UNREAD):
            more = []
        out += [r for r in more if not any(km(r, o) < 0.15 and overture.alike(r["name"], o["name"]) > 0.8 for o in out)]
        out.sort(key=lambda c: c["km"])
    return out[:most]


# --- how to get there ----------------------------------------------------------------------------
def mode_of(text: str) -> str:
    low = (text or "").lower()
    return "walk" if re.search(r"walk|foot|stroll", low) else "bike" if re.search(r"bicycl|cycl|\bbike\b", low) else "car"


def route(points: list[dict], mode: str = "car") -> dict:
    """{km, min, line: [[lon, lat]…], legs: [{km, min}], steps: [{text, km}], mode}. Typical times, no live traffic."""
    path = ";".join(f"{p['lon']:.6f},{p['lat']:.6f}" for p in points)
    ask = {"overview": "full", "geometries": "geojson", "steps": "true"}
    got = _first(*((url + path, ask, None) for url in ROUTER[mode]))
    if got.get("code") != "Ok" or not got.get("routes"):
        raise MapError("I couldn't find a way between those.")
    r = got["routes"][0]
    steps = []
    for leg in r["legs"]:
        for s in leg.get("steps") or []:
            m, road = s["maneuver"], s.get("name") or s.get("ref") or ""
            way = str(m.get("modifier") or "straight")
            turn = {"depart": "Start", "arrive": "Arrive"}.get(m["type"]) or (
                "Take the roundabout" if "round" in m["type"] or "rotary" in m["type"] else "Continue" if way == "straight" else
                "Make a U-turn" if way == "uturn" else f"Keep {way.split()[-1]}" if m["type"] == "fork" or way.startswith("slight") else f"Turn {way}")
            if steps and turn == "Continue" and road in ("", steps[-1]["road"]):
                steps[-1]["km"] = round(steps[-1]["km"] + s["distance"] / 1000, 2)
                continue
            steps.append({"text": f"{turn}{' on ' + road if road and turn != 'Arrive' else ''}", "road": road,
                          "km": round(s["distance"] / 1000, 2)})
    return {"mode": mode, "km": round(r["distance"] / 1000, 1), "min": max(1, round(r["duration"] / 60)), "line": _thin(r["geometry"]["coordinates"]),
            "legs": [{"km": round(x["distance"] / 1000, 1), "min": max(1, round(x["duration"] / 60))} for x in r["legs"]],
            "steps": steps[:60], "via": next((x["summary"] for x in r["legs"] if x.get("summary")), "")}


# --- traffic: with the user's own TomTom key ---------------------------------------------------------
def traffic(points: list[dict], depart: datetime | None = None) -> dict | None:
    """{min, delay, km, legs: [min]} by car with traffic: now, or what's usual at `depart` (local time there).
    None without a key or an answer. Only numbers: the way on the map stays OpenStreetMap's."""
    from .llm import api_key
    key = api_key(TRAFFIC_KEY)
    if not key:
        return None
    path = ":".join(f"{p['lat']:.5f},{p['lon']:.5f}" for p in points)
    try:
        s = _get(f"{TOMTOM}{path}/json", {"key": key, "traffic": "true", "travelMode": "car", "routeRepresentation": "summaryOnly",
                                          "departAt": depart.strftime("%Y-%m-%dT%H:%M:%S") if depart else "now"}, fresh=not depart)["routes"][0]
        t = s["summary"]
        return {"min": max(1, round(t["travelTimeInSeconds"] / 60)), "delay": round(t.get("trafficDelayInSeconds", 0) / 60), "km": round(t["lengthInMeters"] / 1000, 1),
                "legs": [max(1, round(x["summary"]["travelTimeInSeconds"] / 60)) for x in s["legs"]]}
    except (MapError, KeyError, IndexError, TypeError):
        return None


def check_traffic(key: str) -> tuple[bool | None, str]:
    """Settings: does TomTom take this key? As `llm.check_key`: (True, ""), (False, why) or (None, why)."""
    try:
        r = client().get(TOMTOM + "52.37,4.89:52.38,4.90/json", params={"key": key, "routeRepresentation": "summaryOnly"})
    except httpx.HTTPError as exc:
        return None, f"couldn't reach it ({type(exc).__name__})"
    return (False, "it wasn't accepted") if r.status_code in (400, 401, 403) else (True, "") if r.status_code < 500 else (None, f"it answered HTTP {r.status_code}")


def _thin(line: list, most: int = 1500) -> list:
    k = max(1, len(line) // most)
    return [[round(x, 5), round(y, 5)] for x, y in line[::k] + ([line[-1]] if k > 1 else [])]


def span(minutes: float) -> str:
    h, m = divmod(int(round(minutes)), 60)
    return f"{h} h {m} min" if h and m else f"{h} h" if h else f"{m} min"


# --- a day out, a trip -----------------------------------------------------------------------------
_STAY = {"museum": 90, "gallery": 60, "zoo": 150, "theme_park": 240, "aquarium": 90, "fort": 90, "castle": 90, "palace": 90, "viewpoint": 30,
         "park": 60, "beach": 90, "monument": 40, "memorial": 30, "place_of_worship": 45, "ruins": 60}
_LIKES = {"nature": "viewpoint|park|garden|beach|nature_reserve|zoo", "history": "museum|fort|castle|palace|monument|memorial|ruins|archaeological_site",
          "art": "gallery|museum|artwork", "temple": "place_of_worship", "beach": "beach", "kids": "zoo|theme_park|aquarium|park", "museum": "museum|gallery"}


def sights(town: dict, likes: str = "", radius: int = 14000) -> list[dict]:
    """What people go to see around a town, best known first. "Known" is measured: how many languages
    the place's name is written in, and whether Wikipedia has a page."""
    a = f'(around:{radius},{town["lat"]:.5f},{town["lon"]:.5f})'
    rows = _rows(f'(nwr["tourism"~"^(attraction|museum|viewpoint|gallery|zoo|theme_park|aquarium)$"]["wikidata"]{a};'
                 f'nwr["historic"~"^(fort|castle|monument|memorial|ruins|palace|archaeological_site)$"]["wikidata"]{a};'
                 f'nwr["leisure"~"^(park|garden|nature_reserve)$"]["wikidata"]{a};nwr["natural"="beach"]["name"]{a};'
                 f'nwr["amenity"="place_of_worship"]["wikipedia"]{a};);out tags center 400;')
    out, seen = [], []
    for r in rows:
        t = r["tags"]
        kind = next((t[k] for k in ("tourism", "historic", "leisure", "natural", "amenity") if t.get(k) and t[k] != "yes"), "")
        if kind == "attraction" and t.get("historic") not in (None, "yes"):
            kind = t["historic"]
        known = sum(1 for k in t if k.startswith("name:")) + (6 if t.get("wikipedia") else 0) + (3 if t.get("website") else 0)
        for word, kinds in _LIKES.items():
            if word in likes.lower() and re.fullmatch(kinds, kind):
                known = known * 2 + 20
        out.append({**_card(r, town), "kind": kind.replace("_", " "), "stay": _STAY.get(kind, 60), "known": known})
    best = []
    for s in sorted(out, key=lambda s: -s["known"]):
        if not any(km(s, o) < 0.12 or s["name"].lower() == o["name"].lower() for o in best):         # a fort and its gate are one stop
            best.append(s)
    return best[:60]


def _order(stops: list[dict], start: dict) -> list[dict]:
    left, out, at = list(stops), [], start
    while left:
        at = min(left, key=lambda s: km(at, s))
        left.remove(at)
        out.append(at)
    return out


def split_days(stops: list[dict], days: int, per_day: int = 4) -> list[list[dict]]:
    """Stops that are near each other on the same day: the best known not yet placed starts a day, its
    nearest neighbours join it."""
    left, out = list(stops[:days * per_day]), []
    for d in range(days):
        if not left:
            break
        n = math.ceil(len(left) / (days - d))
        first = left[0]
        mine = sorted(left, key=lambda s: km(first, s))[:n]
        left = [s for s in left if s not in mine]
        out.append(mine)
    return out


def plan(where: str, days: int = 1, likes: str = "", start: str = "", mode: str = "car") -> dict:
    """A trip: per day the stops in walking or driving order, with times, distance and opening hours."""
    town = place(where)
    days = max(1, min(int(days or 1), 7))
    begin = when(start) or date.today() + timedelta(days=1)
    per = 4 if days > 1 else 5
    found = sights(town, likes)
    if len(found) < 2:
        raise MapError(f"I don't know enough sights around {town['name']} to plan it.")
    sky = {}
    try:
        sky = weather(town, begin, days)
    except MapError:
        pass
    out, busy = [], False
    for i, stops in enumerate(split_days(found, days, per)):
        day = begin + timedelta(days=i)
        stops = _order(stops, town)
        try:
            r = route([town, *stops], mode)
        except MapError:
            r = {"km": 0, "min": 0, "line": [], "legs": [{"km": round(km(a, b), 1), "min": max(5, round(km(a, b) * 3))}
                                                         for a, b in zip([town, *stops], stops)]}
        at, rows = datetime.combine(day, datetime.min.time()) + timedelta(hours=9, minutes=30), []
        if mode == "car" and (usual := traffic([town, *stops], at)) and len(usual["legs"]) == len(r["legs"]):
            r["min"] = usual["min"]
            for leg, m in zip(r["legs"], usual["legs"]):
                leg["min"] = m
            busy = True
        lunch = False
        for s, leg in zip(stops, r["legs"]):
            at += timedelta(minutes=5 * math.ceil(leg["min"] / 5))
            if not lunch and at.hour >= 13:
                rows.append({"break": "Lunch", "at": at.strftime("%H:%M")})
                at, lunch = at + timedelta(minutes=60), True
            rows.append({k: s[k] for k in ("name", "lat", "lon", "kind", "hours", "site")} |
                        {"at": at.strftime("%H:%M"), "until": (at + timedelta(minutes=s["stay"])).strftime("%H:%M"),
                         "leg": f"{leg['km']} km · {span(leg['min'])}"})
            at += timedelta(minutes=s["stay"])
        out.append({"date": day.isoformat(), "title": day.strftime("%a %d %b"), "stops": rows, "km": r["km"], "min": r["min"],
                    "line": r["line"], "sky": sky.get(day.isoformat(), "")})
    return {"kind": "trip", "id": int(time.time() * 1000), "title": f"{town['name']}, {len(out)} day{'s' * (len(out) > 1)}", "town": town, "mode": mode, "traffic": busy, "days": out}


# --- weather and dates --------------------------------------------------------------------------------
_SKY = ((0, "clear"), (3, "some cloud"), (48, "fog"), (57, "drizzle"), (67, "rain"), (77, "snow"), (82, "showers"), (99, "storms"))


def weather(at: dict, begin: date | None = None, days: int = 1) -> dict[str, str]:
    """{"2027-01-02": "14–24°, clear"} for days within the 16 the forecast covers."""
    begin = begin or date.today()
    last = min(begin + timedelta(days=days - 1), date.today() + timedelta(days=15))
    if last < begin:
        return {}
    d = _get(METEO, {"latitude": round(at["lat"], 2), "longitude": round(at["lon"], 2), "timezone": "auto", "start_date": begin.isoformat(),
                     "end_date": last.isoformat(), "daily": "weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max"}).get("daily") or {}
    out = {}
    for day, code, hi, lo, wet in zip(*(d.get(k) or [] for k in ("time", "weather_code", "temperature_2m_max", "temperature_2m_min",
                                                                 "precipitation_probability_max"))):
        if hi is not None and lo is not None:
            sky = next(w for n, w in _SKY if (code or 0) <= n)
            out[day] = f"{round(lo)}–{round(hi)}°, {sky}" + (f", {wet}% rain" if wet and wet >= 30 else "")
    return out


_DAYS = ("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday")
_MONTHS = ("jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec")


def when(text: str, today: date | None = None) -> date | None:
    """A day in words or numbers, today or later: "tomorrow", "next friday", "12 January", "2027-01-12"."""
    low, today = (text or "").lower(), today or date.today()
    try:
        if m := re.search(r"(\d{4})-(\d{1,2})-(\d{1,2})", low):
            day = date(int(m[1]), int(m[2]), int(m[3]))
            return day if day >= today else None
        if m := re.search(rf"(\d{{1,2}})(?:st|nd|rd|th)?\s+(?:of\s+)?({'|'.join(_MONTHS)})|({'|'.join(_MONTHS)})[a-z]*\s+(\d{{1,2}})", low):
            day = date(today.year, _MONTHS.index(m[2] or m[3]) + 1, int(m[1] or m[4]))
            return day if day >= today else day.replace(year=today.year + 1)
    except ValueError:
        return None
    if "day after tomorrow" in low:
        return today + timedelta(days=2)
    if "tomorrow" in low:
        return today + timedelta(days=1)
    if re.search(r"\b(?:today|tonight|now)\b", low):
        return today
    if "weekend" in low:
        return today + timedelta(days=(5 - today.weekday()) % 7)
    for i, d in enumerate(_DAYS):
        if d in low:
            return today + timedelta(days=(i - today.weekday()) % 7 or 7)
    return None


# --- booking: the right page, filled in ------------------------------------------------------------------
def booking(what: str, to: str = "", start: str = "", day: str = "", until: str = "", people: int = 1) -> tuple[str, str, str]:
    """(site, address, what is filled in) for a flight, hotel, bus, train, cab, film or table. The user
    chooses and pays there themself."""
    low = what.lower()
    on, off = when(day), when(until)
    n = max(1, min(int(people or 1), 9))
    who = f"{n} {'person' if n == 1 else 'people'}"
    say = lambda *x: ", ".join(v for v in x if v)                                               # noqa: E731
    d = on.strftime("%d %b") if on else ""
    slug = lambda s: re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")                            # noqa: E731
    if re.search(r"flight|fly|plane", low):
        q = f"flights from {start or here()['name']} to {to}" + (f" on {on.isoformat()}" if on else "") + (
            f" through {off.isoformat()}" if off else " one way") + (f" for {n} adults" if n > 1 else "")
        return "Google Flights", "https://www.google.com/travel/flights?" + urlencode({"q": q}), say(f"{start or here()['name']} to {to}", d, who)
    if re.search(r"hotel|stay|room|hostel|resort", low):
        off = off if on and off and off > on else on + timedelta(days=1) if on else None
        p = {"ss": to, "group_adults": n, "no_rooms": 1, "group_children": 0}
        if on:
            p |= {"checkin": on.isoformat(), "checkout": off.isoformat()}
        return "Booking.com", "https://www.booking.com/searchresults.html?" + urlencode(p), say(to, f"{d} to {off:%d %b}" if on else "", who)
    if "bus" in low:
        return "redBus", f"https://www.redbus.in/bus-tickets/{slug(start or here()['name'])}-to-{slug(to)}", say(f"{start or here()['name']} to {to}")
    if "train" in low:
        return "IRCTC", "https://www.irctc.co.in/nget/train-search", ""                     # nothing can be filled in from outside
    if re.search(r"cab|taxi|uber|ride|auto", low):
        t = place(to, here())
        p = {"action": "setPickup", "pickup": "my_location", "dropoff[latitude]": t["lat"], "dropoff[longitude]": t["lon"], "dropoff[nickname]": t["name"]}
        return "Uber", "https://m.uber.com/ul/?" + urlencode(p), say(f"to {t['name']}")
    if re.search(r"movie|film|show|concert|event|cinema", low):
        return "BookMyShow", f"https://in.bookmyshow.com/explore/movies-{slug(to or here()['name'])}", say(to or here()["name"])
    return "Google Maps", "https://www.google.com/maps/search/?api=1&query=" + quote_plus(say(what, to)), say(what, to)


# --- traffic without a key: what Google Maps says in the user's own browser -------------------------------------
_NOTE = re.compile(r"(?:much heavier|heavier|lighter|the usual|usual|light|heavy) traffic(?: than usual| as usual)?|slowdown on [^\n|.]{3,40}", re.I)


def read_google(text: str) -> dict | None:
    """{min, km, via, note} from the words of a Google Maps directions page: its fastest way by car."""
    best = None
    for m in re.finditer(r"(?:(\d+)\s*(?:hr|hour)s?\s*)?(?:(\d+)\s*min\b)?", text):
        if not (m[1] or m[2]):
            continue
        rest = text[m.end():m.end() + 260]
        d = re.match(r"[\s|,]*([\d.,]*\d)\s*(km|miles|mi|m)\b", rest)
        if not d:
            continue
        rest = re.split(r"\n\s*\n|\d+ (?:hr|min)\b", rest)[0]           # not the next way's words
        via = re.search(r"\bvia ([^\n|]{2,60}?)(?=\s+(?:Fastest|Best|Much|Heav|Light|Usual|Avoid|The usual|Despite|This|Your|Typical|Shortest|Details)|[\n|]|$)", rest)
        note = _NOTE.search(rest)
        row = {"min": int(m[1] or 0) * 60 + int(m[2] or 0), "km": round(float(d[1].replace(",", "")) * {"km": 1, "m": 0.001}.get(d[2], 1.609), 1),
               "via": via[1].strip() if via else "", "note": note[0].lower() if note else ""}
        if best is None or row["min"] < best["min"]:
            best = row
    return best


_exact: dict[str, dict] = {}                          # words -> the point Google Maps gave for them, this session


def learn_exact(q: str, url: str) -> dict | None:
    """The one place a Google Maps page is about, from its own address: its door, not the middle of the view.
    None while it's loading and for a list of results. Kept for `q`, so the tools find it (D97)."""
    m = re.search(r"/maps/place/([^/@?]+)/.*?!3d(-?\d{1,2}\.\d+)!4d(-?\d{1,3}\.\d+)", url or "")
    if not m:
        return None
    parts = [x.strip() for x in unquote_plus(m[1]).split(",") if x.strip()]
    n = 1 if len(parts) < 2 or re.search(r"[^\W\d]{3}", parts[0]) else 2                  # "12, Some Road", not "12"
    _exact[q.lower()] = p = {"name": ", ".join(parts[:n])[:80], "label": ", ".join(parts[n:n + 2]), "lat": float(m[2]), "lon": float(m[3]),
                             "kind": "place", "score": 1.0}
    return p


def google_search(q: str) -> str:
    return "https://www.google.com/maps/search/?" + urlencode({"api": 1, "query": q[:200]}, quote_via=quote)


def google_link(points: list[dict], mode: str = "car") -> str:
    """The same way in Google Maps, for the phone or live traffic."""
    at = [f"{p['lat']:.5f},{p['lon']:.5f}" for p in points]
    p = {"api": 1, "origin": at[0], "destination": at[-1], "travelmode": {"car": "driving", "walk": "walking", "bike": "bicycling"}[mode]}
    if len(at) > 2:
        p["waypoints"] = "|".join(at[1:-1][:9])
    return "https://www.google.com/maps/dir/?" + urlencode(p, quote_via=quote)


# --- kept, encrypted like the captures: the user's home and trips -----------------------------------------
def _kept() -> dict:
    try:
        return json.loads(vault.read(TRIPS))
    except (OSError, ValueError):
        return {}


def _keep(**changed) -> None:
    TRIPS.parent.mkdir(parents=True, exist_ok=True)
    vault.write(TRIPS, json.dumps({**_kept(), **changed}).encode())


def home() -> dict | None:
    return _kept().get("home")


def set_home(p: dict | None) -> None:
    _keep(home={k: p.get(k, "") for k in ("name", "label", "lat", "lon")} if p else None)


def own_places() -> dict[str, dict]:
    """The user's places by the word they use: {"home": ..., "gym": ...}."""
    k = _kept()
    return {**({"home": k["home"]} if k.get("home") else {}), **(k.get("own") or {})}


def own(words: str) -> dict | None:
    """The place the user calls this, by its sound ("jim" is their "gym")."""
    mine, w = own_places(), key_of(re.sub(r"^the (?!place)", "", words or "", flags=re.I))
    hit = w if w in mine else next((k for k in mine if len(k) > 2 and overture.sound(k) == overture.sound(w)), None)
    return {**mine[hit], "source": "home" if hit == "home" else "own", "called": hit} if hit else None


def set_own(words: str, p: dict | None) -> str:
    """Keep (None: forget) a place of the user's under their word for it; returns that word."""
    w = key_of(words) or "home"
    if w == "home":
        set_home(p)
    else:
        rest = {k: v for k, v in (_kept().get("own") or {}).items() if k != w}
        _keep(own={**rest, **({w: {k: p.get(k, "") for k in ("name", "label", "lat", "lon")}} if p else {})})
    return w


def trips() -> list[dict]:
    return _kept().get("trips") or []


def keep(trip: dict) -> None:
    _keep(trips=[trip, *(t for t in trips() if t["id"] != trip["id"])][:20])


def drop(trip_id: int) -> None:
    _keep(trips=[t for t in trips() if t["id"] != trip_id])
