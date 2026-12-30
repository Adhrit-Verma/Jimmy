"""D96: shops, offices and buildings OpenStreetMap doesn't have, from Overture Maps' open places
(Meta, Microsoft and Foursquare data; CDLA-Permissive / Apache licences; no key, no account).

The whole world is one 22 GB file on their server, cut into map tiles (PMTiles). This reads only the
index and the tiles around a point, by byte range: 0.2 to 5 MB a tile. No HTTP here: jimmy/maps.py
passes `fetch(offset, length)`. Names match by sound too, since they come from a microphone.
"""
from __future__ import annotations

import bisect
import difflib
import gzip
import json
import math
import re
import struct
import unicodedata
from collections import OrderedDict
from typing import Callable, Iterator

Z = 14                         # the file's deepest level: tiles about 2.3 km wide in India
MAX_BYTES = 12_000_000         # per question: a city centre's tile alone is 4 MB
_dirs: dict = {}
_tiles: OrderedDict = OrderedDict()


# --- by sound ---------------------------------------------------------------------------------------
_SOUND = ((r"[^a-z0-9 ]", " "), (r"g(?=[eiy])", "j"), (r"ph", "f"), (r"([bcdgjkpt])h", r"\1"), (r"sh|z", "s"), (r"ck|q|c(?=[aouklrt ]|$)", "k"), (r"c", "s"), (r"w", "v"),
          (r"x", "ks"), (r"ee|ea|ie|y", "i"), (r"oo|ou", "u"), (r"(.)\1+", r"\1"))
_PLAIN = {"the", "and", "of", "in", "at", "near", "to", "by", "a", "an", "for", "from", "my", "on", "opp", "opposite", "behind", "beside", "next"}


def _flat(text: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFKD", text.lower()) if not unicodedata.combining(c))


def sound(text: str) -> str:
    """"Rameswaram Caffe" and "Rameshwaram Cafe" come out the same."""
    s = f" {_flat(text)} "
    for a, b in _SOUND:
        s = re.sub(a, b, s)
    return " ".join(w[0] + re.sub(r"[aeiou]", "", w[1:]) if not w.isdigit() else w for w in s.split())


def words(text: str) -> list[str]:
    return [w for w in re.findall(r"[^\W_]+", _flat(text)) if w not in _PLAIN]


def alike(want: str, have: str) -> float:
    """0..1: how much of what was asked for is in this name (and address), spelling and sound forgiven."""
    a, b = words(want), words(have)
    if not a or not b:
        return 0.0
    sb = [sound(w) for w in b]
    joined = "".join(b)
    got = weight = 0.0
    for w in a:
        n = max(2, len(w))
        weight += n
        s = sound(w)
        got += n * (1.0 if w in b else 0.95 if len(w) > 3 and w in joined else 0.9 if len(s) > 1 and s in sb and not w.isdigit() else
                    max((r for r in (difflib.SequenceMatcher(None, w, x).ratio() for x in b) if r > 0.78), default=0.0) * 0.9 if not w.isdigit() else 0.0)
    return got / weight


# --- the file --------------------------------------------------------------------------------------
def _var(b: bytes, i: int) -> tuple[int, int]:
    s = v = 0
    while True:
        x = b[i]
        i += 1
        v |= (x & 127) << s
        s += 7
        if x < 128:
            return v, i


def _directory(raw: bytes) -> tuple[list[int], list[tuple[int, int, int]]]:
    b = gzip.decompress(raw)
    n, i = _var(b, 0)
    cols = [[], [], [], []]                                    # ids, runs, lengths, offsets
    for c in cols:
        for k in range(n):
            v, i = _var(b, i)
            c.append(v + (c[-1] if c else 0) if c is cols[0] else (c[-1] + cols[2][k - 1] if v == 0 and k else v - 1) if c is cols[3] else v)
    return cols[0], list(zip(*cols[1:]))


def _tile_id(z: int, x: int, y: int) -> int:
    acc, n, d, s = (4 ** z - 1) // 3, 1 << z, 0, 1 << (z - 1)
    while s:
        rx, ry = int(bool(x & s)), int(bool(y & s))
        d += s * s * ((3 * rx) ^ ry)
        if not ry:
            if rx:
                x, y = n - 1 - x, n - 1 - y
            x, y = y, x
        s //= 2
    return acc + d


def _find(fetch: Callable[[int, int], bytes], x: int, y: int) -> tuple[int, int] | None:
    """(offset, length) of a tile, or None where there are no places."""
    if "head" not in _dirs:
        h = fetch(0, 127)
        if h[:7] != b"PMTiles" or h[97] != 2 or h[98] != 2:
            raise ValueError("not the file this reads")
        _dirs["head"] = struct.unpack("<8Q", h[8:72])
    root, root_n, _, _, leaf, _, data, _ = _dirs["head"]
    want, at = _tile_id(Z, x, y), (root, root_n)
    for _ in range(4):
        if at not in _dirs:
            _dirs[at] = _directory(fetch(*at))
        ids, rows = _dirs[at]
        k = bisect.bisect_right(ids, want) - 1
        if k < 0:
            return None
        run, length, offset = rows[k]
        if run:
            return (data + offset, length) if want < ids[k] + run else None
        at = (leaf + offset, length)
    return None


# --- the tiles (Mapbox vector tiles, which are protobuf) -------------------------------------------------
def _fields(b: bytes) -> Iterator[tuple[int, object]]:
    i = 0
    while i < len(b):
        k, i = _var(b, i)
        w = k & 7
        if w == 0:
            v, i = _var(b, i)
        else:
            n = 8 if w == 1 else 4
            if w == 2:
                n, i = _var(b, i)
            v = b[i:i + n]
            i += n
        yield k >> 3, v


def _packed(b: bytes) -> list[int]:
    i, out = 0, []
    while i < len(b):
        v, i = _var(b, i)
        out.append(v)
    return out


def _places(tile: bytes, x: int, y: int) -> list[dict]:
    out = []
    zig = lambda v: (v >> 1) ^ -(v & 1)                                                             # noqa: E731
    first = lambda s: next(iter(json.loads(s)), "") if s else ""                                    # noqa: E731
    for n, layer in _fields(tile):
        if n != 3:
            continue
        keys, vals, feats, size = [], [], [], 4096
        for n, v in _fields(layer):
            if n == 2:
                feats.append(v)
            elif n == 3:
                keys.append(v.decode())
            elif n == 4:
                f, val = next(_fields(v))
                vals.append(val.decode("utf-8", "replace") if f == 1 else struct.unpack("<d", val)[0] if f == 3 else val)
            elif n == 5:
                size = v
        for f in feats:
            d = dict(_fields(f))
            tags, g = _packed(d.get(2, b"")), _packed(d.get(4, b""))
            p = {keys[tags[i]]: vals[tags[i + 1]] for i in range(0, len(tags) - 1, 2)}
            name = p.get("@name")
            if not name or len(g) < 3 or (p.get("confidence") or 1) < 0.35 or p.get("operating_status") == "permanently_closed":
                continue
            a = first(p.get("addresses")) or {}
            px, py = (x + zig(g[1]) / size) / 2 ** Z, (y + zig(g[2]) / size) / 2 ** Z
            out.append({"name": " ".join(name.split())[:90], "lat": round(math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * py)))), 6),
                        "lon": round(px * 360 - 180, 6), "label": ", ".join(str(a[k]) for k in ("freeform", "locality") if a.get(k))[:120],
                        "kind": str(p.get("basic_category") or "").replace("_", " "), "phone": str(first(p.get("phones"))),
                        "site": str(first(p.get("websites"))), "post": str(a.get("postcode") or "")})
    return out


