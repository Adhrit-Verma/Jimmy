"""D92: direct tools (windows, volume, player, files), the map, deadlines that make sense, and where
a line was on the screen. Offline: the map services are played by httpx.MockTransport.

    .\\.venv\\Scripts\\python.exe tests\\test_stage32.py
"""
from __future__ import annotations

import json
import os
import sys
import tempfile
import time
from datetime import date, datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
os.environ.setdefault("JIMMY_POOL", "0")
os.environ["JIMMY_DATA"] = tempfile.mkdtemp(prefix="jimmy32")
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")

import httpx  # noqa: E402

from ambient import act, config, desk, direct, policy  # noqa: E402
from ambient import agent as ag  # noqa: E402
from ambient.agent import Agent, select_tools  # noqa: E402
from ambient import atlas as _atlas_module  # noqa: E402
from ambient.atlas import Atlas  # noqa: E402
from jimmy import maps  # noqa: E402

config.AUTO_GRACE_S = config.STEP_SHOW_S = 0


# --- what each phrase is, without a model --------------------------------------------------------
def test_direct_phrases():
    want = {
        "close the window": ("close", ""), "Close this window.": ("close", ""), "click the far corner cross": ("close", ""),
        "click on the X button in the top right corner": ("close", ""), "close the file explorer": ("close", "file explorer"),
        "close the recycle bin": ("close", "recycle bin"), "close spotify": ("close", "spotify"),
        "decrease the Spotify song volumes": ("volume", "Spotify", "-20"), "turn down the volume": ("volume", "", "-20"),
        "set spotify volume to 40": ("volume", "spotify", "40"), "volume up": ("volume", "", "+20"), "play the music again": ("media", "play"), "mute chrome volume": ("volume", "chrome", "mute"),
        "set the volume of chrome to 30 percent": ("volume", "chrome", "30"), "increase the volume by 10": ("volume", "", "+10"),
    }
    for said, (do, name, *level) in want.items():
        got = direct.parts(said)
        assert got and got[0] and (got[0]["do"], got[0]["name"]) == (do, name), (said, got)
        assert not level or got[0]["value"] == level[0], (said, got)
    for said in ("close this tab", "close the curtain", "close the sidebar", "volume", "the volume of a sphere", "turn down your volume"):
        got = direct.parts(said)
        assert not (got and got[0] and got[0]["do"] in ("close", "volume")), (said, got)


W = [(1, "claude.exe", "Claude", "Chrome_WidgetWin_1"), (2, "explorer.exe", "Recycle Bin", "CabinetWClass"),
     (3, "explorer.exe", "Downloads", "CabinetWClass"), (4, "Spotify.exe", "Spotify Free", "x"), (5, "explorer.exe", "Program Manager", "Progman")]


def test_which_window():
    ids = lambda n: [w[0] for w in desk.find_windows(n, W)]            # noqa: E731
    own = [(90, "C:/x/Jimmy.exe", "Jimmy", "Chrome_WidgetWin_1"), (91, "C:/x/notepad.exe", "Jimmy plans - Notepad", "Notepad")]
    assert [w[0] for w in desk.find_windows("jimmy plans", own)] == [91] and not desk.find_windows("jimmy", own[:1]), "never Jimmy's own windows"
    assert ids("the recycle bin") == [2] and ids("File Explorer") == [2, 3] and ids("spotify") == [4]
    assert ids("downloads") == [3] and ids("clod") == [1] and ids("photoshop") == [] and ids("") == []
    assert ids("program manager") == [], "closing the desktop asks to shut the PC down"
    assert all(desk.is_front(x) for x in ("", "this", "the window", "this window", "the current app")) and not desk.is_front("chrome")


# --- the agent with them ----------------------------------------------------------------------------
class Script:
    """The model's side: one tool call per turn, in order. More turns than calls is a failure."""
    model = "script"

    def __init__(self, *calls):
        self.calls, self.asked = list(calls), 0

    def chat_tools(self, messages, tools, **kw):
        self.asked += 1
        name, args = self.calls.pop(0)
        return {"content": "", "tool_calls": [{"id": f"c{self.asked}", "type": "function",
                                               "function": {"name": name, "arguments": json.dumps(args)}}]}


