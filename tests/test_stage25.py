"""D76 check: Windows automation, the agent's side, with scripted models and an invented window.
No network, no real window (that is tests/eval_desktop.py --hands, and live without --hands).

    .venv\\Scripts\\python.exe tests\\test_stage25.py
"""
from __future__ import annotations

import json
import sys
import time
import types
from dataclasses import replace
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import ambient.agent as agent_mod  # noqa: E402
from ambient import act, config, policy  # noqa: E402
from ambient.agent import Agent, more_to_do, render_screen, shown, whats_new, look_of  # noqa: E402

agent_mod.time = types.SimpleNamespace(sleep=lambda s: None, monotonic=time.monotonic)
agent_mod.config.DIRECT_ACTIONS = False      # D77: these prove the model's path; code's own is in stage 25
config.AUTO_GRACE_S = config.STEP_SHOW_S = 0


def T(name, kind="ButtonControl", y=0, can=("invoke",), **k):
    return act.Target(name, kind, (10, y, 110, y + 20), frozenset(can), hwnd=1, uia_name=name, **k)


def call(tool, **args):
    return {"content": "", "tool_calls": [{"id": "c", "type": "function",
                                           "function": {"name": tool, "arguments": json.dumps(args)}}]}


class Script:
    def __init__(self, *msgs):
        self.msgs, self.seen = list(msgs), []

    def chat_tools(self, messages, tools, **k):
        self.seen.append([dict(m) for m in messages])
        return self.msgs.pop(0)


def world(controls, **extra):
    """An invented window whose controls `perform` / `set_control` change."""
    w = types.SimpleNamespace(c=list(controls), did=[])

    def perform(t, text):
        w.did.append((t.name, text))
        for f in w.on.get(t.name, []):
            f()
        return f"Done: “{t.name}”."

    def set_control(t, want):
        w.did.append((t.name, want))
        w.c = [replace(x, state=want) if x.name == t.name else x for x in w.c]
        return f"“{t.name}” is {want} now."
    w.on = {}
    w.env = {"window": lambda: ("Harbor", "Harbor Settings", None), "controls": lambda: w.c, "status": lambda: "",
             "wiki_index": lambda: "", "lists": lambda: "", "conversation": lambda: "", "cursor": lambda t, a: None,
             "progress": lambda s: None, "perform": perform, "set_control": set_control, **extra}
    return w


def test_state_reaches_the_model_and_numbers_hold():
    c = [T("Dark mode", "CheckBoxControl", 10, ("toggle",), state="on"), T("Activate", y=40, enabled=False),
         T("Language", "ComboBoxControl", 70, ("expand",), state="closed", value="French"),
         T("Pin", "EditControl", 90, ("value",), password=True)]
    s = render_screen("Harbor", "Settings", c)
    assert "\"Dark mode\" @" in s and "(on)" in s and "(disabled)" in s and '="French" (closed)' in s and "(password)" in s
    many = [T(f"Row {i}", y=20 * i) for i in range(200)] + [T("Export invoices", y=5000)]
    idx = shown(many, "export the invoices")
    assert 200 in idx and len(idx) == agent_mod.SCREEN_MAX and "[201] button \"Export invoices\"" in \
        render_screen("a", "b", many, None, "export the invoices"), "cut short, but what you named is there, numbered right"
    diff = whats_new(look_of(c), look_of([replace(c[0], state="off"), replace(c[1], enabled=True), T("Saved", y=99)]))
    assert "New: “Saved”" in diff and "“Dark mode” off" in diff and "“Activate” enabled" in diff, diff


