"""D86 check: hearing (sound in, words out), the speech model's updates, What's new, and an overlay
that never freezes or keeps the screen. No microphone, no network, no Electron.

    .venv\\Scripts\\python.exe tests\\test_stage29.py
"""
from __future__ import annotations

import json
import os
import queue
import re
import subprocess
import sys
import tempfile
import threading
import types
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
_TMP = Path(tempfile.mkdtemp())
os.environ["JIMMY_DATA"] = str(_TMP)                  # before Jimmy loads: never the real settings
os.environ["HF_HOME"] = str(_TMP / "hf")              # nor the real models

import numpy as np  # noqa: E402

from ambient import audio, config, models  # noqa: E402


def _tone(hz: float, rate: int, s: float = 1.0) -> np.ndarray:
    return (np.sin(2 * np.pi * hz * np.arange(int(rate * s)) / rate) * 10000).astype(np.int16)


def test_sound_above_speech_is_removed_not_folded():
    def level(hz, rate, block):
        r, x = audio.Resampler(rate, 2), np.repeat(_tone(hz, rate), 2).tobytes()
        y = np.concatenate([r(x[i:i + block * 4]) for i in range(0, len(x), block * 4)])
        assert abs(len(y) - 16000) <= 2, (rate, len(y))
        return y[2000:].std() / 7071
    for rate, block in ((48000, 5760), (44100, 1411)):
        assert level(1000, rate, block) > 0.97 and level(6000, rate, block) > 0.93, "speech goes through"
        assert level(10000, rate, block) < 0.02, "a 10 kHz hiss came back as 6 kHz before"
    x = _tone(440, 48000)
    one, r = audio.Resampler(48000, 1)(x.tobytes()), audio.Resampler(48000, 1)
    many = np.concatenate([r(x[i:i + 1440].tobytes()) for i in range(0, len(x), 1440)])
    assert np.array_equal(one, many), "blocks join without a seam"
    print("ok  D86: 48 and 44.1 kHz to 16 with a real low-pass, seamless across blocks")


def test_the_detector_ships_with_whisper():
    vad = audio.make_vad()
    assert type(vad).__name__ == "SileroVad" and vad.v6, "the v6 file inside faster-whisper, no download"
    rng = np.random.default_rng(1)
    ch = audio.VadChunker("mic")
    assert ch.push(np.zeros(16000 * 2, np.int16), 0) == []
    assert ch.push((rng.normal(0, 600, 16000 * 3)).astype(np.int16), 2000) == [], "a fan isn't speech"
    print("ok  D86: Silero v6 by default; silence and a fan make no segment")


class _Vad:
    frame_ms, speaking = 30, False

    def __init__(self, script):
        self.script = list(script)

    def is_speech(self, frame):
        return self.script.pop(0) if self.script else False