def _agent(model, windows=W, front=2, reply="Spotify is at 40% now.", targets=()):
    did = []
    label = lambda w: "File Explorer" if w[1] == "explorer.exe" else w[1][:-4].capitalize()                # noqa: E731
    pick = lambda n: [w for w in windows if w[0] == front] if desk.is_front(n) else desk.find_windows(n, windows)   # noqa: E731
    env = {"window": lambda: ("App", "Title", (0, 0, 1000, 800)), "controls": lambda: list(targets), "status": lambda: "",
           "wiki_index": lambda: "", "wiki": lambda p: "", "lists": lambda: "", "conversation": lambda: "", "look": lambda q, t: "",
           "search": lambda q: "", "open_app": lambda n: "", "open_url": lambda u: "", "perform": lambda t, x: did.append(("press", t.name)) or "Pressed.",
           "submit": lambda t: "", "cursor": lambda t, a: None, "progress": lambda s: None, "windows": lambda: [(label(w), w[2]) for w in windows],
           "open_apps": lambda: [label(w) for w in windows], "slow": lambda: None, "step": lambda s: None,
           "closing": lambda n: [(label(w), w[2]) for w in pick(n)],
           "close_app": lambda n: did.append(("close", [w[0] for w in pick(n)])) or f"Closed {n}.",
           "desk": lambda n, a: did.append((n, a)) or reply}
    return Agent(model, env), did


def test_close_without_a_model():
    for said, hit in (("close the window", [2]), ("click the far corner cross", [2]), ("close the file explorer", [2, 3]), ("close the recycle bin", [2])):
        a, did = _agent(Script())
        out = a.start(said)
        assert out.kind == "done" and did == [("close", hit)], (said, out, did)
    a, did = _agent(Script())                                      # another app's window: one yes, named
    out = a.start("close spotify")
    assert out.kind == "await" and "Close Spotify?" in out.say and not did, out
    assert a.answer(True).kind == "done" and did == [("close", [4])]
    a, did = _agent(Script(("reply", {"text": "Photoshop isn't open."})))
    assert "isn't open" in a.start("close photoshop").say and not did


def test_desk_tools_end_a_lone_request():
    a, did = _agent(Script())
    out = a.start("decrease the Spotify song volume")
    assert out.say == "Spotify is at 40% now." and did == [("app_volume", {"app": "Spotify", "level": "-20"})]
    model = Script(("weather", {"where": "Goa", "when": "Saturday"}))
    a, did = _agent(model, reply="Goa: Sat 21–31°, clear.")
    assert a.start("will it rain in Goa on Saturday").say.startswith("Goa: Sat") and model.asked == 0      # code read it
    assert a.start("is Goa wet on Saturday?").say.startswith("Goa: Sat") and model.asked == 1
    model = Script(("weather", {"where": "Goa"}), ("media", {"action": "pause"}), ("done", {"summary": "Clear in Goa, and paused."}))
    a, did = _agent(model, reply="Goa is clear, Spotify is paused.")                         # two parts: it goes on
    a.start("check the weather in Goa and then pause the Spotify one")
    assert model.asked == 3 and [d[0] for d in did] == ["weather", "media"]
    model = Script(("book", {"what": "flight", "to": "Goa"}))
    a, did = _agent(model, reply="Where to?")
    out = a.start("book me a flight")
    assert out.kind == "await" and out.data.get("ask") and out.say == "Where to?" and model.asked == 0
    a.env["desk"] = lambda n, x: did.append((n, x)) or "Google Flights is open."
    assert "Google Flights" in a.answer(None, "to Goa").say and did[-1] == ("book", {"what": "flight", "to": "Goa"}), (did, model.asked)


def test_tools_on_offer():
    names = lambda t: {x["function"]["name"] for x in select_tools(t)}         # noqa: E731
    assert {"directions", "find_place"} <= names("how far is the airport") and "book" in names("book a hotel in Goa")
    assert "plan_trip" in names("plan a two day trip to Jaipur") and "app_volume" in names("make chrome quieter")
    assert "open_file" in names("open my resume") and "media" in names("skip this song") and "directions" not in names("turn on dark mode")


# --- paying is never Jimmy's ----------------------------------------------------------------------------
def _t(name, kind="ButtonControl", can=("invoke",)):
    return act.Target(name=name, kind=kind, rect=(10, 10, 110, 40), can=set(can))