def test_a_request_of_several_parts_isnt_done_after_the_first():
    tab = T("Cities", "TabItemControl", can=("select",))
    assert more_to_do("in cities, select Zanzibar", tab, {"id": 1, "name": "Cities"})
    assert more_to_do("open the account tab and tell me what is due", T("Account", "TabItemControl"), {"name": "Account"})
    assert not more_to_do("click sign in", T("Sign in"), {}) and not more_to_do("press guest road", T("Guest mode"), {})
    w = world([tab, T("Home", y=40)])
    w.on["Cities"] = [lambda: w.c.append(T("Zanzibar", "ListItemControl", 80, ("select",)))]
    ag = Agent(Script(call("click", id=1, name="Cities"), call("click", id=3, name="Zanzibar"),
                      call("done", summary="Zanzibar is selected.")), w.env)
    out = ag.start("in cities, select Zanzibar")
    assert [d[0] for d in w.did] == ["Cities", "Zanzibar"] and out.say == "Zanzibar is selected.", (w.did, out)
    w = world([T("Sign in"), T("Other", y=40)])
    out = Agent(Script(call("click", id=1, name="Sign in")), w.env).start("click sign in")
    assert out.kind == "done" and len(w.did) == 1, "a single action still ends with itself (D45)"


def test_done_and_promises_are_checked_against_what_ran():
    w = world([T("Dark mode", "CheckBoxControl", 10, ("toggle",), state="off"),
               T("Language", "ComboBoxControl", 40, ("expand",), state="closed", value="English")])
    llm = Script({"content": "I'll set both for you.", "tool_calls": []},
                 call("set_control", id=1, name="Dark mode", value="on"),
                 call("done", summary="Dark mode on and language set to Hindi."),
                 call("set_control", id=2, name="Language", value="Hindi"), call("done", summary="Both done."))
    out = Agent(llm, w.env).start("turn on dark mode and set the language to Hindi")
    assert out.say == "Both done." and w.did == [("Dark mode", "on"), ("Language", "Hindi")], (w.did, out)
    assert "Nothing has been done" in llm.seen[1][-1]["content"], "a promise isn't an action"
    assert "Not yet." in llm.seen[3][-1]["content"] and "hindi" in llm.seen[3][-1]["content"], llm.seen[3][-1]


def test_greyed_out_ends_instead_of_wandering():
    w = world([T("Activate", enabled=False), T("Load usage", y=40)])
    out = Agent(Script(call("click", id=1, name="Activate"), call("click", id=1, name="Activate")), w.env).start("press activate")
    assert out.kind == "error" and "greyed out" in out.say and not w.did, (out, w.did)


def test_policy_covers_the_new_tools():
    pw, send = T("Password", "EditControl", can=("value",), password=True), T("Delete all", "CheckBoxControl", can=("toggle",))
    t = agent_mod.Task("set it", [], [pw, send, T("Volume", "SliderControl", can=("range",))])
    assert policy.check("set_control", {"id": 1, "name": "Password", "value": "x"}, t, []).kind == "refuse"
    assert policy.check("set_control", {"id": 2, "name": "Delete all", "value": "on"}, t, []).kind == "ask"
    v = policy.check("set_control", {"id": 3, "name": "Volume", "value": "40"}, t, [])
    assert v.kind == "allow" and not policy.sure("set_control", {}, v.target, t)[0], "a control you didn't name asks"
    form = [T("Dark mode", "CheckBoxControl", can=("toggle",)), T("Language", "ComboBoxControl", can=("expand",)),
            T("Save"), T("Save note")]
    t = agent_mod.Task("turn on dark mode and set the language to German", [], form)
    assert policy.sure("set_control", {"value": "on"}, form[0], t)[0] and policy.sure("set_control", {"value": "German"}, form[1], t)[0]
    assert not policy.sure("set_control", {"value": "French"}, form[1], t)[0], "a value the user didn't say asks"
    t = agent_mod.Task("click save note and then wait", [], form)
    assert not policy.sure("click", {}, form[2], t)[0], "two that share words are still rivals"
    assert act._safe("card 4111 1111 1111 1111 ok") == "card (long number) ok" and act._safe("42.50 on 3 May") == "42.50 on 3 May"
    assert act._spoken_id("btnSearchIcon") == "search icon" and act._spoken_id("ctl00_x_123456") == ""


