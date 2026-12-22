"""Stage 26 check: Spotify detection, cover art accent, CurtainMeter FFT/beat, and Curtain wiring.
No webcam, no network, no live Spotify needed.

    .venv\\Scripts\\python.exe tests\\test_stage26.py
"""
from __future__ import annotations

import io
import math
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from ambient import audio, media  # noqa: E402


def test_spotify_identification_and_priority():
    assert media.is_spotify_app("Spotify.exe")
    assert media.is_spotify_app("SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify")
    assert media.is_spotify_app(r"C:\Users\me\AppData\Roaming\Spotify\Spotify.exe")
    assert not media.is_spotify_app("chrome.exe")

    rows = [
        {"app": "Chrome", "is_spotify": False, "status": "playing", "title": "Video"},
        {"app": "Spotify", "is_spotify": True, "status": "playing", "title": "Midnight City"},
    ]
    assert media.active_media(rows)["app"] == "Spotify"

    paused_sp = [
        {"app": "Spotify", "is_spotify": True, "status": "paused", "title": "Paused Track"},
    ]
    assert media.active_media(paused_sp)["title"] == "Paused Track"

    other_play = [
        {"app": "Spotify", "is_spotify": True, "status": "paused", "title": "Paused Track"},
        {"app": "VLC", "is_spotify": False, "status": "playing", "title": "Lecture"},
    ]
    assert media.active_media(other_play)["app"] == "VLC"
    assert media.active_media([]) is None
    assert media._browser_has_spotify([("chrome.exe", "Midnight City - M83 • Spotify")], "Midnight City")


def test_spotify_window_fallback():
    assert media._parse_spotify_window_title("The Weeknd - Blinding Lights") == ("The Weeknd", "Blinding Lights")
    assert media._parse_spotify_window_title("Spotify Premium") is None
    assert media._parse_spotify_window_title("Spotify Free") is None
    assert media._parse_spotify_window_title("Advertisement") is None

    fb = media._spotify_window([("spotify.exe", "Daft Punk - Instant Crush")])
    assert fb and fb["is_spotify"] and fb["artist"] == "Daft Punk" and fb["title"] == "Instant Crush"
    merged = media._merge_spotify_fallback([], fb)
    assert len(merged) == 1 and merged[0]["title"] == "Instant Crush"

    empty_sp = [{"app": "Spotify", "is_spotify": True, "status": "unknown", "title": "", "artist": ""}]
    enriched = media._merge_spotify_fallback(empty_sp, fb)
    assert enriched[0]["title"] == "Instant Crush" and enriched[0]["status"] == "playing"


def test_accent_from_image_bytes():
    from PIL import Image
    img = Image.new("RGB", (64, 64), (20, 20, 24))
    for y in range(12, 52):
        for x in range(12, 52):
            img.putpixel((x, y), (29, 185, 84))  # Spotify green center with dark border
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    r, g, b = media.accent_from_image_bytes(buf.getvalue())
    assert g > r and g > b and g >= 150, (r, g, b)


def test_curtain_meter_fft_and_beat():
    sr = 48000
    n = 2048
    t = np.arange(n, dtype=np.float32) / sr

    silence, avg = audio.analyze_pcm(np.zeros(n, dtype=np.float32), sr, 0.0)
    assert silence["active"] is False and silence["level"] == 0.0 and silence["beat"] is False

    low = 0.25 * np.sin(2 * math.pi * 80.0 * t)
    mid = 0.25 * np.sin(2 * math.pi * 800.0 * t)
    high = 0.25 * np.sin(2 * math.pi * 5000.0 * t)

    l_out, _ = audio.analyze_pcm(low, sr, 0.0)
    m_out, _ = audio.analyze_pcm(mid, sr, 0.0)
    h_out, _ = audio.analyze_pcm(high, sr, 0.0)

    assert l_out["active"] and l_out["bass"] > l_out["mid"] and l_out["bass"] > l_out["high"], l_out
    assert l_out["beat"] is True, l_out
    assert m_out["mid"] > m_out["bass"] and m_out["mid"] > m_out["high"], m_out
    assert h_out["high"] > h_out["bass"] and h_out["high"] > h_out["mid"], h_out


