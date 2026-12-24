"""D85 check: keys from Settings, ElevenLabs as a voice, and the startup switch that always read off.
No network: ElevenLabs and the providers are httpx mocks; nothing is played.

    .venv\\Scripts\\python.exe tests\\test_stage28.py
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
_TMP = tempfile.mkdtemp()
os.environ["JIMMY_DATA"] = _TMP                       # before Jimmy loads: never the real settings or keys

import httpx  # noqa: E402

from ambient import ask  # noqa: E402
from ambient.bus import ContextBus  # noqa: E402
from jimmy import core, install, llm, tts  # noqa: E402


def test_startup_switch_reads_what_windows_has():
    """Real Electron (2026-12-24): openAtLogin stays false for an entry with a name and arguments,
    while launchItems is right. The old fake answered openAtLogin truthfully and hid that."""
    js = r"""
const u = require(process.argv[1]);
const reg = {};
const app = {
  setLoginItemSettings: (o) => { if (o.openAtLogin) reg[o.name] = o.enabled !== false; else delete reg[o.name]; },
  getLoginItemSettings: () => ({ openAtLogin: false, launchItems: Object.entries(reg).map(([name, enabled]) => ({ name, enabled })) }),
};
const out = [u.loginItem(app), u.loginItem(app, true), u.loginItem(app)];
reg.Jimmy = false;                                     // turned off in Task Manager
out.push(u.loginItem(app), u.loginEntry(app).enabled, u.loginItem(app, true), u.loginItem(app, false), u.loginEntry(app));
console.log(JSON.stringify(out));
"""
    r = subprocess.run(["node", "-e", js, str(ROOT / "overlay" / "updater.cjs")], capture_output=True, text=True, timeout=30)
    assert json.loads(r.stdout) == [False, True, True, False, False, True, False, None], (r.stdout, r.stderr)
    la = (ROOT / "overlay" / "launcher.cjs").read_text(encoding="utf-8")
    assert "loginEntry(app)?.enabled === false" in la, "a start doesn't undo Windows' own switch"
    print("ok  the startup switch shows what Windows has, in all four states")


class _Bus(ContextBus):
    def __init__(self, voice=None):
        self._voice, self._api = voice, None


def test_a_key_is_checked_saved_encrypted_used_and_never_shown():
    seen = []

    def handler(req: httpx.Request):
        seen.append((req.url.host, req.headers["authorization"]))
        return httpx.Response(401 if "bad" in req.headers["authorization"] else 200, json={})
    real, os.environ["OPENAI_API_KEY"] = core.check_key, "from-windows"
    core.check_key = lambda p, k: real(p, k, transport=httpx.MockTransport(handler))
    try:
        b, client = _Bus(), llm.LLM()
        assert b._keys()["openai"] == "windows"
        r = b._save_key({"name": "openai", "value": "bad-key"})
        assert "wasn't accepted" in r["error"] and not install.SECRETS.exists(), "a refused key isn't kept"
        r = b._save_key({"name": "openai", "value": " good-\n key "})        # pasted with a line break
        assert r["keys"]["openai"] == "jimmy" and "good" not in json.dumps(r), "the reply never carries a key"
        assert llm.api_key("OPENAI_API_KEY") == "good-key", "a key saved in Jimmy wins over Windows' variable"
        assert b"good-key" not in install.SECRETS.read_bytes()
        env = llm.config.API_KEY_ENV
        install.set_secret(env, "new-key")
        core.rekey()
        assert client.key == "new-key", "running clients take it without a restart"
        install.set_secret(env, None)
        r = b._save_key({"name": "openai", "value": ""})
        assert r["keys"]["openai"] == "windows"
        assert b._save_key({"name": "PATH", "value": "x"})["error"]
        assert b._save_key({"name": "openai", "value": 'OPENAI_API_KEY="sk-line"'})["keys"]["openai"] == "jimmy"
        assert llm.api_key("OPENAI_API_KEY") == "sk-line", "a copied .env line is a key too"
        n = len(seen)
        for name, value, word in (("elevenlabs", "nvapi-" + "a" * 64, "an NVIDIA key"), ("openai", "sk_" + "0" * 48, "an ElevenLabs key"),
                                  ("elevenlabs", "a" * 64, "key's ID")):
            assert word in b._save_key({"name": name, "value": value})["error"], (name, word)
        assert len(seen) == n, "the wrong provider's key never leaves the PC"
        assert all(h == "api.openai.com" for h, _ in seen)
        nvidia = lambda code: real("nvidia", "k", transport=httpx.MockTransport(lambda r: httpx.Response(code)))[0]  # noqa: E731
        assert [nvidia(c) for c in (200, 410, 429, 401, 403, 500)] == [True, True, True, False, False, None], \
            "a retired or busy model isn't a bad key"
    finally:
        core.check_key = real
        os.environ.pop("OPENAI_API_KEY", None)
    print("ok  keys: checked, encrypted, in use at once, never returned")


def test_the_backup_never_gets_the_other_providers_key():
    keep = llm.api_key
    llm.api_key = lambda env=None: None if env == "NVIDIA_API_KEY" else "gemini-key"
    try:
        assert llm.for_model("nvidia/some-model").key == "", "it was sent Gemini's key"
    finally:
        llm.api_key = keep
    print("ok  no NVIDIA key means no NVIDIA call, not Gemini's key at NVIDIA")


def _eleven(status=200, body=None, sound=b"\x01\x00" * 100 + b"\x01"):
    calls = []

    def handler(req):
        calls.append(req)
        if status != 200:
            return httpx.Response(status, json=body or {})
        return httpx.Response(200, content=sound) if req.method == "POST" else httpx.Response(200, json=body)
    e = tts.ElevenLabs("v1", key="k", transport=httpx.MockTransport(handler))
    return e, calls


def test_elevenlabs_request_errors_and_rest():
    e, calls = _eleven()
    assert len(e.pcm("Hello.")) == 200, "whole samples only"
    r = calls[0]
    assert r.url.path == "/v1/text-to-speech/v1/stream" and r.url.params["output_format"] == "pcm_24000"
    assert r.headers["xi-api-key"] == "k" and json.loads(r.content) == {"text": "Hello.", "model_id": tts.MODEL}
    for status, code, word, lasting in ((401, "invalid_api_key", "accept the key", True), (402, "insufficient_credits", "credits", True),
                                        (401, "missing_permissions", "allowed", True), (429, "rate_limit_exceeded", "busy", False),
                                        (400, "invalid_api_key", "accept the key", True), (404, "voice_not_found", "pick another", True), (500, "", "problem", False)):
        e, _ = _eleven(status, {"detail": {"code": code}})
        try:
            e.pcm("x")
            raise AssertionError("should fail")
        except tts.TTSError as exc:
            assert word in str(exc) and exc.lasting is lasting, (status, exc)
        assert not e.ready and e.error, "it rests, so the next sentences don't wait"
    e, _ = _eleven(200, {"voices": [{"voice_id": "a", "name": "George - Warm", "category": "premade", "labels": {"gender": "male"}},
                                    {"voice_id": "b", "name": "Jimmy", "category": "generated"}]})
    assert [(v["id"], v["name"], v["mine"]) for v in e.voices()] == [("a", "George", False), ("b", "Jimmy", True)]
    print("ok  ElevenLabs: the request, whole samples, errors in plain words, resting after one")


class _Sapi:
    """SAPI's SpVoice, silent: what it was asked to say and play."""
    Volume = Rate = 0

    def __init__(self):
        self.did = []

    def Speak(self, text, flags):
        self.did.append(("windows", text))

    def SpeakStream(self, stream, flags):
        self.did.append(("cloud", stream))

    def WaitUntilDone(self, ms):
        return True