def test_long_talk_is_cut_at_a_breath_and_a_click_is_nothing():
    def run(script):
        ch = audio.VadChunker("mic", vad=_Vad(script))
        return ch.push(np.zeros(ch.frame_len * len(script), np.int16), 0)
    soft = config.SEG_SOFT_MS // 30
    breath = [False] * (config.SEG_BREATH_MS // 30 + 1)
    segs = run([True] * (soft + 60) + breath + [True] * 40 + [False] * 60)
    assert len(segs) == 2 and segs[0].ts_end <= (soft + 60 + len(breath)) * 30, "cut in the breath, not mid-word"
    assert len(run([True] * 100 + breath + [True] * 40 + [False] * 60)) == 1, "a short talk isn't cut at one"
    assert run([True] * 3 + [False] * 60) == [], "90 ms of click, however long the silence after it"
    assert len(run([True] * 8 + [False] * 60)) == 1, "a short yes"
    print("ok  D86: long talk ends at a breath; clicks are dropped, a short yes isn't")


def _whisper(answers, **seg):
    """A model that answers by whether it was given the hint."""
    class M:
        def transcribe(self, a, language=None, **o):
            text = answers[bool(o.get("initial_prompt"))]
            s = types.SimpleNamespace(**{"text": text, "no_speech_prob": 0.1, "avg_logprob": -0.2, "compression_ratio": 1.0, **seg})
            return [s], types.SimpleNamespace(language="en", all_language_probs=[("en", 0.9)])
    t = audio.Transcriber.__new__(audio.Transcriber)
    t.model, t.prompt = M(), audio.app_prompt(["Chrome"])
    return t


def test_what_whisper_makes_up_and_what_you_said():
    loud = _tone(300, 16000)
    assert _whisper({True: "Jimmy, scroll down.", False: "Jimmy scroll down"}).transcribe(loud) == "Jimmy, scroll down."
    assert _whisper({True: "Set a timer. Remind me.", False: ""}).transcribe(loud) == "", "the hint read back from noise"
    assert _whisper({True: "Set a timer. Remind me.", False: "What time is it?"}).transcribe(loud) == "What time is it?"
    t = _whisper({True: "Okay.", False: "Okay."})
    assert t.transcribe(loud) == ""
    t.asked = lambda: True
    assert t.transcribe(loud) == "Okay.", "an answer, when Jimmy asked"
    assert _whisper({True: "Lift it", False: ""}, no_speech_prob=0.9).transcribe(loud) == "Lift it", "clear words win"
    assert _whisper({True: "mm", False: ""}, no_speech_prob=0.9, avg_logprob=-0.8).transcribe(loud) == ""
    assert _whisper({True: "no no no", False: ""}, compression_ratio=3.0).transcribe(loud) == "", "stuck in a loop"
    p = audio.app_prompt(["RvRvpnGui", "RazerAppEngine", "Chrome", "VS Code", "app.exe"], ["x - YouTube - Google Chrome"])
    assert p == f"{audio.SAID} Open Chrome, VS Code, YouTube.", p
    from ambient.ask import parse_wake
    for heard, meant in (("Jimmy opens Spotify.", "open Spotify"), ("Jimmy closed Chrome", "close Chrome"),
                         ("Jimmy paused for ten minutes", "pause for ten minutes"), ("Jimmy, what opens at nine?", "what opens at nine")):
        assert parse_wake(heard) == meant, (heard, parse_wake(heard))
    print("ok  D86: made-up lines go, short answers and clear commands stay, only sayable names are hinted")


def test_a_slow_model_never_stops_the_microphone():
    q = queue.Queue(maxsize=2)
    t = audio._CaptureThread(lambda p: {}, "mic", q, threading.Event(), threading.Event())
    for i in range(5):
        t._send(i)
    assert [q.get(), q.get()] == [3, 4] and t.dropped == 3, "the oldest goes"

    class P:
        devs = [{"index": 0, "name": "Headset", "hostApi": 1, "maxInputChannels": 1}, {"index": 1, "name": "Array", "hostApi": 1, "maxInputChannels": 2}]
        def get_host_api_info_by_type(self, _): return {"index": 1, "defaultInputDevice": 1}
        def get_device_count(self): return 2
        def get_device_info_by_index(self, i): return self.devs[i]
    assert audio.pick_mic(P(), "headset")["name"] == "Headset"
    assert audio.pick_mic(P(), "Unplugged one")["name"] == "Array", "Windows' own, not deaf"
    print("ok  D86: the queue drops its oldest; a missing microphone gives way to Windows' choice")


OLD, NEW = "a" * 40, "b" * 40


def test_models_update_only_after_the_new_one_works():
    assert {m["id"] for m in models.known()} >= {config.WHISPER_MODEL, "small"}, "models.json is in the package"
    bad = {"speech": [{"id": "x/../y", "repo": "a/b", "revision": NEW}, {"id": "ok", "repo": "https://evil", "revision": NEW},
                      {"id": "ok", "repo": "a/b", "revision": "main"}, "junk"]}
    assert models._valid(bad) == [] and models._valid([]) == []
    assert "couldn't reach" in models.check(lambda: 1 / 0) and "empty" in models.check(lambda: json.dumps(bad))
    assert models.known()[0]["id"] == "large-v3-turbo", "a bad list changes nothing"
    assert models.check(lambda: json.dumps({"speech": [{"id": "mm", "repo": "a/b", "revision": NEW, "bytes": 10}]})) == ""

    folder = models._folder("a/b")
    def put(rev):
        d = folder / "snapshots" / rev
        d.mkdir(parents=True, exist_ok=True)
        (d / "model.bin").write_bytes(b"x" * 10)
        return str(d)
    assert models.path_of("mm") is None
    put(OLD); (folder / "refs").mkdir(); (folder / "refs" / "main").write_text(OLD)
    v = models.view("mm")["models"][0]
    assert v["installed"] and v["update"] and v["using"]
    download = lambda repo, revision, allow_patterns: put(revision)
    def broken(path): raise ValueError("bad file")
    for kw, says in ((dict(trial=broken), "didn't load"), (dict(download=lambda *a, **k: 1 / 0), "stopped")):
        try:
            models.fetch("mm", **{"download": download, "trial": lambda p: None, **kw})
            raise AssertionError("should have failed")
        except RuntimeError as exc:
            assert says in str(exc), exc
        assert models.path_of("mm").endswith(OLD), "the old one is still the one"
    seen = []
    models.fetch("mm", lambda d, t: seen.append((d, t)), download=download, trial=lambda p: None)
    assert models.path_of("mm").endswith(NEW) and seen and not models.view("mm")["models"][0]["update"]
    models._NEWER["list"] = None
    print("ok  D86: a model is replaced only when the new one loads; a bad list or download changes nothing")


def test_settings_change_the_model_and_the_microphone_now():
    from ambient.bus import ContextBus
    from jimmy import install
    b = ContextBus.__new__(ContextBus)
    b._api, b.paused_until, b._heard = None, 0, None
    reopened = []
    tr = types.SimpleNamespace(name="large-v3-turbo", device="cuda", prompt="p", asked=lambda: True)
    b._audio = types.SimpleNamespace(transcriber=tr, reopen=lambda: reopened.append(1), paused=threading.Event(), errors=[])
    b._change_settings({"changes": {"mic_device": "Headset"}})
    assert reopened and config.MIC_DEVICE == "Headset" and install.settings()["mic_device"] == "Headset"
    b._change_settings({"changes": {"mic_device": ""}})
    assert config.MIC_DEVICE is None
    saved = audio.Transcriber, models.fetch, models.tidy, config.WHISPER_MODEL
    try:
        models.fetch, models.tidy = (lambda mid, progress: progress(1, 2)), (lambda: 1 / 0)
        audio.Transcriber = lambda name, fallback: types.SimpleNamespace(name=name, device="cuda")
        b._use_model("small")
        now = b._audio.transcriber
        assert now.name == "small" and now.prompt == "p" and now.asked() and b._model_job is None, b._model_job
        assert install.settings()["whisper_model"] == "small"
        models.fetch = lambda mid, progress: (_ for _ in ()).throw(RuntimeError("The download stopped"))
        b._use_model("large-v3-turbo")
        assert b._audio.transcriber is now and "stopped" in b._model_job["error"], "nothing changed"
        assert b._model({"op": "use", "id": "../x"}) == {"error": "unknown"}
    finally:
        audio.Transcriber, models.fetch, models.tidy, config.WHISPER_MODEL = saved
    print("ok  D86: Settings swap the microphone and the model while Jimmy runs")


def test_whats_new_shows_once_after_an_update():
    js = r"""
const u = require(process.argv[1]), fs = require("fs"), path = require("path"), d = process.argv[2];
fs.mkdirSync(path.join(d, "runtime"), { recursive: true });
const ready = (at) => fs.writeFileSync(path.join(d, "runtime", "ready.json"), "\uFEFF" + JSON.stringify({ at }));
const out = [];
ready(new Date().toISOString()); out.push(u.news(d, "2.5.0"));                   // just installed
ready("2026-01-01T00:00:00Z"); out.push(u.news(d, "2.5.0"));                     // an old install, first version with this
u.newsSeen(d, "2.5.0"); out.push(u.news(d, "2.5.0")); out.push(u.news(d, "2.5.1"));
fs.writeFileSync(path.join(d, "whatsnew.json"), "{broken"); out.push(u.news(d, "2.5.1"));
console.log(JSON.stringify(out));
"""
    env = {k: v for k, v in os.environ.items() if k != "ELECTRON_RUN_AS_NODE"}
    r = subprocess.run(["node", "-e", js, str(ROOT / "overlay" / "updater.cjs"), str(_TMP / "n")], capture_output=True, text=True, env=env, timeout=30)
    assert json.loads(r.stdout or "null") == ["first", "show", "", "show", "show"], r.stdout + r.stderr
    news = json.loads((ROOT / "overlay/src/whatsnew.json").read_text(encoding="utf-8"))
    version = json.loads((ROOT / "overlay/package.json").read_text(encoding="utf-8"))["version"]
    assert news[0]["version"] == version, f"{version} has no entry in whatsnew.json"
    order = [tuple(map(int, v["version"].split("."))) for v in news]
    assert order == sorted(set(order), reverse=True), "newest first, none twice"
    fresh = any(i["kind"] == "new" for i in news[0]["items"])        # D90: x.y.0 brings something new, x.y.z only fixes
    assert fresh == (order[0][2] == 0), f"{version}: a release with something new is x.y.0, one that only fixes is x.y.z"
    assert all(i["kind"] in ("new", "better", "fixed") and i["text"] for v in news for i in v["items"])
    print("ok  D86: What's new once per version, not on a fresh install; this version has its entry")


def test_overlay_never_keeps_the_screen():
    main = (ROOT / "overlay/main.cjs").read_text(encoding="utf-8")
    assert "win.setShape(" in main and 'win.on("resize", notch)' in main, "without the notch Chromium apps below stop drawing"
    assert "getCursorScreenPoint" in main, "the main process lets go by itself"
    focus = main[main.index("const focusAsk"):main.index('ipcMain.on("focus-ask"')]
    assert "setIgnoreMouseEvents" not in focus, "typing to Jimmy leaves the rest of the screen clickable"
    for f in (ROOT / "overlay/src").glob("*.js*"):
        if f.name != "pointer.js":
            assert not re.search(r"pointerOverUi\(", f.read_text(encoding="utf-8")), f"{f.name}: only pointer.js decides"
    print("ok  D86: one check says whether the mouse is on Jimmy, and the window is never a full cover")


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_") and callable(fn):
            fn()
    print("\nstage 29: all checks passed")