def test_d77_plain_requests_need_no_model():
    from ambient import direct
    got = lambda q: [p and (p["do"], p["name"], p["value"], p["place"]) for p in direct.parts(q)]  # noqa: E731
    assert got("in sound, set the volume to 65 percent and the output device to headphones") == [
        ("to", "the volume", "65%", "sound"), ("to", "the output device", "headphones", "")]
    assert got("set the name to Tom and Jerry") == [("to", "the name", "Tom and Jerry", "")]
    assert got("don't turn on dark mode") == [] and got("what's on my screen") == [] and got("press it") == []
    assert got("turn on dark mode and play any song")[1] is None and got("pick a random playlist") == []
    c = [T("Dark mode", "CheckBoxControl", 10, ("toggle",), state="off"),
         T("Language", "ComboBoxControl", 40, ("expand",), state="closed", value="English"), T("Delete all", y=70)]
    config.DIRECT_ACTIONS = True
    try:
        w = world(c)
        out = Agent(Script(), w.env).start("turn on dark mode and set the language to German")
        assert w.did == [("Dark mode", "on"), ("Language", "German")] and out.say == "Done: Dark mode on, Language German.", (w.did, out)
        w = world(c)
        llm = Script(call("done", summary="Dark mode is on; I don't see a theme."), *[call("done", summary="Dark mode is on; no theme here.")] * 2)
        Agent(llm, w.env).start("turn on dark mode and make the theme nicer")
        assert w.did == [("Dark mode", "on")] and "Done so far" in llm.seen[0][-1]["content"], "the rest goes to the model"
        w = world(c)
        out = Agent(Script(), w.env).start("press delete all")
        assert out.kind == "await" and "can't be undone" in out.say and not w.did, "code's own calls pass the same policy"
        w = world(c)
        out = Agent(Script(call("reply", text="No app.")), w.env).start("open a result for me")
        assert out.say == "No app." and not w.did, "only an app's exact name opens one"
    finally:
        config.DIRECT_ACTIONS = False


def test_d77_the_choice_is_jimmys_and_playing_is_checked():
    rows = [T("phonk", "HyperlinkControl", 0), T("Play", y=0), T("Gaming", "HyperlinkControl", 100), T("Play", y=100),
            T("Open Your Library", y=200)]
    rows = [replace(r, rect=(10 if r.name != "Play" else 200, r.rect[1], 110 if r.name != "Play" else 260, r.rect[3])) for r in rows]
    three = [replace(rows[0], kind=k, can=frozenset(c)) for k, c in (("DataItemControl", {"select"}), ("ButtonControl", {"invoke"}))]
    order = agent_mod.reading_order(three + rows[1:])
    assert [(x.name, x.kind, x.near) for x in order][:2] == [("phonk", "ButtonControl", ""), ("Play", "ButtonControl", "phonk")], order
    state = {"now": "paused"}
    w = world(rows, now_playing=lambda: [{"app": "Spotify", "status": state["now"], "title": "Song", "artist": "A"}])
    w.on["Play"] = [lambda: state.update(now="playing")]
    q = "open my library, pick a random playlist and play it"
    out = Agent(Script(call("click", id=3, name="Gaming"), call("done", summary="Verified music is playing."),
                       call("click", id=4, name="Play"), *[call("done", summary="Gaming is on.")] * 2), w.env).start(q)
    assert [d[0] for d in w.did] == ["Gaming", "Play"], ("no swap for the Library button, no 'which one?'", w.did, out)
    assert out.say == "Gaming is on. Playing now: “Song” by A.", out
    w = world(rows, now_playing=lambda: [{"app": "Spotify", "status": "paused", "title": "Song", "artist": ""}])
    out = Agent(Script(call("click", id=3, name="Gaming"), *[call("done", summary="Playing!")] * 3), w.env).start(q)
    assert out.kind == "error" and "couldn't get it playing" in out.say, "never claimed while Windows says paused"