def test_never_pays():
    task = type("T", (), {"question": "book it and pay", "answers": [], "did": [], "plan": []})()
    for n in ("Pay now", "Pay ₹4,210", "Place your order", "Proceed to checkout", "Confirm booking", "Pay", "Buy now", "Confirm and pay", "Pay with Visa"):
        task.targets = [_t(n)]
        assert policy.check("click", {"id": 1, "name": n}, task, []).kind == "stop", n
    for n in ("PayPal help", "Search flights", "Book a table", "Pay attention: 10 tips", "Bookings"):
        task.targets = [_t(n)]
        assert policy.check("click", {"id": 1, "name": n}, task, []).kind != "stop", n
    for n in ("Card number", "CVV", "UPI ID", "Enter OTP", "Passport number"):
        task.targets = [_t(n, "EditControl", ("value",))]
        task.question = "type 1234 in it"
        assert policy.check("type_text", {"id": 1, "name": n, "text": "1234"}, task, []).kind == "stop", n


# --- volume words and files ---------------------------------------------------------------------------------
def test_levels_and_files():
    assert [desk.level(0.5, x) for x in ("40", "40%", "+20", "-20", "max", "half", "150")] == [0.4, 0.4, 0.7, 0.3, 1.0, 0.5, 1.0]
    assert desk.level(0.1, "down") == 0.0 and desk.level(0.5, "purple") is None
    root = Path(tempfile.mkdtemp())
    for i, n in enumerate(("Resume_Old.pdf", "Resume_2026.pdf", "Budget 2026.xlsx", "Screenshot 1.png", "setup.exe", "Resume notes.txt")):
        f = root / n
        f.write_text("x")
        os.utime(f, (1000 + i, 1000 + i))
    names = lambda q: [p.name for p in desk.find_files(q, [root])]              # noqa: E731
    assert names("my latest resume pdf") == ["Resume_2026.pdf", "Resume_Old.pdf"]
    assert names("budget spreadsheet") == ["Budget 2026.xlsx"] and names("latest screenshot")[0] == "Screenshot 1.png"
    assert names("tax return") == []
    opened, shown = [], []
    desk.open_path(root / "Resume_2026.pdf", opened.append, shown.append)
    said = desk.open_path(root / "setup.exe", opened.append, shown.append)
    assert len(opened) == 1 and shown == [root / "setup.exe"] and "folder" in said, "a program is never started"


# --- the map ------------------------------------------------------------------------------------------------------
asked: list[httpx.Request] = []


def _service(req: httpx.Request) -> httpx.Response:
    asked.append(req)
    host, q = req.url.host, dict(req.url.params)
    if "ipwho" in host:
        return httpx.Response(200, json={"city": "Bengaluru", "latitude": 12.97, "longitude": 77.59})
    if "photon" in host:
        places = {"goa": ("Goa", 15.49, 73.82), "airport": ("Hotel Airport View", 15.2, 74.7), "testville": ("Testville", 10.0, 20.0)}
        hit = next((v for k, v in places.items() if k in q["q"].lower()), None)
        if "rameshwaram" in q["q"].lower():
            rows = [("Rameshwaram Cafe", 12.90, 77.70), ("Rameshwaram Cafe", 12.97, 77.60)]
        else:
            rows = [hit] if hit else []
        return httpx.Response(200, json={"features": [{"properties": {"name": n, "city": "X", "country": "India"},
                                                       "geometry": {"coordinates": [lo, la]}} for n, la, lo in rows]})
    if "osrm" in host or "routing" in host:
        n = req.url.path.count(";")
        leg = {"distance": 12000, "duration": 1500, "summary": "Ring Road", "steps": [
            {"maneuver": {"type": "depart"}, "name": "A Street", "distance": 200},
            {"maneuver": {"type": "turn", "modifier": "left"}, "name": "Ring Road", "distance": 11800}]}
        return httpx.Response(200, json={"code": "Ok", "routes": [{"distance": 12000 * n, "duration": 1500 * n, "legs": [leg] * n,
                                                                   "geometry": {"coordinates": [[77.59, 12.97], [77.7, 13.2]]}}]})
    if "overpass" in host and b"aerodrome" in req.content:
        return httpx.Response(200, json={"elements": [{"lat": 13.2, "lon": 77.7, "tags": {"name": "Kempegowda Airport", "iata": "BLR"}}]})
    if "overpass" in host:
        tags = lambda i: {"name": f"Sight {i}", "tourism": "museum" if i % 2 else "viewpoint", "wikipedia": "en:x", "opening_hours": "Mo-Su 09:00-17:00"}  # noqa: E731
        return httpx.Response(200, json={"elements": [{"lat": 10 + i / 200, "lon": 20 + (i % 4) / 200, "tags": tags(i)} for i in range(12)]})
    if "open-meteo" in host:
        a, b = date.fromisoformat(q["start_date"]), date.fromisoformat(q["end_date"])
        n = (b - a).days + 1
        return httpx.Response(200, json={"daily": {"time": [date.fromordinal(a.toordinal() + i).isoformat() for i in range(n)], "weather_code": [61] * n,
                                                   "temperature_2m_max": [30.4] * n, "temperature_2m_min": [21.2] * n, "precipitation_probability_max": [70] * n}})
    return httpx.Response(503)


