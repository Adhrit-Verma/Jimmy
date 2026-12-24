"""D87: a profile for each microphone, and the guided setup that makes one.

A laptop array and a headset hear the same person very differently, so what Jimmy needs to know is
kept per microphone, under its Windows name, and used whenever that one is in use: how loud the room
is, how soft your voice gets, how much to lift the sound, and how surely "Jimmy" is heard. Numbers
only (`mics.json`): the sound is in memory while you read aloud, then gone, and nothing here could
tell your voice from someone else's.
"""
from __future__ import annotations

import json
import queue
import re
import threading
import time
from difflib import SequenceMatcher

import numpy as np

from . import config

FILE = config.DATA_DIR / "mics.json"
DEFAULT = {"gain": 1.0, "floor": config.MIN_SEGMENT_RMS, "name_min": config.NAME_MIN}
READ = ["Jimmy, remind me to call the bank tomorrow at ten.", "I moved the meeting to Friday because the report isn't ready."]
STEPS = [("quiet", "Stay quiet for a moment", 1), ("name", "Jimmy", 4), ("read", READ[0], 1), ("read", READ[1], 1), ("soft", "Jimmy", 2)]
RATE = 16000


def _all() -> dict:
    try:
        d = json.loads(FILE.read_text(encoding="utf-8"))
        return d if isinstance(d, dict) else {}
    except (OSError, ValueError):
        return {}


def _write(name: str, change: dict) -> None:
    d = _all()
    d[name] = {**d.get(name, {}), **change}
    FILE.parent.mkdir(parents=True, exist_ok=True)
    tmp = FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(d, indent=1), encoding="utf-8")
    tmp.replace(FILE)


def profile(name: str) -> dict:
    """What to use with this microphone. `at` is set once it has been through the setup."""
    p = {**DEFAULT, **{k: v for k, v in _all().get(name, {}).items() if v is not None}}
    try:                                                   # a file: never let it make Jimmy deaf
        p["gain"] = min(12.0, max(1.0, float(p["gain"])))
        p["floor"] = min(1500.0, max(15.0, float(p["floor"])))
        p["name_min"] = min(0.2, max(0.005, float(p["name_min"])))
    except (TypeError, ValueError):
        p.update(DEFAULT)
    return p


def suggest(name: str) -> bool:
    """Offer the setup for this microphone? Once each."""
    seen = _all().get(name, {})
    if seen.get("at") or seen.get("offered"):
        return False
    _write(name, {"offered": int(time.time())})
    return True


# --- Windows' own level for the microphone ---------------------------------------------------
def mic_volume(level: float | None = None) -> float | None:
    """The default microphone's level in Windows, 0..1; sets it when given one. Windows keeps it per
    device. None: it can't be read."""
    try:
        import comtypes
        import comtypes.client
        from ctypes import POINTER, byref, c_float, c_int, c_uint, c_void_p
        from comtypes import COMMETHOD, GUID, HRESULT, IUnknown

        def slot(name):
            return COMMETHOD([], HRESULT, name)

        class Volume(IUnknown):
            _iid_ = GUID("{5CDF2C82-841E-4546-9722-0CF74078229A}")
            _methods_ = [slot("a"), slot("b"), slot("c"), slot("d"),
                         COMMETHOD([], HRESULT, "Set", (["in"], c_float), (["in"], c_void_p)), slot("e"),
                         COMMETHOD([], HRESULT, "Get", (["out"], POINTER(c_float)))]

        class Device(IUnknown):
            _iid_ = GUID("{D666063F-1587-4E43-81F1-B948E807363F}")
            _methods_ = [COMMETHOD([], HRESULT, "Activate", (["in"], POINTER(GUID)), (["in"], c_uint), (["in"], c_void_p),
                                   (["out"], POINTER(POINTER(Volume))))]

        class Enumerator(IUnknown):
            _iid_ = GUID("{A95664D2-9614-4F35-A746-DE8DB63617E6}")
            _methods_ = [slot("a"), COMMETHOD([], HRESULT, "Default", (["in"], c_int), (["in"], c_int),
                                              (["out"], POINTER(POINTER(Device))))]
        comtypes.CoInitialize()
        e = comtypes.client.CreateObject(GUID("{BCDE0395-E52F-467C-8E3D-C4579291692E}"), interface=Enumerator)
        v = e.Default(1, 0).Activate(byref(Volume._iid_), 1, None)
        if level is not None:
            v.Set(min(1.0, max(0.05, level)), None)
        return float(v.Get())
    except Exception as exc:
        print(f"[audio] microphone level: {type(exc).__name__}: {exc}")
        return None


