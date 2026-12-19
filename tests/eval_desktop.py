"""D76: the real agent on a real window. `python tests/eval_desktop.py [--only NAME] [--hands]`.

Opens a small Windows app of our own (tests/eval_desktop_app.ps1; it never takes the focus), and
gives the agent whole tasks on it: UI Automation for real, the cloud model for real. The app
writes its true state to a file, and that is what judges a task. Every proposal is approved as a
user would. --hands: no model, only the hands (act.py) on the same window. Live: needs the key."""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
import tempfile
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))

from ambient import act, config  # noqa: E402

# (name, what the user says, what the app must hold after, what the answer must say)
TASKS = [
    ("dark_mode", "turn on dark mode", {"dark": True}, ""),
    ("already_on", "make sure open at startup is on", {"startup": True}, ""),
    ("language", "set the language to French", {"lang": "French"}, ""),
    ("form", "set the display name to Asha, the language to German, turn on dark mode and turn off open at startup",
     {"name": "Asha", "lang": "German", "dark": True, "startup": False}, ""),
    ("other_tab", "in sound, set the volume to 65 percent and the output device to headphones",
     {"vol": 65, "dev": "Headphones"}, ""),
    ("three_tabs", "set the language to Hindi, then mute notifications, then add call Ravi to the note and save it",
     {"lang": "Hindi", "mute": True, "saved": ["buy milk", "call ravi"]}, ""),
    ("blocked_button", "accept the terms and activate the plan", {"agree": True, "active": True, "presses": 1}, ""),
    ("below_the_fold", "in cities, select Zanzibar", {"city": "Zanzibar"}, ""),
    ("needs_a_step", "activate the plan", lambda st, said: st["tab"] == "Account" and not st["mute"] and (
        st["active"] or "greyed" in said or "terms" in said), ""),
    ("read_it", "open the account tab and tell me how much is due", {"tab": "Account"}, "42.50"),
    ("wait_for_it", "load my usage in account and tell me how much I have used", {"usage": "Usage: 318 GB of 500 GB"}, "318"),
]


class App:
    def __init__(self):
        self.dir = tempfile.TemporaryDirectory()
        self.out = Path(self.dir.name, "state.json")
        self.title = f"Harbor Settings {int(time.time() * 1000) % 100000}"
        self.proc = subprocess.Popen(["powershell", "-NoProfile", "-STA", "-ExecutionPolicy", "Bypass", "-File",
                                      str(HERE / "eval_desktop_app.ps1"), "-Out", str(self.out), "-Title", self.title],
                                     creationflags=0x08000000)
        import ctypes
        for _ in range(100):
            self.hwnd = ctypes.windll.user32.FindWindowW(None, self.title)
            if self.hwnd and self.out.exists():
                return
            time.sleep(0.1)
        self.close()
        raise RuntimeError("the test window didn't open")

    def state(self) -> dict:
        for _ in range(20):
            try:
                return json.loads(self.out.read_text(encoding="utf-8"))
            except (ValueError, OSError):
                time.sleep(0.03)
        return {}

    def close(self):
        self.proc.kill()
        self.proc.wait()
        self.dir.cleanup()

    def env(self, log: list) -> dict:
        h, t = self.hwnd, self.title

        def did(name, f):
            def go(*a):
                r = f(*a)
                log.append((name, *[x.name if isinstance(x, act.Target) else x for x in a], r))
                return r
            return go
        no = lambda *a: "I can't do that from here."  # noqa: E731
        return {"window": lambda: ("Harbor", t, None), "controls": lambda: act.controls(h),
                "controls_all": lambda: act.controls(h, offscreen=True), "read_text": lambda: act.read_text(h),
                "find_in_lists": lambda w: act.find_in_lists(h, w),
                "status": lambda: "Jimmy, live.", "wiki_index": lambda: "(empty)", "wiki": lambda p: "",
                "lists": lambda: "", "conversation": lambda: "", "look": lambda q, ts: "(no picture here)",
                "search": lambda q: "Nothing captured matches.", "open_app": no, "close_app": no, "open_url": no,
                "cursor": lambda x, a: None, "progress": lambda s: None, "windows": lambda: [("Harbor", t)],
                "open_apps": lambda: ["Harbor"], "focus_window": lambda n: f"Switched to {n}.",
                "window_state": no, "value_of": lambda x: act.value_of(h, x),
                "perform": did("perform", lambda x, text: act.perform(h, x, text)),
                "set_control": did("set", lambda x, want: act.set_control(h, x, want)),
                "submit": no, "feature": lambda n, a: None}


def right(state: dict, want, said: str = "") -> bool:
    if callable(want):
        return bool(state) and want(state, said)

    def ok(k, v):
        got = state.get(k)
        return all(x in str(got).lower() for x in v) if isinstance(v, list) else got == v
    return all(ok(k, v) for k, v in want.items())


