"""D72 check: the opt-in daily summary carries numbers and fixed names only; start-with-Windows
is saved where the launcher reads it and applied both ways. No network.

    .venv\\Scripts\\python.exe tests\\test_stage23.py
"""
from __future__ import annotations

import json
import sqlite3
import sys
import tempfile
import time
from contextlib import closing
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from ambient import telemetry  # noqa: E402

SECRET = "my bank password is hunter2"


def test_summary_has_no_captured_text():
    with tempfile.TemporaryDirectory() as d:
        db = Path(d, "jimmy.db")
        with closing(sqlite3.connect(db)) as c, c:
            c.execute("create table traces (id integer primary key, ts integer, heard text, via text, route text,"
                      " steps text, said text, ms integer, wait_ms integer)")
            t = int(time.mktime(time.strptime("2026-12-01", "%Y-%m-%d")) * 1000) + 3600_000
            steps = json.dumps([{"tool": "click", "args": {"text": SECRET}, "model": "gemini-3.5-flash-lite",
                                 "ms": 1800, "result": SECRET, "slow": False},
                                {"tool": SECRET, "model": f"C:\\Users\\me\\{SECRET}", "ms": 5}])
            c.execute("insert into traces (ts, heard, via, route, steps, said, ms) values (?,?,?,?,?,?,?)",
                      (t, SECRET, "name", "agent (rules said chat)", steps, SECRET, 2100))
            c.execute("insert into traces (ts, heard, via, route, steps, said, ms) values (?,?,?,?,?,?,?)",
                      (t, SECRET, "weird via", SECRET, "[]", SECRET, 40))
        s = telemetry.summarize("2026-12-01", db, "1.0.8", {"install_id": "0123456789abcdef", "profile": SECRET})
        text = json.dumps(s)
        assert "hunter2" not in text and "Users" not in text, text
        assert s["requests"] == 2 and s["routes"]["agent"]["n"] == 1 and s["routes"]["other"]["n"] == 1
        assert s["tools"] == {"click": {"n": 1, "slow": 0}} and list(s["models"]) == ["gemini-3.5-flash-lite"]
        assert s["via"] == {"name": 1, "other": 1} and s["profile"] == ""


def test_off_by_default_and_one_request_a_day():
    from jimmy import install
    assert install.DEFAULTS["share_stats"] is False and install.DEFAULTS["install_id"] == ""
    main = (ROOT / "overlay" / "main.cjs").read_text(encoding="utf-8")
    assert "if (!s.share_stats && !force) return" in main and "setTimeout(sendStats, 5 * 60 * 1000)" in main
    assert 'ipcMain.handle("stats-send"' in main, "1.0.10: Send now, by the user's click only"
    worker = (ROOT / "server" / "src" / "worker.js").read_text(encoding="utf-8")
    assert "function clean(" in worker and "CF-Connecting-IP" not in worker, "the server re-checks; stores no IP"


def test_start_with_windows_is_saved_and_applied_both_ways():
    launcher = (ROOT / "overlay" / "launcher.cjs").read_text(encoding="utf-8")
    assert "settings.start_with_windows !== false" in launcher and "updater.loginItem(app, want)" in launcher
    assert 'saveSetting("start_with_windows", !!o?.startWithWindows)' in launcher   # 1.0.10: names in stage 24
    main = (ROOT / "overlay" / "main.cjs").read_text(encoding="utf-8")
    assert 'changes: { start_with_windows: on }' in main, "the Settings switch saves the choice"


def test_main_process_errors_are_logged_not_shown():
    main = (ROOT / "overlay" / "main.cjs").read_text(encoding="utf-8")
    hook = main.index('process.on("uncaughtException"')
    assert hook < main.index('require("./launcher.cjs")'), "the launcher is covered too"
    assert 'process.on("unhandledRejection"' in main and '"crash.log"' in main


if __name__ == "__main__":
    tests = [v for k, v in dict(globals()).items() if k.startswith("test_")]
    for t in tests:
        t()
        print(f"ok  {t.__name__}")
    print(f"\n{len(tests)} checks passed")
