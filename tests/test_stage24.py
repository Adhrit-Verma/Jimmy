"""1.0.10 check (D73): what the owner's report of 2026-12-12 asked for. Start with Windows under one
name; Jimmy hears its name while the curtain is down; a game in front keeps the overlay out of the
way; "Send now" and the diagnostic report; the name heard as Jim/Gym/Jamie. No network.

    .venv\\Scripts\\python.exe tests\\test_stage24.py
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from ambient import config, telemetry  # noqa: E402
from ambient.ask import parse_wake  # noqa: E402
from ambient.bus import ContextBus as Bus  # noqa: E402


def test_start_with_windows_one_name_old_ones_removed():
    """The launcher wrote "electron.app.Jimmy"; the overlay (with its own app id) read and removed
    "dev.jimmy.ambient", so the switch showed off while Jimmy kept starting."""
    js = r"""
const u = require(process.argv[1]);
const calls = [], reg = { "electron.app.Jimmy": true };
const app = {
  setLoginItemSettings: (o) => { calls.push(o); if (o.openAtLogin) reg[o.name] = true; else delete reg[o.name]; },
  getLoginItemSettings: () => ({ openAtLogin: false, launchItems: Object.keys(reg).map((name) => ({ name, enabled: true })) }),   // D85: as real Electron answers
};
const a = u.loginItem(app, false), b = u.loginItem(app, true), c = u.loginItem(app);
console.log(JSON.stringify({ a, b, c, reg, named: calls.every((o) => o.name && o.path) }));
"""
    out = subprocess.run(["node", "-e", js, str(ROOT / "overlay" / "updater.cjs")],
                         capture_output=True, text=True, timeout=30)
    r = json.loads(out.stdout)
    assert r == {"a": False, "b": True, "c": True, "reg": {"Jimmy": True}, "named": True}, (r, out.stderr)
    up = (ROOT / "overlay" / "updater.cjs").read_text(encoding="utf-8")
    assert 'args: LOGIN_ARGS' in up and 'LOGIN_ARGS = ["--autostart"]' in up, "1.0.12: the entry says it's the entry"
    la = (ROOT / "overlay" / "launcher.cjs").read_text(encoding="utf-8")
    assert 'if (has("--autostart")) return "started by the startup entry"' in la
    assert "age > 120" in la and "autostart-skipped" in la, "Windows reopening it at sign-in, with the switch off: quit"
    assert la.index("unwantedAutostart()") < la.index("updater.pending("), "decided before anything starts"
    for f in ("main.cjs", "launcher.cjs"):
        code = (ROOT / "overlay" / f).read_text(encoding="utf-8")
        assert "LoginItemSettings" not in code, f"{f}: only updater.loginItem touches the startup entry"


class _Asker:
    def __init__(self, takes: bool):
        self.takes, self.heard = takes, []

    def hear(self, ts_end, source, text, ts_start=None, name_only=False):
        self.heard.append((text, name_only))
        return self.takes


class _Store:
    def __init__(self):
        self.rows = []

    def add_audio(self, *a, **k):
        self.rows.append(a)


class _Po:
    pokes = 0

    def poke(self):
        self.pokes += 1


def _bus(state: str, takes: bool):
    b = Bus.__new__(Bus)
    b.paused_until, b._curtain, b._manual_curtain = 0, True, False
    b._presence, b._presence_obj = {"state": state}, _Po()
    b._asker, b.store, b.gate = _Asker(takes), _Store(), None
    return b


def test_curtain_down_hears_the_name_only_and_stores_nothing():
    """The mic went deaf while the curtain was down for "away": when a look missed the owner,
    "Jimmy" did nothing. Now: the name only, nothing stored, and the name lifts the curtain."""
    b = _bus("away", takes=True)
    b._on_audio(0, 0, "mic", "Jimmy what's on my screen")
    assert b._asker.heard == [("Jimmy what's on my screen", True)] and b._presence_obj.pokes == 1
    assert b.store.rows == [], "nothing stored while away"
    b = _bus("away", takes=False)
    b._on_audio(0, 0, "mic", "the TV in the room")
    assert b._presence_obj.pokes == 0 and b.store.rows == []
    b = _bus("stranger", takes=True)
    b._on_audio(0, 0, "mic", "Jimmy read my messages")
    assert b._asker.heard == [] and b.store.rows == [], "someone else at the screen: no answer"
    src = (ROOT / "ambient" / "bus.py").read_text(encoding="utf-8")
    assert 'self._apply_audio_policy(sensitive=self.dormant(), why="you\'re away")' not in src


def test_a_game_in_front_keeps_the_overlay_out_of_the_way():
    src = (ROOT / "ambient" / "bus.py").read_text(encoding="utf-8")
    assert '"quiet": power.fullscreen()' in src
    app = (ROOT / "overlay" / "src" / "App.jsx").read_text(encoding="utf-8")
    assert "if (quiet && compact) return null;" in app, "no pill in a game until something happens"
    assert '["REMIND", "DEADLINE"].includes(ev.kind)' in app, "only what you asked for interrupts"
    assert "setTimeout(() => setOpen(true), 250)" in app, "a passing pointer doesn't open the pill"
    assert "if (quiet) bridge?.pointerOverUi(false)" in app, "never keep catching a game's mouse"
    from ambient import power
    assert isinstance(power.fullscreen(), str)


def test_send_now_writes_today_and_a_whole_day_still_goes():
    from jimmy import config as jc
    from jimmy import install
    saved = (config.DATA_DIR, install.SETTINGS, jc.MEMORY_DB)
    with tempfile.TemporaryDirectory() as d:
        config.DATA_DIR, install.SETTINGS, jc.MEMORY_DB = Path(d), Path(d, "settings.json"), Path(d, "none.db")
        try:
            r = telemetry.now("1.0.10")
            today = time.strftime("%Y-%m-%d")
            yday = time.strftime("%Y-%m-%d", time.localtime(time.time() - 86_400))
            names = sorted(p.name for p in telemetry.folder().glob("*.json"))
            assert names == sorted([f"{today}.json", f"{yday}.json"]), names
            assert len(r["install"]) == 16 and install.settings()["share_stats"] is False, "a click, not the switch"
            sent = telemetry.folder() / "sent"
            sent.mkdir()
            for f in telemetry.folder().glob("*.json"):
                f.replace(sent / f.name)                  # as the overlay does after a 200
            os.utime(sent / f"{yday}.json", (time.time(), time.time()))   # sent today: yesterday was over
            install.save_settings({"share_stats": True})
            assert telemetry.tick("1.0.10") is None, "yesterday went whole: not again"
            older = time.time() - 86_400 * 2
            os.utime(sent / f"{yday}.json", (older, older))                 # sent while it was still going
            assert telemetry.tick("1.0.10") is not None, "a day sent part-way still goes whole"
        finally:
            config.DATA_DIR, install.SETTINGS, jc.MEMORY_DB = saved
    main = (ROOT / "overlay" / "main.cjs").read_text(encoding="utf-8")
    assert "/v1/diag" in main and 'remember(data, { stats_at' in main
    # 1.0.11: Chromium's network stack (proxy, Windows certificates), retried; never Node's https
    assert "net.fetch(url" in main and 'require("https").request' not in main
    bus = (ROOT / "ambient" / "bus.py").read_text(encoding="utf-8")
    assert 'out["report_file"] = str(f)' in bus, "a failed upload still leaves the report on disk"
    worker = (ROOT / "server" / "src" / "worker.js").read_text(encoding="utf-8")
    assert 'pathname === "/v1/diag"' in worker and "DELETE FROM diag" in worker and "CF-Connecting-IP" not in worker


def test_diagnostic_report_has_the_requests():
    from ambient import report
    real = report.build
    report.build = lambda bus=None: "# Jimmy diagnostic report\n"
    try:
        txt = report.with_requests(None, 3)
    finally:
        report.build = real
    assert "## Your last requests" in txt


def test_name_heard_as_jim_gym_jamie_only_before_a_request():
    assert parse_wake("Jim, open Spotify") == "open Spotify"
    assert parse_wake("Gym, what's on my screen?") == "what's on my screen"
    assert parse_wake("Jamie remind me at 5") == "remind me at 5"
    assert parse_wake("Jim said he'd come later") is None
    assert parse_wake("gym was closed today") is None
    assert config.GPU_RELEASE_AWAY_S >= 0


if __name__ == "__main__":
    tests = [v for k, v in dict(globals()).items() if k.startswith("test_")]
    for t in tests:
        t()
        print(f"ok  {t.__name__}")
    print(f"\n{len(tests)} checks passed")