_atlas_module.READ_S = 0                 # D97: no browser here to wait for


def _atlas():
    maps.EVERY_S = 0
    maps.position = lambda: None            # never this PC's real place
    maps.client(httpx.MockTransport(_service))
    asked.clear()
    shown, urls = [], []
    return Atlas(lambda: shown.append(1), lambda u: urls.append(u) or "ok"), shown, urls


def test_map_answers():
    a, shown, urls = _atlas()
    said = a.tool("directions", {"to": "the airport"})
    assert "Kempegowda Airport is 12.0 km from Bengaluru, about 25 min by car, by Ring Road" in said and "my home is" in said, said
    assert a.now["kind"] == "route" and shown and a.now["route"]["steps"][1]["text"] == "Turn left on Ring Road"
    said = a.tool("find_place", {"query": "Rameshwaram cafe"})
    assert a.now["places"][0]["lat"] == 12.97 and "1 more on the map" in said, "the nearest branch first"
    assert "Sight" in a.tool("find_place", {"query": "museum", "near": "Testville"})
    assert a.tool("directions", {}) == "Where to?" and "couldn't find" in a.tool("directions", {"to": "zzzz"})
    assert "21–30°, rain, 70% rain" in a.tool("weather", {"where": "Goa", "when": "tomorrow"})
    assert "Testville" in a.tool("set_home", {"place": "Testville, X"}), "the user's words, not a power grid's name"
    assert maps.here()["source"] == "home" and b"Testville" not in maps.TRIPS.read_bytes(), "home is kept encrypted"
    assert "my home is" not in a.tool("find_place", {"query": "museum"})
    n = len(asked)
    a.tool("find_place", {"query": "museum"})
    assert len(asked) == n, "the same question isn't asked twice"
    assert all("jimmy" in r.headers["user-agent"].lower() and "@" not in r.headers["user-agent"] for r in asked)
    maps.set_home(None)


def test_trip():
    a, _, _ = _atlas()
    a.tool("plan_trip", {"where": "Testville", "days": 2, "start": "tomorrow"})
    t = a.now
    assert t["kind"] == "trip" and len(t["days"]) == 2
    names = [s["name"] for d in t["days"] for s in d["stops"] if "lat" in s]
    assert len(names) == len(set(names)) == 8
    for d in t["days"]:
        at = [s["at"] for s in d["stops"]]
        assert at == sorted(at) and d["sky"].startswith("21–30°") and d["link"].startswith("https://www.google.com/maps/dir/")
    assert a.get({})["trips"][0]["id"] == t["id"] and a.change({"drop": t["id"]})["trips"] == []


def test_booking_and_dates():
    a, _, urls = _atlas()
    today = date(2026, 12, 30)                                    # a Wednesday
    assert maps.when("tomorrow", today) == date(2026, 12, 31) and maps.when("friday", today) == date(2027, 1, 1)
    assert maps.when("12 January", today) == date(2027, 1, 12) and maps.when("Jan 5th", today) == date(2027, 1, 5)
    assert maps.when("this weekend", today) == date(2027, 1, 2) and maps.when("2026-12-01", today) is None and maps.when("soon", today) is None
    said = a.tool("book", {"what": "flight", "to": "Goa", "from": "Bengaluru", "date": "tomorrow", "people": 2})
    assert urls[-1].startswith("https://www.google.com/travel/flights?") and "2+adults" in urls[-1] and "I don't touch payments" in said
    a.tool("book", {"what": "hotel", "to": "Goa & more", "date": "tomorrow"})
    assert urls[-1].startswith("https://www.booking.com/") and "ss=Goa+%26+more" in urls[-1]
    assert a.tool("book", {"what": "bus"}) == "Where to?"


