"""D88 check: the pool that picks a model from what's true now, and plain Spotify requests without one.
No network: scripted providers and an invented window.

    .venv\\Scripts\\python.exe tests\\test_stage31.py
"""
from __future__ import annotations

import json
import os
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "tests"))
os.environ["JIMMY_DATA"] = tempfile.mkdtemp()          # never the real memory of speeds

import httpx  # noqa: E402

import ambient.agent as agent_mod  # noqa: E402
from ambient import act, config, direct  # noqa: E402
from ambient.agent import Agent  # noqa: E402
from jimmy import config as jcfg, install, llm  # noqa: E402
from jimmy.llm import LLM, LLMError  # noqa: E402
from jimmy.pool import Pool, usable  # noqa: E402

config.AUTO_GRACE_S = config.STEP_SHOW_S = 0
RIGHT = {"tool_calls": [{"id": "1", "function": {"name": "window_state", "arguments": '{"name":"Notepad","state":"minimize"}'}}]}


class World:
    """Providers as a dict: {provider: {model: (seconds, answer or error)}}."""

    def __init__(self, local="qwen", **there):
        self.there, self.now, self.asked, self.local = there, 1e6, [], local
        self.file = Path(tempfile.mkdtemp()) / "models.json"

    def pool(self):
        w = self

        class One:
            def __init__(self, p, m):
                self.p, self.m = p, m

            def chat_tools(self, *a, **k):
                w.asked.append(f"{self.p}:{self.m}")
                secs, out = (0, RIGHT) if self.p == "local" else w.there[self.p][self.m]
                time.sleep(secs)
                if isinstance(out, Exception):
                    raise out
                return out

            def chat_stream(self, *a, **k):
                self.chat_tools()
                yield from ("a ", "word")
        return Pool(One, lambda p: list(w.there[p]), lambda: list(w.there), lambda: w.local, w.file, lambda: w.now)


def settled(p):
    p.refresh_if_old()
    p.working.join(10)
    w = p.order()
    return w


def err(status=None, **k):
    e = LLMError(f"LLM HTTP {status}" if status else "LLM unreachable: ReadTimeout", status)
    for a, b in k.items():
        setattr(e, a, b)
    return e


def test_it_finds_out_what_there_is():
    jcfg.POOL_SEEDS = {"gemini": ("gone-flash",)}
    w = World(gemini={"new-flash-lite": (0.05, RIGHT), "old-flash": (0, err(404)), "gemini-9-pro": (0, RIGHT), "x-flash-image": (0, RIGHT)},
              groq={"quick-20b": (0, RIGHT), "wrong-8b": (0, {"content": "I would minimize it."})})
    p = w.pool()
    order = settled(p)
    assert order == ["groq:quick-20b", "gemini:new-flash-lite", "local:qwen"], order
    assert "gemini:gemini-9-pro" not in w.asked, "a model that may cost money is never tried"
    assert "gemini:gone-flash" not in p.models, "what the code guessed isn't there any more: dropped"
    assert p.models["groq:wrong-8b"]["right"] is False, "it answered, but didn't do it: never asked"
    n = len(w.asked)
    assert w.pool().order()[0] == "groq:quick-20b" and len(w.asked) == n, "remembered across a restart"
    w.there["groq"] = {"brand-new-20b": (0, RIGHT)}
    w.now += 25 * 3600
    assert settled(p)[0] == "groq:brand-new-20b", "a day later the retired one is gone and the new one is in"
    assert usable("openrouter", "a/b:free") and not usable("openrouter", "a/b")
    print("ok  D88: models found, tried and dropped by themselves; none that costs money")


def test_failures_rest_and_the_local_one_is_last():
    jcfg.POOL_SEEDS = {}
    w = World(a={"m1": (0, RIGHT), "m2": (0.02, RIGHT)}, b={"m3": (0.04, RIGHT)})
    p = w.pool()
    assert settled(p) == ["a:m1", "b:m3", "a:m2", "local:qwen"], "next to each other: different providers"
    w.there["a"]["m1"] = (0, err(429, retry_after=40.0))
    assert p.first(lambda c: c.chat_tools()) is RIGHT and w.asked[-2:] == ["a:m1", "b:m3"]
    assert "a:m1" not in p.order()
    w.now += 41
    w.there["a"]["m1"] = (0, RIGHT)
    assert p.order()[0] == "a:m1", "a used-up minute isn't held against it"
    for m in ("m1", "m2"):                            # the key stopped working: the whole provider goes
        w.there["a"][m] = (0, err(403))
    p.first(lambda c: c.chat_tools())
    p.models["b:m3"]["rest"] = w.now + 60
    p.first(lambda c: c.chat_tools())
    assert p.order() == ["local:qwen"] and p.view()["refused"] == {"a": "it doesn't accept the key"}
    assert p.first(lambda c: c.chat_tools()) is RIGHT and w.asked[-1] == "local:qwen", "nobody else: the one on this PC"
    assert "".join(p.stream(lambda c: c.chat_stream())) == "a word"
    p.local = None
    try:
        p.first(lambda c: c.chat_tools())
        raise AssertionError("nobody could answer")
    except LLMError as e:
        assert "no model" in str(e)
    print("ok  D88: each kind of failure rests its own time; a refused key rests its provider; the local model is last")


