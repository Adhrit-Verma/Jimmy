"""D72: download the stats rollup to data/stats/ (only days not already there) and print a digest.

    set JIMMY_STATS_TOKEN=<the Worker's EXPORT_TOKEN>      (or put it in .env)
    .venv\\Scripts\\python.exe server\\pull.py [--days 14]

1.0.10: also the diagnostic reports users sent by hand, to data/stats/diag/ (one .md each).

One request per run (two with reports). The rows are kept locally in data/stats/rollup.jsonl, so reading them again
costs nothing; the server only sees "give me what's new since <day>".
"""
from __future__ import annotations

import json
import os
import sys
import urllib.request
from collections import defaultdict
from datetime import date, timedelta
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
URL = "https://jimmy-stats.kafy-lookout-962026.workers.dev/v1/rollup"
OUT = ROOT / "data" / "stats" / "rollup.jsonl"


def token() -> str:
    t = os.environ.get("JIMMY_STATS_TOKEN", "")
    saved = OUT.parent / ".token"                  # git-ignored (data/), written when the Worker was set up
    if not t and saved.exists():
        t = saved.read_text(encoding="utf-8").strip()
    env = ROOT / ".env"
    if not t and env.exists():
        for line in env.read_text(encoding="utf-8").splitlines():
            if line.startswith("JIMMY_STATS_TOKEN="):
                t = line.split("=", 1)[1].strip()
    return t


def _get(url: str) -> dict:
    req = urllib.request.Request(url, headers={"Authorization": f"Bearer {token()}", "User-Agent": "Jimmy-pull"})
    for attempt in range(3):                       # this laptop's network drops a request now and then
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                return json.loads(r.read())
        except OSError:
            if attempt == 2:
                raise
    return {}


def pull_diag() -> list[Path]:
    """New diagnostic reports, each saved as data/stats/diag/<when>-<install>-<version>.md."""
    import time
    d = OUT.parent / "diag"
    d.mkdir(parents=True, exist_ok=True)
    mark = d / ".since"
    since = int(mark.read_text()) if mark.exists() else 0
    got = []
    while True:
        reports = _get(f"{URL.rsplit('/', 1)[0]}/diag?since={since}").get("reports", [])
        for r in reports:
            when = time.strftime("%Y%m%d-%H%M%S", time.localtime(r["received"]))
            f = d / f"{when}-{r['install']}-{r['version']}.md"
            f.write_text(r["text"], encoding="utf-8")
            got.append(f)
            since = max(since, r["received"])
        mark.write_text(str(since))
        if len(reports) < 50:
            return got


def pull() -> list[dict]:
    rows = [json.loads(l) for l in OUT.read_text(encoding="utf-8").splitlines()] if OUT.exists() else []
    have = {r["day"] for r in rows}
    # the last two days are always fetched again: late reports land in them
    since = (max(have) if have else "2000-01-01")
    since = min(since, (date.today() - timedelta(days=2)).isoformat())
    req = urllib.request.Request(f"{URL}?since={since}", headers={"Authorization": f"Bearer {token()}",
                                                                   "User-Agent": "Jimmy-pull"})
    new = _get(req.full_url)["rows"]
    days = {r["day"] for r in new}
    rows = [r for r in rows if r["day"] not in days] + new
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text("".join(json.dumps(r) + "\n" for r in sorted(rows, key=lambda r: (r["day"], r["version"]))),
                   encoding="utf-8")
    return rows


def digest(rows: list[dict], days: int) -> str:
    cut = (date.today() - timedelta(days=days)).isoformat()
    rows = [r for r in rows if r["day"] >= cut]
    if not rows:
        return "No reports yet."
    tot = defaultdict(float)
    by = defaultdict(lambda: defaultdict(list))
    for r in rows:
        if r["key"] == "":
            tot[(r["version"], r["metric"])] += r["value"]
        else:
            by[(r["version"], r["metric"])][r["key"]].append(r["value"])
    out = [f"Last {days} days:"]
    for v in sorted({r["version"] for r in rows}):
        req = tot[(v, "requests")] or 1
        out.append(f"\n== {v}: {int(tot[(v, 'installs')])} install-days, {int(tot[(v, 'requests')])} requests, "
                   f"{int(tot[(v, 'crashes')])} crash days, fell through {tot[(v, 'cannot')] / req:.1%}, "
                   f"asked back {tot[(v, 'asked_back')] / req:.1%}")
        slow = sorted(((max(x), k) for k, x in by[(v, "route_p90_ms")].items()), reverse=True)[:4]
        out.append("  slowest routes (p90): " + ", ".join(f"{k} {ms / 1000:.1f}s" for ms, k in slow))
        steps, slowm = by[(v, "model_steps")], by[(v, "model_slow")]
        out.append("  models: " + ", ".join(f"{k} {int(sum(x))} steps, {sum(slowm.get(k, [0])) / max(1, sum(x)):.0%} slow"
                                              for k, x in sorted(steps.items(), key=lambda kv: -sum(kv[1]))[:4]))
        tools = sorted(((sum(x), k) for k, x in by[(v, "tool_n")].items()), reverse=True)[:6]
        out.append("  tools: " + ", ".join(f"{k} {int(n)}" for n, k in tools))
    return "\n".join(out)


if __name__ == "__main__":
    n = int(sys.argv[sys.argv.index("--days") + 1]) if "--days" in sys.argv else 14
    if not token():
        sys.exit("Set JIMMY_STATS_TOKEN (the Worker's EXPORT_TOKEN), in the environment or .env.")
    print(digest(pull(), n))
    reports = pull_diag()
    if reports:
        print(f"\n{len(reports)} new diagnostic report(s):")
        for f in reports:
            print(f"  {f.relative_to(ROOT)}")