def rms(x: np.ndarray) -> float:
    return float(np.sqrt(np.mean(np.asarray(x, dtype=np.float64) ** 2))) if len(x) else 0.0


def clipped(x: np.ndarray) -> float:
    """The share of the loud part that hit the top: shouting into a microphone set too high."""
    a = np.abs(np.asarray(x, dtype=np.int32))
    top = a >= 32000
    return float(top.sum()) / max(1, int((a > 8000).sum())) if top.sum() > 20 else 0.0


def words_right(said: str, heard: str) -> tuple[int, int]:
    a, b = (re.findall(r"[a-z']+|\d+", s.lower().replace("ten", "10")) for s in (said, heard))
    return sum(m.size for m in SequenceMatcher(None, a, b).get_matching_blocks()), len(a)


class VoiceSetup:
    """Reads the microphone while it runs (`feed`, from the capture thread; nothing else hears it
    meanwhile), leads through STEPS and saves the profile. `tell` gets what the page shows."""
    PATIENCE_S = 9.0

    def __init__(self, name: str, transcriber, tell, volume=mic_volume, chunker=None, default_mic: bool = True):
        from .audio import VadChunker
        self.name, self.tr, self.tell, self.volume = name, transcriber, tell, volume
        self.chunker = chunker or VadChunker("mic")
        self.default_mic = default_mic                     # Windows' level can only be set for its default one
        self.q: queue.Queue = queue.Queue(maxsize=400)
        self.stop = threading.Event()
        self.i, self.got, self.moves, self.hint, self.heard = 0, 0, 0, "", ""
        self.gain = 1.0
        self.noise = 0.0
        self.names: list[tuple[float, float, float]] = []   # (level, plain, hinted)
        self.soft: list[tuple[float, float, float]] = []
        self.words = [0, 0]
        self.at = time.monotonic()
        self.peak = 0.0
        self.state: dict = {}

    def feed(self, pcm: np.ndarray) -> None:
        try:
            self.q.put_nowait(pcm)
        except queue.Full:
            pass

    def say(self, **more) -> None:
        kind, text, need = STEPS[min(self.i, len(STEPS) - 1)]
        self.state = {"type": "voice_setup", "mic": self.name, "step": self.i, "steps": len(STEPS), "kind": kind, "text": text,
                      "need": need, "got": self.got, "hint": self.hint, "heard": self.heard, "level": 0.0, **more}
        self.tell(self.state)

    def run(self) -> dict | None:
        """The whole setup; the saved profile, or None if it was cancelled."""
        print(f"[audio] voice setup: {self.name!r}")
        self.say()
        quiet: list[np.ndarray] = []
        shown = 0.0
        while not self.stop.is_set() and self.i < len(STEPS):
            try:
                pcm = self.q.get(timeout=0.5)
            except queue.Empty:
                if time.monotonic() - self.at > self.PATIENCE_S:
                    self.hint = "No sound is coming from this microphone. Is it muted or unplugged?"
                    self.say()
                    self.at = time.monotonic()
                continue
            now, level = time.monotonic(), rms(pcm)
            self.peak = max(self.peak, level)
            if now - shown > 0.08:
                shown = now
                self.say(level=round(min(1.0, (max(level, 1.0) / 6000) ** 0.4), 3))
            if STEPS[self.i][0] == "quiet":
                if now - self.at > 0.8:                    # the click that started it is over
                    quiet.append(pcm)
                if sum(len(p) for p in quiet) >= 2.5 * RATE:
                    levels = sorted(rms(p) for p in quiet)
                    self.noise = levels[len(levels) // 2]
                    self._next()
                continue
            for seg in self.chunker.push(self._lift(pcm), int(time.time() * 1000)):
                self._heard(seg.pcm)
                if self.i >= len(STEPS):
                    break
            if self.i < len(STEPS) and STEPS[self.i][0] == "read" and self.heard and now - self.at > 3 and not getattr(self.chunker, "_cur", None):
                self._read_over()
            if self.i < len(STEPS) and now - self.at > self.PATIENCE_S and not getattr(self.chunker, "_cur", None):
                self._nothing()
        if self.stop.is_set():
            self.tell({"type": "voice_setup", "done": True, "cancelled": True, "mic": self.name})
            return None
        return self._finish()

    def _lift(self, pcm: np.ndarray) -> np.ndarray:
        return pcm if self.gain == 1.0 else np.clip(pcm * self.gain, -32768, 32767).astype(np.int16)

    def _next(self) -> None:
        self.i, self.got, self.at, self.peak = self.i + 1, 0, time.monotonic(), 0.0
        self.hint = self.heard = ""
        self.chunker.reset()
        if self.i < len(STEPS):
            self.say()

    def _louder(self) -> bool:
        """Turn the microphone up: Windows' level first, then our own lift. False: nothing left to turn."""
        v = self.volume() if self.default_mic else None
        if v is not None and v < 0.95:
            self.volume(min(1.0, v + 0.25))
            return True
        if self.gain < 12:
            self.gain = min(12.0, self.gain * 2)
            return True
        return False

    def _nothing(self) -> None:
        self.at = time.monotonic()
        if self.peak < max(self.noise * 2, 12) and self.moves >= 2:
            self.hint = "I can't hear you on this microphone. Is it the right one, and not muted?"
        else:
            self.moves += 1
            self.hint = "I turned the microphone up. Once more?" if self._louder() else "Come a little closer, and once more?"
        self.peak = 0.0
        self.say()

    def _heard(self, pcm: np.ndarray) -> None:
        kind, text, need = STEPS[self.i]
        self.at = time.monotonic()
        if kind != "soft" and self.moves < 4 and clipped(pcm) > 0.02:
            self.moves += 1
            if self.gain > 1.0:
                self.gain = max(1.0, self.gain / 2)
            else:
                v = self.volume() if self.default_mic else None
                if v is not None and v > 0.3:
                    self.volume(v * 0.8)
            self.hint = "That was too loud for this microphone, so I turned it down. Once more?"
            return self.say()
        if kind in ("name", "soft"):
            if len(pcm) > 3.5 * RATE:
                self.hint = "Only my name, then a pause."
                return self.say()
            # Asked for "Jimmy", so this is what "Jimmy" sounds like here, whatever Whisper would write.
            plain, hinted = self.tr.name_score(pcm)
            if hinted < 0.05 and plain < 0.005 and self.moves < 4:      # a cough, a door
                self.moves += 1
                self.hint = "I didn't catch that one. Once more?"
                return self.say()
            (self.names if kind == "name" else self.soft).append((rms(pcm) / self.gain, plain, hinted))
            self.heard = "Jimmy"
        else:
            self.heard = f"{self.heard} {self.tr.transcribe(pcm, keep_quiet=True)}".strip()        # a pause at a comma cuts it in two
            if words_right(text, self.heard)[0] < words_right(text, self.heard)[1] * 0.85:
                return self.say()                          # the rest may be coming: _read_over decides
            return self._read_over()
        self.got += 1
        self.hint = ""
        self.say()
        if self.got >= need:
            self._next()

    def _read_over(self) -> None:
        """The sentence is whole, or nothing more came: keep it, or ask again."""
        right, of = words_right(STEPS[self.i][1], self.heard)
        if right < of * 0.6 and self.moves < 4:
            self.moves += 1
            self.hint, self.heard, self.at = "Not all of it reached me. Once more?", "", time.monotonic()
            return self.say()
        self.words[0] += right
        self.words[1] += of
        self.got += 1
        self.say()
        self._next()

    def _finish(self) -> dict:
        level = float(np.median([n[0] for n in self.names]))
        soft = min(s[0] for s in self.soft)
        # The lift that brings an ordinary "Jimmy" to a level the voice detector likes; never past what you needed.
        gain = max(self.gain, min(12.0, 900 / max(level, 1.0)))
        plains = sorted(p for _, p, _ in self.names + self.soft)
        p = {"gain": round(gain, 2),
             # Under this, only a line for Jimmy counts: under your soft voice, above the room.
             "floor": round(min(config.MIN_SEGMENT_RMS, max(soft * 0.6, self.noise * 1.2)) * gain, 1),
             "name_min": round(min(config.NAME_MIN, max(0.01, plains[1] * 0.5)), 4),       # the second worst: one may be a cough
             "noise": round(self.noise, 1), "level": round(level, 1), "soft": round(soft, 1),
             "words": self.words, "volume": self.volume() if self.default_mic else None, "at": int(time.time())}
        _write(self.name, p)
        print(f"[audio] voice setup done: room {p['noise']}, voice {p['level']}, soft {p['soft']}, lift {p['gain']}x, words {self.words}")
        self.tell({"type": "voice_setup", "done": True, "mic": self.name, "words": self.words, "gain": p["gain"], "noise": p["noise"],
                   "level_rms": p["level"], "volume": p["volume"]})
        return p
