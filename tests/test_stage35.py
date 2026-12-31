"""D98: hearing that works: never deaf on a private page, a pause that ends, short orders, English only.
Offline: no model, no microphone.

    .\\.venv\\Scripts\\python.exe tests\\test_stage35.py
"""
from __future__ import annotations

import queue
import sys
import threading
import types
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), str(ROOT / "tests")]

import test_stage33 as _  # noqa: E402,F401  (a JIMMY_DATA of its own)

from ambient import ask, audio, bus, config, models, screen  # noqa: E402

APPS = ["Chrome", "Claude", "VS Code", "Discord"]


def _bus():
    b = bus.ContextBus.__new__(bus.ContextBus)
    b.paused_until, b._sensitive, b._curtain, b._own_front = 0, False, False, False
    b._refresh_prompt = b._refresh_curtain = lambda *a, **k: None
    b.dormant = lambda: False
    b._audio = types.SimpleNamespace(paused=threading.Event())
    b.counters = types.SimpleNamespace(audio_paused_ticks=0)
    return b


def test_a_pause_that_ran_out_tells_the_overlay():
    b, told, ended = _bus(), [], []
    b.paused_until = bus.now_ms() - 5
    b.resume = lambda by="?": (ended.append(by), setattr(b, "paused_until", 0))
    b.overlay_state = lambda: {"paused": b.paused_until > bus.now_ms()}
    b._api = types.SimpleNamespace(publish=told.append)
    b._tick = lambda: "skipped"
    b.tick(), b.tick()
    assert ended == ["the timer"] and told == [{"type": "state", "paused": False}], (ended, told)


def test_pause_understands_seconds():
    for said, minutes in (("pause for 550 seconds", 550 / 60), ("pause for 30 secs", 0.5), ("pause for 1 minute", 1),
                          ("pause for an hour", 60), ("pause", None)):
        kind, n = ask.command(said)
        assert kind == "pause" and (n is None if minutes is None else abs(n - minutes) < 1e-6), (said, n)


def test_on_a_private_page_only_the_name_and_nothing_kept():
    b, heard = _bus(), []
    b.store = types.SimpleNamespace(add_audio=lambda *a, **k: heard.append("STORED"))
    b._asker = types.SimpleNamespace(hear=lambda ts, src, text, start=0, **k: heard.append((text, k.get("name_only"))) or True)
    b._sensitive, saved = True, audio.other_app_using_mic
    audio.other_app_using_mic = lambda: False
    try:
        b._on_audio(bus.now_ms(), bus.now_ms() + 900, "mic", "my code is four two four two")
    finally:
        audio.other_app_using_mic = saved
    assert heard == [("my code is four two four two", True)], heard


def test_a_private_page_that_is_gone_lets_go():
    b, page = _bus(), {"url": "https://netbanking.example-bank.com/"}
    b.exclusions = types.SimpleNamespace(check=lambda url="", **k: "bank" if "bank" in url else "")
    saved = screen.window_text
    screen.window_text = lambda hwnd: types.SimpleNamespace(url=page["url"])
    app = types.SimpleNamespace(hwnd=7, app="notes.exe", title="Notes")
    try:
        def look():
            b._private_checked = -1e9
            return b._still_private(app)
        assert look(), "the same address"
        page["url"] = "https://docs.python.org/"
        assert not look(), "another page under the same title: 90 minutes of silence on 2026-12-31"
        page["url"] = ""
        assert look() and look() and not look(), "no address three times: the page was closed"
        b._no_address, app.app = 0, "chrome.exe"
        assert all(look() for _ in range(5)), "a browser that didn't answer in time proves nothing"
        b._private_checked = bus.time.monotonic()
        page["url"] = "https://docs.python.org/"
        assert b._still_private(app), "not asked again within seconds"
    finally:
        screen.window_text = saved


def test_two_words_are_an_order():
    for said in ("Close Chrome.", "Open Spotify", "Minimize Discord."):
        assert ask.for_jimmy(said), said
    for said in ("Really?", "Is it?", "Oh nice", "Open up"):
        assert not ask.for_jimmy(said), said


def test_close_the_claude_isnt_jimmys_panel():
    for said in ("close the Claude", "close the spotify", "hide the discord"):
        assert not ask.nav(said), said
    for said in ("close", "close it", "close the answer", "close the map", "hide the card"):
        assert ask.nav(said), said


def _tr(text, scores, asked=True):
    class T(audio.Transcriber):
        def __init__(self):
            self.apps, self.installed = APPS, ["Notepad", "Calculator"]
            self.after_name, self.asked = ask.parse_wake, lambda: asked
            self.understood = lambda t: bool(ask.command(t) or ask.nav(t))

        def fits(self, pcm, lines):
            self.lines = lines
            return [scores.get(x, -60.0) for x in lines]
    t = T()
    return t._as_order(np.zeros(16000, np.int16), text)