def test_traffic():
    from jimmy import llm
    a, _, urls = _atlas()
    a.read = lambda: ""                      # the page never shows a time
    real = llm.api_key

    def road(req):
        asked.append(req)
        if "tomtom" in req.url.host:
            n = req.url.path.count(":")
            one = {"travelTimeInSeconds": 3000, "trafficDelayInSeconds": 1140, "lengthInMeters": 12100}
            return httpx.Response(200, json={"routes": [{"summary": {**one, "travelTimeInSeconds": 3000 * n}, "legs": [{"summary": one}] * n}]}) \
                if req.url.params["key"] == "good" else httpx.Response(403)
        return _service(req)
    maps.client(httpx.MockTransport(road))
    try:
        llm.api_key = lambda env: None
        said = a.tool("directions", {"to": "the airport", "traffic": "the traffic"})
        assert "Google Maps" in said and "TomTom" not in said and any("google.com/maps/dir" in u for u in urls) and not any("tomtom" in r.url.host for r in asked), said
        llm.api_key = lambda env: "good" if env == maps.TRAFFIC_KEY else None
        said = a.tool("directions", {"to": "the airport"})
        assert "about 50 min by car, by Ring Road with traffic now: 19 min of that is the queues." in said, said
        n = sum("tomtom" in r.url.host for r in asked)
        a.tool("directions", {"to": "the airport"})
        assert sum("tomtom" in r.url.host for r in asked) == n + 1, "traffic is asked again, not remembered"
        assert not a.tool("directions", {"to": "the airport", "by": "walk"}).count("traffic"), "no traffic on foot"
        a.tool("plan_trip", {"where": "Testville", "days": 1})
        assert a.now["traffic"] and "T09:30:00" in str([r.url for r in asked if "tomtom" in r.url.host][-1]).replace("%3A", ":"), "the usual traffic at that hour"
        assert maps.check_traffic("good") == (True, "") and maps.check_traffic("bad")[0] is False
        maps._down.clear()
        llm.api_key = lambda env: "bad"
        said = a.tool("directions", {"to": "the airport"})
        assert "without traffic" in said and "bad" not in said, "a refused key costs nothing but the traffic"
    finally:
        llm.api_key = real


def test_a_service_down_uses_the_other():
    a, _, _ = _atlas()

    def half(req):
        asked.append(req)
        if "photon" in req.url.host:
            raise httpx.ConnectTimeout("down")
        if "nominatim" in req.url.host:
            return httpx.Response(200, json=[{"name": "Hill Museum", "display_name": "Hill Museum, High Road, 12345, Testville, Nowhere", "lat": "10.1", "lon": "20.1", "type": "museum"}])
        return _service(req)
    maps.client(httpx.MockTransport(half))
    for q in ("Hill Museum", "the Hill Museum"):
        assert "Hill Museum, High Road" in a.tool("find_place", {"query": q, "near": "10.0, 20.0"})
    assert sum("photon" in r.url.host for r in asked) == 1, "one that's down rests"


def test_a_slow_picture_model_costs_one_wait():
    from jimmy import config as jc, core
    calls = []

    class Slow:
        def chat_stream(self, m):
            calls.append(1)
            time.sleep(0.05)
            raise core.LLMError("timed out")
            yield
        def close(self): pass
    keep, core.for_model, jc.VISION_BUDGET_S, was = core.for_model, lambda *a, **k: Slow(), 0.02, jc.VISION_BUDGET_S
    try:
        j = core.Jimmy.__new__(core.Jimmy)
        j.llm = type("L", (), {"pool": None, "chat_stream": lambda self, m: iter(["text"])})()
        got = list(j._with_image([{"role": "system", "content": "s"}, {"role": "user", "content": "q"}], "data:"))
    finally:
        core.for_model, jc.VISION_BUDGET_S = keep, was
    assert got == ["text"] and len(calls) == 1, calls


