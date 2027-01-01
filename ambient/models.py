"""D86: the speech models Jimmy can use, which version is here, and updating them from Settings.

`models.json` (in the repo) is the list: each model with the exact revision that was tested. Jimmy
ships a copy and asks GitHub for the newest one, so a better model can be offered without a new
Jimmy; it never takes "whatever is latest" from the model's own page. A download is loaded and
tried on a second of silence before it replaces the old one, and the old one stays if that fails.
"""
from __future__ import annotations

import json
import os
import re
import shutil
import threading
import time
from pathlib import Path

LIST = Path(__file__).with_name("models.json")
LIST_URL = "https://raw.githubusercontent.com/Adhrit-Verma/Jimmy/main/ambient/models.json"
FILES = ["config.json", "preprocessor_config.json", "model.bin", "tokenizer.json", "vocabulary.*"]
_NEWER: dict = {"list": None, "at": 0.0}
_BUSY = threading.Lock()


def _valid(d) -> list[dict]:
    """The entries of a list that make sense; this is a file from the network."""
    out = []
    for m in d.get("speech", []) if isinstance(d, dict) else []:
        if (isinstance(m, dict) and re.fullmatch(r"[\w.-]{2,40}", str(m.get("id", "")))
                and re.fullmatch(r"[\w.-]+/[\w.-]+", str(m.get("repo", "")))
                and re.fullmatch(r"[0-9a-f]{40}", str(m.get("revision", "")))):
            out.append({"id": m["id"], "repo": m["repo"], "revision": m["revision"], "name": str(m.get("name", m["id"]))[:60],
                        "about": str(m.get("about", ""))[:160], "bytes": int(m.get("bytes") or 0)})
    return out


def known() -> list[dict]:
    if _NEWER["list"]:
        return _NEWER["list"]
    return _valid(json.loads(LIST.read_text(encoding="utf-8")))


def check(fetch=None) -> str:
    """Ask GitHub for the newest list; "" or why it couldn't."""
    def get() -> bytes:
        from urllib.request import urlopen
        with urlopen(LIST_URL, timeout=10) as r:
            return r.read(200_000)
    try:
        got = _valid(json.loads((fetch or get)()))
        if not got:
            return "the list was empty"
        _NEWER.update(list=got, at=time.time())
        return ""
    except Exception as exc:
        return f"couldn't reach GitHub ({type(exc).__name__})"


def _hub() -> Path:
    return Path(os.environ.get("HF_HOME") or Path.home() / ".cache" / "huggingface") / "hub"


def _folder(repo: str) -> Path:
    return _hub() / ("models--" + repo.replace("/", "--"))


def _here(repo: str) -> str:
    """The revision in use, "" if the model isn't here (or only half of it)."""
    f = _folder(repo)
    try:
        rev = (f / "refs" / "main").read_text(encoding="utf-8").strip()
    except OSError:
        return ""
    return rev if (f / "snapshots" / rev / "model.bin").exists() else ""


def path_of(name: str) -> str | None:
    """The folder of an installed model, so loading it never asks the network. None: not here."""
    m = next((m for m in known() if m["id"] == name), None)
    rev = _here(m["repo"]) if m else ""
    return str(_folder(m["repo"]) / "snapshots" / rev) if rev else None


def view(using: str = "") -> dict:
    out = []
    for m in known():
        rev = _here(m["repo"])
        out.append({k: m[k] for k in ("id", "name", "about", "bytes")}
                   | {"installed": bool(rev), "update": bool(rev) and rev != m["revision"], "using": m["id"] == using,
                      "version": (rev or m["revision"])[:7]})
    return {"models": out, "checked": int(_NEWER["at"] * 1000), "busy": _BUSY.locked()}