def test_quiet_music_moves_the_curtain_as_much_as_loud():
    def level(vol):
        loud = 0.0
        for _ in range(5):
            gain, loud = audio.auto_gain(vol, loud)
        return vol * gain
    assert abs(level(0.13) - level(0.006)) < 0.02, (level(0.13), level(0.006))
    assert level(0.5) * 5 < 0.8, level(0.5)                # loud: `level` (rms * 5) isn't pinned at 1
    assert audio.auto_gain(0.0001, 0.0)[0] == 1.0          # noise isn't music
    gain, _ = audio.auto_gain(0.01, 0.13)                  # a quiet passage stays quiet
    assert gain < 1.1, gain


def test_a_new_song_is_asked_about_at_once():
    """Asking Windows is slow, so it's done every few seconds; Spotify's title says when to ask now."""
    import time
    title, asked, real = ["A"], [], (media.now_playing, media._spotify_window)
    media.now_playing = lambda with_art=False: asked.append(time.monotonic()) or []
    media._spotify_window = lambda windows=None: {"title": title[0]}
    w = media.MediaWatcher(lambda m: None, interval_s=30)
    try:
        w.start()
        time.sleep(0.4)
        title[0] = "B"
        t = time.monotonic()
        while len(asked) < 2 and time.monotonic() - t < 3:
            time.sleep(0.02)
        assert len(asked) == 2 and asked[1] - t < 1, asked
    finally:
        w.stop()
        media.now_playing, media._spotify_window = real


def test_clean_cover_art_trims_black_bars():
    import base64
    from PIL import Image
    # Simulated Spotify letterboxed thumbnail: solid black outer bars around vibrant coral square.
    img = Image.new("RGB", (120, 120), (0, 0, 0))
    for y in range(25, 95):
        for x in range(25, 95):
            img.putpixel((x, y), (244, 63, 94))
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    url, accent = media.clean_cover_art(buf.getvalue())
    assert url.startswith("data:image/jpeg;base64,"), url[:40]
    cleaned = Image.open(io.BytesIO(base64.b64decode(url.split(",", 1)[1])))
    assert cleaned.size == (320, 320), cleaned.size
    # Corner pixel must now be coral artwork, NOT black letterbox bar!
    cr, cg, cb = cleaned.getpixel((5, 5))
    assert cr > 180 and cg < 110, (cr, cg, cb)
    assert accent[0] > accent[1] and accent[0] > 180, accent


def test_bus_curtain_effects_lifecycle_and_wiring():
    curtain_jsx = (ROOT / "overlay" / "src" / "Curtain.jsx").read_text(encoding="utf-8")
    assert "function AmbientCard(" in curtain_jsx and "artGridRef" in curtain_jsx
    assert "const GAP = 18;" in curtain_jsx and "revealCanvas" not in curtain_jsx
    assert "rgba(13, 13, 16" not in curtain_jsx, "curtain corner UI should be frameless, not floating cards"
    app = (ROOT / "overlay" / "src" / "App.jsx").read_text(encoding="utf-8")
    assert 'import Curtain from "./Curtain.jsx"' in app
    assert 'ev.type === "curtain_audio"' in app and 'ev.type === "curtain_media"' in app
    assert 'ev.type === "curtain_weather"' in app
    main = (ROOT / "overlay" / "main.cjs").read_text(encoding="utf-8")
    assert 'name === "curtain"' in main and "fetchCurtainWeather" in main
    bus = (ROOT / "ambient" / "bus.py").read_text(encoding="utf-8")
    assert bus.count("def _sync_curtain_effects(") == 1
    assert "self._sync_curtain_effects(on)" in bus
    assert "self._sync_curtain_effects(False)" in bus
    media_src = (ROOT / "ambient" / "media.py").read_text(encoding="utf-8")
    assert "AsStreamForRead" in media_src and "$asR.Invoke(" in media_src
    assert "$st.Size -gt 0" not in media_src and "DataReader" not in media_src


if __name__ == "__main__":
    tests = [v for k, v in dict(globals()).items() if k.startswith("test_")]
    for t in tests:
        t()
        print(f"ok  {t.__name__}")
    print(f"\n{len(tests)} checks passed")
