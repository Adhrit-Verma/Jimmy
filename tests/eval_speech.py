"""D86: how well Jimmy hears, measured. The real chain (48 kHz stereo blocks → 16 kHz → voice detector →
Whisper → filters) on synthetic speech: Kokoro's open voices, Indian-accented English and Hindi among
them, in a clean, a quiet, a noisy and an echoing room, plus clips with nobody speaking.

    .venv\\Scripts\\python.exe tests\\eval_speech.py              # ~1 min once the voices are made
    .venv\\Scripts\\python.exe tests\\eval_speech.py --show       # every miss

Synthetic voices aren't the user's: use it to compare two versions, not as an accuracy claim.
Needs models/kokoro-v1.0.onnx and voices-v1.0.bin (git-ignored). Nothing is played or recorded.
"""
from __future__ import annotations

import re
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.stdout.reconfigure(encoding="utf-8")
import numpy as np  # noqa: E402

from ambient import audio, config  # noqa: E402

CACHE = ROOT / "data" / "eval_speech"
EN = ["Jimmy, lift the curtain.", "Jimmy, put the curtain down.", "Jimmy, open Spotify.", "Jimmy, what's on my screen?",
      "Jimmy, remind me to call mom at six.", "Jimmy, set a timer for five minutes.", "Jimmy, pause for ten minutes.",
      "Jimmy, resume.", "Remember my face.", "Jimmy, show my insights.", "Jimmy, search the timeline for the pricing page.",
      "Yes.", "No, cancel that.", "Jimmy, close Chrome.", "Jimmy, let go of the camera.", "Scroll down.",
      "We should test the camera angles again tomorrow because the fridge was too close to the table.",
      "I finished the report, but the second chart still needs better colours."]
HI = ["जिमी, पर्दा हटाओ।", "जिमी, पाँच मिनट का टाइमर लगाओ।", "मुझे कल सुबह दस बजे मीटिंग है।", "जिमी, मेरी स्क्रीन पर क्या है?"]
EN_VOICES = ["hm_omega", "am_michael", "hf_alpha", "bm_george"]       # two Indian accents, one US, one UK
ROOMS = ("clean", "quiet", "noisy", "echo")
# What the real session's prompt looked like on 2026-12-24: process names among the apps.
APPS = ["Chrome", "Claude", "RvRvpnGui", "RazerAppEngine", "VS Code", "Spotify", "Settings"]
rng = np.random.default_rng(7)


