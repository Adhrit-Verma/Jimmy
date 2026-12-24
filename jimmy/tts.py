"""D85: ElevenLabs as an optional voice, with the user's own key.

Off until the user picks it in Settings. What leaves the PC: the sentence Jimmy is about to
say, and nothing else. `ambient/ask.py`'s Voice plays what comes back and says the sentence
in Windows' own voice whenever this fails, so an answer is never lost to a network or a quota.

API: https://elevenlabs.io/docs/api-reference/text-to-speech/stream (read 2026-12-24).
"""
from __future__ import annotations

import time

import httpx

from .llm import api_key

KEY = "ELEVENLABS_API_KEY"
BASE_URL = "https://api.elevenlabs.io"
MODEL = "eleven_v4_turbo"            # their low-latency model; English and Hindi; half the credits
DEFAULT_VOICE = "JBFqnCBsd6RMkjVDRZzb"   # the voice in their own examples, until one is picked
RATE = 24000                         # pcm_24000: 16-bit signed little-endian mono; 44.1 kHz needs a paid plan
REST_S, LONG_REST_S = 60, 3600       # after a hiccup; after something only the user can fix


class TTSError(Exception):
    def __init__(self, text: str, lasting: bool = False):
        super().__init__(text)
        self.lasting = lasting


def explain(status: int, code: str) -> TTSError:
    """ElevenLabs' answer in words a person can act on. `code` is theirs, never shown raw."""
    c = code.lower()
    if "permission" in c:
        return TTSError("this key isn't allowed to do that: give it Text to Speech and Voices (read)", True)
    if status == 402 or "quota" in c or "credit" in c:
        return TTSError("out of ElevenLabs credits, or this voice needs a paid plan", True)
    if status in (401, 403) or "api_key" in c:             # a malformed key is a 400
        return TTSError("ElevenLabs didn't accept the key", True)
    if status == 404:
        return TTSError("that voice isn't available any more: pick another", True)
    if status == 429:
        return TTSError("ElevenLabs is busy (rate limit)")
    return TTSError(f"ElevenLabs had a problem (HTTP {status})")


class ElevenLabs:
    def __init__(self, voice: str = "", key: str | None = None, transport: httpx.BaseTransport | None = None):
        self.voice = voice or DEFAULT_VOICE
        self.key = key if key is not None else api_key(KEY)
        self.error, self._rest_until = "", 0.0
        self._http = httpx.Client(base_url=BASE_URL, transport=transport, headers={"xi-api-key": self.key or ""},
                                  timeout=httpx.Timeout(8, connect=4), limits=httpx.Limits(keepalive_expiry=300))

    @property
    def ready(self) -> bool:
        return bool(self.key) and time.monotonic() >= self._rest_until

    def _request(self, method: str, url: str, **kw) -> httpx.Response:
        try:
            r = self._http.request(method, url, **kw)
        except httpx.HTTPError as exc:
            raise TTSError(f"couldn't reach ElevenLabs ({type(exc).__name__})") from exc
        if r.status_code == 200:
            return r
        try:
            d = r.json().get("detail")
            code = f"{d.get('code')} {d.get('status')}" if isinstance(d, dict) else ""
        except (ValueError, AttributeError):
            code = ""
        raise explain(r.status_code, code)

    def pcm(self, text: str) -> bytes:
        """One sentence as audio. A failure rests this voice, so the next sentences don't wait for it."""
        try:
            r = self._request("POST", f"/v1/text-to-speech/{self.voice}/stream",
                              params={"output_format": f"pcm_{RATE}"}, json={"text": text, "model_id": MODEL})
            if len(r.content) < 2:
                raise TTSError("ElevenLabs sent no audio")
        except TTSError as exc:
            self.error = str(exc)
            self._rest_until = time.monotonic() + (LONG_REST_S if exc.lasting else REST_S)
            raise
        self.error = ""
        return r.content[:len(r.content) & ~1]          # whole 16-bit samples

    def voices(self) -> list[dict]:
        """The account's voices: id, name and a few words about each."""
        out = []
        for v in self._request("GET", "/v2/voices", params={"page_size": 100}).json().get("voices", []):
            labels = v.get("labels") or {}
            about = [labels.get(k) for k in ("gender", "accent", "descriptive")]
            name, _, tail = str(v.get("name") or "Unnamed").partition(" - ")
            out.append({"id": v["voice_id"], "name": name[:40], "mine": v.get("category") != "premade",
                        "about": (", ".join(str(a).replace("_", " ") for a in about if a) or tail)[:60]})
        return out


def check(key: str) -> tuple[bool | None, str]:
    """(usable, why not); None when ElevenLabs couldn't say. Without the Voices permission a key can still speak."""
    try:
        ElevenLabs(key=key)._request("GET", "/v2/voices", params={"page_size": 1})
        return True, ""
    except TTSError as exc:
        return ("isn't allowed" in str(exc)) or (False if "accept the key" in str(exc) else None), str(exc)
