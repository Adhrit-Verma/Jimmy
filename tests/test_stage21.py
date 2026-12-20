"""D71 check: the camera only while you're away from the keys, and a live off switch.
No webcam, no network: a fake camera, a stubbed idle time.

    .venv\\Scripts\\python.exe tests\\test_stage21.py
"""
from __future__ import annotations

import sys
import time
import types
from pathlib import Path

import cv2
import numpy as np

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "tests"))

import ambient.audio  # noqa: E402
import ambient.presence as pres  # noqa: E402
from ambient import config  # noqa: E402
from ambient.bus import ContextBus as Bus  # noqa: E402
from test_stage9 import FACE, _Nobody, person, room  # noqa: E402


def _thread(face: bool, idle: list, opens: list, owner=None):
    """A Presence in idle mode on a fake camera; `idle[0]` is the user's idle time."""
    frame = cv2.cvtColor(person(room()), cv2.COLOR_GRAY2BGR)

    class Cap:
        def set(self, *a):
            return True

        def read(self):
            return True, frame.copy()

        def release(self):
            pass

    class Det:
        def setInputSize(self, *a):
            pass

        def detect(self, img):
            return 1, (np.array([FACE]) if face else None)

    class Cv:
        FaceDetectorYN = types.SimpleNamespace(create=lambda *a: Det())

        def __getattr__(self, name):
            return getattr(cv2, name)

    saved = (pres.cv2, pres.open_camera, pres.wanted_elsewhere, ambient.audio.other_app_using,
             pres.power.constrained, pres.power.user_idle_s,
             config.PRESENCE_CHECK_S, config.PRESENCE_RECHECK_S, config.PRESENCE_IDLE_AFTER_S)
    pres.cv2, pres.wanted_elsewhere, ambient.audio.other_app_using = Cv(), lambda: "", lambda c: False
    pres.open_camera = lambda i, first=None: (opens.append(time.monotonic()), (Cap(), cv2.CAP_MSMF))[1]
    pres.power.constrained, pres.power.user_idle_s = lambda: False, lambda: idle[0]
    config.PRESENCE_CHECK_S, config.PRESENCE_RECHECK_S, config.PRESENCE_IDLE_AFTER_S = 2, 3, 90
    p = pres.Presence(lambda i: None, owner=owner or _Nobody())
    p.mode = "idle"

    def restore():
        p.stop(wait=True)
        (pres.cv2, pres.open_camera, pres.wanted_elsewhere, ambient.audio.other_app_using,
         pres.power.constrained, pres.power.user_idle_s,
         config.PRESENCE_CHECK_S, config.PRESENCE_RECHECK_S, config.PRESENCE_IDLE_AFTER_S) = saved
    return p.start(), restore


def _until(cond, s: float) -> bool:
    end = time.monotonic() + s
    while time.monotonic() < end:
        if cond():
            return True
        time.sleep(0.1)
    return cond()


def test_no_camera_while_you_type_one_look_when_idle():
    idle, opens = [0.0], []
    p, restore = _thread(True, idle, opens)
    try:
        time.sleep(2.5)
        assert not opens and not p.holding, "0 opens while you're using the PC"
        assert p.info["state"] == "present" and p.info["why"] == "you're using the PC", p.info
        assert p.next_check_s() >= 85
        idle[0] = 1000.0
        assert _until(lambda: len(opens) == 1, 3), "1 open once you're idle"
        assert _until(lambda: not p.holding, 2), "seen you: the camera is let go at once"
        time.sleep(1.0)
        assert len(opens) == 1, "nothing until the recheck interval"
        assert p.info["why"] == "you were here at the last look", p.info
        assert _until(lambda: len(opens) == 2, 4), opens
        assert opens[1] - opens[0] >= 3, "the next look only after PRESENCE_RECHECK_S"
    finally:
        restore()
    print("ok  D71: no camera while you type; one short look when idle; the next after the interval")


class _Known(_Nobody):
    known = True


