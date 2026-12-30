"""D96: understanding (context, the second brain, never the same call for ever), places by the user's own words,
and a quiet pill. Offline: scripted models, invented places, the map services on httpx.MockTransport.

    .\\.venv\\Scripts\\python.exe tests\\test_stage33.py
"""
from __future__ import annotations

import json
import re
import subprocess
import sys
import time
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), str(ROOT / "tests")]

import test_stage32 as t32  # noqa: E402  (its map services, and a JIMMY_DATA of its own)

import httpx  # noqa: E402
import said  # noqa: E402
from ambient import act, ask, atlas, config, direct, plugin  # noqa: E402
from ambient.agent import Agent, MAX_LOOKS  # noqa: E402
from ambient.atlas import Atlas  # noqa: E402
from ambient.db import Store  # noqa: E402
from jimmy import brain, maps, overture, pool  # noqa: E402
from jimmy.memory import Memory  # noqa: E402

NOW = 1_791_146_400_000


def call(tool, **args):
    return {"content": "", "tool_calls": [{"id": "c", "type": "function", "function": {"name": tool, "arguments": json.dumps(args)}}]}


class Script:
    configured, model = True, "test"

    def __init__(self, *msgs):
        self.msgs, self.seen = list(msgs), []

    def chat_tools(self, messages, tools, **k):
        self.seen.append([dict(m) for m in messages])
        return self.msgs.pop(0) if len(self.msgs) > 1 else self.msgs[0]


def env(**extra):
    save = act.Target("Save", "ButtonControl", (0, 0, 90, 20), frozenset({"invoke"}), hwnd=1)
    return {"window": lambda: ("Notes", "Untitled", None), "controls": lambda: [save], "status": lambda: "", "wiki_index": lambda: "",
            "lists": lambda: "", "conversation": lambda: "", "cursor": lambda t, a: None, "progress": lambda s: None, **extra}


# --- the loop ------------------------------------------------------------------------------------------------------
def test_the_same_call_isnt_made_for_ever():
    llm = Script(call("find_controls", text="Export"))                    # the model that never learns
    out = Agent(llm, env()).start("press the export thing at the top")
    assert out.kind == "error" and len(llm.seen) == 3, (out, len(llm.seen))
    assert "Export" in out.say and "steps" not in out.say, out.say
    assert "already did exactly that" in llm.seen[2][-1]["content"], "told so once, before giving up"
    n = [0]

    class Wanders(Script):
        def chat_tools(self, messages, tools, **k):
            n[0] += 1
            return call("find_controls", text=f"word {n[0]}")
    assert Agent(Wanders(None), env()).start("press the export thing at the top").kind == "error" and n[0] <= MAX_LOOKS + 1


def test_the_model_gets_what_the_request_points_at():
    e = env(page=lambda: "https://example.org/x", clipboard=lambda: "12 Hill Road, Testville", recall=lambda q: ["“the studio” means my office."],
            conversation=lambda: "user (just now): find cafes\n  did find_place(query=cafes)")
    seen = Agent(Script(call("reply", text="ok")), e).context("use the address I copied", [])[1]["content"]
    for part in ("12 Hill Road", "example.org/x", "means my office", "did find_place", "<now>"):
        assert part in seen, part
    assert "12 Hill Road" not in Agent(Script(None), e).context("press save", [])[1]["content"], "the clipboard only when it is meant"


# --- the second brain ----------------------------------------------------------------------------------------------
def test_second_brain():
    m = Memory(":memory:")
    assert brain.teach(m, "the studio", "my office on Hill Road") and brain.teach(m, "the studio", "the flat on Lake Road")
    assert [x["text"] for x in m.memories(9)] == ["“the studio” means the flat on Lake Road."], "a new meaning replaces the old"
    m.remember("Asha is my sister")
    m.remember("Asha's birthday is on 4 March")
    m.remember("I like filter coffee")
    notes = brain.notes(m, {"gym": {"name": "Iron Barn", "label": "Testville, X"}})
    got = brain.recall("when is my sister's birthday", notes)
    assert "Asha is my sister" in got and "Asha's birthday is on 4 March" in got and "I like filter coffee" not in got, got
    assert "Iron Barn" in brain.recall("how far is the jim", notes)[0], "as it is heard, not as it is spelt"
    assert brain.recall("scroll down", notes) == []