def test_a_misheard_order_is_put_right():
    assert _tr("Slow Scrum.", {"Slow Scrum": -20, "Close Chrome": -26}) == "Close Chrome."
    assert _tr("Close Room.", {"Close Room": -10, "Close Chrome": -16}) == "Close Chrome."
    assert _tr("Glows Chrome.", {"Glows Chrome": -12, "Close Chrome": -15}) == "Close Chrome."
    assert _tr("Jimmy, close cloud.", {"Jimmy, close cloud": -9, "Jimmy, close Claude": -12}) == "Jimmy, close Claude."
    assert _tr("Slow Scrum.", {"Slow Scrum": -8, "Close Chrome": -40}) == "Slow Scrum.", "it doesn't fit the sound"
    assert _tr("Slow Scrum.", {"Close Chrome": -1}, asked=False) == "Slow Scrum.", "not to Jimmy: left alone"
    for said in ("Close the Claude.", "Open the file.", "Close the door.", "What is the time?", "Close this tab."):
        assert not audio.lookalikes(said.strip("."), APPS, ["Notepad"]), said
    assert audio.sound("Close Chrome") == "klskrm" and audio.sound("Slow Scrum") == "slskrm"


def test_a_line_is_decoded_at_its_first_breath_and_once():
    class Vad:
        frame_ms, speaking = 30, False

        def __init__(self, script):
            self.script = list(script)

        def is_speech(self, frame):
            return self.script.pop(0) if self.script else False

    def run(script):
        ch = audio.VadChunker("mic", vad=Vad(script))
        peeks = []
        ch.on_peek = peeks.append
        return peeks, ch.push(np.zeros(ch.frame_len * len(script), np.int16), 0)
    end = [False] * 40
    peeks, segs = run([True] * 30 + end)
    assert len(peeks) == len(segs) == 1 and peeks[0].peek and not segs[0].peek
    assert (peeks[0].ts_start, peeks[0].voiced) == (segs[0].ts_start, segs[0].voiced), "nothing came after: the same line"
    peeks2, segs2 = run([True] * 30 + [False] * 12 + [True] * 20 + end)
    assert len(segs2) == 1 and peeks2[0].voiced != segs2[0].voiced, "you went on: the first try is thrown away"
    assert not run([True] * (config.PEEK_MAX_MS // 30 + 20) + end)[0], "long talk isn't tried early"

    decoded, got = [], []
    p = audio.AudioPipeline.__new__(audio.AudioPipeline)
    p._q, p._stop, p.errors, p.skipped, p.wake, p.name_only = queue.Queue(), threading.Event(), [], 0, None, None
    p.transcriber = types.SimpleNamespace(transcribe=lambda pcm: decoded.append(len(pcm)) or "Close Chrome.", last={"why": ""})
    p.joiner = types.SimpleNamespace(due=lambda *a, **k: [], nothing=lambda s: [], feed=lambda a, b, s, t: [(a, b, s, t)])
    p._deliver = got.extend
    for s in (*peeks, *segs, *peeks2, *segs2):
        p._q.put(s)
    p._stop.set()
    p._drain()
    assert len(got) == 2 and len(decoded) == 3 and not p.errors, (got, decoded, p.errors)


def test_english_letters_only_and_the_sound_prepared_once():
    calls = []

    class Model:
        hf_tokenizer = object()

        def encode(self, f):
            calls.append("encode")
            return len(calls)

        def transcribe(self, a, language=None, **o):
            calls.append((language, "suppress_tokens" in o))
            text = "Lift the curtain" if "suppress_tokens" in o else "पर्दा हटाओ"
            return iter([types.SimpleNamespace(text=text, no_speech_prob=0.0, avg_logprob=-0.1)]), None
    t = audio.Transcriber.__new__(audio.Transcriber)
    t.model, t._foreign, t._tokens = audio._listen_once(Model()), [7], lambda: None
    assert t._decode(np.zeros(9), "") == "Lift the curtain" and calls == [("en", False), ("en", True)], calls
    a, b = np.zeros((2, 3)), np.ones((2, 3))
    assert t.model.encode(a) == t.model.encode(a.copy()) and t.model.encode(b) != t.model.encode(a)
    assert "large-v3" in [m["id"] for m in models.known()] and "जि" not in audio.SAID


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_") and callable(fn):
            try:
                fn()
                print("ok  ", name)
            except Exception as exc:
                import traceback
                print("FAIL", name, type(exc).__name__, exc)
                traceback.print_exc()
