"""Things on this PC that need no look at the screen (D92): close a window, an app's volume, the
player, find and open a file.

Jimmy did these by hunting for controls: "decrease the Spotify volume" took 26 seconds and a
picture, "close the File Explorer" ten requests and never worked. Windows has a direct way for
each. All can be undone, and closing a window asks as the window's own X does.
"""
from __future__ import annotations

import ctypes
import difflib
import os
import re
import subprocess
import time
from pathlib import Path

# --- windows ---------------------------------------------------------------------------------
_FRONT = re.compile(r"^(?:(?:the|this|that|current|active|front|whole|open)\s+)*(?:window|app|one|it|this|that|page)?$", re.I)
DESKTOP = {"Progman", "WorkerW"}        # WM_CLOSE to the desktop asks to shut the PC down


def _norm(s: str) -> str:
    return re.sub(r"[^a-z0-9]", "", (s or "").lower()).replace("google", "")


def is_front(name: str) -> bool:
    """"the window", "this", "": the one in front."""
    return bool(_FRONT.match((name or "").strip()))


def find_windows(name: str, windows: list[tuple[int, str, str, str]], label=None) -> list[tuple[int, str, str, str]]:
    """The windows a spoken name means: every window of that app, else the one whose title says it
    ("the recycle bin" is a File Explorer window called Recycle Bin), else the closest spelling."""
    if label is None:
        from .insights import app_name
        label = lambda w: app_name(w[1])                                            # noqa: E731
    want = _norm(re.sub(r"\b(?:the|my|app|window)\b", " ", name or "", flags=re.I))
    from .redact import is_own_window
    wins = [w for w in windows if w[3] not in DESKTOP and not is_own_window(w[1], w[2])]
    if not want:
        return []
    names = [(w, _norm(label(w)), _norm(Path(w[1]).stem)) for w in wins]
    titled = [w for w in wins if len(want) > 3 and want in _norm(w[2])][:1]
    for test in (lambda n, e, w: want in (n, e), lambda n, e, w: n.startswith(want), lambda n, e, w: w in titled,
                 lambda n, e, w: len(n) > 3 and want.startswith(n), lambda n, e, w: e == "explorer" and want in ("folder", "explorer", "files", "filemanager")):
        hits = [w for w, n, e in names if n and test(n, e, w)]
        if hits:
            return hits
    close = difflib.get_close_matches(want, [n for _, n, _ in names if n], n=1, cutoff=0.6)
    return [w for w, n, _ in names if close and n == close[0]]


def close_windows(hwnds: list[int], wait_s: float = 2.0) -> list[int]:
    """Close as the X does (WM_CLOSE), and look: the ones still there after `wait_s` are asking something."""
    u = ctypes.windll.user32
    for h in hwnds:
        u.PostMessageW(ctypes.c_void_p(h), 0x0010, 0, 0)
    end = time.monotonic() + wait_s
    left = list(hwnds)
    while left and time.monotonic() < end:
        time.sleep(0.05)
        left = [h for h in left if u.IsWindow(ctypes.c_void_p(h)) and u.IsWindowVisible(ctypes.c_void_p(h))]
    return left