def around(near: dict, fetch: Callable[[int, int], bytes], rings: int = 1) -> Iterator[list[dict]]:
    """The places of the tiles around a point, nearest tile first, until MAX_BYTES are read."""
    fx = (near["lon"] + 180) / 360 * 2 ** Z
    fy = (1 - math.asinh(math.tan(math.radians(near["lat"]))) / math.pi) / 2 * 2 ** Z
    cells = [(int(fx) + i, int(fy) + j) for i in range(-rings, rings + 1) for j in range(-rings, rings + 1)]
    left = MAX_BYTES
    for x, y in sorted(cells, key=lambda c: (c[0] + 0.5 - fx) ** 2 + (c[1] + 0.5 - fy) ** 2):
        if (x, y) not in _tiles:
            at = _find(fetch, x, y)
            if at and at[1] > left:
                continue
            left -= at[1] if at else 0
            _tiles[(x, y)] = _places(gzip.decompress(fetch(*at)), x, y) if at else []
            while len(_tiles) > 24:
                _tiles.popitem(last=False)
        yield _tiles.get((x, y), [])


def named(name: str, near: dict, fetch: Callable[[int, int], bytes], enough: float = 0.86) -> list[dict]:
    """Places near a point with this name, best match first (`score` 0..1). Stops at the first tile
    that has a good one."""
    hits: list[dict] = []
    for rows in around(near, fetch):
        for r in rows:
            s = alike(name, r["name"])
            if s < 0.6:
                continue
            extra = len(words(r["name"])) - len(words(name))                # "Cafe Coffee Day" before "Cafe Coffee Day Square Parking"
            hits.append({**r, "score": round(s - 0.02 * min(5, max(0, extra)), 3)})
        if any(h["score"] >= enough for h in hits):
            break
    return sorted(hits, key=lambda h: -h["score"])[:12]


def reset() -> None:
    _dirs.clear()
    _tiles.clear()


if __name__ == "__main__":
    assert sound("Rameswaram Caffe") == sound("Rameshwaram Cafe")
    assert alike("rameshwaram cafe", "The Rameshwaram Café, Indiranagar") > 0.8 > alike("rameshwaram cafe", "Bangalore Cafe")
    assert _tile_id(1, 0, 0) == 1 and _tile_id(1, 1, 0) == 4 and _tile_id(2, 0, 0) == 5          # from the PMTiles spec
    print("ok")
