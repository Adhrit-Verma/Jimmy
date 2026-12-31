"""Mic and system audio -> VAD-gated segments -> local transcription.

Loopback capture is off by default (config.CAPTURE_LOOPBACK). Recording the far
end of a call is a consent problem, not a feature flag, and mic-only is far
cheaper to design in now than to retrofit -- see the legal note in AMBIENT_LAYER.md.
"""
from __future__ import annotations

import os
import queue
import re
import threading
import time
from difflib import SequenceMatcher
from pathlib import Path
from typing import Callable, NamedTuple

import numpy as np

from . import config

RATE = config.SAMPLE_RATE


class Segment(NamedTuple):
    ts_start: int
    ts_end: int
    source: str
    pcm: np.ndarray  # int16 mono @ 16 kHz
    voiced: int = 0       # frames with a voice in them
    peek: bool = False    # D98: maybe the whole line, maybe only a breath in it


# What Whisper emits when handed a room tone it has no words for. Only ever
# applied to a whole short transcript, never to a substring of a real utterance.
HALLUCINATIONS = {
    "you", "thank you", "thanks", "thank you.", "thanks.", "bye", "bye.",
    "thank you very much", "thank you for watching", "thanks for watching",
    "please subscribe", "you're welcome", "okay", "ok", "oh", "hmm", "mm",
    "yeah", "so", "the", "i", "uh", "um", ".", "..", "...", "!", "?",
    # D86: the ends of videos, from humming (measured) and from the room on 2026-12-21, when Jimmy answered it
    "see you next time", "we'll see you next time", "i'll see you next time", "see you in the next video",
    "i'll see you in the next video", "thank you so much for watching", "don't forget to subscribe",
}


_MIC_STORE = r"Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone"


def _own_mic_keys() -> set[str]:
    """Our own interpreter holds the mic and camera too; it must not count as 'a call'.
    By the image Windows actually ran, too: an installed Jimmy starts a venv's pythonw.exe,
    which runs the base interpreter, a path neither sys value names."""
    import sys
    paths = {sys.executable, getattr(sys, "_base_executable", sys.executable), _image_path(os.getpid())}
    for p in list(paths):
        if p and Path(p).name.lower() in ("python.exe", "pythonw.exe"):
            paths |= {str(Path(p).with_name("python.exe")), str(Path(p).with_name("pythonw.exe"))}
    return {p.replace("\\", "#").lower() for p in paths if p}


def _k32():
    import ctypes
    from ctypes import wintypes
    k = ctypes.WinDLL("kernel32", use_last_error=True)
    k.OpenProcess.restype = wintypes.HANDLE
    k.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
    k.QueryFullProcessImageNameW.argtypes = [wintypes.HANDLE, wintypes.DWORD, wintypes.LPWSTR,
                                             ctypes.POINTER(wintypes.DWORD)]
    k.CloseHandle.argtypes = [wintypes.HANDLE]
    return k


def _image_path(pid: int) -> str:
    """The full path of a process's exe; "" if Windows won't say (system and protected
    processes; never an app that holds a camera)."""
    import ctypes
    from ctypes import wintypes
    k32 = _k32()
    h = k32.OpenProcess(0x1000, False, pid)            # PROCESS_QUERY_LIMITED_INFORMATION
    if not h:
        return ""
    try:
        buf, n = ctypes.create_unicode_buffer(1024), wintypes.DWORD(1024)
        return buf.value if k32.QueryFullProcessImageNameW(h, 0, buf, ctypes.byref(n)) else ""
    finally:
        k32.CloseHandle(h)