def voices() -> list[tuple[str, str, np.ndarray]]:
    """(text, voice, float audio at 48 kHz), made once."""
    CACHE.mkdir(parents=True, exist_ok=True)
    out, k = [], None
    todo = [(t, v, "en-us") for i, t in enumerate(EN) for v in (EN_VOICES[i % 2 * 2], EN_VOICES[(i // 2) % 2 * 2 + 1])]
    todo += [(t, v, "hi") for t in HI for v in ("hm_psi", "hf_beta")]
    for i, (text, voice, lang) in enumerate(todo):
        f = CACHE / f"{i:02}-{voice}.npy"
        if not f.exists():
            if k is None:
                from kokoro_onnx import Kokoro
                k = Kokoro(str(ROOT / "models/kokoro-v1.0.onnx"), str(ROOT / "models/voices-v1.0.bin"))
            a, _ = k.create(text, voice=voice, lang=lang)
            np.save(f, a.astype(np.float32))
        a = np.load(f)
        out.append((text, voice, np.interp(np.arange(len(a) * 2) / 2, np.arange(len(a)), a)))
    return out


def fan(n: int) -> np.ndarray:
    """A laptop fan: noise falling with frequency, and a hum."""
    s = np.fft.rfft(rng.standard_normal(n))
    f = np.fft.rfftfreq(n, 1 / 48000)
    x = np.fft.irfft(s / np.sqrt(np.maximum(f, 60)), n)
    x = x / x.std() + 0.5 * np.sin(2 * np.pi * 120 * np.arange(n) / 48000)
    return x / x.std()


def room(speech: np.ndarray, kind: str) -> np.ndarray:
    """int16 mono at 48 kHz, a second of room before and after."""
    x = np.concatenate([np.zeros(48000), speech, np.zeros(62400)])
    level = {"clean": 2500, "quiet": 260, "noisy": 1500, "echo": 900}[kind]
    if kind == "echo":
        n = 14400
        ir = rng.standard_normal(n) * np.exp(-np.arange(n) / 3200) * 0.05
        ir[0] = 1
        m = len(x) + n
        x = np.fft.irfft(np.fft.rfft(x, m) * np.fft.rfft(ir, m), m)[:len(x)]
    loud = np.sqrt(np.mean(speech ** 2))
    noise = {"clean": 8, "quiet": 12, "noisy": level / 2.8, "echo": 40}[kind]      # noisy: 9 dB SNR
    return np.clip(x / loud * level + fan(len(x)) * noise, -32768, 32767).astype(np.int16)


def nobody() -> list[tuple[str, np.ndarray]]:
    n = 48000 * 6
    t = np.arange(n) / 48000
    keys = fan(n) * 30
    for at in rng.integers(0, n - 2000, 40):
        keys[at:at + 1500] += rng.standard_normal(1500) * np.exp(-np.arange(1500) / 250) * 5000
    chords = sum(np.sin(2 * np.pi * f * t + p) for f, p in ((220, 0), (277, 1), (330, 2), (440, 3)))
    music = chords * (0.6 + 0.4 * np.sin(2 * np.pi * 2 * t)) * 900
    hum = sum(np.sin(2 * np.pi * 140 * h * t) / h for h in range(1, 12)) * (1 + np.sin(2 * np.pi * 3 * t)) * 700
    return [(k, np.clip(x, -32768, 32767).astype(np.int16)) for k, x in
            (("fan", fan(n) * 500), ("keyboard", keys), ("music", music), ("humming", hum), ("loud fan", fan(n) * 1800))]


SAME = {"5": "five", "10": "ten", "6": "six", "colors": "colours", "जिमी": "jimmy", "दस": "ten", "पाँच": "five", "पांच": "five",
        "मिनट": "minute", "मिनिट": "minute", "minutes": "minute", "टाइमर": "timer", "स्क्रीन": "screen", "परदा": "पर्दा", "parda": "पर्दा",
        "pardah": "पर्दा", "hatao": "हटाओ", "hattao": "हटाओ", "मीटिंग": "meeting"}


def words(t: str) -> list[str]:
    """The words, with the same word in another script or as a digit counted as right."""
    t = t.lower().replace("’", "'").replace("।", " ").replace("p.m.", "")
    return [SAME.get(w, w) for w in re.findall(r"[\w\u0900-\u097f']+", t)]


def errors(a: list[str], b: list[str]) -> int:
    d = list(range(len(b) + 1))
    for i, x in enumerate(a, 1):
        p, d[0] = d[0], i
        for j, y in enumerate(b, 1):
            p, d[j] = d[j], min(d[j] + 1, d[j - 1] + 1, p + (x != y))
    return d[-1]


def hear(tr, x48: np.ndarray) -> tuple[str, float, int]:
    """The capture thread's own steps; (text, seconds in Whisper, segments)."""
    ch = audio.VadChunker("mic")
    block = int(48000 * ch.frame_ms / 1000) * 4
    conv = audio.Resampler(48000, 2) if hasattr(audio, "Resampler") else (lambda raw: audio.to_mono16k(raw, 48000, 2))
    segs = []
    for i in range(0, len(x48) - block, block):
        raw = np.repeat(x48[i:i + block], 2).tobytes()
        segs += ch.push(conv(raw), i * 1000 // 48000)
    segs += ch.flush()
    t = time.perf_counter()
    text = " ".join(filter(None, (tr.transcribe(s.pcm) for s in segs)))
    return text, time.perf_counter() - t, len(segs)


def main() -> None:
    show = "--show" in sys.argv
    tr = audio.Transcriber()
    tr.prompt = audio.app_prompt(APPS)
    clips = voices()
    tr.transcribe(np.zeros(16000, np.int16) + 500)
    took, bad, total = [], 0, 0
    print(f"{tr.name} {tr.device}/{tr.compute}, voice detector: {type(audio.VadChunker('mic').vad).__name__}")
    for kind in ROOMS:
        e = n = exact = lost = 0
        for text, voice, x in clips:
            got, s, k = hear(tr, room(x, kind))
            took.append(s)
            w = words(text)
            err = errors(w, words(got))
            e, n, exact, lost = e + min(err, len(w)), n + len(w), exact + (err == 0), lost + (not got)
            if show and err:
                print(f"    {kind:6} {voice:10} {text!r} -> {got!r}")
        bad, total = bad + e, total + n
        print(f"  {kind:6} word errors {100 * e / n:5.1f} %   exact {exact}/{len(clips)}   nothing heard {lost}")
    ghosts = [(k, got) for k, x in nobody() for got in [hear(tr, x)[0]] if got]
    print(f"  all    word errors {100 * bad / total:5.1f} %   Whisper median {1000 * np.median(took):.0f} ms, p95 {1000 * np.percentile(took, 95):.0f} ms"
          f"\n  words from nobody: {len(ghosts)}/5 {ghosts if ghosts else ''}")


if __name__ == "__main__":
    main()
