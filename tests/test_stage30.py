"""D87 check: "Jimmy" by its sound, quiet voices, Jimmy's own window, and a profile per microphone.
No microphone, no model: a scripted Whisper and drawn sound.

    .venv\\Scripts\\python.exe tests\\test_stage30.py
"""
from __future__ import annotations

import os
import sys
import tempfile
import threading
import time
import types
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
os.environ["JIMMY_DATA"] = tempfile.mkdtemp()         # before Jimmy loads: never the real profiles

import numpy as np  # noqa: E402

from ambient import audio, bus, config, voice  # noqa: E402
from ambient.ask import command, parse_wake  # noqa: E402

RATE = 16000


def _sound(level: float, s: float = 1.0) -> np.ndarray:
    return (np.sin(np.arange(int(RATE * s)) / 4) * level * 1.414).astype(np.int16)


def _tr(text: str, score=(0.0, 0.0), rest: str = ""):
    t = audio.Transcriber.__new__(audio.Transcriber)
    t._decode = lambda a, p, prefix=None: rest if prefix else text
    t.name_score = lambda pcm: score
    t.named = lambda x: parse_wake(x) is not None
    return t


def test_the_name_counts_by_sound_not_spelling():
    loud, quiet = _sound(900), _sound(60)
    assert _tr("लोई.", (0.4, 0.9)).transcribe(loud) == "Jimmy.", "what the owner's Jimmy became on 2026-12-24"
    assert _tr("लोई.", (0.4, 0.3)).transcribe(loud) == "लोई.", "both numbers must agree"
    assert _tr("Chimney.", (0.007, 0.9)).transcribe(loud) == "Chimney."
    assert _tr("GMAES, open the door", (0.3, 0.9), " open the door").transcribe(loud) == "Jimmy, open the door"
    assert _tr("Jimmy, stop.", (0, 0)).transcribe(loud) == "Jimmy, stop."
    assert _tr("Lunch is ready.").transcribe(loud) == "Lunch is ready."
    # quiet: only for Jimmy
    t = _tr("Lunch is ready.")
    assert t.transcribe(quiet) == "" and t.last["why"] == "too quiet"
    assert _tr("Jimmy.").transcribe(quiet) == "Jimmy." and _tr("mm", (0.2, 0.9)).transcribe(quiet) == "Jimmy."
    t.asked = lambda: True
    assert t.transcribe(quiet) == "Lunch is ready.", "Jimmy asked, so a soft answer counts"
    assert _tr("Jimmy.").transcribe(_sound(8)) == "", "silence is never decoded"
    print("ok  D87: the name by its sound; a soft voice counts when it's for Jimmy")


def test_no_window_switches_the_microphone_off():
    b = bus.ContextBus.__new__(bus.ContextBus)
    b.paused_until, b._sensitive, b._curtain = 0, False, False
    b._refresh_prompt = b._refresh_curtain = lambda *a, **k: None
    b.dormant = lambda: False
    b._audio = types.SimpleNamespace(paused=threading.Event())
    b.counters = types.SimpleNamespace(audio_paused_ticks=0)
    saved = audio.other_app_using_mic
    audio.other_app_using_mic = lambda: False
    try:
        for own, off in ((True, False), (False, False), (True, False)):      # D98: a private page neither
            b._own_front = own
            b._tick = lambda: "excluded"
            assert b.tick() == "excluded" and b._audio.paused.is_set() == off and b._sensitive is not own, (own, off)
    finally:
        audio.other_app_using_mic = saved
    assert "self._own_front = is_own_window(aw.app, aw.title)" in (ROOT / "ambient/bus.py").read_text(encoding="utf-8")
    print("ok  D87: with Settings or a bank page open the microphone stays on (D98: there, only for the name)")


class _Chunk:
    """Every block that isn't silence is one segment."""
    _cur = None

    def push(self, pcm, ts):
        return [types.SimpleNamespace(pcm=pcm)] if voice.rms(pcm) > 15 else []

    def reset(self):
        pass


def _setup(answer, lines=None, vol=0.5, name="Headset"):
    level = [vol]

    def volume(x=None):
        if x is not None:
            level[0] = min(1.0, x)
        return level[0]
    tr = types.SimpleNamespace(name_score=lambda pcm: (0.3, 0.9), transcribe=lambda pcm, keep_quiet: tr.says.pop(0))
    tr.says = list(lines or voice.READ)
    seen = []
    s = voice.VoiceSetup(name, tr, seen.append, volume=volume, chunker=_Chunk())
    th = threading.Thread(target=s.run)
    th.start()
    t0 = time.time()
    while th.is_alive() and time.time() - t0 < 12:
        kind = voice.STEPS[min(s.i, 4)][0]
        s.feed(answer(kind, level[0], s))
        time.sleep(0.02 if kind == "quiet" else 0.03)
    s.stop.set()
    th.join(3)
    return s, seen, level[0]