def test_a_plain_errand_needs_no_model():
    for said, tool, args in (
            ("how far is the airport from here", "directions", {"to": "the airport", "by": "car"}),
            ("How long would it take to cycle to the central library?", "directions", {"to": "the central library", "by": "bicycle"}),
            ("how do I get to Hill Museum from Lake Road", "directions", {"to": "Hill Museum", "from": "Lake Road", "by": "car"}),
            ("find me a good place for biryani nearby", "find_place", {"query": "biryani"}),
            ("is there a pharmacy open around here", "find_place", {"query": "pharmacy"}),
            ("find a cafe in Testville", "find_place", {"query": "cafe", "near": "Testville"}),
            ("will it rain tomorrow?", "weather", {"when": "tomorrow"}), ("what's the weather in Testville on Friday", "weather", {"where": "Testville", "when": "on Friday"}),
            ("what's the weather like", "weather", {}), ("do I need an umbrella today", "weather", {"when": "today"}),
            ("plan a three day trip to Testville, I like lakes and history", "plan_trip", {"days": 3, "where": "Testville", "likes": "lakes and history"}),
            ("plan 2 days in Testville", "plan_trip", {"days": "2", "where": "Testville"}),
            ("book me a flight from Aville to Beetown on Friday", "book", {"what": "flight", "from": "Aville", "to": "Beetown", "date": "on Friday"}),
            ("I need a cab to the railway station", "book", {"what": "cab", "to": "the railway station"}),
            ("my home is in Lake Road, Testville", "set_home", {"name": "home", "place": "Lake Road, Testville"}),
            ("find the budget spreadsheet", "find_files", {"what": "budget spreadsheet"})):
        assert direct.whole(said) == (tool, args), (said, direct.whole(said))
    for said in ("how far is the project", "find the mistake in this file", "find a word in my document", "how far is it to the end of the page",
                 "where is the save button", "find a cafe in my notes", "what was the weather like in the photo I saw", "book a table for two",
                 "plan my day", "how long does it take to go to the next page", "get a hotel in Testville and email it to Sam", "get me a hotel in Testville for two nights from the tenth", "is there a problem here"):
        got = direct.whole(said)
        assert got is None, (said, got)


def test_map_down():
    a, _, _ = _atlas()
    maps.client(httpx.MockTransport(lambda r: httpx.Response(503)))
    assert "don't know where you are" in a.tool("directions", {"to": "Goa"}) and "busy" in a.tool("weather", {"where": "Goa"})


# --- deadlines: only what is ahead, and is one ---------------------------------------------------------------------
def test_deadlines():
    from ambient.proactive import find_deadlines, parse_due
    seen = datetime(2026, 12, 30, 15, 0)                           # a Wednesday
    ms = int(seen.timestamp() * 1000)
    due = lambda s: (lambda d: datetime.fromtimestamp((d[0] if isinstance(d, tuple) else d) / 1000) if d else None)(parse_due(s, ms))   # noqa: E731
    assert due("Submit the form by 2 January 2027, 5:00 PM") == datetime(2027, 1, 2, 17, 0)
    assert due("Assignment due Friday 07:00PM").date() == date(2027, 1, 1) and due("Assignment due Friday 07:00PM").hour == 19
    assert due("Form due Friday, 17:00").hour == 17
    assert due("Registration closes 25 December 2026") is None, "already over"
    assert due("Saturday, July 25, 2026 10:12 AM: report due") is None, "a chat's date isn't next Saturday"

    class Store:
        has_deadline = staticmethod(lambda key: False)
        add_deadline = staticmethod(lambda *a: 1)
    rows = lambda s: find_deadlines([{"text": s, "ts": ms, "ref": 1}], lambda line: True, frozenset(), Store, [9])   # noqa: E731
    assert rows("Project report due 4 January 2027")
    for s in ("Meeting ended: Wednesday 3:10 pm", "Your promo code expires Friday", "50% off ends Friday", "Is the report due Friday?"):
        assert not rows(s), s


# --- what the timeline shows -------------------------------------------------------------------------------------------
def test_readable_lines():
    from ambient.recall import readable
    page = "File\nEdit\nView\nhttps://example.test/a/b\nThe library opens at nine on weekdays.\nThe library opens at nine\n12:30\n" \
           "Skip to main content\nPlease return the two books before the new year.\nShared menu of the whole app window"
    got = readable([page], {"Shared menu of the whole app window"}, "Library")
    assert got == ["The library opens at nine on weekdays.", "Please return the two books before the new year."], got
    assert len(readable(["\n".join(f"line number {w} of the page here" for w in "abcdefghijklmnop")])) <= 8


def test_where_it_was():
    from ambient import screen
    if screen.ocr_engine() != "windows":
        return print("    (no Windows OCR here: skipped)")
    import cv2
    import numpy as np
    img = np.full((720, 1280, 3), 24, np.uint8)
    for i, s in enumerate(("Weekly notes for the garden club", "Please send the seed order by Friday", "Tools are in the blue shed")):
        cv2.putText(img, s, (300, 200 + 150 * i), cv2.FONT_HERSHEY_SIMPLEX, 0.9, (235, 235, 235), 2, cv2.LINE_AA)
    a, b = screen.find_texts(img, ["send the seed order by Friday", "nothing like this is written anywhere"])
    assert a and 0.2 < a[0] < 0.45 and 0.40 < a[1] < 0.52 and a[3] < 0.12 and b is None, (a, b)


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