def test_a_sentence_is_always_said():
    import comtypes.client
    sapi, real = _Sapi(), comtypes.client.CreateObject
    comtypes.client.CreateObject = lambda name: sapi if name == "SAPI.SpVoice" else real(name)

    class Cloud:
        ready, error, fail, slow = True, "", False, 0.0

        def pcm(self, text):
            time.sleep(self.slow)
            if self.fail:
                raise tts.TTSError("out of credits")
            return b"\x10\x00" * 2400
    ended = threading.Event()
    try:
        v = ask.Voice(on_end=ended.set)
        cloud = v.cloud = Cloud()

        def said(*texts):
            ended.clear()
            sapi.did.clear()
            for t in texts:
                v.say(t)
            assert ended.wait(5)
            return [k for k, _ in sapi.did]
        assert said("One.", "Two.") == ["cloud", "cloud"]
        cloud.fail = True
        assert said("Three.") == ["windows"], "a failure is said in Windows' voice"
        cloud.fail, cloud.slow, v.CLOUD_WAIT_S = False, 1.0, 0.2
        assert said("Four.") == ["windows"], "too slow: don't leave the user waiting"
        time.sleep(1.0)
        v.CLOUD_WAIT_S = 6
        ended.clear()
        sapi.did.clear()
        v.say("Five.")
        time.sleep(0.2)
        v.stop()
        assert ended.wait(2) and sapi.did == [], "stop while it's still on its way: silence"
        v.cloud = None
        assert said("Six.") == ["windows"]
        import numpy as np
        loud = np.frombuffer(bytes(v._audio(b"\x64\x00" * 10, 50).GetData()), "<i2")
        assert (loud == 50).all(), "SAPI's Volume doesn't touch streams; ours does"
        v.close()
    finally:
        comtypes.client.CreateObject = real
    print("ok  ElevenLabs when it can, Windows' voice when it can't, silence on stop, the volume kept")


def test_the_voice_setting_applies_at_once():
    class V:
        cloud = None
    b = _Bus(V())
    b._change_settings({"changes": {"voice": "elevenlabs", "eleven_voice": "abc", "eleven_voice_name": "Jimmy"}})
    assert isinstance(b._voice.cloud, tts.ElevenLabs) and b._voice.cloud.voice == "abc"
    r = b._change_settings({"changes": {"voice": "sapi"}})
    assert b._voice.cloud is None and r["restart"] is False
    asked = []
    b._check_brain = asked.append                    # D88: which providers to use applies from the next request
    assert b._change_settings({"changes": {"brains_off": ["nvidia"]}})["restart"] is False and len(asked) == 1
    assert b._change_settings({"changes": {"profile": "lite"}})["restart"] is True
    os.environ.pop("JIMMY_OVERLAY_EXE", None)
    assert "error" in b._restart(), "a copy started by hand isn't stopped with nothing to start it again"
    print("ok  the voice changes from the next sentence; so do the providers; the profile needs a restart")


if __name__ == "__main__":
    test_startup_switch_reads_what_windows_has()
    test_a_key_is_checked_saved_encrypted_used_and_never_shown()
    test_the_backup_never_gets_the_other_providers_key()
    test_elevenlabs_request_errors_and_rest()
    test_a_sentence_is_always_said()
    test_the_voice_setting_applies_at_once()
    print("stage 28 (D85): all checks passed")
