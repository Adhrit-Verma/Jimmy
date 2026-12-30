"""Live: which tool the model picks for D92's requests (the new tools, and what they could be
confused with). Requests that code settles without a model count as right when code picks the
right tool. Needs a key; about a minute:   python -u tests/eval_picks.py
"""
from __future__ import annotations

import concurrent.futures as cf
import json
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.stdout.reconfigure(encoding="utf-8")
from ambient import agent as ag, direct                           # noqa: E402
from ambient.ask import command                                      # noqa: E402
from jimmy.llm import LLM                                          # noqa: E402

CASES = [  # what was said, the tools that would be right first
    ("can you make spotify a bit quieter", {"app_volume"}), ("mute chrome but keep the music", {"app_volume"}),
    ("skip this song", {"media"}), ("play the music again", {"media"}),
    ("close the file explorer window", {"close_app"}), ("get rid of this window", {"close_app"}),
    ("where did I save my resume", {"find_files", "search_history"}), ("open the budget spreadsheet in my documents", {"open_file", "find_files"}),
    ("how far is the airport from here", {"directions"}), ("how long would it take to cycle to the central library", {"directions"}),
    ("find me a good place for biryani nearby", {"find_place"}), ("is there a pharmacy open around here", {"find_place"}),
    ("plan a three day trip to Udaipur, I like lakes and history", {"plan_trip"}), ("I want to go to Goa next weekend, make me a plan", {"plan_trip"}),
    ("book me a flight from Delhi to Mumbai on Friday", {"book"}), ("get me a hotel in Jaipur for two nights from the tenth", {"book"}),
    ("I need a cab to the railway station", {"book"}), ("do I need an umbrella tomorrow", {"weather"}),
    ("my home is in Koregaon Park, Pune", {"set_home"}), ("मेरे पास कोई अच्छा कैफे ढूंढो", {"find_place"}),
    ("send the logs to the server", {"send_report"}), ("open the map", {"open_view"}),
    ("what was the website I had open yesterday about lakes", {"search_history", "answer"}), ("remind me to book the tickets tomorrow", {"remind"}),
    ("set the volume down", {"volume", "app_volume"}), ("what is the capital of Peru", {"answer", None}),
]
_llm = LLM()


def pick(said: str) -> str | None:
    if c := command(said):                                           # a fast rule
        return {"open": "open_view"}.get(c[0], c[0])
    todo = direct.parts(said)
    if todo and todo[0] and todo[0]["do"] == "tool":
        return todo[0]["name"]
    if todo and todo[0] and todo[0]["do"] in ("close", "volume", "media"):
        return {"close": "close_app", "volume": "app_volume"}.get(todo[0]["do"], todo[0]["do"])
    env = {"window": lambda: ("explorer.exe", "Desktop", None), "status": lambda: ag.EVAL_STATUS, "wiki_index": lambda: "(empty)",
           "lists": lambda: "Goals: none. Reminders: none.", "conversation": lambda: "", "controls": lambda: []}
    a = ag.Agent(_llm, env)
    extra: set[str] = set()
    msgs = a.context(said, [])
    for _ in range(3):
        msg = _llm.chat_tools(msgs, ag.select_tools(said, extra))
        calls = msg.get("tool_calls") or []
        if not calls:
            return None
        name = ag.clean_tool_name(calls[0]["function"]["name"])
        if name != "more_tools":
            return name
        got = ag.find_tools(str(json.loads(calls[0]["function"].get("arguments") or "{}").get("need") or ""))
        extra.update(got)
        msgs += [{"role": "assistant", "content": "", "tool_calls": [calls[0]]},
                 {"role": "tool", "tool_call_id": calls[0]["id"], "content": f"Added: {', '.join(got)}."}]
    return "more_tools"


def one(case):
    t = time.time()
    try:
        got = pick(case[0])
    except Exception as exc:
        got = f"{type(exc).__name__}: {str(exc)[:60]}"
    return got, time.time() - t


if __name__ == "__main__":
    with cf.ThreadPoolExecutor(1) as ex:
        res = list(ex.map(one, CASES))
    for (said, ok), (got, s) in zip(CASES, res):
        print("ok  " if got in ok else "MISS", f"{s:5.1f}s  {said}  ->  {got}" + ("" if got in ok else f"   (want {', '.join(map(str, ok))})"))
    print(f"{sum(g in ok for (_, ok), (g, _) in zip(CASES, res))}/{len(CASES)}, median {sorted(s for _, s in res)[len(res) // 2]:.1f} s")
