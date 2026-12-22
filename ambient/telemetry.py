"""D72: "Help improve Jimmy": a daily summary of numbers, only for users who opt in.

Off by default (`share_stats` in settings). When on, once a day Jimmy writes yesterday's summary
to <data>/telemetry/<day>.json, built from its own decision log (the `traces` table): how many
requests of each kind, how long they took, how many fell through or asked back, which tools and
models were used and which were slow, plus crashes. Never what was heard, said, captured or shown,
no window titles, no paths, no user name: the summary is built from a fixed vocabulary and numbers
only, and `clean()` drops anything else. The overlay (all networking lives there, invariant 7)
uploads the files once a day and moves them to telemetry/sent/; the user can read them first.
"""
from __future__ import annotations

import json
import statistics
import time
import uuid
from contextlib import closing
from pathlib import Path

from jimmy import vault
from jimmy.memory import Memory

from . import config

SCHEMA = 1
ROUTES = {"agent", "chat", "clarify", "command", "nav", "pause", "recall", "screen", "show", "stats", "other"}
VIAS = {"eye contact", "follow-up", "name", "nav or yes", "pill", "reply", "typed", "other"}


def folder() -> Path:
    return config.DATA_DIR / "telemetry"


def _route(r: str) -> str:
    r = (r or "").split(" ")[0].rstrip(":")
    return r if r in ROUTES else "other"


def _model(m: str | None) -> str:
    """A model id is a public name ("gemini-3.5-flash-lite"); anything else is dropped."""
    m = (m or "").split("/")[-1]
    return m if m and len(m) <= 60 and all(ch.isalnum() or ch in "-._:" for ch in m) else ""


def _pct(xs: list[int], q: float) -> int:
    if not xs:
        return 0
    xs = sorted(xs)
    return int(xs[min(len(xs) - 1, int(len(xs) * q))])


def summarize(day: str, db: Path, version: str, settings: dict, crashes: int = 0) -> dict:
    """One day's numbers from the trace table. `day` is YYYY-MM-DD, local time."""
    t0 = int(time.mktime(time.strptime(day, "%Y-%m-%d")) * 1000)
    rows = []
    try:
        with closing(vault.connect(db, readonly=True)) as c:   # `with` alone never closes it
            rows = c.execute("select via, route, ms, steps, said from traces where ts >= ? and ts < ?",
                             (t0, t0 + 86_400_000)).fetchall()
    except (vault.Locked, OSError, *vault.Error):
        pass
    routes: dict[str, list[int]] = {}
    vias: dict[str, int] = {}
    tools: dict[str, dict] = {}
    models: dict[str, dict] = {}
    cannot = asked_back = 0
    for via, route, ms, steps, said in rows:
        routes.setdefault(_route(route), []).append(int(ms or 0))
        v = via if via in VIAS else "other"
        vias[v] = vias.get(v, 0) + 1
        try:
            st = Memory._read_steps(steps)
        except ValueError:
            st = []
        for s in st if isinstance(st, list) else []:
            name = str(s.get("tool") or "")
            if name.isidentifier() and len(name) <= 40:
                t = tools.setdefault(name, {"n": 0, "slow": 0})
                t["n"] += 1
                t["slow"] += bool(s.get("slow"))
                asked_back += name == "ask_user"
                cannot += name == "cannot"
            m = _model(s.get("model"))
            if m:
                mm = models.setdefault(m, {"steps": 0, "slow": 0, "ms": []})
                mm["steps"] += 1
                mm["slow"] += bool(s.get("slow"))
                mm["ms"].append(int(s.get("ms") or 0))
    return clean({
        "schema": SCHEMA, "install": settings.get("install_id", ""), "version": version, "day": day,
        "profile": settings.get("profile", ""), "provider": settings.get("provider", ""),
        "camera_mode": settings.get("camera_mode", ""), "requests": len(rows),
        "routes": {r: {"n": len(v), "p50_ms": _pct(v, .5), "p90_ms": _pct(v, .9)} for r, v in routes.items()},
        "via": vias, "tools": tools, "cannot": cannot, "asked_back": asked_back, "crashes": crashes,
        "models": {m: {"steps": v["steps"], "slow": v["slow"], "p50_ms": int(statistics.median(v["ms"]))}
                   for m, v in models.items()},
    })