def fetch(model_id: str, progress=lambda done, total: None, download=None, trial=None) -> str:
    """Download (or update) one model and make it the one here. Returns its folder; raises with a
    line for the user. The old version is untouched until the new one has loaded."""
    m = next((m for m in known() if m["id"] == model_id), None)
    if m is None:
        raise RuntimeError("There's no such model")
    if not _BUSY.acquire(blocking=False):
        raise RuntimeError("Another model is downloading")
    try:
        folder, old = _folder(m["repo"]), _here(m["repo"])
        if old == m["revision"]:
            return str(folder / "snapshots" / old)
        path = _download(m, FILES, m["bytes"] * 1.2, progress, download)
        try:
            (trial or _trial)(path)
        except Exception as exc:
            raise RuntimeError(f"The new version didn't load ({type(exc).__name__}); keeping the old one") from exc
        (folder / "refs").mkdir(parents=True, exist_ok=True)
        (folder / "refs" / "main").write_text(m["revision"], encoding="utf-8")
        return path
    finally:
        _BUSY.release()


def _download(m: dict, files: list[str], room: float, progress, download=None) -> str:
    """The files of one exact revision, with progress; the folder they're in."""
    folder = _folder(m["repo"])
    if m["bytes"] and shutil.disk_usage(_hub().anchor or ".").free < room:
        raise RuntimeError("There isn't enough space on that drive")
    if download is None:
        from huggingface_hub import snapshot_download as download
    from .storage import _size
    before, box = _size(folder), {}

    def go() -> None:
        try:
            box["path"] = download(m["repo"], revision=m["revision"], allow_patterns=files)
        except Exception as exc:
            box["error"] = f"The download stopped ({type(exc).__name__})"
    t = threading.Thread(target=go, daemon=True, name="model-download")
    t.start()
    while t.is_alive():
        progress(max(0, _size(folder) - before), m["bytes"])
        t.join(0.7)
    if "error" in box:
        raise RuntimeError(box["error"])
    return box["path"]


def local() -> dict:
    """D100: the offline brain, one tested version. Not taken from GitHub's list: a different one
    must be measured with Jimmy's own tests first, so it comes with a release."""
    return json.loads(LIST.read_text(encoding="utf-8"))["local"][0]


def fetch_local(progress=lambda done, total: None, download=None, core=None) -> None:
    """Download the offline brain, hand it to Ollama, and use it once it answers a trial request.
    Raises with a line for the user; whatever answered before stays until then."""
    from jimmy import install
    if core is None:
        from jimmy import core
    version, m = core.ollama_version(), local()
    if not version:
        raise RuntimeError("Ollama isn't running. Start it, or install it from ollama.com")
    if core.ollama_too_old(version):
        raise RuntimeError(f"Your Ollama is too old for it ({version}). Update Ollama first, from ollama.com")
    if not _BUSY.acquire(blocking=False):
        raise RuntimeError("Another model is downloading")
    try:
        # Ollama keeps its own copy: twice the space until the download is deleted below, unless it was
        # in the user's own Hugging Face folder before Jimmy came.
        mine = install.INSTALLED or not _folder(m["repo"]).exists()
        path = _download(m, m["files"], m["bytes"] * 2.1, progress, download)
        progress(m["bytes"], m["bytes"])
        try:
            core.add_local([str(Path(path) / f) for f in m["files"]])
        except core.LLMError as exc:
            raise RuntimeError(f"It didn't work here: {exc}") from exc
        install.save_settings({"local_brain": True})
        core.use_local()
        if mine:
            shutil.rmtree(_folder(m["repo"]), ignore_errors=True)
    finally:
        _BUSY.release()


def _trial(path: str) -> None:
    """Does it load and decode? On the processor, so the one in use keeps its place on the GPU."""
    import numpy as np
    from faster_whisper import WhisperModel
    list(WhisperModel(path, device="cpu", compute_type="int8").transcribe(np.zeros(16000, np.float32), language="en")[0])


def tidy(using_path: str = "") -> int:
    """Delete versions nothing points to any more; bytes freed. After the new one is in use."""
    freed = 0
    for m in known():
        rev, folder = _here(m["repo"]), _folder(m["repo"])
        if not rev:
            continue
        old = [d for d in (folder / "snapshots").iterdir() if d.name != rev and str(d) != using_path]
        if not old:
            continue
        from huggingface_hub import scan_cache_dir
        plan = scan_cache_dir(_hub()).delete_revisions(*[d.name for d in old])
        freed += plan.expected_freed_size
        plan.execute()
    return freed