def test_setup_learns_a_microphone():
    talk = {"quiet": 5, "name": 100, "read": 100, "soft": 40}
    s, seen, _ = _setup(lambda kind, v, s: _sound(talk[kind], 0.4))
    p = voice.profile("Headset")
    assert seen[-1]["done"] and seen[-1]["words"] == [21, 21], seen[-1]
    assert p["at"] and 8 < p["gain"] < 10, "a quiet microphone is lifted"
    assert 5 * p["gain"] < p["floor"] < 40 * p["gain"], "between the room and the soft voice"
    assert voice.profile("Another one") == voice.DEFAULT, "each microphone has its own"
    assert set(voice._all()["Headset"]) <= {"gain", "floor", "name_min", "noise", "level", "soft", "words", "volume", "at"}, "numbers only"

    # shouting into one set too high: turned down until it fits
    s, seen, vol = _setup(lambda kind, v, s: _sound(5 if kind == "quiet" else min(60000 * v, 30000) if v < 0.5 else 32767, 0.4)
                          if kind != "name" or v < 0.5 else (np.sign(_sound(100, 0.4)) * 32767).astype(np.int16), vol=0.6, name="Hot")
    assert vol < 0.5 and any("too loud" in e.get("hint", "") for e in seen), vol
    # a sentence in two halves is one sentence
    halves = ["Jimmy, remind me", "to call the bank tomorrow at 10.", voice.READ[1]]
    s, seen, _ = _setup(lambda kind, v, s: _sound(talk[kind], 0.4), halves, name="Halves")
    assert seen[-1]["words"] == [21, 21], seen[-1]
    print("ok  D87: the setup measures the room, your voice and the name, lifts or lowers, and saves numbers only")


def test_the_profile_follows_the_microphone():
    a = audio.AudioPipeline(lambda *x: None, mic=False)
    mic = types.SimpleNamespace(source="mic", gain=1.0, device="")
    a._threads, a.transcriber, opened = [mic], types.SimpleNamespace(), []
    a.on_mic = opened.append
    a._mic_opened("Headset")
    assert mic.gain > 8 and a.transcriber.floor != config.MIN_SEGMENT_RMS
    a._mic_opened("Laptop array")
    assert mic.gain == 1.0 and a.transcriber.floor == config.MIN_SEGMENT_RMS and opened == ["Headset", "Laptop array"]
    voice.FILE.write_text('{"Bad": {"gain": 900, "floor": 1e9, "at": 1}, "Worse": {"gain": "x"}}')
    assert voice.profile("Bad")["gain"] == 12 and voice.profile("Bad")["floor"] == 1500 and voice.profile("Worse") == voice.DEFAULT

    b = bus.ContextBus.__new__(bus.ContextBus)
    cards, old = [], config.MIC_OFFER_S
    b._show_card = lambda kind, line, payload: cards.append(kind)
    config.MIC_OFFER_S = 0
    try:
        b._on_mic("New one")
        b._on_mic("New one")
        time.sleep(0.2)
    finally:
        config.MIC_OFFER_S = old
    assert cards == ["MIC"], "offered once"
    b._audio = None
    assert "loading" in b._voice_setup({"op": "start"})["error"]
    print("ok  D87: plugging in a microphone switches to its profile; a new one is offered the setup once")


def test_by_voice_and_on_screen():
    for t in ("set up my voice", "calibrate the microphone", "train my voice", "voice setup"):
        assert command(t) == ("voice_setup", None), t
    for t in ("set up a meeting", "learn my face", "adjust the brightness", "train tickets"):
        assert (command(t) or ("",))[0] != "voice_setup", t
    app = (ROOT / "overlay/src/App.jsx").read_text(encoding="utf-8")
    assert 'case "MIC"' in app and "jimmy-voice" in app
    main = (ROOT / "overlay/main.cjs").read_text(encoding="utf-8")
    assert 'event.type === "voice_setup"' in main
    print("ok  D87: 'set up my voice', the new-microphone card, and a sign on the pill for every voice heard")


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_") and callable(fn):
            fn()
    print("\nstage 30: all checks passed")
