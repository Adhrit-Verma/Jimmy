"""D88: which model answers, decided from what's true now, not from a list in the code.

Free models are retired, overloaded and rate-limited without notice (on 2026-12-24 one hung, its
"backup" had been retired and pointed back at it, and Jimmy thought for 45 seconds). So: every
provider with a key is asked which models it has today, each new one is given one invented request,
and every real call is remembered: how long it took, whether it failed, how. The next request goes
to the one expected to answer soonest, a failing one rests, and a local model is always last.

Names and numbers only, in `models.json`. No HTTP here: jimmy/llm.py is the only client.
"""
from __future__ import annotations

import json
import re
import sys
import threading
import time
from typing import Callable, Iterator

from . import config

FILE = config.DATA_DIR / "models.json"
FRESH_S = 24 * 3600            # how often the providers are asked what they have
PROBES = 6                     # new models tried per provider and round: free tiers count requests
FAIL_COST_S = 8.0              # what a certain failure is worth, in seconds of waiting
UNKNOWN_S = 6.0                # a model nobody has timed yet, before its trial
MAX_ORDER = 6                  # models one request may go through before the local one

# Not for chat: skipped so no request is spent on them. What's left is judged by its trial.
_OTHER = re.compile(r"embed|rerank|guard|safety|parse|reward|whisper|tts|orpheus|image|live|audio|transcri|translat|robot|"
                    r"starcoder|codestral|-base\b|\bbase-|deplot|fuyu|kosmos|omni|computer|banana|detector|ocr|veo|imagen|lyria|aqa|compound|latest|preview|decision|vision|-vl", re.I)
_QUICK = re.compile(r"flash|lite|lightning|bolt|instant|mini|small|nano|\b[2-9]b\b|20b|2\db|3\db", re.I)
# A Google key may have billing on, and then every model costs money. Only the ones Google's price
# page calls free of charge (2026-12-24) are ever picked without being asked for.
_GOOGLE_FREE = re.compile(r"flash|helium|hydrogen", re.I)

# One invented request with one right answer: is it there, does it call tools, how fast.
TRIAL = [{"role": "system", "content": "You control a Windows PC for its user. Do what they ask by calling one tool."},
         {"role": "user", "content": "Open windows: Slack, Notepad, Chrome.\nThe user says: get the notepad window out of my way, "
                                     "but don't close it"}]
TRIAL_TOOLS = [{"type": "function", "function": {"name": n, "description": d, "parameters": {
    "type": "object", "properties": {k: {"type": "string"} for k in p}, "required": list(p)}}} for n, d, p in (
        ("window_state", "Set a window's state: minimize, maximize or restore.", ("name", "state")),
        ("close_app", "Close an app.", ("name",)), ("open_app", "Open an app.", ("name",)), ("reply", "Answer in words.", ("text",)))]


def right(msg: dict) -> bool:
    try:
        f = msg["tool_calls"][0]["function"]
        a = json.loads(f["arguments"])
        return f["name"] == "window_state" and "notepad" in a["name"].lower() and a["state"].lower().startswith("minimi")
    except (KeyError, IndexError, TypeError, ValueError, AttributeError):
        return False


# D96: who is being asked, and who answered, for the thread that waits: the pill shows it. Set by the
# request's own thread, so a trial or a nightly job in another one never shows.
watch = threading.local()


def _tell(mid: str, answered: bool) -> None:
    if fn := getattr(watch, "fn", None):
        fn(mid, answered)


_BY = {"gemini": "Google", "nvidia": "NVIDIA", "openai": "OpenAI", "groq": "Groq", "openrouter": "OpenRouter", "local": "this PC"}


def label(mid: str) -> tuple[str, str]:
    """"gemini:gemini-3.5-flash-lite" -> ("Gemini 3.5 Flash Lite", "Google")."""
    provider, _, name = mid.partition(":")
    parts = [w for w in re.split(r"[-_:]", name.split("/")[-1]) if not re.fullmatch(r"a\d+b|instruct|it|free|latest|\d{4,}|8k", w, re.I)]
    return " ".join(w.upper() if re.fullmatch(r"\d+b|gpt|oss|glm", w, re.I) else w[:1].upper() + w[1:] for w in parts), _BY.get(provider, provider)