# --- places --------------------------------------------------------------------------------------------------------
def test_places_by_your_words():
    m = maps.point_in("https://www.google.com/maps/place/X/@48.85,2.29,17z/data=!3d48.8583701!4d2.2944813")
    assert (round(m["lat"], 3), round(m["lon"], 3)) == (48.858, 2.294)
    assert maps.point_in("51.5007, -0.1246") and not maps.point_in("call 98450 12345")
    plus = maps.plus_code("8FW4V75V+8Q", None)
    assert abs(plus["lat"] - 48.8583) < 0.01 and abs(plus["lon"] - 2.2945) < 0.01, plus
    a, _, _ = t32._atlas()
    maps.businesses, keep = (lambda name, near: []), maps.businesses
    try:
        said_ = a.tool("set_home", {"place": "Flat 9, Zebra Heights, Testville"})
        assert "Testville" in said_ and "doesn't have" in said_ and "Zebra" in said_, "says what it left out: " + said_
        maps.set_home(None)
        assert "couldn't find" in a.tool("set_home", {"place": "Quokka Palace"}) and maps.home() is None, "never another building instead"
        a.clip = lambda: "Testville, X"
        assert "Saved as your home" in a.tool("set_home", {"place": "the address I copied"}) and maps.home()["name"] == "Testville"
        a.clip = lambda: ""
        assert "no text copied" in a.tool("set_home", {"place": "what I copied"})
        a.page = lambda: "https://www.google.com/maps/@1,1,3z?q=10.5000,20.5000"
        assert "gym" in a.tool("set_home", {"name": "gym", "place": "this place"}) and maps.own("the jim")["lat"] == 10.5
        assert set(a.get({})["own"]) == {"home", "gym"} and b"Testville" not in maps.TRIPS.read_bytes()
        a.change({"forget": "gym"})
        assert "gym" not in maps.own_places()
    finally:
        maps.businesses = keep
        maps.set_home(None)
    fits = lambda q, name: maps._fits(q, {"name": name, "label": "Jaipur, Rajasthan"})  # noqa: E731
    assert fits("Hava Mahal Jaipur", "Hawa Mahal") >= maps.GOOD > fits("Hava Mahal Jaipur", "Jal Mahal, Jaipur"), "misheard is fine, another palace isn't"


def test_plain_words_for_places():
    for said_, tool, args in (("paste the text you copied in the clipboard and use it as my home", "set_home", {"place": "the text you copied in the clipboard", "name": "home"}),
                              ("how long to the airport with traffic", "directions", {"to": "the airport", "by": "car", "traffic": True})):
        got = direct.whole(said_)
        assert got and got[0] == tool and (got[1].get("name") == args.get("name")) and bool(got[1].get("traffic")) == bool(args.get("traffic")), (said_, got)
        if tool == "set_home":
            assert atlas._COPIED.search(got[1]["place"]), got


def test_traffic_from_google_maps():
    page = "Best\n Drive 45 min 17 min Walk\n32 min\n12.4 km\nvia Ring Road\nFastest route, the usual traffic\n\n41 min\n14.0 km\nvia Hill Road\n"
    got = maps.read_google(page)
    assert (got["min"], got["km"], got["via"]) == (32, 12.4, "Ring Road"), got
    a, _, urls = t32._atlas()
    keep = atlas.READ_S, atlas.READ_EVERY_S
    atlas.READ_S, atlas.READ_EVERY_S = 1.0, 0.01
    try:
        a.read = lambda: page
        s = a.tool("directions", {"to": "the airport", "traffic": True})
        assert "32 min" in s and "Google Maps" in s and "google.com/maps/dir" in urls[-1], s
    finally:
        atlas.READ_S, atlas.READ_EVERY_S = keep


# --- the pill ------------------------------------------------------------------------------------------------------
def _asker(*steps, **acts):
    events = []
    publish, _, _ = said.log(events)
    spoken = []
    ask.now_ms = lambda: NOW

    class Jim:
        llm = Script(*steps) if steps else None
    a = ask.Asker(Store(":memory:"), publish, speak=spoken.append, jimmy=Jim(),
                  actions={"state": lambda: {}, "trace": lambda t: None, "agent_controls": lambda: [], "agent_window": lambda: ("", "", None), **acts})

    def say(text):
        events.clear()
        a.hear(NOW, "mic", text, NOW - 1500)
        assert a.wait_idle(10), text
        return list(events)
    return a, say, spoken