# --- volume, through Windows' own mixer ---------------------------------------------------------
def _audio():
    """(master volume, [(exe name, that app's volume)]) as COM objects. Call with COM initialised."""
    import comtypes
    from comtypes import COMMETHOD, GUID, HRESULT, IUnknown
    from ctypes import POINTER, c_float, c_int, c_void_p, c_wchar_p
    from ctypes.wintypes import BOOL, DWORD

    def gap(n):                       # methods of the interface we don't call, to keep the order
        return [COMMETHOD([], HRESULT, f"_unused{i}") for i in range(n)]

    class ISimpleAudioVolume(IUnknown):
        _iid_ = GUID("{87CE5498-68D6-44E5-9215-6DA47EF883D8}")
        _methods_ = [COMMETHOD([], HRESULT, "SetMasterVolume", (["in"], c_float), (["in"], c_void_p)),
                     COMMETHOD([], HRESULT, "GetMasterVolume", (["out"], POINTER(c_float))),
                     COMMETHOD([], HRESULT, "SetMute", (["in"], BOOL), (["in"], c_void_p)),
                     COMMETHOD([], HRESULT, "GetMute", (["out"], POINTER(BOOL)))]

    class IAudioSessionControl2(IUnknown):
        _iid_ = GUID("{BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D}")
        _methods_ = gap(9) + [COMMETHOD([], HRESULT, "GetSessionIdentifier", (["out"], POINTER(c_wchar_p))),
                              COMMETHOD([], HRESULT, "GetSessionInstanceIdentifier", (["out"], POINTER(c_wchar_p))),
                              COMMETHOD([], HRESULT, "GetProcessId", (["out"], POINTER(DWORD)))]

    class IAudioSessionEnumerator(IUnknown):
        _iid_ = GUID("{E2F5BB11-0570-40CA-ACDD-3AA01277DEE8}")
        _methods_ = [COMMETHOD([], HRESULT, "GetCount", (["out"], POINTER(c_int))),
                     COMMETHOD([], HRESULT, "GetSession", (["in"], c_int), (["out"], POINTER(POINTER(IUnknown))))]

    class IAudioSessionManager2(IUnknown):
        _iid_ = GUID("{77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F}")
        _methods_ = gap(2) + [COMMETHOD([], HRESULT, "GetSessionEnumerator", (["out"], POINTER(POINTER(IAudioSessionEnumerator))))]

    class IAudioEndpointVolume(IUnknown):
        _iid_ = GUID("{5CDF2C82-841E-4546-9722-0CF74078229A}")
        _methods_ = gap(4) + [COMMETHOD([], HRESULT, "SetMasterVolumeLevelScalar", (["in"], c_float), (["in"], c_void_p)),
                              *[COMMETHOD([], HRESULT, "_unused9")],
                              COMMETHOD([], HRESULT, "GetMasterVolumeLevelScalar", (["out"], POINTER(c_float))),
                              *[COMMETHOD([], HRESULT, f"_unused1{i}") for i in range(4)],
                              COMMETHOD([], HRESULT, "SetMute", (["in"], BOOL), (["in"], c_void_p)),
                              COMMETHOD([], HRESULT, "GetMute", (["out"], POINTER(BOOL)))]

    class IMMDevice(IUnknown):
        _iid_ = GUID("{D666063F-1587-4E43-81F1-B948E807363F}")
        _methods_ = [COMMETHOD([], HRESULT, "Activate", (["in"], POINTER(GUID)), (["in"], DWORD), (["in"], c_void_p),
                               (["out"], POINTER(POINTER(IUnknown))))]

    class IMMDeviceEnumerator(IUnknown):
        _iid_ = GUID("{A95664D2-9614-4F35-A746-DE8DB63617E6}")
        _methods_ = gap(1) + [COMMETHOD([], HRESULT, "GetDefaultAudioEndpoint", (["in"], DWORD), (["in"], DWORD),
                                        (["out"], POINTER(POINTER(IMMDevice))))]

    from .screen import _exe_for_pid
    dev = comtypes.CoCreateInstance(GUID("{BCDE0395-E52F-467C-8E3D-C4579291692E}"), IMMDeviceEnumerator,
                                    comtypes.CLSCTX_ALL).GetDefaultAudioEndpoint(0, 1)
    get = lambda i: dev.Activate(ctypes.byref(i._iid_), comtypes.CLSCTX_ALL, None).QueryInterface(i)      # noqa: E731
    sessions = get(IAudioSessionManager2).GetSessionEnumerator()
    apps = []
    for i in range(sessions.GetCount()):
        s = sessions.GetSession(i)
        pid = s.QueryInterface(IAudioSessionControl2).GetProcessId()
        if pid:
            apps.append((_exe_for_pid(pid), s.QueryInterface(ISimpleAudioVolume)))
    return get(IAudioEndpointVolume), apps


def level(now: float, want: str) -> float | None:
    """The new level (0..1) for "40", "40%", "+20", "-20", "up", "down", "max", "half"; None: not a level."""
    w = str(want).strip().lower().replace(" ", "")
    words = {"up": now + 0.2, "louder": now + 0.2, "down": now - 0.2, "lower": now - 0.2, "softer": now - 0.2, "max": 1.0,
             "full": 1.0, "maximum": 1.0, "min": 0.05, "minimum": 0.05, "half": 0.5}
    if w in words:
        return min(1.0, max(0.0, words[w]))
    m = re.fullmatch(r"([+-]?)(\d+(?:\.\d+)?)%?", w)
    if not m:
        return None
    n = float(m[2]) / 100
    return min(1.0, max(0.0, now + n if m[1] == "+" else now - n if m[1] == "-" else n))


