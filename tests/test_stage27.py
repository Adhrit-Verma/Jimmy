"""D82: captures encrypted at rest (jimmy/vault.py), and a pause for as long as you say.

    .\\.venv\\Scripts\\python.exe tests\\test_stage27.py
"""
import re
import sqlite3
import sys
import tempfile
import traceback
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from ambient import ask, screen  # noqa: E402
from ambient.bus import PAUSE_OPEN_MS, ContextBus  # noqa: E402
from ambient.db import Store, now_ms  # noqa: E402
from jimmy import install, vault  # noqa: E402
from jimmy.memory import Memory  # noqa: E402

SECRET = "the merger closes on tuesday"


def _on_disk(folder: Path) -> bytes:
    return b"".join(p.read_bytes() for p in folder.rglob("*") if p.is_file())


def _setting(on: bool):
    install.settings = lambda: {**install.DEFAULTS, "encrypt_captures": on}


def _plain_db(folder: Path) -> Path:
    """A database as 2.2.5 left it."""
    _setting(False)
    p = folder / "ambient.db"
    with Store(p) as s:
        fid = s.add_frame(s.open_window(), "Notes", "Plan", ts=1000)
        s._write("INSERT INTO text_blocks(frame_id, source, text) VALUES (?,?,?)", (fid, "uia", SECRET))
    _setting(True)
    assert p.read_bytes()[:15] == b"SQLite format 3"
    return p


def _found(s: Store) -> int:
    return s.conn.execute("SELECT count(*) FROM text_fts WHERE text_fts MATCH 'merger'").fetchone()[0]


def test_new_databases_are_encrypted_wal_included():
    with tempfile.TemporaryDirectory() as d:
        d = Path(d)
        s, m = Store(d / "ambient.db"), Memory(d / "jimmy.db")
        fid = s.add_frame(s.open_window(), "Notes", SECRET)
        s._write("INSERT INTO text_blocks(frame_id, source, text) VALUES (?,?,?)", (fid, "uia", SECRET))
        m.remember(SECRET)
        assert (d / "ambient.db-wal").stat().st_size > 0 and b"merger" not in _on_disk(d), "readable while running"
        assert _found(s) == 1
        s.compact()
        s.close()
        m.conn.close()
        assert b"merger" not in _on_disk(d) and b"SQLite format" not in _on_disk(d)
        with Store(d / "ambient.db") as s:
            assert _found(s) == 1
        c = sqlite3.connect(d / "ambient.db")
        try:
            c.execute("SELECT * FROM frames")
            raise AssertionError("opened without the key")
        except sqlite3.DatabaseError:
            pass
        finally:
            c.close()


def test_an_old_database_is_converted_with_everything_in_it():
    with tempfile.TemporaryDirectory() as d:
        p = _plain_db(Path(d))
        with Store(p) as s:
            assert _found(s) == 1 and s.stats()["frames"] == 1
            s._write("INSERT INTO text_blocks(frame_id, source, text) VALUES (1,'uia','merger again')", ())
            assert _found(s) == 2, "the index still follows new text"
        assert vault.encrypted(p) and b"merger" not in _on_disk(Path(d))
        _setting(False)                                    # and back, when it's switched off
        with Store(p) as s:
            assert _found(s) == 2
        assert not vault.encrypted(p)
        _setting(True)


def test_a_conversion_in_doubt_changes_nothing():
    with tempfile.TemporaryDirectory() as d:
        p = _plain_db(Path(d))
        other = sqlite3.connect(p)                         # another program has it open
        other.execute("SELECT count(*) FROM frames").fetchone()
        with Store(p) as s:
            assert _found(s) == 1
        other.close()
        assert not vault.encrypted(p)
        for name, fake in (("_tables", lambda c, n=[0]: n.__setitem__(0, n[0] + 1) or dict(x=n[0])),
                           ("_open", None)):               # a copy that doesn't match; a failing disk
            real = getattr(vault, name)
            if fake is None:
                def fake(path, key, **kw):
                    if str(path).endswith(".converting"):
                        raise OSError("disk full")
                    return real(path, key, **kw)
            setattr(vault, name, fake)
            try:
                with Store(p) as s:
                    assert _found(s) == 1, name
            finally:
                setattr(vault, name, real)
            assert not vault.encrypted(p) and not list(Path(d).glob("*.converting*")), name
        with Store(p) as s:
            assert _found(s) == 1
        assert vault.encrypted(p), "the next start finishes it"


def test_a_lost_key_deletes_nothing():
    vault.WAITS = (0, 0)
    with tempfile.TemporaryDirectory() as d:
        d = Path(d)
        Memory(d / "jimmy.db").conn.close()
        with Store(d / "ambient.db") as s:
            s.add_frame(None, "Notes", SECRET)
        key = (d / vault.KEY).read_bytes()
        before = (d / "ambient.db").read_bytes()
        (d / vault.KEY).write_bytes(b"\1\0\0\0 from another PC")
        for bad in (lambda: vault.connect(d / "ambient.db", readonly=True),):
            try:
                bad()
                raise AssertionError("opened")
            except vault.Locked:
                assert (d / "ambient.db").exists(), "a reader sets nothing aside"
        with Store(d / "ambient.db") as s:
            assert s.stats()["frames"] == 0, "Jimmy still starts"
        Memory(d / "jimmy.db").conn.close()
        kept = [p for p in d.glob("ambient.db.locked-*")]
        assert len(kept) == 1 and kept[0].read_bytes() == before and list(d.glob("jimmy.db.locked-*"))
        assert list(d.glob("captures.key.locked-*"))
        old = Path(tempfile.mkdtemp(dir=d))                # the key turns up again: it opens
        (old / vault.KEY).write_bytes(key)
        (old / "ambient.db").write_bytes(before)
        with Store(old / "ambient.db") as s:
            assert s.stats()["frames"] == 1