def test_d77_the_newest_needs_evidence():
    w = world([T("Cafe A"), T("Cafe B", y=40)], read_text=lambda: "Cafe B opened in March 2026, its latest branch")
    llm = Script(call("click", id=1, name="Cafe A"), call("done", summary="Cafe A is the newest."), call("read_window"),
                 call("click", id=2, name="Cafe B"), *[call("done", summary="Cafe B, opened March 2026.")] * 2)
    out = Agent(llm, w.env).start("open the newest cafe, any one you like on the list, and tell me which")
    assert out.say.startswith("Cafe B") and [d[0] for d in w.did] == ["Cafe A", "Cafe B"], (out, w.did)
    assert "nothing you read shows" in llm.seen[2][-1]["content"]
    w = world([T("Cafe A"), T("Cafe B", y=40)], read_text=lambda: "Cafe A. Cafe B.")
    out = Agent(Script(call("click", id=1, name="Cafe A"), *[call("done", summary="Cafe A is the newest.")] * 3), w.env).start(
        "open the newest cafe, any one you like on the list, and tell me which")
    assert out.say.endswith("I couldn't confirm it's the newest."), out
    t = agent_mod.Task("go to google maps", [], [T("Address and search bar", "EditControl", can=("value",))])
    ok = lambda x: policy.check("type_text", {"id": 1, "name": "Address and search bar", "text": x}, t, []).kind  # noqa: E731
    assert ok("https://www.google.com/maps") == "allow" and ok("https://evil.example/login") == "refuse"


def test_d77_a_lookup_comes_first_and_a_bot_check_is_left_alone():
    bar = T("Address and search bar", "EditControl", can=("value",))
    chrome = {"window": lambda: ("Chrome", "New Tab", None)}
    assert config.LOOK_UP_FACTS is False, "off in the release (D79)"
    config.LOOK_UP_FACTS = True
    for page, says in (("Cafe B opened on 9 April 2026", "Work out from it"), ("Our systems have detected unusual traffic", "bot check")):
        w = world([bar, T("Cafe B", y=40)], read_text=lambda page=page: page, submit=lambda t: "Searched.", **chrome)
        llm = Script(call("click", id=2, name="Cafe B"), *[call("done", summary="Cafe B.")] * 2)
        ag = Agent(llm, w.env)
        out = ag.start("go to the map and find Cafe, the newest one opened in Bengaluru, any one you like")
        assert w.did[0] == ("Address and search bar", "Cafe newest opened in Bengaluru"), w.did
        assert says in llm.seen[0][-1]["content"], llm.seen[0][-1]["content"][:200]
        assert out.say.endswith("I couldn't confirm it's the newest.") == ("bot" in says), out
        assert (ag.no_lookup_until > 0) == ("bot" in says)


def test_d77_the_local_model_only_when_every_cloud_one_failed():
    asked = []

    class LLM:
        tool_fallbacks = staticmethod(lambda: ["second", "local:qwen"])

        def chat_tools(self, messages, tools, model=None):
            asked.append(model)
            if model == "local:qwen":
                return call("reply", text="from the laptop")
            raise RuntimeError("503 cloud")
    w = world([T("Save")])
    out = Agent(LLM(), w.env).start("hello there")
    assert asked == [None, "second", "local:qwen"] and out.say == "from the laptop", (asked, out)


def test_d78_one_question_per_task_the_working_twin_and_real_typing():
    keys = [T(n, y=30 * i) for i, n in enumerate(("Three", "Plus", "Four", "Equals"))]
    w = world(keys)
    for k in ("Three", "Plus", "Four", "Equals"):
        w.on[k] = [lambda k=k: w.c.append(T(f"shown {k}", y=300 + len(w.c) * 30))]
    ag = Agent(Script(*[call("click", id=i + 1, name=n) for i, n in enumerate(("Three", "Plus", "Four", "Equals"))],
                      *[call("done", summary="7")] * 2), w.env)
    out = ag.start("open the calculator window, work out the sum, then tell me")
    assert out.kind == "await" and "the rest after it" in out.say and not w.did, out
    out = ag.answer(True)
    assert [d[0] for d in w.did] == ["Three", "Plus", "Four", "Equals"] and out.kind == "done", ("one yes, four keys", w.did, out)
    w = world([T("Video", "TextControl"), T("Other", y=50)])
    w.env["press_twin"] = lambda t: w.c.append(T("Now playing", y=90)) or "Done: “Video” (its link)."
    out = Agent(Script(call("click", id=1, name="Video")), w.env).start("click video")
    assert out.say == "Done: “Video” (its link).", "a press that changed nothing tries the control that works"
    w = world([T("Watch"), T("Lofi beats", "HyperlinkControl", 50)], read_text=lambda: "Sponsored\nVoice agents\nLofi beats")
    w.on["Lofi beats"] = [lambda: w.c.append(T("Pause", y=90))]
    Agent(Script(call("click", id=1, name="Watch"), call("click", id=2, name="Lofi beats"), *[call("done", summary="ok")] * 2),
          w.env).start("find lofi beats, open any one you like")
    assert [d[0] for d in w.did] == ["Lofi beats"], ("an advert's button is never a result", w.did)
    seen = []
    box = types.SimpleNamespace(Value="", SetValue=lambda v, waitTime=0: seen.append(v))
    act._type_out(box, "hello world", 0.2)
    assert len(seen) >= 2 and all("hello world".startswith(x) for x in seen) and seen == sorted(seen, key=len), seen