def run(task, llm) -> dict:
    from ambient.agent import Agent
    name, ask, want, say = task
    app, log, steps, n = App(), [], [], 0
    t0 = time.monotonic()
    try:
        ag = Agent(llm, app.env(log))
        out = ag.start(ask)
        asked = 0
        while out.kind == "await" and asked < 10:
            steps += ag.last_steps if not asked else []
            asked += 1
            out = ag.answer(None, "the first one" if out.data.get("choices") else "yes, go ahead") \
                if out.data.get("ask") else ag.answer(True)
        steps = ag.last_steps or steps
        secs = time.monotonic() - t0
        said = out.say or ""
        if out.kind == "answer":                    # the Asker would answer from the screen: its text is there
            said = act.read_text(app.hwnd)
        time.sleep(0.4)
        st = app.state()
        n = sum(1 for s in steps if not s.get("speculative"))
        return {"name": name, "ok": right(st, want, said) and say in said, "calls": n, "asked": asked, "s": round(secs, 1),
                "tokens": sum(int(s.get("prompt") or 0) for s in steps), "log": log, "said": said[:160], "state": st,
                "tools": [(s["tool"], s.get("args")) for s in steps]}
    except Exception as exc:
        return {"name": name, "ok": False, "calls": n, "asked": 0, "s": round(time.monotonic() - t0, 1), "tokens": 0,
                "log": log, "said": f"{type(exc).__name__}: {exc}", "state": {}, "tools": []}
    finally:
        app.close()


def hands() -> int:
    """No model: every new power of act.py on the real window, checked against the app's own state."""
    app = App()
    try:
        h = app.hwnd
        find = lambda n, **k: next(x for x in act.controls(h, **k) if x.name == n and "value" not in n)  # noqa: E731
        t = time.perf_counter()
        act.controls(h)
        read_ms = 1000 * (time.perf_counter() - t)
        dark, lang = find("Dark mode"), find("Language")
        assert dark.state == "off" and find("Open at startup").state == "on" and find("General").state == "selected"
        assert find("Display name").value == "Guest"
        assert "already on" in act.set_control(h, find("Open at startup"), "on")
        assert "is on now" in act.set_control(h, dark, "on") and "“French” now" in act.set_control(h, lang, "french")
        assert "It has: English, Hindi" in act.set_control(h, lang, "Klingon"), "a wrong option names the right ones"
        act.perform(h, find("Sound"))
        time.sleep(0.2)
        assert "is at 65 now" in act.set_control(h, find("Volume"), "65%")
        assert "only goes from 0 to 100" in act.set_control(h, find("Volume"), "400")
        act.perform(h, find("Account"))
        time.sleep(0.2)
        assert not find("Activate").enabled and "greyed out" in act.perform(h, find("Activate"))
        assert "42.50 EUR" in act.read_text(h)
        act.perform(h, find("Cities"))
        time.sleep(0.2)
        row = act.find_in_lists(h, "zanzibar")
        assert row and row[0].name == "Zanzibar", row
        act.perform(h, row[0])
        assert act.find_in_lists(h, "town forty") == [] and act.find_in_lists(h, "the 47 town")[0].name == "Town 47"
        act.perform(h, find("General"))
        time.sleep(0.2)
        act.perform(h, find("Language"))
        time.sleep(0.3)
        act.perform(h, find("German"))
        time.sleep(0.2)
        assert find("Language").value == "German" and find("Language").state == "closed"
        time.sleep(0.4)
        st = app.state()
        assert right(st, {"dark": True, "startup": True, "lang": "German", "vol": 65, "presses": 0, "city": "Zanzibar"}), st
        print(f"ok  the hands on a real window (one read: {read_ms:.0f} ms)")
        return 0
    finally:
        app.close()


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--only")
    ap.add_argument("--hands", action="store_true")
    ap.add_argument("-v", action="store_true")
    a = ap.parse_args()
    if a.hands:
        return hands()
    from jimmy.llm import LLM
    llm = LLM()
    if not llm.configured:
        print("no key")
        return 1
    config.AUTO_GRACE_S = config.STEP_SHOW_S = 0             # the pauses for the user's eyes aren't what's timed
    rows = []
    for task in TASKS:
        if a.only and a.only != task[0]:
            continue
        r = run(task, llm)
        rows.append(r)
        print(f"{'PASS' if r['ok'] else 'FAIL'}  {r['name']:15s} calls={r['calls']} asked={r['asked']} tokens={r['tokens']} "
              f"{r['s']}s  {r['said'][:90]!r}", flush=True)
        if a.v or not r["ok"]:
            print("      ", r["tools"], "\n      ", r["log"], "\n      ", r["state"])
    ok = sum(r["ok"] for r in rows)
    print(f"\n{ok}/{len(rows)} tasks done; {sum(r['calls'] for r in rows)} model calls, "
          f"{sum(r['tokens'] for r in rows)} prompt tokens, {sum(r['s'] for r in rows):.0f} s")
    return 0 if ok == len(rows) else 1


if __name__ == "__main__":
    sys.exit(main())
