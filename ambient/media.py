"""What is really playing, from Windows itself (D77): the system media session every player
reports to (Spotify, a browser tab, VLC), enriched with Spotify desktop/web window detection,
cover art extraction, dominant accent color, and a curtain-only watcher thread.

Read only. Jimmy once said "verified music is playing" over a paused Spotify; now a request to
play something is checked here before "done". And while the privacy curtain is down, the
Curtain watches Spotify/media here to show cover art, progress, and live accent colors.
"""
from __future__ import annotations

import base64
import colorsys
import ctypes
from ctypes import wintypes
import io
import json
import subprocess
import threading
import time
from typing import Callable

# JSON output avoids tab-splitting glitches on titles with special chars or tabs.
_PS_BASE = r"""
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$M=[Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager,Windows.Media.Control,ContentType=WindowsRuntime]
$MP=[Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties,Windows.Media.Control,ContentType=WindowsRuntime]
$as=([System.WindowsRuntimeSystemExtensions].GetMethods()|?{$_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'})[0]
function Aw($o,$t){$k=$as.MakeGenericMethod($t).Invoke($null,@($o));[void]$k.Wait(4000);$k.Result}
[Console]::OutputEncoding=[Text.Encoding]::UTF8
$mgr=Aw ($M::RequestAsync()) $M
$out=@()
foreach($s in $mgr.GetSessions()){
 $p=Aw ($s.TryGetMediaPropertiesAsync()) $MP
 $tl=$s.GetTimelineProperties()
 $pos=0;$dur=0
 try{$pos=[math]::Round([double]$tl.Position.TotalSeconds,1);$dur=[math]::Round([double]$tl.EndTime.TotalSeconds,1)}catch{}
 $row=[ordered]@{
  raw_app=[string]$s.SourceAppUserModelId
  status=[string]$s.GetPlaybackInfo().PlaybackStatus
  title=[string]$p.Title
  artist=[string]$p.Artist
  album=[string]$p.AlbumTitle
  position_s=$pos
  duration_s=$dur
  art_b64=""
  art_mime=""
 }
 __ART__
 $out+=$row
}
ConvertTo-Json -InputObject $out -Compress -Depth 3
"""

_ART_SNIPPET = r"""
 try {
  if ($p.Thumbnail -ne $null) {
   $IR=[Windows.Storage.Streams.IRandomAccessStreamWithContentType,Windows.Storage.Streams,ContentType=WindowsRuntime]
   $st=Aw ($p.Thumbnail.OpenReadAsync()) $IR
   if ($st -is [array]) { $st=$st[-1] }
   if ($st -ne $null) {
    $asR=([System.IO.WindowsRuntimeStreamExtensions].GetMethods()|?{$_.Name -eq 'AsStreamForRead' -and $_.GetParameters().Count -eq 1})[0]
    $ns=$asR.Invoke($null,@($st))
    $ms=New-Object System.IO.MemoryStream
    $ns.CopyTo($ms)
    $bytes=$ms.ToArray()
    if ($bytes.Length -gt 0 -and $bytes.Length -le 2097152) {
     $row.art_b64=[Convert]::ToBase64String($bytes)
    }
    $ms.Dispose(); $ns.Dispose()
   }
  }
 } catch {}
"""

_PS_SIMPLE = _PS_BASE.replace("__ART__", "")
_PS_RICH = _PS_BASE.replace("__ART__", _ART_SNIPPET)

_BROWSER_EXES = {"chrome.exe", "msedge.exe", "brave.exe", "firefox.exe", "opera.exe", "vivaldi.exe"}
_SPOTIFY_IDLE_TITLES = {"spotify", "spotify free", "spotify premium", "advertisement", "spotify - advertisement"}
_ART_CACHE: dict[tuple[str, str, str, str], tuple[str, list[int]]] = {}
_ART_CACHE_MAX = 16
_SPOTIFY_GREEN = [29, 185, 84]
_DEFAULT_ACCENT = [56, 189, 248]


def _short_app(raw: str) -> str:
    return (raw or "").split("!")[-1].split("\\")[-1].removesuffix(".exe")


def is_spotify_app(raw_app: str) -> bool:
    """Matches Spotify desktop, Store package (SpotifyAB.SpotifyMusic_*!Spotify), or exe path."""
    return "spotify" in (raw_app or "").lower()


