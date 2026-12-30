"""D71 check (package B): Jimmy's own windows, the desktop, no eye contact before the lips are
calibrated, jumbled lines, the camera and help by voice, LLM.health, card details, insights.
No webcam, no network.

    .venv\\Scripts\\python.exe tests\\test_stage22.py
"""
from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from ambient import act, agent  # noqa: E402
from ambient import ask as ask_mod  # noqa: E402
from ambient.db import Store  # noqa: E402
from ambient.redact import is_own_window  # noqa: E402

NOW = 1_800_000_000_000


def test_desktop_is_not_shell_but_the_tray_is():
    from ambient.screen import ActiveWindow, is_shell
    assert not is_shell(ActiveWindow(1, "explorer.exe", "Program Manager", "Progman"))
    assert not is_shell(ActiveWindow(1, "explorer.exe", "", "WorkerW"))
    assert is_shell(ActiveWindow(1, "explorer.exe", "", "Shell_TrayWnd")) and "Shell_TrayWnd" in act.SHELL_CLASSES


def test_every_jimmy_exe_window_is_jimmys_own():
    assert is_own_window("C:\\Users\\x\\AppData\\Local\\Programs\\Jimmy\\Jimmy.exe", "x")
    assert is_own_window("Jimmy.exe", None) and is_own_window("electron.exe", "Jimmy · Timeline")
    assert not is_own_window("electron.exe", "Slack") and not is_own_window("Code.exe", "Jimmy - VS Code")


class _Jim:
    class llm:
        configured = False


def _asker(**acts):
    ask_mod.now_ms = lambda: NOW
    return ask_mod.Asker(Store(":memory:"), lambda ev: None, speak=None, jimmy=_Jim(),
                         actions={"state": lambda: {}, **acts})


def test_no_eye_contact_before_the_lips_are_calibrated():
    a = _asker(eye_contact=lambda t0, t1: True, spoke=lambda t0, t1: None)
    why, skip = a._unnamed(NOW - 2000, NOW, "what's on my screen")
    assert why is None and "Jimmy" in skip, (why, skip)
    a = _asker(eye_contact=lambda t0, t1: True, spoke=lambda t0, t1: True)
    assert a._unnamed(NOW - 2000, NOW, "what's on my screen")[0] == "eye contact"
    jumbled = "what is the plan for the what is the plan for the weekend"
    assert a._unnamed(NOW - 2000, NOW, jumbled)[0] is None, "a repeated phrase: the room"
    assert a._unnamed(NOW - 2000, NOW, "can you " + "tell me something new " * 6)[0] is None, "> 25 words"
    a.followup_until = NOW + 30_000
    assert a._unnamed(NOW - 2000, NOW, "and what about yesterday")[0] == "follow-up"
    assert a._unnamed(NOW - 2000, NOW, jumbled)[0] is None, "jumbled: not a follow-up either"
    assert a._unnamed(NOW - 2000, NOW, "उनका घर तो बहुत दूर है")[0] is None, "D92: a Hindi statement: the room"
    assert a._unnamed(NOW - 2000, NOW, "और कल क्या देखा था")[0] == "follow-up"


def test_camera_and_help_by_voice():
    c = ask_mod.command
    for q in ("stop using the camera", "stop using camera", "turn your camera off", "turn off the webcam",
              "start using the camera", "turn the camera on"):
        assert c(q) and c(q)[0] == "camera_use", q
        assert ask_mod.route(q)[0] == "command", q
    assert c("curtain")[0] == "curtain" and c("let go of the camera") is None
    did = []
    a = _asker(camera_use=lambda on: did.append(on) or ("Camera on." if on else "Camera off."))
    assert a._do("camera_use", "stop using the camera") == "Camera off."
    assert a._do("camera_use", "turn the camera on") == "Camera on." and did == [False, True]
    assert c("what can you do")[0] == "help" and c("help")[0] == "help"
    names = {t["function"]["name"] for t in agent.select_tools("stop using the camera")}
    assert "camera_use" in names and "help" in str(agent.TOOLS)


def test_llm_health():
    import httpx

    from jimmy.llm import LLM
    LLM.health.update(model=None, error=None, fallbacks=0)
    ok = httpx.MockTransport(lambda r: httpx.Response(200, json={"choices": [{"message": {"content": "hi"}}]}))
    LLM(key="k", model="m/a", base_url="https://x.test/v1", transport=ok).chat([{"role": "user", "content": "q"}])
    assert LLM.health["model"] == "m/a" and LLM.health["at"] > 0
    bad = httpx.MockTransport(lambda r: httpx.Response(400, json={"error": "nope"}))
    llm = LLM(key="k", model="m/b", base_url="https://x.test/v1", transport=bad)
    try:
        llm.chat([{"role": "user", "content": "q"}])
    except Exception:
        pass
    llm._failed("m/b", ask_mod.LLMError("HTTP 400", 400))
    assert "m/b" in LLM.health["error"] and LLM.health["model"] == "m/a"


def test_cards_carry_a_detail_and_the_day_a_takeaway():
    from ambient import insights
    from jimmy.cards import recall_detail
    d = recall_detail("deck", {"where": "PowerPoint — Q3", "text": "final notes on the Q3 deck for Friday"})
    assert d.startswith("PowerPoint — Q3: ") and "Q3 deck for Friday" in d
    s = {"active_ms": 3 * 3600_000, "apps": [{"app": "VS Code", "ms": 2 * 3600_000}],
         "longest": {"app": "VS Code", "start": NOW, "ms": 50 * 60_000}}
    t = insights.takeaway(s, {"yesterday_ms": 0, "week_avg_ms": 2 * 3600_000})
    assert t.startswith("3 hours on screen, 1 hour more than usual; mostly VS Code (67%); longest stretch 50 minutes"), t
    assert insights.takeaway({"active_ms": 0}, {}) == "Nothing captured on this day."


if __name__ == "__main__":
    tests = [v for k, v in dict(globals()).items() if k.startswith("test_")]
    for t in tests:
        t()
        print(f"ok  {t.__name__}")
    print(f"\n{len(tests)} checks passed")