def set_volume(app: str, want: str) -> str:
    """One app's volume in Windows' mixer, or the whole PC's ("", "system")."""
    import comtypes
    from .insights import app_name
    comtypes.CoInitialize()
    try:
        master, apps = _audio()
        if _norm(app) in ("", "system", "pc", "computer", "laptop", "windows", "speaker", "speakers", "everything", "all"):
            name, hits = "The PC", [master]
            get, put = master.GetMasterVolumeLevelScalar, lambda v: master.SetMasterVolumeLevelScalar(v, None)
        else:
            key = _norm(app)
            hits = [v for exe, v in apps if key and (key in _norm(app_name(exe)) or _norm(app_name(exe)) in key)]
            if not hits:
                there = ", ".join(sorted({app_name(e) for e, _ in apps}))
                return f"{app} isn't making any sound now." + (f" These have a volume: {there}." if there else "")
            name = next(app_name(e) for e, v in apps if v in hits)
            get = hits[0].GetMasterVolume

            def put(v):
                for h in hits:
                    h.SetMasterVolume(v, None)
        low = str(want).strip().lower()
        if low in ("mute", "unmute"):
            for h in hits:
                h.SetMute(low == "mute", None)
            return f"{name} is {low}d."
        new = level(get(), low)
        if new is None:
            return f"Volume {want}? Give a number, up, down, mute or unmute."
        put(new)
        if new > 0:
            for h in hits:
                h.SetMute(False, None)
        return f"{name} is at {round(get() * 100)}% now."
    finally:
        comtypes.CoUninitialize()


# --- the player Windows knows about -------------------------------------------------------------
_MEDIA = {"play": "TryPlayAsync", "pause": "TryPauseAsync", "next": "TrySkipNextAsync", "previous": "TrySkipPreviousAsync"}
_MEDIA_PS = r"""
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$M=[Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager,Windows.Media.Control,ContentType=WindowsRuntime]
$as=([System.WindowsRuntimeSystemExtensions].GetMethods()|?{$_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'})[0]
function Aw($o,$t){$k=$as.MakeGenericMethod($t).Invoke($null,@($o));[void]$k.Wait(4000);$k.Result}
$all=@((Aw ($M::RequestAsync()) $M).GetSessions())
$app=$env:JIMMY_MEDIA_APP
$s=$null
if($app){$s=$all|?{$_.SourceAppUserModelId -like "*$app*"}|select -First 1}else{
 $s=$all|?{[string]$_.GetPlaybackInfo().PlaybackStatus -eq 'Playing'}|select -First 1
 if(!$s){$s=$all|select -First 1}}
if(!$s){'none'}else{[string](Aw ($s.__DO__()) ([bool]))}
"""


def media(action: str, app: str = "") -> str:
    """Play, pause, next, previous in the player Windows lists (Spotify, a browser tab), minimised or not."""
    do = {"resume": "play", "stop": "pause", "skip": "next", "prev": "previous"}.get(action, action)
    if do not in _MEDIA:
        return "I can play, pause, skip or go back."
    key = {"chrome": "chrome", "edge": "msedge", "spotify": "spotify"}.get(_norm(app), _norm(app))
    try:
        out = subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-Command", _MEDIA_PS.replace("__DO__", _MEDIA[do])],
                             capture_output=True, timeout=12, env={**os.environ, "JIMMY_MEDIA_APP": key},
                             creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0)).stdout.decode("utf-8", "replace").strip()
    except (OSError, subprocess.SubprocessError):
        out = ""
    if out == "True":
        return {"play": "Playing.", "pause": "Paused.", "next": "Next one.", "previous": "Previous one."}[do]
    return "No player is open." if out == "none" else "The player didn't take that."