def test_nobody_curtains_your_input_lifts_it():
    idle, opens = [1000.0], []
    p, restore = _thread(False, idle, opens, owner=_Known())
    try:
        assert _until(lambda: p.info["state"] == "away", 5), p.info
        assert not p.holding and len(opens) == 1, "away: the camera is released"
        time.sleep(3.5)
        assert len(opens) == 1, "curtained: no more looks without your input"
        idle[0] = 0.0
        assert _until(lambda: p.info["why"] == "checking it's you", 3), "1.0.10: the curtain says it's looking"
        assert _until(lambda: p.info["state"] == "present", 5), "no face after your input: lifted"
        assert len(opens) == 2 and _until(lambda: not p.holding, 2)
    finally:
        restore()
    print("ok  D71: nobody at a look -> curtain; your input -> one look (shown), never locked out")


def test_no_face_remembered_input_lifts_at_once():
    """1.0.10: without the owner's face a look can't tell anyone from you, and it always ended
    "present": the curtain now lifts on your input (or "Jimmy") without opening the camera."""
    idle, opens = [1000.0], []
    p, restore = _thread(False, idle, opens)
    try:
        assert _until(lambda: p.info["state"] == "away", 5), p.info
        t = time.monotonic()
        idle[0] = 0.0
        assert _until(lambda: p.info["state"] == "present", 3) and p.info["why"] == "you're back", p.info
        assert time.monotonic() - t < 1.5 and len(opens) == 1, "no second look, no wait"
        idle[0] = 1000.0
        p._check_end = time.monotonic()          # as if the curtain fell again
        p._set(state="away")
        p.poke()                                 # "Jimmy" heard while curtained
        assert _until(lambda: p.info["state"] == "present", 3), "the name lifts it too"
    finally:
        restore()
    print("ok  1.0.10: no face remembered -> your input or your voice lifts the curtain at once")


class _Path:
    def exists(self):
        return True


def test_webcam_setting_applies_live():
    from jimmy import install

    class B:
        set_camera_use, set_camera_mode, _change_settings = Bus.set_camera_use, Bus.set_camera_mode, Bus._change_settings
        _sync_curtain_effects = Bus._sync_curtain_effects          # the curtain's audio and media
        _refresh_curtain, curtain_now, dormant, _publish_presence = (Bus._refresh_curtain, Bus.curtain_now,
                                                                     Bus.dormant, Bus._publish_presence)
    stopped, saved = [], {}
    b = B()
    b._presence_obj = types.SimpleNamespace(stop=lambda wait=False: stopped.append(1), mode="idle")
    b._presence, b._presence_lock, b._api, b._curtain, b._manual_curtain = {"state": "present"}, \
        __import__("threading").Lock(), None, False, False
    real = install.SETTINGS, install.save_settings, config.PRESENCE, config.CAMERA_MODE
    install.SETTINGS, install.save_settings = _Path(), lambda c: (saved.update(c), dict(saved))[1]
    try:
        r = b._change_settings({"changes": {"camera_mode": "always"}})
        assert b._presence_obj.mode == "always" and r["restart"] is False, "the mode applies live"
        r = b._change_settings({"changes": {"webcam": False}})
        assert r["restart"] is False and stopped == [1] and b._presence_obj is None, "stopped live, no restart"
        assert b._presence == {"state": "off", "why": "switched off by you"} and config.PRESENCE is False
        v, _ = Bus.vitals(types.SimpleNamespace(_asker=None, _presence=b._presence, _presence_obj=None,
                                                paused_until=0, _audio=None, counters=types.SimpleNamespace(frames=0)),
                          None)
        assert v["camera"] == {"on": False, "why": "switched off by you", "mode": "always"}, v["camera"]
    finally:
        install.SETTINGS, install.save_settings, config.PRESENCE, config.CAMERA_MODE = real
    print("ok  D71: the webcam switch and the mode apply live, restart false")


if __name__ == "__main__":
    tests = [v for k, v in dict(globals()).items() if k.startswith("test_")]
    for t in tests:
        t()
    print(f"\n{len(tests)} checks passed")