def test_quiet_results_and_questions_on_the_pill():
    emptied = []
    a, say, spoken = _asker(bin_size=lambda: (3, 2048), empty_bin=lambda: emptied.append(1) or True)
    ev = say("Jimmy, empty the recycle bin")
    q = [e for e in ev if e["type"] == "confirm"]
    assert q and q[0]["yes"] and "Recycle Bin" in q[0]["text"] and not emptied and not [e for e in ev if e["type"] == "answer_start"], ev
    n = len(spoken)
    ev = say("yes")
    assert emptied and len(spoken) == n, "done: shown, not read out"
    assert [e["text"] for e in ev if e["type"] == "toast"] == ["Recycle Bin emptied."]
    a, say, spoken = _asker(call("reply", text="It opens at nine."))
    ev = say("Jimmy, tell me when the museum opens")
    assert not [e for e in ev if e["type"] == "answer_start"] and spoken == ["It opens at nine."], "a short answer needs no panel"
    a, say, spoken = _asker(call("reply", text="It opens at nine. " * 12))
    assert [e for e in say("Jimmy, tell me when the museum opens") if e["type"] == "answer_start"], "a long one gets it"


def test_room_talk_isnt_a_follow_up():
    a, say, spoken = _asker(call("reply", text="ok"))
    a.followup_until = NOW + 60_000
    for line in ("yeah I told him the same thing", "so we went there on Sunday"):
        assert a._unnamed(NOW - 1500, NOW, line)[0] != "follow-up", line
    assert a._unnamed(NOW - 1500, NOW, "and what about tomorrow")[0] == "follow-up"


def test_who_answers():
    assert pool.label("gemini:gemini-3.5-flash-lite") == ("Gemini 3.5 Flash Lite", "Google")
    src = (ROOT / "overlay/src/App.jsx").read_text(encoding="utf-8")
    assert '"model"' in src and '"confirm"' in src and "is slow" not in src
    answer = (ROOT / "overlay/src/Answer.jsx").read_text(encoding="utf-8")
    assert "Follow up" not in answer and "stop-voice" not in answer


def test_day_before_yesterday():
    now = datetime(2026, 9, 10, 15, 0)
    since, until, _ = plugin.time_window("what did I do the day before yesterday", int(now.timestamp() * 1000))
    assert [datetime.fromtimestamp(x / 1000).day for x in (since, until)] == [8, 9]


def test_a_closed_pipe_isnt_a_crash_for_ever():
    src = (ROOT / "overlay/main.cjs").read_text(encoding="utf-8")
    fn = re.search(r"const CRASH_MAX.*?\n}\n", src, re.S)[0].replace('require("./updater.cjs").dataDir()', "DIR")
    js = f"""const fs=require("fs"),path=require("path"),os=require("os");const DIR=fs.mkdtempSync(path.join(os.tmpdir(),"jc"));{fn}
const f=path.join(DIR,"logs","crash.log");
for(let i=0;i<50;i++)logCrash("uncaught",Object.assign(new Error("write EPIPE"),{{code:"EPIPE"}}));
if(fs.existsSync(f))throw 1;
const e=new Error("x");for(let i=0;i<50;i++)logCrash("uncaught",e);
if((fs.readFileSync(f,"utf8").match(/uncaught/g)||[]).length!==1)throw 2;
fs.writeFileSync(f,"a".repeat(1500000));logCrash("uncaught",new Error("y"));
if(fs.statSync(f).size>300000||!fs.readFileSync(f,"utf8").includes("Error: y"))throw 3;fs.rmSync(DIR,{{recursive:true}});console.log("fine")"""
    r = subprocess.run(["node", "-e", js], capture_output=True, text=True, timeout=30)
    assert "fine" in r.stdout, r.stderr[-500:]


if __name__ == "__main__":
    bad = 0
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            t = time.time()
            try:
                fn()
                print(f"ok   {name} ({time.time() - t:.1f}s)")
            except Exception as exc:
                import traceback
                bad += 1
                traceback.print_exc()
                print(f"FAIL {name}: {type(exc).__name__}: {exc}")
    sys.exit(1 if bad else 0)