def test_screenshots():
    img = np.full((90, 160, 3), 128, np.uint8)
    with tempfile.TemporaryDirectory() as d:
        thumbs = Path(d) / "thumbs"
        rel = screen.save_thumb(img, 1_700_000_000_000, thumbs)
        new = Path(d) / rel
        assert b"JFIF" not in new.read_bytes() and vault.read(new)[:2] == b"\xff\xd8"
        assert screen.read_thumb(new).shape == (90, 160, 3) and screen.read_thumb(Path(d) / "no.jpg") is None
        old = new.with_name("1.jpg")
        old.write_bytes(vault.read(new))
        gone = new.with_name("2.jpg")
        gone.write_bytes(vault.read(new))
        real = vault.install._dpapi

        def forget_meanwhile(data, protect):               # "forget" waits its turn, so nothing comes back
            assert vault.files.locked()
            return real(data, protect)
        vault.install._dpapi = forget_meanwhile
        try:
            assert vault.convert_files(thumbs) == 2
        finally:
            vault.install._dpapi = real
        assert b"JFIF" not in _on_disk(thumbs) and vault.read(old) == vault.read(new)
        assert vault.convert_files(thumbs) == 0, "once"
        _setting(False)
        assert vault.convert_files(thumbs) == 3 and old.read_bytes()[:2] == b"\xff\xd8"
        _setting(True)


def test_only_the_vault_opens_the_files():
    for p in [*(ROOT / "ambient").glob("*.py"), *(ROOT / "jimmy").glob("*.py")]:
        if p.name != "vault.py":
            hit = re.search(r"sqlite3\.connect|cv2\.imread|thumb\w*\W+.*read_bytes", p.read_text(encoding="utf-8"))
            assert not hit, f"{p.name}: {hit[0]}"


def test_pause_until_i_resume_survives_a_restart():
    assert ask.command("pause until I resume") == ("pause", -1)
    assert ask.command("pause for 15 minutes") == ("pause", 15.0) and ask.command("pause") == ("pause", None)
    assert ask.command("pause until friday") is None
    mem = Memory(":memory:")

    def bus():
        b = ContextBus.__new__(ContextBus)
        b.paused_until, b._intent_memory = 0, lambda: mem
        b._restore_pause()
        return b
    b = bus()
    assert b.paused_until == 0
    b.pause(-1, "pill")
    assert b.paused_until - now_ms() > PAUSE_OPEN_MS / 2
    b = bus()                                              # an update restarted Jimmy
    assert b.paused_until - now_ms() > PAUSE_OPEN_MS / 2, "still paused"
    b.resume("hotkey")
    assert bus().paused_until == 0
    b.pause(15, "pill")
    assert 14 * 60_000 < bus().paused_until - now_ms() <= 15 * 60_000
    app = (ROOT / "overlay" / "src" / "App.jsx").read_text(encoding="utf-8")
    assert '[-1, "Until I resume"]' in app and "365 * 86_400_000" in app


def test_a_lost_microphone_is_reopened_not_hammered():
    """2026-12-22: a headset went, the loop read a dead stream a million times a second, and the
    leak in each failed read took 38 GB and Windows' own window manager."""
    import queue
    import threading
    import time
    import types
    from ambient import audio
    log = []

    class Stream:
        def __init__(self, name):
            self.name = name

        def read(self, n, exception_on_overflow=False):
            log.append("read " + self.name)
            if self.name == "headset":
                raise OSError(-9988, "Stream closed")
            time.sleep(0.01)
            return bytes(n * 2)

        stop_stream = close = lambda self: None

    class PyAudio:
        def __init__(self):
            log.append("session")

        def open(self, **kw):
            return Stream(names[kw["input_device_index"]])

        get_format_from_width = lambda self, w: 8
        terminate = lambda self: log.append("end")

    names, tries = {0: "headset", 1: "laptop"}, []

    def pick(pa):
        tries.append(1)
        if len(tries) == 2:
            raise RuntimeError("nothing plugged in")
        return {"index": 0 if len(tries) == 1 else 1, "name": "m", "defaultSampleRate": 16000, "maxInputChannels": 1}
    real, wait = sys.modules.get("pyaudiowpatch"), audio.AUDIO_RETRY_S
    sys.modules["pyaudiowpatch"], audio.AUDIO_RETRY_S = types.SimpleNamespace(PyAudio=PyAudio), 0.05
    stop = threading.Event()
    try:
        t = audio._CaptureThread(pick, "mic", queue.Queue(), stop, threading.Event())
        t.start()
        end = time.monotonic() + 5
        while log.count("read laptop") < 3 and time.monotonic() < end:
            time.sleep(0.02)
    finally:
        stop.set()
        t.join(2)
        audio.AUDIO_RETRY_S = wait
        sys.modules.pop("pyaudiowpatch") if real is None else sys.modules.__setitem__("pyaudiowpatch", real)
    assert log.count("read headset") == 1, "one failed read, then let go"
    assert log.count("read laptop") >= 3 and t.error is None and not t.is_alive()
    assert log.count("session") == log.count("end") == 3


if __name__ == "__main__":
    real_settings = install.settings
    _setting(True)
    if not vault.wanted():
        print("skipped: needs Windows and sqlcipher3")
        sys.exit(0)
    tests = [v for k, v in list(globals().items()) if k.startswith("test_")]
    failed = 0
    for t in tests:
        try:
            t()
            print("ok ", t.__name__)
        except Exception:
            failed += 1
            print("FAIL", t.__name__)
            traceback.print_exc()
    print(f"\n{len(tests) - failed} of {len(tests)} checks passed")
    sys.exit(bool(failed))