def test_a_slow_model_doesnt_hold_up_a_step():
    jcfg.POOL_SEEDS = {}
    w = World(a={"m1": (0, RIGHT)}, b={"m2": (0.01, RIGHT)})
    client = LLM(key="x", model="m", transport=httpx.MockTransport(lambda r: httpx.Response(500)))
    client.pool = w.pool()
    settled(client.pool)
    ag = Agent(client, {})
    w.there["a"]["m1"] = (4, RIGHT)                   # it was the quickest; now it hangs
    t = agent_mod.Task("x", [{"role": "user", "content": "x"}], [])
    t0 = time.monotonic()
    msg, model, slow = ag._think(t)
    assert msg is RIGHT and model == "b:m2" and slow and time.monotonic() - t0 < 2.6, (model, time.monotonic() - t0)
    old, agent_mod.LOCAL_AFTER_S = agent_mod.LOCAL_AFTER_S, 2
    w.there["b"]["m2"] = (4, RIGHT)                   # every cloud model hangs: the local one, not 45 s of thinking
    t0 = time.monotonic()
    assert ag._think(t)[1] in ("local:qwen", "a:m1") and time.monotonic() - t0 < 4.5
    w = World(**{x: {"m": (0.01, RIGHT)} for x in "abcde"})
    client.pool = w.pool()
    settled(client.pool)
    for x in "abcde":
        w.there[x]["m"] = (9, RIGHT)
    w.asked.clear()
    agent_mod.LOCAL_AFTER_S = 5
    t0 = time.monotonic()
    assert ag._think(t)[1] == "local:qwen" and time.monotonic() - t0 < 7 and len(w.asked) == 4, w.asked     # 3 cloud, then local
    agent_mod.LOCAL_AFTER_S = old
    print("ok  D88: a hanging model is passed after its usual time; all of them hanging ends at the local one")


def test_the_client_uses_the_pool_and_says_how_long():
    r = httpx.Response(429, headers={"retry-after": "7"}, text="slow down")
    assert LLM._fail(r).retry_after == 7
    g = LLM._fail(httpx.Response(429, text='{"quotaId":"GenerateRequestsPerDayPerProject","retryDelay": "31s"}' + " " * 400))
    assert g.daily and g.retry_after == 3600
    body = llm._pool_client("groq", "openai/gpt-oss-120b")._body([], False, 500, 0)
    assert "chat_template_kwargs" not in body and body["reasoning_effort"] == "low"
    saved, llm.api_key = llm.api_key, lambda env=None: "k"
    try:
        os.environ.pop("JIMMY_PROVIDER", None)
        assert "openai" not in llm.pool_providers() and {"gemini", "groq", "nvidia", "openrouter"} <= set(llm.pool_providers())
        install.save_settings({"provider": "openai", "brains_off": ["gemini"]})
        assert "openai" in llm.pool_providers() and "gemini" not in llm.pool_providers(), "paid only when chosen; off is off"
    finally:
        llm.api_key = saved
        install.save_settings({"provider": "", "brains_off": []})
    print("ok  D88: waits as long as the provider says; OpenAI only if chosen; 'Don't use' is kept")


def T(name, y, can=("invoke",), kind="ButtonControl"):
    return act.Target(name, kind, (10, y, 110, y + 20), frozenset(can), hwnd=1, uia_name=name)


def test_spotify_without_a_model():
    for text, want in (("maximize Spotify and play the song", [("window", "maximize"), ("media", "play")]),
                       ("play the Spotify", [("media", "play")]), ("pause the music", [("media", "pause")]),
                       ("next song", [("media", "next")]), ("play the next song", [("media", "next")]),
                       ("skip this song", [("media", "next")]), ("minimise chrome", [("window", "minimize")])):
        got = [(p["do"], p["value"] or p["name"]) for p in direct.parts(text)]
        assert got == want, (text, got)
    for text in ("play Shape of You", "play some jazz on Spotify", "stop the timer", "minimize distractions while I work"):
        assert not any(p and p["do"] in ("media", "window") for p in direct.parts(text)), text

    class Nobody:
        def chat_tools(self, *a, **k):
            raise AssertionError("no model is needed for this")
    did, front = [], ["chrome.exe"]
    bar = [T("Home", 5), T("Play", 300), T("Previous", 900), T("Play", 900), T("Next", 900)]

    def state(name, s):
        did.append((name, s))
        return f"{s} {name}"

    def focus(name):
        did.append(("focus", name))
        front[0] = "Spotify.exe"
        return f"Switched to {name}."
    env = {"window": lambda: (front[0], "Liked Songs", None), "controls": lambda: bar if front[0] == "Spotify.exe" else [], "status": lambda: "",
           "wiki_index": lambda: "", "lists": lambda: "", "conversation": lambda: "", "cursor": lambda t, a: None, "progress": lambda s: None,
           "open_apps": lambda: ["Google Chrome", "Spotify"], "window_state": state, "focus_window": focus,
           "perform": lambda t, x: did.append((t.name, t.rect[1])) or f"Pressed “{t.name}”."}
    out = Agent(Nobody(), env).start("Maximize Spotify and play the song")
    assert did == [("Spotify", "maximize"), ("focus", "Spotify"), ("Play", 900)] and out.kind == "done", (did, out)
    front[0] = "Spotify.exe"                          # only for the player's button: another twin still asks
    bar.append(T("Save", 40)); bar.append(T("Save", 60))
    from ambient import policy
    t = agent_mod.Task("press save", [], bar)
    t.player = bar[3]
    assert policy.sure("click", {}, bar[3], t)[0] and not policy.sure("click", {}, bar[5], t)[0]
    did.clear()
    bar[3] = T("Pause", 900)
    out = Agent(Nobody(), env).start("play the music")
    assert not did and "already playing" in out.say, (did, out)
    print("ok  D88: 'maximize Spotify and play the song' in code: the player's own button, and not when it's playing")


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_") and callable(fn):
            fn()
    print("\nstage 31: all checks passed")