def clean(s: dict) -> dict:
    """The trust boundary: only known keys, short strings, numbers. The server checks again."""
    out = {}
    for k in ("schema", "requests", "cannot", "asked_back", "crashes"):
        out[k] = int(s.get(k) or 0)
    for k in ("install", "version", "day", "profile", "provider", "camera_mode"):
        v = str(s.get(k) or "")
        out[k] = v if len(v) <= 40 and all(ch.isalnum() or ch in "-._:" for ch in v) else ""
    num = lambda d: {k: int(v) for k, v in d.items() if isinstance(v, (int, float))}   # noqa: E731
    out["routes"] = {r: num(v) for r, v in (s.get("routes") or {}).items() if r in ROUTES}
    out["via"] = {k: int(v) for k, v in (s.get("via") or {}).items() if k in VIAS}
    out["tools"] = {k: num(v) for k, v in (s.get("tools") or {}).items() if k.isidentifier() and len(k) <= 40}
    out["models"] = {k: num(v) for k, v in (s.get("models") or {}).items() if _model(k) == k}
    return out


def _write(day: str, version: str, s: dict) -> Path:
    from jimmy import config as jc
    crash = config.DATA_DIR / "logs" / "crash.log"
    crashes = 1 if crash.exists() and time.strftime("%Y-%m-%d", time.localtime(crash.stat().st_mtime)) == day else 0
    f = folder() / f"{day}.json"
    f.parent.mkdir(parents=True, exist_ok=True)
    f.write_text(json.dumps(summarize(day, jc.MEMORY_DB, version, s, crashes), indent=1), encoding="utf-8")
    return f


def _sent_whole(day: str) -> bool:
    """Sent after the day was over (1.0.10: "Send now" sends a day so far; the whole day still goes)."""
    sent = folder() / "sent" / f"{day}.json"
    y, m, d = map(int, day.split("-"))
    return sent.exists() and sent.stat().st_mtime >= time.mktime((y, m, d + 1, 0, 0, 0, 0, 0, -1))


def _with_id() -> dict:
    from jimmy import install
    s = install.settings()
    if not s.get("install_id"):                     # random, made on the first summary; no account
        s = install.save_settings({"install_id": uuid.uuid4().hex[:16]})
    return s


def tick(version: str) -> Path | None:
    """Called now and then by the running Jimmy: if the user opted in, write yesterday's summary
    once. Returns the file written, or None."""
    from jimmy import install
    s = install.settings() if install.SETTINGS.exists() else {}
    if not s.get("share_stats"):
        return None
    day = time.strftime("%Y-%m-%d", time.localtime(time.time() - 86_400))
    if (folder() / f"{day}.json").exists() or _sent_whole(day):
        return None
    return _write(day, version, _with_id())


def now(version: str) -> dict:
    """1.0.10, "Send now" in Settings (the user's click is the consent, the switch need not be on):
    yesterday's summary if it hasn't gone whole, and today's so far. The overlay uploads them."""
    s = _with_id()
    yesterday = time.strftime("%Y-%m-%d", time.localtime(time.time() - 86_400))
    if not _sent_whole(yesterday):
        _write(yesterday, version, s)
    _write(time.strftime("%Y-%m-%d"), version, s)
    return {"install": s["install_id"], "version": version}


if __name__ == "__main__":                          # python -m ambient.telemetry [day]: print it, send nothing
    import sys

    from jimmy import config as jc
    d = sys.argv[1] if len(sys.argv) > 1 else time.strftime("%Y-%m-%d")
    print(json.dumps(summarize(d, jc.MEMORY_DB, "dev", {"install_id": "preview"}), indent=1))
