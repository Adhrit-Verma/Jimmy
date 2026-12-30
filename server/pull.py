"""D72: download the stats rollup to data/stats/ (only days not already there) and print a digest.

    set JIMMY_STATS_TOKEN=<the Worker's EXPORT_TOKEN>      (or put it in .env)
    .venv\\Scripts\\python.exe server\\pull.py [--days 14]

D94: also the website (what people looked at and pressed, and where they came from) and GitHub's own counters,
which GitHub forgets after 14 days, so each run adds a line to data/stats/github.jsonl. --run rolls today up first.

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
    rows = [r for r in rows if r["day"] < since] + new     # the server sent everything from `since` on
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text("".join(json.dumps(r) + "\n" for r in sorted(rows, key=lambda r: (r["day"], r["version"]))),
                   encoding="utf-8")
    return rows


def site(rows: list[dict], days: int) -> str:
    """The website, in the order worth reading: who came, from where, what they pressed, where they stopped."""
    cut = (date.today() - timedelta(days=days)).isoformat()
    got = defaultdict(lambda: defaultdict(list))
    for r in rows:
        if r["version"] == "site" and r["day"] >= cut:
            got[r["metric"]][r["key"]].append(r["value"])
    if not got:
        return "No website visits yet."
    total = lambda m: {k: sum(v) for k, v in got[m].items()}
    mean = lambda m: {k: sum(v) / len(v) for k, v in got[m].items()}        # ponytail: mean of daily means
    top = lambda m, n=8: ", ".join(f"{k or '(none)'} {int(v)}" for k, v in sorted(total(m).items(), key=lambda kv: -kv[1])[:n])
    views, secs, depth, early = total("views"), mean("seconds"), mean("depth"), total("left_in_10s")
    out = [f"Website, last {days} days: {int(sum(views.values()))} page views"]
    for p, n in sorted(views.items(), key=lambda kv: -kv[1]):
        out.append(f"  {p:14} {int(n):5} views  {secs.get(p, 0):4.0f} s  {depth.get(p, 0):3.0f}% down  {early.get(p, 0) / n:4.0%} left in 10 s")
    out += [f"  from: {top('from')}", f"  campaigns: {top('campaign')}", f"  wanted it, by source: {top('wanted_from')}",
            f"  systems: {top('system')}; {top('device')}; countries: {top('country')}", f"  hours (UTC): {top('hour_utc')}", f"  pressed: {top('click', 16)}"]
    home, sec = views.get("/", 0), mean("section_s")
    if home:
        out.append("  home, section by section: " + ", ".join(f"{k[2:]} {v / home:.0%} ({sec.get(k, 0):.0f} s)" for k, v in sorted(total("reached").items(), key=lambda kv: -kv[1]) if k.startswith("/ ")))
    return "\n".join(out)


def github() -> str:
    """Stars, downloads and GitHub's traffic, through the signed-in `gh`. One line a run."""
    import subprocess
    from datetime import datetime

    def api(path: str):
        r = subprocess.run(["gh", "api", f"repos/Adhrit-Verma/Jimmy{path}"], capture_output=True, text=True, encoding="utf-8")
        return json.loads(r.stdout) if r.returncode == 0 else None

    repo, views, refs, rel = api(""), api("/traffic/views"), api("/traffic/popular/referrers"), api("/releases?per_page=100")
    if not repo:
        return "GitHub: `gh` isn't signed in here."
    down = {r["tag_name"]: sum(a["download_count"] for a in r["assets"] if a["name"].endswith(".exe")) for r in rel or []}
    row = {"at": datetime.now().isoformat(timespec="minutes"), "stars": repo["stargazers_count"], "forks": repo["forks_count"], "issues": repo["open_issues_count"],
           "views14": (views or {}).get("count"), "uniques14": (views or {}).get("uniques"), "referrers": {r["referrer"]: r["uniques"] for r in refs or []}, "downloads": sum(down.values())}
    f = OUT.parent / "github.jsonl"
    old = [json.loads(x) for x in f.read_text(encoding="utf-8").splitlines()] if f.exists() else []
    with f.open("a", encoding="utf-8") as h:
        h.write(json.dumps(row) + "\n")
    was = f" (was {old[-1]['stars']} stars, {old[-1]['downloads']} downloads on {old[-1]['at'][:10]})" if old else ""
    return (f"GitHub: {row['stars']} stars, {row['forks']} forks, {row['downloads']} setup downloads{was}; "
            f"{row['uniques14']} people in 14 days, from {row['referrers'] or 'nowhere GitHub names'}")


def digest(rows: list[dict], days: int) -> str:
    cut = (date.today() - timedelta(days=days)).isoformat()
    rows = [r for r in rows if r["day"] >= cut and r["version"] != "site"]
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
    if "--run" in sys.argv:
        urllib.request.urlopen(urllib.request.Request(URL, method="POST", headers={"Authorization": f"Bearer {token()}", "User-Agent": "Jimmy-pull"}), timeout=60).read()
    rows = pull()
    print(github(), site(rows, n), digest(rows, n), sep="\n\n")
    reports = pull_diag()
    if reports:
        print(f"\n{len(reports)} new diagnostic report(s):")
        for f in reports:
            print(f"  {f.relative_to(ROOT)}")
