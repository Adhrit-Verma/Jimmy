"""D100 check: the offline brain. Ollama is mocked; nothing is downloaded.

    .venv\\Scripts\\python.exe tests\\test_stage36.py
"""
from __future__ import annotations

import json
import os
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
_TMP = Path(tempfile.mkdtemp())
os.environ.update(JIMMY_DATA=str(_TMP / "data"), HF_HOME=str(_TMP / "hf"), JIMMY_POOL="0")

import httpx  # noqa: E402

from ambient import models  # noqa: E402
from jimmy import config, core, install, llm  # noqa: E402


def ollama(right: bool = True, seen: list | None = None):
    """An invented Ollama: keeps blobs, makes the model, and answers the trial right or wrong."""
    blobs: set[str] = set()

    def h(req: httpx.Request) -> httpx.Response:
        p = req.url.path
        seen is not None and seen.append((req.method, p))
        if p == "/api/version":
            return httpx.Response(200, json={"version": "0.40.13"})
        if p.startswith("/api/blobs/"):
            if req.method == "HEAD":
                return httpx.Response(200 if p in blobs else 404)
            req.read()
            blobs.add(p)
            return httpx.Response(201)
        if p == "/api/create":
            b = json.loads(req.read())
            assert b["model"] == "jimmy-local" and len(b["files"]) == 2 and b["parameters"]["num_ctx"] == config.LOCAL_BRAIN_CTX, b
            return httpx.Response(200, json={"status": "success"})
        if p == "/v1/chat/completions":
            b = json.loads(req.read())
            assert b["reasoning_effort"] == "none" and b["model"] == "jimmy-local", "no thinking: it would eat the whole answer"
            args = {"name": "Notepad", "state": "minimize" if right else "close"}
            return httpx.Response(200, json={"choices": [{"message": {"content": "", "tool_calls": [
                {"id": "1", "type": "function", "function": {"name": "window_state", "arguments": json.dumps(args)}}]}}]})
        return httpx.Response(200, json={})
    return httpx.MockTransport(h)


def files() -> list[str]:
    out = []
    for n in ("a.gguf", "b.gguf"):
        (_TMP / n).write_bytes(n.encode())
        out.append(str(_TMP / n))
    return out


def test_ollama_gets_the_files_and_must_answer_right():
    seen: list = []
    llm.add_local(files(), transport=ollama(seen=seen))
    assert sum(m == "POST" and "/blobs/" in p for m, p in seen) == 2 and ("DELETE", "/api/delete") not in seen, seen
    seen.clear()
    try:
        llm.add_local(files(), transport=ollama(right=False, seen=seen))
        raise AssertionError("a wrong answer must not pass")
    except llm.LLMError as exc:
        assert "trial" in str(exc) and ("DELETE", "/api/delete") in seen, (exc, seen)
    assert llm.ollama_version(ollama()) == "0.40.13"
    assert llm.ollama_too_old("0.32.13") and llm.ollama_too_old("") and not llm.ollama_too_old("0.40.6") and not llm.ollama_too_old("1.0")
    print("ok  the offline brain is used only after one right answer, and taken out again otherwise")


class FakeCore:
    LLMError = llm.LLMError
    ollama_too_old = staticmethod(llm.ollama_too_old)

    def __init__(self, version="0.40.13", works=True):
        self.version, self.works, self.used = version, works, False

    def ollama_version(self):
        return self.version

    def add_local(self, paths):
        assert [Path(p).name for p in paths] == models.local()["files"]
        if not self.works:
            raise llm.LLMError("no")

    def use_local(self):
        self.used = True


def test_getting_it_says_what_is_wrong_and_changes_nothing_until_it_works():
    m = models.local()
    assert len(m["revision"]) == 40 and m["bytes"] > 1e9, "one exact version"
    folder = models._folder(m["repo"])

    def download(repo, revision, allow_patterns):
        assert revision == m["revision"] and allow_patterns == m["files"]
        d = folder / "snapshots" / revision
        d.mkdir(parents=True, exist_ok=True)
        return str(d)
    for fake, says in ((FakeCore(version=""), "isn't running"), (FakeCore(version="0.32.13"), "too old"), (FakeCore(works=False), "didn't work")):
        try:
            models.fetch_local(download=download, core=fake)
            raise AssertionError(says)
        except RuntimeError as exc:
            assert says in str(exc) and not fake.used and not install.settings()["local_brain"], exc
    import shutil
    shutil.rmtree(folder, ignore_errors=True)
    good = FakeCore()
    models.fetch_local(download=download, core=good)
    assert good.used and install.settings()["local_brain"] and not folder.exists(), "Ollama has its copy; ours goes"
    models._BUSY.acquire(blocking=False) and models._BUSY.release()
    print("ok  too old, not running or broken: said plainly, and the old model stays")


def test_everything_local_follows_and_it_looks_last():
    old = config.LOCAL_MODEL, config.LOCAL_TOOLS_MODEL
    cards, other = llm.local_llm(), llm.local_llm("bge-m3")
    j = core.Jimmy.__new__(core.Jimmy)
    j.llm = llm.LLM(key="x", model="m", base_url="http://cloud.invalid/v1")
    try:
        config.LOCAL_MODEL = "qwen2.5:3b"
        assert not [m for m in j._eyes() if m.startswith("local:")], "the old local model can't see"
        llm.use_local()
        assert cards.model == "jimmy-local" and other.model == "bge-m3", "the cards client follows, the embedder doesn't"
        assert j._eyes()[-1] == "local:jimmy-local" and len(j._eyes()) > 1, "your PC's own eyes come last"
        asked = []

        class Eye:
            def __init__(self, name): self.name = name
            def chat(self, *a, **k):
                asked.append(self.name)
                if not self.name.startswith("local:"):
                    raise llm.LLMError("down", 503)
                return "A schedule."
            def close(self): pass
        j._eye = Eye
        config_budget, config.VISION_BUDGET_S = config.VISION_BUDGET_S, -1
        try:
            assert j.look("data:,", "what is it?") == "A schedule." and asked == ["local:jimmy-local"], asked
        finally:
            config.VISION_BUDGET_S = config_budget
    finally:
        config.LOCAL_MODEL, config.LOCAL_TOOLS_MODEL = old
    body = llm.LLM(key="x", model="m", base_url="http://cloud.invalid/v1")._body([], False, 10, 0.0, False)
    assert "reasoning_effort" not in body, "only Ollama gets that switch"
    print("ok  cards, offline answers and offline eyes all move to it; online eyes still go first")


if __name__ == "__main__":
    test_ollama_gets_the_files_and_must_answer_right()
    test_getting_it_says_what_is_wrong_and_changes_nothing_until_it_works()
    test_everything_local_follows_and_it_looks_last()
    print("3 checks passed")