# --- files -----------------------------------------------------------------------------------------
# Opened directly: things to read, look at or listen to. Anything that runs is only shown in its folder.
SAFE = set("pdf doc docx odt rtf txt md csv xls xlsx ods ppt pptx odp png jpg jpeg gif webp bmp heic svg mp3 m4a wav flac ogg "
           "mp4 mkv mov avi webm json log epub ics".split())
_KINDS = {"pdf": "pdf", "document": "doc docx odt rtf txt md pdf", "word": "doc docx", "excel": "xls xlsx csv", "sheet": "xls xlsx csv",
          "spreadsheet": "xls xlsx csv", "presentation": "ppt pptx", "slides": "ppt pptx", "powerpoint": "ppt pptx",
          "photo": "jpg jpeg png heic webp", "image": "jpg jpeg png webp gif", "picture": "jpg jpeg png heic webp",
          "screenshot": "png jpg", "video": "mp4 mkv mov avi webm", "song": "mp3 m4a wav flac", "installer": "exe msi", "zip": "zip rar 7z"}
_NOISE = set("the a an my your file files folder named called from in on of latest newest recent last most open find show me that "
             "downloads download desktop documents".split())


def _folders() -> list[Path]:
    home = Path.home()
    out = []
    for name in ("Desktop", "Documents", "Downloads", "Pictures", "Videos", "Music"):
        out += [p for p in (home / name, home / "OneDrive" / name) if p.is_dir()]
    return out


def find_files(what: str, folders: list[Path] | None = None, most: int = 6, budget_s: float = 2.0) -> list[Path]:
    """Files and folders in the user's own folders whose names fit the words, best and newest first."""
    low = what.lower()
    words = [w for w in re.findall(r"\w+", low) if w not in _NOISE]
    kinds = {x for w in words for x in _KINDS.get(w.rstrip("s"), _KINDS.get(w, "")).split()}
    words = [w for w in words if w.rstrip("s") not in _KINDS and w not in _KINDS]
    roots = folders if folders is not None else _folders()
    named = [r for r in roots if r.name.lower().rstrip("s") in low]
    hits, end = [], time.monotonic() + budget_s
    for root in named or roots:
        for d, dirs, files in os.walk(root):
            dirs[:] = [x for x in dirs if not x.startswith((".", "$")) and x not in ("node_modules", "__pycache__", "AppData")]
            if len(Path(d).relative_to(root).parts) >= 5:
                dirs[:] = []
            for f in files + ([] if kinds else dirs):
                ext = Path(f).suffix.lower().lstrip(".")
                if kinds and ext not in kinds:
                    continue
                name = " ".join(re.findall(r"[a-z]+|\d+", f.lower()))
                got = sum(1 for w in words if w in name or difflib.get_close_matches(w, name.split(), 1, 0.8))
                if words and got < max(1, (len(words) + 1) // 2):
                    continue
                p = Path(d) / f
                try:
                    hits.append((got / len(words) if words else 1.0, p.stat().st_mtime, p))
                except OSError:
                    pass
            if time.monotonic() > end:
                break
    return [p for _, _, p in sorted(hits, key=lambda h: (-round(h[0], 1), -h[1]))[:most]]


class _Bin(ctypes.Structure):
    _fields_ = [("size", ctypes.c_uint32), ("bytes", ctypes.c_int64), ("items", ctypes.c_int64)]


def bin_size() -> tuple[int, int]:
    """(items, bytes) in the Recycle Bin, all drives."""
    b = _Bin(size=ctypes.sizeof(_Bin))
    ctypes.windll.shell32.SHQueryRecycleBinW(None, ctypes.byref(b))
    return b.items, b.bytes


def empty_bin() -> bool:
    """After the user's yes (D96): Windows' own call, without its dialog, progress window or sound."""
    return ctypes.windll.shell32.SHEmptyRecycleBinW(None, None, 1 | 2 | 4) == 0


def open_path(p: Path, start=None, show=None) -> str:
    """Open a file to read, or its folder with it selected when it's a program."""
    start = start or getattr(os, "startfile", None)
    show = show or (lambda q: subprocess.Popen(f'explorer /select,"{q}"'))
    if p.is_dir() or p.suffix.lower().lstrip(".") in SAFE:
        start(str(p))
        return f"Opened {p.name}."
    show(p)
    return f"{p.name} is a program or a kind I don't open myself: here it is in its folder."