def _parse_spotify_window_title(title: str) -> tuple[str, str] | None:
    """'Artist - Track' -> (artist, track); ignores idle/ad titles like 'Spotify Premium'."""
    t = (title or "").strip()
    if not t or t.lower() in _SPOTIFY_IDLE_TITLES or " - " not in t:
        return None
    artist, _, track = t.partition(" - ")
    artist, track = artist.strip(), track.strip()
    if not track:
        return None
    return artist, track


def _visible_windows() -> list[tuple[str, str]]:
    """[(exe_name_lower, window_title)] for visible top-level windows via pure ctypes."""
    rows: list[tuple[str, str]] = []
    try:
        user32 = ctypes.windll.user32
        k32 = ctypes.windll.kernel32
        k32.OpenProcess.restype = wintypes.HANDLE
        k32.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
        k32.QueryFullProcessImageNameW.argtypes = [
            wintypes.HANDLE, wintypes.DWORD, wintypes.LPWSTR, ctypes.POINTER(wintypes.DWORD)
        ]
        k32.CloseHandle.argtypes = [wintypes.HANDLE]
        enum_proc = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)

        def cb(hwnd, _):
            if not user32.IsWindowVisible(hwnd):
                return True
            length = user32.GetWindowTextLengthW(hwnd)
            if length <= 0:
                return True
            buf = ctypes.create_unicode_buffer(length + 1)
            user32.GetWindowTextW(hwnd, buf, length + 1)
            title = buf.value.strip()
            if not title:
                return True
            pid = wintypes.DWORD()
            user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
            if not pid.value:
                return True
            h = k32.OpenProcess(0x1000, False, pid.value)
            if not h:
                return True
            try:
                pbuf = ctypes.create_unicode_buffer(512)
                n = wintypes.DWORD(512)
                if k32.QueryFullProcessImageNameW(h, 0, pbuf, ctypes.byref(n)):
                    exe = pbuf.value.rsplit("\\", 1)[-1].lower()
                    rows.append((exe, title))
            finally:
                k32.CloseHandle(h)
            return True

        user32.EnumWindows(enum_proc(cb), 0)
    except Exception:
        return []
    return rows


def _spotify_window(windows: list[tuple[str, str]] | None = None) -> dict | None:
    """Fallback detector reading Spotify desktop's visible window title when GSMTC misses it."""
    wins = windows if windows is not None else _visible_windows()
    for exe, title in wins:
        if exe == "spotify.exe":
            parsed = _parse_spotify_window_title(title)
            if parsed:
                artist, track = parsed
                return {
                    "app": "Spotify",
                    "raw_app": "Spotify.exe",
                    "is_spotify": True,
                    "status": "playing",
                    "title": track,
                    "artist": artist,
                    "album": "",
                    "position_s": 0.0,
                    "duration_s": 0.0,
                    "art": None,
                    "accent": list(_SPOTIFY_GREEN),
                }
    return None


def _browser_has_spotify(windows: list[tuple[str, str]], title: str = "") -> bool:
    """True when a visible browser window looks like Spotify Web Player."""
    t_low = (title or "").lower()
    for exe, wtitle in windows:
        if exe not in _BROWSER_EXES:
            continue
        wl = wtitle.lower()
        if "spotify" in wl and (not t_low or t_low in wl or "web player" in wl or "• spotify" in wl):
            return True
    return False