def test_d78_a_long_task_keeps_a_readable_log():
    from jimmy.memory import Memory
    mem = Memory(":memory:")
    steps = [{"tool": "click", "args": {"name": "x" * 300}, "result": "r" * 160, "ms": i} for i in range(60)]
    mem.add_trace({"heard": "long", "steps": steps})
    assert len(mem.traces(1)[0]["steps"]) == 60
    cut = json.dumps(steps)[:8000]
    got = Memory._read_steps(cut)
    assert len(got) >= 10 and got[0]["tool"] == "click", "an entry an older version cut off still reads"


def test_d100_a_press_that_only_writes_text_worked():
    """D100: "Note saved" in plain text, no control changed: it worked, and isn't pressed again."""
    text = ["Ready | 17:41"]
    w = world([T("Save note"), T("Dark mode", "CheckBoxControl", 40, ("toggle",), state="off")], read_text=lambda: text[0])
    w.on["Save note"] = [lambda: text.__setitem__(0, "Note saved | 17:42")]
    m = Script(call("click", id=1, name="Save note"), call("set_control", id=2, name="Dark mode", value="on"),
               *[call("done", summary="Both done.")] * 2)
    w.env["press_twin"] = lambda t: w.did.append(("twin", None)) or "Done."
    a = Agent(m, w.env)
    o = a.start("press save note and turn on dark mode")
    o = a.answer(True) if o.kind == "await" else o
    said = str(m.seen[1][1:])
    assert w.did == [("Save note", None), ("Dark mode", "on")], (o, w.did)
    assert "Note saved" in said and "No visible change" not in said and "17:42" not in said, said[-400:]
    w = world([T("Note", "EditControl", can=("value",), value="buy milk")], value_of=lambda t: "buy milk")
    a = Agent(Script(call("type_text", id=1, name="Note", text="call Ravi"), *[call("done", summary="Added.")] * 2), w.env)
    if a.start("add call Ravi to the note").kind == "await":
        a.answer(True)
    assert w.did == [("Note", "buy milk call Ravi")], ("adding never wipes what was there", w.did)
    offered = []
    w, m = world([T("Save note")]), Script(call("plan", steps=["Press Save note"]), call("click", id=1, name="Save note"),
                                           *[call("done", summary="Saved.")] * 2)
    real = m.chat_tools
    m.chat_tools = lambda msgs, tools, **k: offered.append({x["function"]["name"] for x in tools}) or real(msgs, tools, **k)
    Agent(m, w.env).start("press save note, please, and tell me")
    assert "plan" in offered[0] and "plan" not in offered[1], "a plan just made isn't made again before anything is done"
    assert not agent_mod._ADD_TO.search("set the note to call Ravi"), "setting still replaces"
    assert agent_mod.new_text("a | 17:41", "a | 17:42") == "", "a clock moving on is no answer"


if __name__ == "__main__":
    tests = [v for k, v in dict(globals()).items() if k.startswith("test_")]
    for t in tests:
        t()
        print(f"ok  {t.__name__}")
    print(f"\n{len(tests)} checks passed")