class Pool:
    """`client(provider, model)` makes a one-model client; `listing(provider)` its models today."""

    def __init__(self, client: Callable, listing: Callable, providers: Callable[[], list[str]], local: Callable[[], str | None],
                 file=FILE, clock: Callable[[], float] = time.time):
        self._make, self._listing, self._providers, self._local, self.file, self.clock = client, listing, providers, local, file, clock
        self.lock = threading.RLock()
        self.clients: dict[str, object] = {}
        self.refused: dict[str, str] = {}              # provider -> why its key doesn't work
        self.working: threading.Thread | None = None
        try:
            d = json.loads(file.read_text(encoding="utf-8"))
            self.models = {k: v for k, v in d["models"].items() if isinstance(v, dict)}
            self.asked_at, self.local = float(d.get("asked_at") or 0), d.get("local")
        except (OSError, ValueError, KeyError, TypeError, AttributeError):
            self.models, self.asked_at, self.local = {}, 0.0, None
        for p, names in config.POOL_SEEDS.items():     # so the first request needn't wait for the round
            for m in names:
                self.models.setdefault(f"{p}:{m}", {})

    # --- what's known ---------------------------------------------------------------------------
    def expected(self, mid: str) -> float:
        """Seconds this model is likely to cost: its usual time, plus what its failures cost."""
        m = self.models.get(mid, {})
        secs = m.get("secs")
        if secs is None:
            secs = UNKNOWN_S - (2 if _QUICK.search(mid) else 0) - ("lite" in mid)
        return secs + FAIL_COST_S * m.get("fails", 0.0) + (0 if m.get("right", True) else 60)

    def resting(self, mid: str) -> bool:
        return self.models.get(mid, {}).get("rest", 0) > self.clock() or mid.split(":", 1)[0] in self.refused

    def order(self) -> list[str]:
        """Who to ask, best first. Neighbours are from different providers where they can be:
        when one provider is down, all its models are. The local model is always last."""
        self.refresh_if_old()
        with self.lock:
            on = set(self._providers())
            left = sorted((m for m in self.models if m.split(":", 1)[0] in on and not self.resting(m)
                           and self.models[m].get("right", True)), key=self.expected)
            out: list[str] = []
            while left and len(out) < MAX_ORDER:
                last = out[-1].split(":", 1)[0] if out else ""
                nxt = next((m for m in left if m.split(":", 1)[0] != last and self.expected(m) < self.expected(left[0]) + 4), left[0])
                out.append(nxt)
                left.remove(nxt)
            if self.local:
                out.append(f"local:{self.local}")
            return out

    def patience(self, mid: str) -> float:
        """How long to wait for this model before asking the next one as well."""
        secs = self.models.get(mid, {}).get("secs")
        return min(4.0, max(1.5, 1.8 * (1.5 if secs is None else secs)))

    # --- what happened ----------------------------------------------------------------------------
    def ok(self, mid: str, secs: float) -> None:
        with self.lock:
            m = self.models.setdefault(mid, {})
            m["secs"] = round(secs if m.get("secs") is None else 0.6 * m["secs"] + 0.4 * secs, 2)
            m["fails"], m["strikes"], m["rest"] = round(0.7 * m.get("fails", 0.0), 3), 0, 0
            m["used"] = int(self.clock())
            m.pop("why", None)
            self.refused.pop(mid.split(":", 1)[0], None)
        self.save()

    def fail(self, mid: str, exc: Exception) -> None:
        """Rest it for as long as this kind of failure lasts."""
        status, now, p = getattr(exc, "status", None), self.clock(), mid.split(":", 1)[0]
        with self.lock:
            m = self.models.setdefault(mid, {})
            m["strikes"] = n = m.get("strikes", 0) + 1
            if status == 429:                          # not its fault: it's used up for a while
                rest = getattr(exc, "retry_after", None) or (3600 if getattr(exc, "daily", False) else 30 * 2 ** min(n - 1, 5))
            elif status in (401, 403):
                rest = 6 * 3600
                m["refused"] = now
                if sum(v.get("refused", 0) > now - 6 * 3600 for k, v in self.models.items() if k.startswith(p + ":")) >= 2:
                    self.refused[p] = "it doesn't accept the key"
            elif status in (400, 404, 410, 422):       # retired, or not for this account
                rest = 3 * 24 * 3600
            else:                                      # overloaded, slow, empty, unreachable
                rest = min(3600, 20 * 2 ** (n - 1))
                m["fails"] = round(0.7 * m.get("fails", 0.0) + 0.3, 3)
            m["rest"], m["why"] = now + rest, f"HTTP {status}" if status else str(exc)[:80]
        if p != "local":
            print(f"[brain] {mid}: {m['why']!r}; resting {rest / 60:.0f} min", file=sys.stderr, flush=True)
        self.save()

    def save(self) -> None:
        with self.lock:
            text = json.dumps({"asked_at": self.asked_at, "local": self.local, "models": self.models}, indent=1)
            try:
                self.file.parent.mkdir(parents=True, exist_ok=True)
                tmp = self.file.with_suffix(".tmp")
                tmp.write_text(text, encoding="utf-8")
                tmp.replace(self.file)
            except OSError:
                pass                                   # only a memory of speeds

    # --- what there is ------------------------------------------------------------------------------
    def refresh_if_old(self, force: bool = False) -> None:
        with self.lock:
            busy = self.working and self.working.is_alive()
            if busy or not (force or self.clock() - self.asked_at > FRESH_S):
                return
            self.asked_at = self.clock()
            self.working = threading.Thread(target=self.refresh, daemon=True, name="models")
            self.working.start()

    def reset(self) -> None:
        """A key was added or removed: everything held against a provider is forgotten."""
        with self.lock:
            self.refused.clear()
            self.clients.clear()
            for m in self.models.values():
                m["rest"] = m["refused"] = m["strikes"] = 0
        self.refresh_if_old(force=True)

    def refresh(self) -> None:
        """Ask every provider what it has, drop what's gone, and try the new ones."""
        self.local = self._local()

        def one(p: str) -> None:
            try:
                names = [n for n in self._listing(p) if usable(p, n)]
            except Exception as exc:
                print(f"[brain] {p}: can't list its models ({str(exc)[:80]!r})", file=sys.stderr, flush=True)
                return
            ids = {f"{p}:{n}" for n in names}
            with self.lock:
                for k in [k for k in self.models if k.startswith(p + ":") and k not in ids]:
                    del self.models[k]                 # no longer offered
                for k in ids:
                    self.models.setdefault(k, {})
                new = sorted((k for k in ids if self.models[k].get("secs") is None and not self.resting(k)), key=self.expected)
            left = iter(new[:PROBES])

            def tries() -> None:                       # three at once: a hung one doesn't hold up the rest
                for k in left:
                    if p in self.refused:
                        return
                    self.trial(k)
            ws = [threading.Thread(target=tries, daemon=True) for _ in range(3)]
            for w in ws:
                w.start()
            for w in ws:
                w.join(60)
        ts = [threading.Thread(target=one, args=(p,), daemon=True) for p in self._providers()]
        for t in ts:
            t.start()
        for t in ts:
            t.join(120)
        self.save()
        best = ", ".join(f"{m} {self.models.get(m, {}).get('secs') or '?'}s" for m in self.order()[:4])
        print(f"[brain] {len(self.models)} models known; best now: {best or 'none'}", flush=True)

    def trial(self, mid: str) -> None:
        t = time.monotonic()
        try:
            msg = self.client(mid).chat_tools(TRIAL, TRIAL_TOOLS, max_tokens=300)
        except Exception as exc:
            return self.fail(mid, exc)
        self.ok(mid, time.monotonic() - t)
        with self.lock:
            self.models[mid]["right"] = right(msg)

    # --- asking ----------------------------------------------------------------------------------------
    def client(self, mid: str):
        with self.lock:
            if mid not in self.clients:
                self.clients[mid] = self._make(*mid.split(":", 1))
            return self.clients[mid]

    def one(self, mid: str, call: Callable):
        """One model, one try, remembered either way."""
        _tell(mid, False)
        t = time.monotonic()
        try:
            out = call(self.client(mid))
        except Exception as exc:
            self.fail(mid, exc)
            raise
        self.ok(mid, time.monotonic() - t)
        _tell(mid, True)
        return out

    def first(self, call: Callable):
        """The first model that answers, best first."""
        last: Exception | None = None
        for mid in self.order():
            try:
                return self.one(mid, call)
            except Exception as exc:
                last = exc
        raise last or self.nobody()

    def stream(self, call: Callable) -> Iterator[str]:
        """The first model that says a word keeps the floor; none switches in mid-sentence."""
        last: Exception | None = None
        for mid in self.order():
            t, said = time.monotonic(), False
            _tell(mid, False)
            try:
                for piece in call(self.client(mid)):
                    if not said:
                        said = True
                        self.ok(mid, time.monotonic() - t)
                        _tell(mid, True)
                    yield piece
                if said:
                    return
            except Exception as exc:
                self.fail(mid, exc)
                if said:
                    raise
                last = exc
        raise last or self.nobody()

    @staticmethod
    def nobody() -> Exception:
        from .llm import LLMError
        return LLMError("no model can answer right now", 503)

    def view(self) -> dict:
        """For Settings: the order now, and what's wrong with whom."""
        order = self.order()
        return {"order": [{"provider": m.split(":", 1)[0], "model": m.split(":", 1)[1], "secs": self.models.get(m, {}).get("secs")}
                          for m in order], "refused": {k: v for k, v in self.refused.items() if k != "see"}, "checking": bool(self.working and self.working.is_alive())}


def usable(provider: str, name: str) -> bool:
    if provider == "openrouter" and not name.endswith(":free"):
        return False
    if provider == "gemini" and not _GOOGLE_FREE.search(name):
        return False
    return not _OTHER.search(name)