def accent_from_image_bytes(raw: bytes) -> list[int]:
    """Dominant vibrant RGB accent from cover art bytes, lifted to read cleanly on dark glass."""
    try:
        from PIL import Image
        img = Image.open(io.BytesIO(raw)).convert("RGB").resize((24, 24))
        scored: list[tuple[float, int, int, int]] = []
        for r, g, b in img.getdata():
            h, s, v = colorsys.rgb_to_hsv(r / 255.0, g / 255.0, b / 255.0)
            if v < 0.22 or s < 0.20:
                continue
            scored.append((s * (0.4 + 0.6 * v), r, g, b))
        if not scored:
            return list(_DEFAULT_ACCENT)
        scored.sort(key=lambda x: x[0], reverse=True)
        top = scored[: max(1, len(scored) // 5)]
        ar = sum(x[1] for x in top) / len(top)
        ag = sum(x[2] for x in top) / len(top)
        ab = sum(x[3] for x in top) / len(top)
        h, s, v = colorsys.rgb_to_hsv(ar / 255.0, ag / 255.0, ab / 255.0)
        # Keep hues rich and bright enough to pop softly against #0a0a0d glass.
        r2, g2, b2 = colorsys.hsv_to_rgb(h, min(0.85, max(0.35, s)), min(0.95, max(0.62, v)))
        return [round(r2 * 255), round(g2 * 255), round(b2 * 255)]
    except Exception:
        return list(_DEFAULT_ACCENT)


def clean_cover_art(raw: bytes, hint_mime: str = "") -> tuple[str, list[int]]:
    """Auto-trim Spotify's solid-black letterbox frame, resize cleanly to 320x320 JPEG, and extract accent."""
    accent = accent_from_image_bytes(raw)
    try:
        import numpy as np
        from PIL import Image

        img = Image.open(io.BytesIO(raw)).convert("RGB")
        arr = np.asarray(img)
        h, w = arr.shape[:2]
        # Trim outer rows/cols that are uniformly near-black (Spotify desktop wraps art in bars).
        row_max = arr.max(axis=(1, 2))
        col_max = arr.max(axis=(0, 2))
        ys = np.where(row_max >= 14)[0]
        xs = np.where(col_max >= 14)[0]
        if ys.size and xs.size:
            y0, y1 = int(ys[0]), int(ys[-1]) + 1
            x0, x1 = int(xs[0]), int(xs[-1]) + 1
            if (y1 - y0) >= h * 0.4 and (x1 - x0) >= w * 0.4 and (y0 > 0 or x0 > 0 or y1 < h or x1 < w):
                img = img.crop((x0, y0, x1, y1))
        resampling = getattr(getattr(Image, "Resampling", Image), "LANCZOS")
        img = img.resize((320, 320), resampling)
        buf = io.BytesIO()
        img.save(buf, format="JPEG", quality=88, optimize=True)
        out = buf.getvalue()
        accent = accent_from_image_bytes(out)
        return f"data:image/jpeg;base64,{base64.b64encode(out).decode('ascii')}", accent
    except Exception:
        mime = _mime_from_bytes(raw, hint_mime)
        return f"data:{mime};base64,{base64.b64encode(raw).decode('ascii')}", accent


def _mime_from_bytes(raw: bytes, hint: str = "") -> str:
    if hint and hint.startswith("image/"):
        return hint
    if raw[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    if raw[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    if raw[:4] == b"RIFF" and raw[8:12] == b"WEBP":
        return "image/webp"
    return "image/png"


def _remember_art(key: tuple[str, str, str, str], art_url: str, accent: list[int]) -> None:
    _ART_CACHE.pop(key, None)
    _ART_CACHE[key] = (art_url, accent)
    while len(_ART_CACHE) > _ART_CACHE_MAX:
        _ART_CACHE.pop(next(iter(_ART_CACHE)))


def _merge_spotify_fallback(rows: list[dict], win_spotify: dict | None) -> list[dict]:
    """Ensure Spotify Desktop appears (or has its track title) even if GSMTC omits or empties it."""
    if not win_spotify:
        return rows
    for r in rows:
        if r.get("is_spotify"):
            if not r.get("title"):
                r["title"] = win_spotify["title"]
                r["artist"] = r.get("artist") or win_spotify["artist"]
            if r.get("status") not in ("playing", "paused"):
                r["status"] = "playing"
            return rows
    return [win_spotify, *rows]


def now_playing(with_art: bool = False) -> list[dict]:
    """Every player Windows reports, enriched with Spotify detection (and cover art if asked)."""
    script = _PS_RICH if with_art else _PS_SIMPLE
    try:
        out = subprocess.run(
            ["powershell", "-NoProfile", "-NonInteractive", "-Command", script],
            capture_output=True,
            timeout=12,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        ).stdout.decode("utf-8", "replace").strip()
    except (OSError, subprocess.SubprocessError):
        out = ""

    raw_rows: list[dict] = []
    if out:
        try:
            parsed = json.loads(out)
            raw_rows = parsed if isinstance(parsed, list) else ([parsed] if isinstance(parsed, dict) else [])
        except ValueError:
            raw_rows = []

    windows = _visible_windows()
    rows: list[dict] = []
    for item in raw_rows:
        raw_app = str(item.get("raw_app") or "")
        title = str(item.get("title") or "").strip()
        artist = str(item.get("artist") or "").strip()
        album = str(item.get("album") or "").strip()
        status = str(item.get("status") or "").strip().lower()
        short = _short_app(raw_app)
        sp = is_spotify_app(raw_app)
        if not sp and raw_app.lower().endswith(("chrome.exe", "msedge.exe", "brave.exe", "firefox.exe", "opera.exe", "vivaldi.exe")):
            if _browser_has_spotify(windows, title):
                sp = True
                short = "Spotify"
        elif not sp and _browser_has_spotify(windows, title) and short.lower() in {"chrome", "msedge", "brave", "firefox", "opera", "vivaldi"}:
            sp = True
            short = "Spotify"

        art_url = None
        accent = list(_SPOTIFY_GREEN if sp else _DEFAULT_ACCENT)
        if with_art:
            ckey = (short, title, artist, album)
            art_b64 = str(item.get("art_b64") or "")
            if art_b64:
                try:
                    raw_img = base64.b64decode(art_b64)
                    art_url, accent = clean_cover_art(raw_img, str(item.get("art_mime") or ""))
                    _remember_art(ckey, art_url, accent)
                except Exception:
                    pass
            elif ckey in _ART_CACHE:
                art_url, accent = _ART_CACHE[ckey]

        rows.append({
            "app": short or ("Spotify" if sp else "Media"),
            "raw_app": raw_app,
            "is_spotify": sp,
            "status": status,
            "title": title,
            "artist": artist,
            "album": album,
            "position_s": float(item.get("position_s") or 0.0),
            "duration_s": float(item.get("duration_s") or 0.0),
            "art": art_url,
            "accent": accent,
        })

    return _merge_spotify_fallback(rows, _spotify_window(windows))


def active_media(rows: list[dict]) -> dict | None:
    """Pick the single best session for the privacy curtain card."""
    if not rows:
        return None
    # 1. Playing Spotify (title or active)
    for r in rows:
        if r.get("is_spotify") and r.get("status") == "playing":
            return r
    # 2. Any other playing session with a title
    for r in rows:
        if r.get("status") == "playing" and r.get("title"):
            return r
    # 3. Paused Spotify with a title (keeps cover art softly dimmed while paused)
    for r in rows:
        if r.get("is_spotify") and r.get("status") == "paused" and r.get("title"):
            return r
    return None


class MediaWatcher:
    """Polls Windows media sessions while the privacy curtain is down; emits on change."""

    def __init__(self, on_change: Callable[[dict | None], None], interval_s: float = 2.5):
        self.on_change = on_change
        self.interval_s = interval_s
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self._last_sig: tuple | None = None
        self._gone = 0                 # polls in a row with nothing playing
        self._sent_at = 0.0

    def start(self) -> None:
        if self._thread and self._thread.is_alive():
            return
        self._stop.clear()
        self._last_sig = None
        self._thread = threading.Thread(target=self._run, daemon=True, name="curtain-media")
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()
        t, self._thread = self._thread, None
        if t and t is not threading.current_thread():
            t.join(timeout=1.5)
        self._last_sig = None

    def _run(self) -> None:
        while not self._stop.is_set():
            try:
                before = _spotify_window()
                cur = active_media(now_playing(with_art=True))
                if self._stop.is_set():
                    return                     # the curtain went up while Windows was answering
                # Between two tracks Windows reports nothing for a moment: that isn't "stopped".
                self._gone = 0 if cur else self._gone + 1
                if self._gone == 1 and self._last_sig is not None:
                    self._stop.wait(1.0)
                    continue
                sig = None if not cur else (
                    cur.get("app"), cur.get("status"), cur.get("title"), cur.get("artist"),
                    cur.get("album"), int((cur.get("position_s") or 0) // 4),
                    int(cur.get("duration_s") or 0), bool(cur.get("art")),
                )
                # Said again every 10 s: an overlay that was still loading missed the first one.
                if sig != self._last_sig or (cur and time.monotonic() - self._sent_at > 10):
                    self._last_sig, self._sent_at = sig, time.monotonic()
                    self.on_change(cur)
            except Exception:
                before = None
            # Asking Windows starts a PowerShell; Spotify's window title is free to read, so a new
            # song is asked about at once instead of up to 3 s into it.
            until = time.monotonic() + self.interval_s
            while time.monotonic() < until and not self._stop.wait(0.25):
                if _spotify_window() != before:
                    break


def line(rows: list[dict]) -> str:
    """For the model and the user: one line per player."""
    return "\n".join(
        f"{r['app']}: {r['status']}"
        + (f", “{r['title']}”" if r["title"] else "")
        + (f" by {r['artist']}" if r["artist"] else "")
        for r in rows
    ) or "No player reports anything to Windows."


if __name__ == "__main__":
    import sys
    sys.stdout.reconfigure(encoding="utf-8")
    print(line(now_playing()))
