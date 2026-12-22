"""Captures encrypted at rest (D82): the databases and the screenshots.

- **Databases** (`ambient.db`, `jimmy.db`): SQLCipher, AES-256, write-ahead log included. The
  random key is in `captures.key` beside them, itself encrypted with Windows DPAPI: another Windows
  account, a stolen disk or a copied folder can't open it. A program running *as you* can; no
  at-rest encryption changes that.
- **Screenshots**: each file through DPAPI (~3 ms), same rule, and nothing extra to ship.
- **What was there before** is converted once, on first open: a copy is written, every table's rows
  counted against the original, its integrity checked, and only then does it take the original's
  place. Any doubt leaves the original as it was, and the next start tries again.
- **A key that can't be read** (an administrator reset the Windows password, the folder came from
  another PC) deletes nothing: the files are renamed `*.locked-<time>` and Jimmy starts fresh.

`encrypt_captures: false` in settings.json turns it off and converts back, the same way.
Open these files only through `connect()`. Not on Windows, or without the package: plain SQLite.
"""
from __future__ import annotations

import os
import shutil
import sqlite3
import threading
import time
from pathlib import Path

from . import install

try:
    from sqlcipher3 import dbapi2 as sc
except ImportError:
    sc = None

Error = (sqlite3.Error,) + ((sc.Error,) if sc else ())
KEY = "captures.key"
_PLAIN = b"SQLite format 3\0"
_DPAPI = bytes.fromhex("01000000d08c9ddf0115d1118c7a00c0")     # how every DPAPI blob begins
WAITS = (0.5, 2.0, 5.0, 0)
files = threading.Lock()       # held while a screenshot is rewritten or deleted: a rewrite must
                               # not bring back one that "forget" has just removed


class Locked(Exception):
    """Encrypted, and the key isn't readable here."""


def wanted() -> bool:
    return bool(sc and os.name == "nt" and install.settings().get("encrypt_captures", True))


# --- the key --------------------------------------------------------------------------------
def _key(folder: Path, create: bool) -> str:
    f = folder / KEY
    if not f.exists():
        if not create:
            raise Locked(f"{f.name} is missing")
        tmp = f.with_name(f"{KEY}.{os.getpid()}.tmp")
        with open(tmp, "wb") as h:
            h.write(install._dpapi(os.urandom(32), protect=True))
            h.flush()
            os.fsync(h.fileno())
        try:
            os.rename(tmp, f)              # Windows: fails if another process made one first
        except FileExistsError:
            os.remove(tmp)
    for wait in WAITS:                     # DPAPI can be briefly unavailable right after sign-in
        try:
            return install._dpapi(f.read_bytes(), protect=False).hex()
        except OSError:
            time.sleep(wait)
    raise Locked(f"Windows won't decrypt {f.name}")


# --- databases ------------------------------------------------------------------------------
def encrypted(path: str | Path) -> bool:
    try:
        with open(path, "rb") as h:
            head = h.read(16)
    except OSError:
        return False
    return bool(head) and head != _PLAIN


def _open(path: str, key: str | None, **kw):
    c = sc.connect(path, **kw)
    try:
        if key:
            c.execute("PRAGMA cipher_log_level = NONE")      # a wrong key raises; no need to print it too
            c.execute(f"PRAGMA key = \"x'{key}'\"")
        c.execute("SELECT count(*) FROM sqlite_master").fetchone()
    except BaseException:
        c.close()
        raise
    return c


def _tables(c) -> dict:
    names = [r[0] for r in c.execute("SELECT name FROM sqlite_master WHERE type = 'table'")]
    return {n: c.execute(f'SELECT count(*) FROM "{n}"').fetchone()[0] for n in names}


def _convert(path: str, key: str, encrypt: bool) -> bool:
    """Rewrite one database encrypted (or plain). True once the new file is in place."""
    tmp, name = f"{path}.converting", Path(path).name
    src = None
    try:
        need = os.path.getsize(path) * 2 + 50_000_000
        if shutil.disk_usage(Path(path).parent).free < need:
            raise OSError(f"needs {need / 1e6:.0f} MB free")
        Path(tmp).unlink(missing_ok=True)
        src = _open(path, None if encrypt else key, isolation_level=None, timeout=1)
        src.execute("PRAGMA locking_mode = EXCLUSIVE")
        # leaving WAL needs every other connection closed, which is what we want to know
        if src.execute("PRAGMA journal_mode = DELETE").fetchone()[0] != "delete":
            raise OSError("in use")
        src.execute("BEGIN EXCLUSIVE")
        src.execute("COMMIT")                              # the lock stays until close
        src.execute("ATTACH ? AS new KEY ?", (tmp, f"x'{key}'" if encrypt else ""))
        src.execute("SELECT sqlcipher_export('new')")
        src.execute("DETACH new")
        new = _open(tmp, key if encrypt else None)
        try:
            if _tables(new) != _tables(src) or new.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
                raise OSError("the copy doesn't match")
        finally:
            new.close()
        with open(tmp, "rb+") as h:
            os.fsync(h.fileno())
        src.close()
        src = None
        os.replace(tmp, path)
        print(f"[vault] {name} is now {'encrypted' if encrypt else 'plain'}")
        return True
    except (OSError, *Error) as exc:
        print(f"[vault] {name} left as it was, tried again next start: {type(exc).__name__}: {exc}")
        return False
    finally:
        if src is not None:
            src.close()
        try:
            Path(tmp).unlink(missing_ok=True)
        except OSError:
            pass