def _running_images() -> set[str]:
    """Every running process's exe path, lowercased."""
    import ctypes
    from ctypes import wintypes
    pids, got = (wintypes.DWORD * 4096)(), wintypes.DWORD()
    if not ctypes.WinDLL("psapi").EnumProcesses(pids, ctypes.sizeof(pids), ctypes.byref(got)):
        return set()
    return {p.lower() for p in (_image_path(pid) for pid in pids[: got.value // 4] if pid) if p}


def _alive(key: str, images: set[str]) -> bool:
    """Is the app behind a registry key running? A desktop app's key is its exe path
    ("C:#…#chrome.exe"); a Store app's is its package family ("Name_publisherid"), whose
    exes live in "…\\WindowsApps\\Name_<version>_<arch>__publisherid\\".
    Why it matters: an app that crashed or was killed while holding the camera stays
    "in use" in the registry for good, and Jimmy kept giving up the camera for nobody."""
    k = key.lower()
    if "#" in k:
        return k.replace("#", "\\") in images
    name, _, pub = k.rpartition("_")
    return any(f"\\windowsapps\\{name}_" in p and f"__{pub}\\" in p for p in images)


# D40: mic holders you said aren't a call ("Jimmy, I'm not on a call"), as
# (app key, when it took the mic): taking the mic again counts as a new call.
_NOT_A_CALL: set[tuple[str, int]] = set()
# D42: apps the user said are never a call ("Discord isn't a call"), by name; kept in
# Jimmy's settings and loaded at start, so it survives a restart.
NOT_CALL_APPS: set[str] = set()


def other_app_using_mic() -> bool:
    return bool(mic_holders())


def mic_holders() -> list[str]:
    """Apps other than Jimmy holding the mic now, minus those you said aren't a
    call. Names as Windows keys them ("C:#…#Discord.exe" or a package name)."""
    return [k for k, start in _holders("microphone")
            if (k, start) not in _NOT_A_CALL and app_label(k).lower() not in NOT_CALL_APPS]


def not_a_call() -> list[str]:
    """"I'm not on a call": the apps holding the mic now stop counting as a call,
    until they let go of it and take it again."""
    now = _holders("microphone")
    _NOT_A_CALL.update(now)
    return [k for k, _ in now]


def app_label(key: str) -> str:
    """"C:#Users#…#Discord.exe" -> "Discord"."""
    return key.replace("#", "\\").rsplit("\\", 1)[-1].removesuffix(".exe").split("_")[0] or key


def other_app_using(capability: str) -> bool:
    """True if any app other than us has the device ("microphone", "webcam") open right now.

    Windows records this per app (LastUsedTimeStop == 0 while in use) and it is
    what drives the taskbar mic icon. It catches browser calls such as Google
    Meet, which a list of meeting-app exe names would miss.

    ponytail: "someone else has the mic" is treated as "a call is on". Dictation,
    a voice recorder or Discord idling in a voice channel also qualify (D40: it
    did, a whole evening); "I'm not on a call" sets those aside (mic_holders).
    """
    if capability == "microphone":
        return other_app_using_mic()
    return bool(_holders(capability))


def _holders(capability: str, alive_only: bool = True) -> list[tuple[str, int]]:
    """(app key, LastUsedTimeStart) for every app but us with the device open."""
    import winreg
    own, out = _own_mic_keys(), []

    def scan(path: str) -> None:
        try:
            key = winreg.OpenKey(winreg.HKEY_CURRENT_USER, path)
        except OSError:
            return
        with key:
            i = 0
            while True:
                try:
                    sub = winreg.EnumKey(key, i)
                except OSError:
                    return
                i += 1
                if sub == "NonPackaged":
                    scan(path + "\\" + sub)
                    continue
                if sub.lower() in own:
                    continue
                try:
                    with winreg.OpenKey(winreg.HKEY_CURRENT_USER, path + "\\" + sub) as k:
                        if winreg.QueryValueEx(k, "LastUsedTimeStop")[0] == 0:
                            out.append((sub, int(winreg.QueryValueEx(k, "LastUsedTimeStart")[0])))
                except OSError:
                    continue

    scan(_MIC_STORE.rsplit("\\", 1)[0] + "\\" + capability)   # D34: "webcam" too
    if out and alive_only:          # rare: only then is listing processes worth it
        images = _running_images()
        out = [(k, s) for k, s in out if _alive(k, images)] if images else out
    return out


# D86: real answers when Jimmy has just asked something. "Okay." and "Yeah." were dropped even then.
ACKS = {"okay", "ok", "yeah"}


def is_hallucination(text: str, asked: bool = False) -> bool:
    stripped = text.strip().lower()
    if not stripped:
        return True
    if asked and stripped.rstrip(".!?,") in ACKS:
        return False
    return stripped.rstrip(".!?,") in {h.rstrip(".!?,") for h in HALLUCINATIONS}


# D86: what people say to Jimmy, as Whisper's hint. "Curtain" was heard as "button" and "Garton".
SAID = "Jimmy, lift the curtain. Scroll down. Set a timer. Remind me."


# --- D98: a short order that names nothing here, checked against what could have been said -------------
_SOUNDS = [(re.compile(a), b) for a, b in (
    (r"[^a-z]+", " "), (r"ph", "f"), (r"ch(?=[rl])", "k"), (r"[ct]h", "t"), (r"ck|qu?|c(?![eiy])", "k"), (r"x", "ks"), (r"[cz]", "s"),
    (r"d", "t"), (r"b", "p"), (r"v", "f"), (r"g", "k"), (r"n", "m"), (r"[aeiouyhw ]", ""), (r"(.)\1+", r"\1"))]
FIXED = ("Resume", "Pause", "Lift the curtain", "Put the curtain down", "Scroll down", "Scroll up", "Show my timeline", "Show my insights",
         "Show my memory", "Set my home", "Unmute")
_QUESTION = frozenset("what whats who when where why how which is are was do does did can could will i im".split())
_VERBS = frozenset("open close quit show find search play pause start stop launch switch go minimize maximize restore focus kill mute hide".split())
_ON_OPEN = ("Close", "Quit", "Minimize", "Maximize", "Switch to")
_THINGS = re.compile(r"\b(?:tabs?|windows?|files?|folders?|pages?|documents?|chats?|videos?|doors?|apps?|it|this|that|all|everything|them|"
                     r"panel|cards?|map|menu|popup)\b", re.I)


def sound(text: str) -> str:
    """Its consonants, alike ones merged: "Slow Scrum" slskrm, "Close Chrome" klskrm."""
    t = text.lower()
    for rx, to in _SOUNDS:
        t = rx.sub(to, t)
    return t


def lookalikes(body: str, apps: list[str], installed: list[str] = ()) -> list[tuple[str, float]]:
    """Orders that sound like this line, with how much worse than the heard words Whisper may find each
    (nats). Only an open app can be closed, so there the sound has to agree less."""
    k, words = sound(body), re.findall(r"[a-z0-9]+", body.lower())
    if len(k) < 3 or len(words) > 6 or _THINGS.search(body) or words[0] in _QUESTION:
        return []
    known = {tuple(re.findall(r"[a-z0-9]+", a.lower())) for a in (*apps, *installed)}
    if words[0] in _VERBS and any(tuple(w for w in words[n:] if w not in ("the", "my")) in known for n in (1, 2)):
        return []                                    # "close the Claude" is fine as it is; "glows Chrome" isn't
    out = []
    for c in (*FIXED, *(f"{v} {a}" for v in _ON_OPEN for a in apps), *(f"Open {a}" for a in dict.fromkeys((*apps, *installed)))):
        r = SequenceMatcher(None, k, sound(c)).ratio()
        if r >= 0.7:
            out.append((r, c, 17.0 if r >= 0.8 and c.startswith(_ON_OPEN) else 8.0))
    return [(c, m) for r, c, m in sorted(out, reverse=True)[:4]]


def _sayable(name: str) -> bool:
    """A name a person would say. "RvRvpnGui" and "RazerAppEngine" are process names: as hints
    they came back as speech on 2026-12-24. YouTube, GitHub and VS Code are fine."""
    import re as _re
    if name in ("YouTube", "GitHub", "WhatsApp", "LinkedIn", "PowerPoint", "OneNote", "OneDrive", "ChatGPT", "DaVinci Resolve"):
        return True
    return bool(_re.fullmatch(r"[\w .&+-]{2,30}", name)) and not _re.search(r"[a-z][A-Z]|_|\.\w{2,4}$", name)


def app_prompt(apps: list[str], titles: list[str] = ()) -> str:
    """D45: Whisper's initial prompt: what's said to Jimmy (D86) and the open apps (and the
    site at the end of a browser title, "… - YouTube - Google Chrome"), so app names are
    spelled right. Names only: never a page title's words."""
    names = list(apps)
    for t in titles:
        parts = [x.strip() for x in t.split(" - ") if x.strip()]
        if len(parts) >= 3 and len(parts[-2]) <= 20:
            names.append(parts[-2])
    seen = list(dict.fromkeys(n for n in names if n and _sayable(n)))
    return f"{SAID} Open {', '.join(seen[:12])}." if seen else SAID


def echoes_prompt(text: str, prompt: str) -> bool:
    """A transcript made only of the prompt's words, three or more (an echo of the
    list, from noise). "Jimmy" or "Jimmy, Chrome" alone are real lines, kept."""
    if not prompt:
        return False
    import re as _re
    words = _re.findall(r"[\w']+", text.lower())
    have = set(_re.findall(r"[\w']+", prompt.lower()))
    return len(words) >= 3 and all(w in have for w in words)


# D45: a line that ends on one of these was cut at a pause ("maximize the window and",
# "Suggest me a video from", "Can you close"): the next segment is the rest of it.
DANGLING = {"and", "or", "then", "from", "to", "the", "a", "an", "on", "in", "of", "close", "open", "click", "search"}


def dangles(text: str) -> bool:
    import re as _re
    words = _re.findall(r"[\w']+", text.lower())
    if len(words) < 2 or text.rstrip().endswith("?"):
        return False
    return words[-1] in DANGLING or words[-2:] in (["can", "you"], ["could", "you"])


class TurnDetector:
    """D52 (V3): does a transcript sound finished, by its meaning? An end-of-turn model
    (LiveKit's open turn detector, a small Qwen, ONNX on one CPU thread) gives the chance
    that the next token ends the user's turn. Asked only about lines `dangles` flags, so
    its cost stays near zero; `Joiner` lets a flagged line go at once when it says done.
    TURN_DETECTOR is a folder with model.onnx (or model_q8.onnx) and tokenizer.json."""

    def __init__(self, folder: Path | str | None = None, session=None, tokenizer=None):
        if session is None or tokenizer is None:
            import onnxruntime as ort
            from tokenizers import Tokenizer
            root = Path(folder or config.TURN_DETECTOR)
            model = next((root / n for n in ("model_q8.onnx", "model.onnx", "onnx/model_q8.onnx")
                          if (root / n).exists()), None)
            if model is None:
                raise FileNotFoundError(f"no turn-detector model in {root}")
            opts = ort.SessionOptions()
            opts.intra_op_num_threads = opts.inter_op_num_threads = 1
            session = ort.InferenceSession(str(model), sess_options=opts, providers=["CPUExecutionProvider"])
            tokenizer = Tokenizer.from_file(str(root / "tokenizer.json"))
        self.session, self.tokenizer = session, tokenizer
        self.end_id = tokenizer.token_to_id("<|im_end|>")

    @classmethod
    def load(cls) -> "TurnDetector | None":
        if not config.TURN_DETECTOR:
            return None
        try:
            return cls()
        except Exception as exc:
            print(f"[audio] turn detector off ({type(exc).__name__}: {exc}); the dangling-word rule decides")
            return None

    def complete(self, text: str) -> float:
        """The chance this line is a whole turn, 0..1."""
        ids = self.tokenizer.encode(f"<|im_start|>user\n{text.strip()}").ids[-128:]
        feed = {self.session.get_inputs()[0].name: np.array([ids], dtype=np.int64)}
        out = np.asarray(self.session.run(None, feed)[0], dtype=np.float32)
        if out.size == 1 or out.ndim == 2:      # the probability itself: one, or one per position
            return float(out.reshape(-1)[-1])   # (LiveKit's ONNX exports `prob`, batch x tokens; D53)
        logits = out.reshape(-1, out.shape[-1])[-1]
        e = np.exp(logits - logits.max())
        return float(e[self.end_id] / e.sum()) if self.end_id is not None else 0.0


class Joiner:
    """D45: hold a transcript that ends on a dangling word, and join it to the next one
    from the same source if that began within JOIN_GAP_MS; otherwise let it go once
    no more speech can belong to it. Times are the segments' own (wall-clock ms)."""

    def __init__(self, gap_ms: int = config.JOIN_GAP_MS, wait_ms: int = config.SEG_MAX_MS + 3000,
                 quiet_ms: int = 6000):
        self.gap_ms, self.wait_ms, self.quiet_ms = gap_ms, wait_ms, quiet_ms
        self.held: dict[str, tuple[int, int, str]] = {}      # source -> (ts_start, ts_end, text)
        self.spoke_at: dict[str, int] = {}                    # source -> when speech last began
        self.detector: TurnDetector | None = None             # D52: set by the pipeline when configured

    def _holds(self, text: str) -> bool:
        """Hold this line for the rest? The rule flags it; the detector, if any, can
        say it's a whole turn after all ("open the one on the left", "close")."""
        if not dangles(text):
            return False
        if self.detector is None:
            return True
        try:
            return self.detector.complete(text) < config.TURN_COMPLETE
        except Exception as exc:
            print(f"[audio] turn detector failed ({type(exc).__name__}); holding as before")
            self.detector = None
            return True

    def started(self, source: str, ts_ms: int) -> None:
        self.spoke_at[source] = ts_ms

    def feed(self, ts_start: int, ts_end: int, source: str, text: str) -> list[tuple[int, int, str, str]]:
        out = []
        h = self.held.pop(source, None)
        if h is not None:
            if ts_start - h[1] <= self.gap_ms:
                ts_start, text = h[0], f"{h[2]} {text}"
            else:
                out.append((h[0], h[1], source, h[2]))
        if self._holds(text):
            self.held[source] = (ts_start, ts_end, text)
        else:
            out.append((ts_start, ts_end, source, text))
        return out

    def nothing(self, source: str) -> list[tuple[int, int, str, str]]:
        """The segment after a held line came back empty (noise): the line goes alone."""
        h = self.held.pop(source, None)
        return [(h[0], h[1], source, h[2])] if h else []

    def due(self, now_ms: int, busy: bool = False) -> list[tuple[int, int, str, str]]:
        """Held lines nobody went on with: no speech began within the gap; or speech
        began but nothing is coming (no segment queued `quiet_ms` after it began: a
        cough too short to keep); or it waited `wait_ms` in all."""
        out = []
        for source, (a, b, text) in list(self.held.items()):
            began = self.spoke_at.get(source, 0)
            went_on = b - 200 < began <= b + self.gap_ms
            if ((now_ms - b > self.gap_ms and not went_on) or (went_on and not busy and now_ms - began > self.quiet_ms)
                    or now_ms - b > self.wait_ms):
                del self.held[source]
                out.append((a, b, source, text))
        return out


def to_mono16k(raw: bytes, in_rate: int, channels: int) -> np.ndarray:
    """Interleaved int16 at the device rate -> mono int16 at 16 kHz."""
    a = np.frombuffer(raw, dtype=np.int16)
    if channels > 1:
        usable = (len(a) // channels) * channels
        a = a[:usable].reshape(-1, channels).mean(axis=1)
    a = a.astype(np.float32)
    if in_rate != RATE:
        if in_rate % RATE == 0:
            # Exact decimation (48k -> 16k is the common case). The group mean is
            # a box-filter anti-alias: crude, but VAD and Whisper both tolerate it.
            f = in_rate // RATE
            usable = (len(a) // f) * f
            a = a[:usable].reshape(-1, f).mean(axis=1)
        else:
            n = int(len(a) * RATE / in_rate)
            a = np.interp(np.linspace(0, len(a), n, endpoint=False),
                          np.arange(len(a)), a)
    return np.clip(a, -32768, 32767).astype(np.int16)


class Resampler:
    """D86: the device's interleaved int16 → 16 kHz mono, with a real low-pass kept across blocks.
    `to_mono16k`'s average of three let sound above 8 kHz fold back into speech, where hiss and
    fans sit on the consonants, and began every block afresh."""

    def __init__(self, in_rate: int, channels: int):
        self.rate, self.channels = in_rate, channels
        n = 2 * int(in_rate / RATE * 24) + 1                       # taps: ~1 kHz of transition
        t = np.arange(n) - n // 2
        h = np.sinc(t * 2 * 7400 / in_rate) * np.blackman(n)
        self.taps = (h / h.sum()).astype(np.float32)
        self.hist = np.zeros(n - 1, np.float32)
        self.pos = 0.0                                             # where the next output sample falls

    def __call__(self, raw: bytes) -> np.ndarray:
        a = np.frombuffer(raw, dtype=np.int16).astype(np.float32)
        if self.channels > 1:
            a = a[:len(a) // self.channels * self.channels].reshape(-1, self.channels).mean(axis=1)
        if self.rate == RATE or not a.size:
            return a.astype(np.int16)
        x = np.concatenate([self.hist, a])
        self.hist = x[-len(self.hist):]
        y = np.convolve(x, self.taps, "valid")                     # one per input sample
        step = self.rate / RATE
        at = np.arange(self.pos, len(y), step)
        self.pos = (at[-1] + step if at.size else self.pos) - len(y)
        out = y[at.astype(int)] if self.rate % RATE == 0 else np.interp(at, np.arange(len(y)), y)
        return np.clip(out, -32768, 32767).astype(np.int16)


class WebRtcVad:
    """D2's detector: WebRTC VAD on 30 ms frames."""
    frame_ms = 30

    def __init__(self, aggressiveness: int = config.VAD_AGGRESSIVENESS, frame_ms: int = config.VAD_FRAME_MS):
        import webrtcvad
        self.vad, self.frame_ms = webrtcvad.Vad(aggressiveness), frame_ms

    def is_speech(self, frame: np.ndarray) -> bool:
        return self.vad.is_speech(frame.tobytes(), RATE)

    def reset(self) -> None:
        pass


class SileroVad:
    """D50, D86: Silero VAD through onnxruntime, on 32 ms frames (512 samples), on one CPU
    thread. The model keeps a recurrent state and the last 64 samples as context between frames,
    like the reference wrapper; `reset` clears both between utterances. By default the v6 file
    faster-whisper ships, so there is nothing to download; a v5 file works too."""
    frame_ms = 32
    _CONTEXT = 64
    speaking = False                   # set by the chunker: going on needs less than starting (Silero's advice)

    def __init__(self, model: Path | str | None = None, threshold: float = config.SILERO_THRESHOLD,
                 session=None):
        self.threshold = threshold
        if session is None:
            import onnxruntime as ort
            path = Path(model) if model else _silero_file()
            opts = ort.SessionOptions()
            opts.intra_op_num_threads = opts.inter_op_num_threads = 1
            session = ort.InferenceSession(str(path), sess_options=opts, providers=["CPUExecutionProvider"])
        self.session = session
        names = [i.name for i in session.get_inputs()] if hasattr(session, "get_inputs") else []
        self.v6 = "h" in names
        self.reset()

    def reset(self) -> None:
        self._state = np.zeros((2, 1, 128), dtype=np.float32)
        self._h = self._c = np.zeros((1, 1, 128), dtype=np.float32)
        self._context = np.zeros((1, self._CONTEXT), dtype=np.float32)

    def prob(self, frame: np.ndarray) -> float:
        x = (frame.astype(np.float32) / 32768.0).reshape(1, -1)
        x = np.concatenate([self._context, x], axis=1)
        if self.v6:
            out, self._h, self._c = self.session.run(None, {"input": x, "h": self._h, "c": self._c})
        else:
            out, self._state = self.session.run(None, {"input": x, "state": self._state,
                                                       "sr": np.array(RATE, dtype=np.int64)})
        self._context = x[:, -self._CONTEXT:]
        return float(np.asarray(out).reshape(-1)[0])

    def is_speech(self, frame: np.ndarray) -> bool:
        return self.prob(frame) >= self.threshold - (0.15 if self.speaking else 0)


def _silero_file() -> Path:
    """The Silero model: SILERO_VAD_MODEL if set, else the one inside faster-whisper."""
    from importlib import resources
    if config.SILERO_VAD_MODEL:
        return Path(config.SILERO_VAD_MODEL)
    found = sorted(Path(str(resources.files("faster_whisper") / "assets")).glob("silero_vad*.onnx"))
    if not found:
        raise FileNotFoundError("faster-whisper ships no Silero model")
    return found[-1]


_VAD_WARNED: set[str] = set()


def make_vad(engine: str | None = None):
    """The configured voice detector; Silero falls back to WebRTC, saying so once."""
    engine = (engine or config.VAD_ENGINE).lower()
    if engine == "silero":
        try:
            return SileroVad()
        except Exception as exc:
            if "silero" not in _VAD_WARNED:
                _VAD_WARNED.add("silero")
                print(f"[audio] Silero VAD unavailable ({type(exc).__name__}: {exc}); using WebRTC VAD")
    return WebRtcVad()


class WakeWord:
    """D50 (V2): an openWakeWord model for "Jimmy", used only while paused (D46): a paused
    segment reaches Whisper only if this heard the name in it. CPU, ~80 ms frames."""
    FRAME = 1280                       # 80 ms at 16 kHz, openWakeWord's chunk

    def __init__(self, model=None, threshold: float = config.WAKEWORD_THRESHOLD):
        self.threshold = threshold
        if model is None:
            from openwakeword.model import Model
            path = Path(config.WAKEWORD_MODEL)
            if not path.exists():
                raise FileNotFoundError(f"no wake-word model at {path}")
            model = Model(wakeword_models=[str(path)], inference_framework="onnx")
        self.model = model

    @classmethod
    def load(cls) -> "WakeWord | None":
        if not config.PAUSE_WAKEWORD:
            return None
        try:
            return cls()
        except Exception as exc:
            print(f"[audio] wake word off ({type(exc).__name__}: {exc}); paused speech goes to Whisper")
            return None

    def heard(self, pcm: np.ndarray) -> bool:
        """Did this segment (int16 mono 16 kHz) contain the name?"""
        try:
            self.model.reset()
        except Exception:
            pass
        for i in range(0, len(pcm) - self.FRAME + 1, self.FRAME):
            scores = self.model.predict(pcm[i:i + self.FRAME])
            if scores and max(scores.values()) >= self.threshold:
                return True
        return False


class VadChunker:
    """Accumulate speech, emit a segment once the talker stops.

    Keeps a short pre-roll so a segment does not open mid-syllable; without it
    the first word of every utterance is clipped and transcription suffers.
    """

    on_start: Callable[[str], None] | None = None   # D41: called when someone starts speaking
    on_peek: Callable[[Segment], None] | None = None   # D98: at the first breath, before it's known to be the end

    def __init__(self, source: str,
                 aggressiveness: int = config.VAD_AGGRESSIVENESS,
                 frame_ms: int = config.VAD_FRAME_MS,
                 silence_ms: int = config.VAD_SILENCE_MS,
                 min_ms: int = config.SEG_MIN_MS,
                 max_ms: int = config.SEG_MAX_MS,
                 preroll_frames: int = 10,        # D86: 0.3 s; at 0.15 s the J of "Jimmy" could go
                 vad=None):
        self.source = source
        # D50: WebRTC (30 ms frames) or Silero (32 ms); the frame size is the detector's.
        self.vad = vad if vad is not None else (make_vad() if config.VAD_ENGINE != "webrtc"
                                                 else WebRtcVad(aggressiveness, frame_ms))
        frame_ms = getattr(self.vad, "frame_ms", frame_ms)
        self.frame_len = int(RATE * frame_ms / 1000)
        self.frame_ms = frame_ms
        self.silence_frames = max(1, silence_ms // frame_ms)
        self.breath_frames = max(1, min(silence_ms, config.SEG_BREATH_MS) // frame_ms)
        self.min_ms, self.max_ms = min_ms, max_ms
        self.preroll_frames = preroll_frames
        self._tail = np.zeros(0, dtype=np.int16)
        self._pre: list[np.ndarray] = []
        self._cur: list[np.ndarray] = []
        self._quiet = self._voiced = 0
        self._start_ms = 0

    def _vad_reset(self) -> None:
        self._voiced, self.vad.speaking = 0, False
        reset = getattr(self.vad, "reset", None)       # Silero's state is per utterance
        if reset:
            reset()

    def _emit(self, end_ms: int) -> Segment | None:
        if not self._cur:
            return None
        pcm, frames = np.concatenate(self._cur), self._voiced
        voiced = frames * self.frame_ms
        self._cur, self._quiet = [], 0
        self._vad_reset()
        # D86: speech, not length: with 0.7 s of silence in every segment, a click was "long enough".
        if len(pcm) * 1000 // RATE < self.min_ms or voiced < min(self.min_ms, config.SEG_MIN_VOICED_MS):
            return None
        return Segment(self._start_ms, end_ms, self.source, pcm, frames)

    def push(self, pcm: np.ndarray, ts_ms: int) -> list[Segment]:
        """`ts_ms` is the wall-clock time of the first sample in `pcm`."""
        out: list[Segment] = []
        buf = np.concatenate([self._tail, pcm]) if self._tail.size else pcm
        offset_ms = ts_ms - (self._tail.size * 1000 // RATE)
        n = len(buf) // self.frame_len
        for i in range(n):
            frame = buf[i * self.frame_len:(i + 1) * self.frame_len]
            f_ms = offset_ms + i * self.frame_ms
            try:
                voiced = self.vad.is_speech(frame)
            except Exception:
                voiced = False
            if voiced:
                if not self._cur:
                    self._cur = list(self._pre)
                    self._start_ms = f_ms - len(self._pre) * self.frame_ms
                    if self.on_start:
                        self.on_start(self.source)     # D41: "listening…" now, not after Whisper
                self._cur.append(frame)
                self._quiet = 0
                self._voiced += 1
                self.vad.speaking = True
            elif self._cur:
                self._cur.append(frame)
                self._quiet += 1
                if (self.on_peek and self._quiet == self.breath_frames and len(self._cur) * self.frame_ms <= config.PEEK_MAX_MS
                        and self._voiced * self.frame_ms >= min(self.min_ms, config.SEG_MIN_VOICED_MS)):
                    self.on_peek(Segment(self._start_ms, f_ms, self.source, np.concatenate(self._cur), self._voiced, True))
                # D86: a long talk is cut at its next breath, not in the middle of a word at 20 s.
                long = len(self._cur) * self.frame_ms >= config.SEG_SOFT_MS
                if self._quiet >= (self.breath_frames if long else self.silence_frames):
                    seg = self._emit(f_ms + self.frame_ms)
                    if seg:
                        out.append(seg)
            else:
                self._pre.append(frame)
                if len(self._pre) > self.preroll_frames:
                    self._pre.pop(0)
            if self._cur and (len(self._cur) * self.frame_ms) >= self.max_ms:
                seg = self._emit(f_ms + self.frame_ms)
                if seg:
                    out.append(seg)
        self._tail = buf[n * self.frame_len:]
        return out

    def flush(self) -> list[Segment]:
        seg = self._emit(int(time.time() * 1000))
        return [seg] if seg else []

    def reset(self) -> None:
        """Drop everything buffered, including a half-finished utterance."""
        self._tail = np.zeros(0, dtype=np.int16)
        self._pre, self._cur, self._quiet = [], [], 0
        self._vad_reset()


def _listen_once(model):
    """D98: one line is looked at up to four times (words, name, order, again without the hint), and most of
    the time went into preparing the same sound again. The last one prepared is kept."""
    real, last = model.encode, [None, None]

    def encode(features):
        if last[0] is None or last[0].shape != features.shape or not np.array_equal(last[0], features):
            last[:] = features.copy(), real(features)
        return last[1]
    model.encode = encode
    return model


class Transcriber:
    """faster-whisper on the 4050. int8 keeps it well clear of the 6 GB ceiling."""

    def __init__(self, model_name: str = config.WHISPER_MODEL,
                 device: str = config.WHISPER_DEVICE,
                 compute: str = config.WHISPER_COMPUTE, fallback: bool = True):
        from faster_whisper import WhisperModel
        self.name, self.device, self.compute = model_name, device, compute
        from .models import path_of
        attempts = [(model_name, device, compute),
                    (config.WHISPER_FALLBACK_MODEL, device, compute),
                    (config.WHISPER_FALLBACK_MODEL, "cpu", "int8")][:3 if fallback else 1]
        last = None
        for name, dev, comp in attempts:
            try:
                # D86: from the folder when it's here: no look at the network, so it starts offline too.
                self.model = _listen_once(WhisperModel(path_of(name) or name, device=dev, compute_type=comp))
                self.name, self.device, self.compute = name, dev, comp
                return
            except Exception as exc:
                last = exc
        raise RuntimeError(f"no Whisper model would load: {last}")

    prompt = ""                     # D45: set by the bus each minute (app_prompt)
    asked: Callable[[], bool] = staticmethod(lambda: False)     # D86: is Jimmy waiting for an answer?
    named: Callable[[str], bool] | None = None                  # D87: does this line have the name in it?
    after_name: Callable[[str], str | None] | None = None        # D98: what follows the name in a line, None without it
    understood: Callable[[str], bool] = staticmethod(lambda body: False)
    apps: list[str] = []            # D98: open now
    installed: list[str] = []
    floor, name_min = config.MIN_SEGMENT_RMS, config.NAME_MIN   # D87: from the microphone's profile
    last: dict | None = None        # what became of the last sound: {"level", "why"}; "why" is "" when it was used

    def transcribe(self, pcm: np.ndarray, keep_quiet: bool = False) -> str:
        """Decode, then throw away what the model clearly invented.

        Three filters, cheapest first: an energy floor so near-silence is never
        decoded at all, then the decoder's own no-speech probability and average
        log-probability, then a blocklist for the stock hallucinations that slip
        past both. An empty string is the correct and common answer.
        """
        if pcm.size == 0:
            return ""
        rms = float(np.sqrt(np.mean(pcm.astype(np.float64) ** 2)))
        self.last = {"level": round(rms), "why": "too quiet"}
        quiet = rms < self.floor and not keep_quiet
        if rms < (config.QUIET_SEGMENT_RMS if self.named or keep_quiet else self.floor):
            return ""

        audio = pcm.astype(np.float32) / 32768.0
        prompt = self.prompt if config.WHISPER_PROMPT else ""
        text = self._decode(audio, prompt)
        if echoes_prompt(text, prompt):
            # D86: only the hint's own words: a real "Jimmy, scroll down", or the hint read back
            # from noise. Heard again without it, a real line still sounds much the same.
            from difflib import SequenceMatcher
            bare = self._decode(audio, "")
            if SequenceMatcher(None, text.lower(), bare.lower()).ratio() < 0.5:
                text = bare
        if self.named and len(pcm) <= 6 * RATE and not self.named(text) and not (self.asked() and self.understood(text.strip(" .,!?"))):
            # D87: a short "Jimmy" is often written as something else ("लोई", "Jimman"). Ask Whisper how
            # much it sounds like the name instead of trusting the spelling.
            plain, hinted = self.name_score(pcm)
            if plain >= self.name_min and hinted >= config.NAME_HINTED_MIN:
                rest = self._decode(audio, prompt, prefix=" Jimmy,") if len(text.split()) > 2 else ""
                text = f"Jimmy, {rest.lstrip(' ,.')}" if rest and not self.named(rest) else rest or "Jimmy."
        text = self._as_order(pcm, text)
        if quiet and not self.asked() and not (self.named and self.named(text)):
            return ""                                 # the room's own quiet talk, or a TV next door
        if is_hallucination(text, self.asked()):
            self.last["why"] = "no words in it"
            return ""
        self.last["why"] = ""
        return text

    def _as_order(self, pcm: np.ndarray, text: str) -> str:
        """D98: "Close Chrome" was heard as "Slow Scrum" and "Close Room", with Chrome open. A short line to
        Jimmy that is no order it knows is compared, by sound, with those it does; Whisper then says how well
        each fits what was recorded. Measured: a misheard order scores 3 to 8 below the wrong words, a line
        that really was something else 10 to 30."""
        body = self.after_name(text) if self.after_name else None
        if body is None and not self.asked():
            return text
        order = (body if body is not None else text).strip(" .,!?")
        if not order or self.understood(order):
            return text
        near = lookalikes(order, self.apps, self.installed)
        if not near:
            return text
        full = (lambda c: f"Jimmy, {c[0].lower()}{c[1:]}") if body is not None else (lambda c: c)
        heard, *scores = self.fits(pcm, [full(order), *(full(c) for c, _ in near)])
        best = max((s + m, c) for s, (c, m) in zip(scores, near))
        return f"{full(best[1])}." if best[0] >= heard else text

    def fits(self, pcm: np.ndarray, lines: list[str]) -> list[float]:
        """How well each line fits this sound (log probability)."""
        from faster_whisper.audio import pad_or_trim
        w, tok = self.model, self._tokens()
        heard = w.encode(pad_or_trim(w.feature_extractor(pcm.astype(np.float32) / 32768.0)))
        ids = [tok.encode(f" {t}.") for t in lines]
        frames = min(w.feature_extractor.nb_max_frames, max(2, len(pcm) // 160))
        return [float(np.log(np.maximum(w.model.align(heard, tok.sot_sequence, [i], [frames])[0].text_token_probs, 1e-9)).sum()) for i in ids]

    def _tokens(self):
        from faster_whisper.tokenizer import Tokenizer
        w = self.model
        if getattr(self, "_tok_for", None) is not w:
            self._tok, self._tok_for = Tokenizer(w.hf_tokenizer, w.model.is_multilingual, task="transcribe", language="en"), w
            # Every piece with a letter that isn't English: told "en", Whisper still wrote some Hindi lines in Hindi.
            self._foreign = [i for i in range(w.hf_tokenizer.token_to_id("<|endoftext|>") or 0)
                             if any(ord(c) > 126 and c not in "\u0120\u010a" for c in w.hf_tokenizer.id_to_token(i) or "")]
        return self._tok

    def name_score(self, pcm: np.ndarray) -> tuple[float, float]:
        """How likely "Jimmy" is among the first words of this sound, without and with the name in
        Whisper's hint. Its spelling of one short word is a coin toss; this number isn't."""
        import ctranslate2
        from faster_whisper.audio import pad_or_trim
        w, tok = self.model, self._tokens()
        want = tok.encode(" Jimmy")[0]
        heard = w.encode(pad_or_trim(w.feature_extractor(pcm.astype(np.float32) / 32768.0)))
        out = []
        for hint in ([], [tok.sot_prev, *tok.encode(" Hey Jimmy. Jimmy, open Chrome.")]):
            start = [*hint, *tok.sot_sequence, tok.no_timestamps]
            r = w.model.generate(heard, [start], beam_size=1, max_length=len(start) + 6, return_logits_vocab=True)[0]
            best = 0.0
            for step in r.logits[0][:3]:                      # "Jimmy …" or "hey Jimmy …"
                x = np.array(step.to_device(ctranslate2.Device.cpu), dtype=np.float64).ravel()
                x = np.nan_to_num(x, nan=-1e9, neginf=-1e9, posinf=1e9)
                x = np.exp(x - x.max())
                best = max(best, float(x[want] / x.sum()))
            out.append(best)
        return out[0], out[1]

    def _decode(self, audio: np.ndarray, prompt: str, prefix: str | None = None) -> str:
        opts = dict(beam_size=config.WHISPER_BEAM, temperature=0.0, vad_filter=False,
                    condition_on_previous_text=False)
        if prompt:
            opts["initial_prompt"] = prompt
        if prefix:
            opts["prefix"] = prefix

        def go() -> str:
            segs, _ = self.model.transcribe(audio, language=config.WHISPER_LANGUAGE, **opts)
            return " ".join(s.text.strip() for s in segs if self._sure(s)).strip()
        text = go()
        if any(c.isalpha() and ord(c) > 0x24f for c in text) and hasattr(self.model, "hf_tokenizer"):
            # Told "en" it can still write Hindi in Hindi. Once more with only English letters: 1.2 s
            # against 0.3 s, which is why it isn't how every line is heard.
            self._tokens()
            opts["suppress_tokens"] = [-1, *self._foreign]
            text = go()
        return text

    @staticmethod
    def _sure(s) -> bool:
        """Whisper's own doubts. "No speech" counts only when the words are shaky too, as in
        OpenAI's rule (D86): alone it dropped clear short commands."""
        logprob = getattr(s, "avg_logprob", 0.0)
        if logprob < config.AVG_LOGPROB_MIN or getattr(s, "compression_ratio", 1.0) > 2.4:
            return False                              # unsure, or the same words over and over
        return getattr(s, "no_speech_prob", 0.0) <= config.NO_SPEECH_MAX or logprob > -0.5


def input_devices(p) -> list[dict]:
    """WASAPI capture devices, loopbacks excluded."""
    import pyaudiowpatch as pa
    host = p.get_host_api_info_by_type(pa.paWASAPI)["index"]
    return [d for d in (p.get_device_info_by_index(i) for i in range(p.get_device_count()))
            if d["hostApi"] == host and d["maxInputChannels"] > 0 and not d.get("isLoopbackDevice")]


def pick_mic(p, want: str | None = None) -> dict:
    """The microphone chosen in Settings (MIC_DEVICE, part of its name), else Windows' default.
    D86: a chosen one that's unplugged gives way to the default instead of leaving Jimmy deaf."""
    import pyaudiowpatch as pa
    want = want or config.MIC_DEVICE
    if want:
        for d in input_devices(p):
            if want.lower() in d["name"].lower():
                return d
    return p.get_device_info_by_index(p.get_host_api_info_by_type(pa.paWASAPI)["defaultInputDevice"])


class SilenceWatch:
    """Say so, once, when a source has heard nothing speech-loud for a long time.

    The first real hour recorded 66 minutes of a mic that delivered silence and
    nobody knew. Near-silence is normal (noise suppression gates a quiet room), so
    this can't call the mic broken; it only makes a long quiet stretch visible.
    """

    def __init__(self, after_s: float = config.SILENCE_WARN_S,
                 floor: float = config.MIN_SEGMENT_RMS):
        self.after_s, self.floor = after_s, floor
        self.quiet_since: float | None = None
        self.warned = False

    def feed(self, peak: float, now: float) -> str | None:
        if peak >= self.floor:
            back = self.warned
            self.quiet_since, self.warned = None, False
            return "sound is back" if back else None
        if self.quiet_since is None:
            self.quiet_since = now
        if not self.warned and now - self.quiet_since >= self.after_s:
            self.warned = True
            return (f"nothing speech-loud for {int(self.after_s // 60)} min. If you've been "
                    f"talking, check the input device (MIC_DEVICE in ambient/config.py)")
        return None


def default_mic_id() -> str:
    """Windows' id for the default microphone now, "" if it can't say. PortAudio reads the devices
    once per session, so it never notices a headset being plugged in (D86)."""
    try:
        import comtypes
        import comtypes.client
        from ctypes import POINTER, c_int, c_void_p, c_wchar_p

        class Device(comtypes.IUnknown):
            _iid_ = comtypes.GUID("{D666063F-1587-4E43-81F1-B948E807363F}")
            _methods_ = [comtypes.COMMETHOD([], comtypes.HRESULT, "Activate"),
                         comtypes.COMMETHOD([], comtypes.HRESULT, "OpenPropertyStore"),
                         comtypes.COMMETHOD([], comtypes.HRESULT, "GetId", (["out"], POINTER(c_wchar_p), "id"))]

        class Enumerator(comtypes.IUnknown):
            _iid_ = comtypes.GUID("{A95664D2-9614-4F35-A746-DE8DB63617E6}")
            _methods_ = [comtypes.COMMETHOD([], comtypes.HRESULT, "EnumAudioEndpoints", (["in"], c_int), (["in"], c_int),
                                            (["in"], POINTER(c_void_p))),
                         comtypes.COMMETHOD([], comtypes.HRESULT, "GetDefaultAudioEndpoint", (["in"], c_int),
                                            (["in"], c_int), (["out"], POINTER(POINTER(Device)), "device"))]
        comtypes.CoInitialize()
        e = comtypes.client.CreateObject(comtypes.GUID("{BCDE0395-E52F-467C-8E3D-C4579291692E}"), interface=Enumerator)
        return e.GetDefaultAudioEndpoint(1, 0).GetId() or ""         # capture, console
    except Exception:
        return ""


class _CaptureThread(threading.Thread):
    def __init__(self, pick: Callable[[object], dict], source: str, sink: queue.Queue, stop: threading.Event,
                 paused: threading.Event, on_start: Callable[[str], None] | None = None):
        super().__init__(daemon=True, name=f"audio-{source}")
        self.pick, self.source, self.sink, self.stop = pick, source, sink, stop
        self.paused, self.on_start = paused, on_start
        self.ready = threading.Event()         # the first try to open is over, either way
        self.error: str | None = None
        self.reopen = threading.Event()        # D86: another microphone was chosen
        self.dropped = 0
        self.gain = 1.0                        # D87: from this microphone's profile
        self.tap: Callable[[np.ndarray], None] | None = None     # D87: the voice setup listens instead
        self.on_device: Callable[[str], None] | None = None
        self.device = ""

    def run(self) -> None:
        """D82: listen, and when the device goes (a headset unplugged), open what Windows has now.
        PortAudio closes a stream on any read error, and reading a closed one fails at once *and
        leaks*: the old "try again" loop took 155 MB/s until Windows ran out of memory."""
        import pyaudiowpatch
        self.watch = SilenceWatch()
        while not self.stop.is_set():
            pa = None
            try:
                with _PA:
                    pa = pyaudiowpatch.PyAudio()      # a new session: the device list is read once in each
                self._listen(pa)
            except Exception as exc:
                error = f"{type(exc).__name__}: {exc}"
                if error != self.error:               # once, not every two seconds
                    print(f"[audio] {self.source}: {error}; trying again until there's a device")
                self.error = error
            finally:
                self.ready.set()
                if pa is not None:
                    with _PA:
                        pa.terminate()
            self.stop.wait(AUDIO_RETRY_S)

    def _listen(self, pa) -> None:
        device = self.pick(pa)
        rate = int(device["defaultSampleRate"])
        ch = min(2, int(device["maxInputChannels"]))
        chunker = VadChunker(self.source)
        convert = Resampler(rate, ch)
        self.reopen.clear()
        was, looked = default_mic_id() if self.source == "mic" else "", time.monotonic()
        block = int(rate * chunker.frame_ms / 1000) * 4
        chunker.on_start, chunker.on_peek = self.on_start, self._peek
        stream = pa.open(format=pa.get_format_from_width(2),  # int16
                         channels=ch, rate=rate, input=True,
                         frames_per_buffer=block,
                         input_device_index=int(device["index"]))
        print(f"[audio] {self.source}: listening on {device['name']!r}")
        self.error = None
        self.device = device["name"]
        if self.on_device:
            self.on_device(self.device)
        self.ready.set()
        try:
            while not self.stop.is_set():
                raw = stream.read(block, exception_on_overflow=False)
                if self.reopen.is_set():
                    return
                if was and time.monotonic() - looked >= AUDIO_RETRY_S:
                    looked = time.monotonic()
                    if not config.MIC_DEVICE and default_mic_id() not in ("", was):
                        print("[audio] mic: Windows' default changed; moving to it")
                        return
                if self.tap:                          # D87: only the voice setup hears this
                    chunker.reset()
                    self.tap(convert(raw))
                    continue
                if self.paused.is_set():
                    # Keep draining the device so it doesn't overflow, but the
                    # audio goes nowhere -- and neither does the utterance that
                    # was in progress when the pause began.
                    chunker.reset()
                    continue
                ts = int(time.time() * 1000) - (block * 1000 // rate)
                pcm = convert(raw)
                if self.gain != 1.0:
                    pcm = np.clip(pcm * self.gain, -32768, 32767).astype(np.int16)
                note = self.watch.feed(float(np.abs(pcm).max()) if pcm.size else 0.0, time.monotonic())
                if note:
                    print(f"[audio] {self.source}: {note}")
                for seg in chunker.push(pcm, ts):
                    self._send(seg)
        finally:
            for seg in chunker.flush():               # what was said before it stopped
                self._send(seg)
            try:
                stream.stop_stream()
                stream.close()
            except Exception:
                pass

    def _peek(self, seg: Segment) -> None:
        """D98: decode while waiting to see if you go on. Only when nothing else is waiting."""
        if self.sink.empty():
            try:
                self.sink.put_nowait(seg)
            except queue.Full:
                pass

    def _send(self, seg: Segment) -> None:
        """D86: when Whisper falls far behind, the oldest goes. Waiting here stopped the microphone."""
        while True:
            try:
                return self.sink.put_nowait(seg)
            except queue.Full:
                try:
                    self.sink.get_nowait()
                    self.dropped += 1
                    if self.dropped in (1, 10, 100):
                        print(f"[audio] {self.source}: transcription is behind; {self.dropped} segment(s) dropped")
                except queue.Empty:
                    pass


AUDIO_RETRY_S = 2.0
_PA = threading.Lock()             # PortAudio's start and stop aren't thread-safe


def pick_loopback(p) -> dict:
    import pyaudiowpatch as pa
    spk = p.get_device_info_by_index(p.get_host_api_info_by_type(pa.paWASAPI)["defaultOutputDevice"])
    lb = next((d for d in p.get_loopback_device_info_generator() if spk["name"] in d["name"]), None)
    if lb is None:
        raise RuntimeError("no device matching default output")
    return lb


class AudioPipeline:
    """Owns the capture threads and one transcription worker.

    `on_segment(ts_start, ts_end, source, text)` is called from the worker thread.
    """

    def __init__(self, on_segment: Callable[[int, int, str, str], None],
                 mic: bool = config.CAPTURE_MIC,
                 loopback: bool = config.CAPTURE_LOOPBACK,
                 on_start: Callable[[str], None] | None = None):
        self.on_segment, self.on_start = on_segment, self._started
        self._on_start = on_start
        self.joiner = Joiner()             # D45: a line cut at "and" waits for the rest
        self.want_mic, self.want_loopback = mic, loopback
        self._q: queue.Queue = queue.Queue(maxsize=64)
        self._stop = threading.Event()
        self.paused = threading.Event()   # set by the bus while a sensitive surface is focused
        self._threads: list[_CaptureThread] = []
        self._worker: threading.Thread | None = None
        self.transcriber: Transcriber | None = None
        self.errors: list[str] = []
        # D50 (V2): while `name_only()` (paused), a segment goes to Whisper only if the
        # wake-word model heard the name in it. None: every segment is decoded.
        self.name_only: Callable[[], bool] | None = None
        self.wake: WakeWord | None = None
        self.skipped = 0                   # paused segments the wake word kept from Whisper
        self.on_mic: Callable[[str], None] | None = None     # D87: which microphone is in use now

    def _started(self, source: str) -> None:
        self.joiner.started(source, int(time.time() * 1000))
        if self._on_start:
            self._on_start(source)

    def start(self) -> None:
        self.transcriber = Transcriber()
        self.wake = WakeWord.load()
        self.joiner.detector = TurnDetector.load()
        for want, pick, source in ((self.want_mic, pick_mic, "mic"), (self.want_loopback, pick_loopback, "loopback")):
            if want:
                t = _CaptureThread(pick, source, self._q, self._stop, self.paused, self.on_start)
                if source == "mic":
                    t.on_device = self._mic_opened
                self._threads.append(t)
                t.start()
        for t in self._threads:
            t.ready.wait(5)
            if t.error:
                self.errors.append(f"{t.source}: {t.error}")
        self._worker = threading.Thread(target=self._drain, daemon=True, name="transcribe")
        self._worker.start()

    @property
    def mic(self) -> _CaptureThread | None:
        return next((t for t in self._threads if t.source == "mic"), None)

    def _mic_opened(self, name: str) -> None:
        """D87: use what the setup learned about this microphone."""
        from . import voice
        p = voice.profile(name)
        self.mic.gain, self.transcriber.floor, self.transcriber.name_min = p["gain"], p["floor"], p["name_min"]
        if p.get("at"):
            print(f"[audio] mic: using its voice profile (lift {p['gain']}x)")
        if self.on_mic:
            self.on_mic(name)

    def _drain(self) -> None:
        ahead = None                       # D98: (which line, its words, its `last`), decoded at a breath
        while not self._stop.is_set() or not self._q.empty():
            try:
                seg = self._q.get(timeout=0.3)
            except queue.Empty:
                self._deliver(self.joiner.due(int(time.time() * 1000)))
                continue
            try:
                if seg.peek:
                    if self._worth_decoding(seg):
                        ahead = ((seg.ts_start, seg.voiced), self.transcriber.transcribe(seg.pcm), getattr(self.transcriber, "last", None))
                    continue
                if not self._worth_decoding(seg):
                    self.skipped += 1
                    self._deliver(self.joiner.nothing(seg.source))
                    continue
                if ahead and ahead[0] == (seg.ts_start, seg.voiced):      # nothing was said after that breath
                    text, self.transcriber.last = ahead[1:]
                else:
                    text = self.transcriber.transcribe(seg.pcm)
                if text:
                    self._deliver(self.joiner.feed(seg.ts_start, seg.ts_end, seg.source, text))
                else:
                    self._deliver(self.joiner.nothing(seg.source))
                    last = getattr(self.transcriber, "last", None)
                    if last:                              # D87: a voice that led to nothing used to leave no trace
                        print(f"[audio] {seg.source}: {len(seg.pcm) / RATE:.1f} s not used: {last['why']} (level {last['level']})")
            except Exception as exc:
                self._problem(f"transcribe: {type(exc).__name__}: {exc}")
            self._deliver(self.joiner.due(int(time.time() * 1000), busy=not self._q.empty()))
        self._deliver(self.joiner.due(1 << 62))          # stopping: whatever is held goes now

    def _problem(self, what: str) -> None:
        """D86: these were kept in a list nobody read: Jimmy could be deaf and say nothing."""
        if what not in self.errors:
            print(f"[audio] {what}")
        self.errors = [*self.errors[-19:], what]

    def reopen(self) -> None:
        """Another microphone was chosen: the capture threads open it now."""
        for t in self._threads:
            t.reopen.set()

    def _worth_decoding(self, seg: Segment) -> bool:
        """D50 (V2): paused, with a wake-word model: only a segment holding the name."""
        if self.wake is None or self.name_only is None or not self.name_only():
            return True
        try:
            return self.wake.heard(seg.pcm)
        except Exception as exc:
            self.errors.append(f"wake word: {type(exc).__name__}: {exc}")
            self.wake = None             # broken: back to D46's decode-everything
            return True

    def _deliver(self, lines: list[tuple[int, int, str, str]]) -> None:
        for ts_start, ts_end, source, text in lines:
            try:
                self.on_segment(ts_start, ts_end, source, text)
            except Exception as exc:
                self._problem(f"segment: {type(exc).__name__}: {exc}")

    def stop(self) -> None:
        self._stop.set()
        for t in self._threads:
            t.join(timeout=2)
        if self._worker:
            self._worker.join(timeout=15)


def analyze_pcm(samples: np.ndarray, sample_rate: int, avg_bass: float = 0.0) -> tuple[dict, float]:
    """Compute RAM-only RMS level, 3 FFT bands (bass/mid/high), and beat flag from mono float samples.
    No samples leave this function; used purely by CurtainMeter for the privacy curtain dots."""
    x = np.asarray(samples, dtype=np.float32).ravel()
    if x.size < 32 or sample_rate <= 0:
        return {"active": False, "level": 0.0, "bass": 0.0, "mid": 0.0, "high": 0.0, "beat": False}, avg_bass * 0.88
    if np.abs(x).max() > 1.5:
        x = x / 32768.0
    rms = float(np.sqrt(np.mean(x * x)))
    level = float(min(1.0, rms * 5.0))
    win = np.hanning(x.size).astype(np.float32)
    spec = np.abs(np.fft.rfft(x * win))
    norm = float(max(1.0, x.size * 0.25))
    freqs = np.fft.rfftfreq(x.size, d=1.0 / sample_rate)

    def band(lo: float, hi: float, gain: float) -> float:
        mask = (freqs >= lo) & (freqs < hi)
        if not np.any(mask):
            return 0.0
        return float(min(1.0, (float(np.mean(spec[mask])) / norm) * gain))

    bass = band(20.0, 180.0, 6.0)
    mid = band(180.0, 2000.0, 11.0)
    high = band(2000.0, 10000.0, 18.0)
    beat = bool(bass > max(0.14, avg_bass * 1.42) and rms > 0.012)
    new_avg = avg_bass * 0.88 + bass * 0.12
    active = bool(rms >= 0.004)
    return {
        "active": active,
        "level": round(level, 3),
        "bass": round(bass, 3),
        "mid": round(mid, 3),
        "high": round(high, 3),
        "beat": beat,
    }, new_avg


def auto_gain(rms: float, loud: float) -> tuple[float, float]:
    """(gain, loud) that brings what's playing to one loudness, so the curtain moves as much for a
    player turned down to 5 % as for a loud one (which held the level at its maximum, unmoving). `loud` jumps up at once and sinks over ~8 s, so
    a song's own quiet parts stay quiet. Never lifts plain noise (gain <= 40, below 0.0003 none)."""
    loud = max(rms, loud * 0.995)
    return (1.0 if loud < 0.0003 else min(40.0, 0.13 / loud)), loud


class CurtainMeter:
    """WASAPI output loopback audio-reactive meter for the privacy curtain.

    Runs strictly while the curtain is down: reads ~40 ms chunks from the default output
    loopback device, computes {level, bass, mid, high, beat} in RAM, discards PCM immediately,
    and emits silence once before idling quietly. Never touches the microphone or writes audio.
    """

    def __init__(self, on_level: Callable[[dict], None]):
        self.on_level = on_level
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self._warned = False

    def start(self) -> None:
        if self._thread and self._thread.is_alive():
            return
        self._stop.clear()
        self._thread = threading.Thread(target=self._run, daemon=True, name="curtain-meter")
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()
        t, self._thread = self._thread, None
        if t and t is not threading.current_thread():
            t.join(timeout=1.5)

    def _run(self) -> None:
        while not self._stop.is_set():
            self._listen()                     # returns on silence-for-long or an error
            self._stop.wait(0.5)

    def _listen(self) -> None:
        pa = stream = None
        try:
            import pyaudiowpatch as pya
            with _PA:
                pa = pya.PyAudio()
            host = pa.get_host_api_info_by_type(pya.paWASAPI)
            spk = pa.get_device_info_by_index(host["defaultOutputDevice"])
            lb = next((d for d in pa.get_loopback_device_info_generator() if spk["name"] in d["name"]), None)
            if lb is None:
                lb = pa.get_default_wasapi_loopback()
            rate = int(lb["defaultSampleRate"])
            ch = max(1, int(lb["maxInputChannels"]))
            chunk = max(256, int(rate * 0.042))
            stream = pa.open(
                format=pya.paFloat32,
                channels=ch,
                rate=rate,
                input=True,
                input_device_index=lb["index"],
                frames_per_buffer=chunk,
            )
            avg_bass = loud = 0.0
            silent_since: float | None = None
            sent_idle = False
            heard = time.monotonic()
            while not self._stop.is_set():
                try:
                    # Loopback delivers nothing while nothing plays: a blocking read hung
                    # here, past stop(). After 4 s of nothing, open again: the output may
                    # have moved (headphones), and the old device never says so.
                    if stream.get_read_available() < chunk:
                        quiet = time.monotonic() - heard
                        if quiet >= 1.2 and not sent_idle:
                            sent_idle = True
                            self.on_level({"active": False, "level": 0.0, "bass": 0.0, "mid": 0.0, "high": 0.0, "beat": False})
                        if quiet >= 4.0:
                            return
                        self._stop.wait(0.02)
                        continue
                    heard = time.monotonic()
                    raw = stream.read(chunk, exception_on_overflow=False)
                except OSError:
                    return                             # the device went: _run opens the one there now
                if not raw:
                    continue
                arr = np.frombuffer(raw, dtype=np.float32)
                if ch > 1 and arr.size >= ch:
                    arr = arr[: (arr.size // ch) * ch].reshape(-1, ch).mean(axis=1)
                gain, loud = auto_gain(float(np.sqrt(np.mean(arr * arr))) if arr.size else 0.0, loud)
                lvl, avg_bass = analyze_pcm(np.clip(arr * gain, -1.0, 1.0), rate, avg_bass)
                now = time.monotonic()
                if lvl["active"]:
                    silent_since = None
                    sent_idle = False
                    self.on_level(lvl)
                else:
                    if silent_since is None:
                        silent_since = now
                    if not sent_idle and now - silent_since >= 1.2:
                        sent_idle = True
                        self.on_level({"active": False, "level": 0.0, "bass": 0.0, "mid": 0.0, "high": 0.0, "beat": False})
        except Exception as exc:
            if not self._warned:
                self._warned = True
                print(f"[curtain-meter] unavailable: {type(exc).__name__}: {exc}")
        finally:
            if stream is not None:
                try:
                    stream.stop_stream()
                    stream.close()
                except Exception:
                    pass
            if pa is not None:
                with _PA:
                    pa.terminate()