def _set_aside(path: Path, why: str) -> None:
    tag = f"locked-{time.strftime('%Y%m%d-%H%M%S')}"
    for ext in ("", "-wal", "-shm"):
        p = Path(f"{path}{ext}")
        if p.exists():
            os.rename(p, f"{path}.{tag}{ext}")
    k = path.parent / KEY
    try:
        _key(path.parent, create=False)
    except Locked:
        if k.exists():
            os.rename(k, f"{k}.{tag}")
    print(f"[vault] can't open {path.name} ({why}). Kept as {path.name}.{tag}; starting a new one")


def connect(path: str | Path, readonly: bool = False):
    """A connection to one of Jimmy's databases, rows by name, usable from any thread.
    `readonly` never creates, converts or sets anything aside: it raises instead."""
    path = str(path)
    if path == ":memory:":
        c = sqlite3.connect(path, check_same_thread=False)
        c.row_factory = sqlite3.Row
        return c
    p, enc = Path(path), encrypted(path)
    if enc and not sc:
        raise Locked(f"{p.name} is encrypted and the sqlcipher3 package is missing")
    if readonly:
        uri = f"{p.resolve().as_uri()}?mode=ro"
        c = (_open(uri, _key(p.parent, False), uri=True, check_same_thread=False) if enc
             else sqlite3.connect(uri, uri=True, check_same_thread=False))
        c.row_factory = sc.Row if enc else sqlite3.Row
        return c
    want = wanted()
    empty = not p.exists() or p.stat().st_size == 0
    if enc:
        try:
            key = _key(p.parent, create=False)
            _open(path, key).close()
        except (Locked, sc.DatabaseError) as exc:
            if isinstance(exc, sc.OperationalError):
                raise                                      # busy or unreadable, not a wrong key
            _set_aside(p, str(exc))
            enc, empty = False, True
        else:
            if not want:
                enc = not _convert(path, key, encrypt=False)
    if not enc and want and not empty:
        enc = _convert(path, _key(p.parent, create=True), encrypt=True)
    if enc or (empty and want):
        c = _open(path, _key(p.parent, create=True), check_same_thread=False)
        c.row_factory = sc.Row
        return c
    c = sqlite3.connect(path, check_same_thread=False)
    c.row_factory = sqlite3.Row
    return c


# --- screenshots ----------------------------------------------------------------------------
def write(path: str | Path, data: bytes) -> None:
    Path(path).write_bytes(install._dpapi(data, protect=True) if wanted() else data)


def read(path: str | Path) -> bytes:
    """The picture's own bytes, whether the file is encrypted or from before. OSError if it can't be."""
    raw = Path(path).read_bytes()
    return install._dpapi(raw, protect=False) if raw.startswith(_DPAPI) else raw


def convert_files(folder: Path, stop=lambda: False) -> int:
    """Screenshots from before (or after switching off), one at a time, oldest first. The marker
    says it's finished, so a normal start doesn't look inside thousands of files."""
    want = wanted()
    mark = Path(folder) / ".encrypted"
    if not Path(folder).is_dir() or os.name != "nt" or mark.exists() == want:
        return 0
    n = failed = 0
    for f in sorted(Path(folder).glob("*/*.jpg")):
        if stop():
            return n
        with files:
            try:
                raw = f.read_bytes()
                if raw.startswith(_DPAPI) == want:
                    continue
                at = f.stat()
                tmp = f.with_suffix(".tmp")
                tmp.write_bytes(install._dpapi(raw, protect=want))
                os.utime(tmp, ns=(at.st_atime_ns, at.st_mtime_ns))
                os.replace(tmp, f)
                n += 1
            except FileNotFoundError:
                pass                                       # forgotten meanwhile
            except OSError:
                failed += 1
        time.sleep(0.002)                                  # never in the way of a new capture
    if not failed:
        mark.touch() if want else mark.unlink(missing_ok=True)
    if n or failed:
        print(f"[vault] {n} screenshots {'encrypted' if want else 'decrypted'}"
              + (f", {failed} left for the next start" if failed else ""))
    return n
