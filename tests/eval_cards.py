"""D100, live: does a local model decide cards well? 36 invented questions, the same prompts as the gate.
A wrong "yes" interrupts somebody for nothing, so it counts more than a miss.

    .venv\\Scripts\\python.exe -u tests\\eval_cards.py --model jimmy-local
"""
from __future__ import annotations

import argparse
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from jimmy.cards import FOCUS_Q, RECALL_Q, CardEngine  # noqa: E402
from jimmy.llm import local_llm  # noqa: E402

# (a line with a date, is it something to act on)
D = [
    ["Assignment 3 is due on Friday 14 March at 5 pm", 1],
    ["Posted on 12 March 2026 by the editor", 0],
    ["Dentist appointment Tuesday 9 June, 10:30", 1],
    ["Last updated 3 Jan 2027", 0],
    ["Rent payment due by 5 February", 1],
    ["Copyright 2026 Harbor Ltd", 0],
    ["Your parcel was delivered on Monday 4 May", 0],
    ["Registration closes on 20 April", 1],
    ["Commit 3f2a on 11 Nov 2026: fix the header", 0],
    ["Team review meeting, Thursday 8 October at 3 pm, room 2", 1],
    ["Photo taken 2 August 2026", 0],
    ["Please submit the form before 30 September", 1],
    ["He was born on 14 July 1990", 0],
    ["Your passport expires on 18 March 2027, renew it before then", 1],
    ["Backup finished 6 Jan 2027 02:00", 0],
    ["Parents evening is on Wednesday 17 February at 6 pm", 1],
]
# (the intent, what's on the screen, is it related)
F = [
    ["write the biology report", "WINWORD.EXE - Biology report.docx\nThe cell wall of plants", 1],
    ["write the biology report", "steam.exe - Rocket Racers\nMatch found. Players ready 6/6", 0],
    ["finish the tax return", "chrome.exe - Income tax filing portal\nSection 80C deductions", 1],
    ["finish the tax return", "chrome.exe - Top 10 funny cat videos\n3M views", 0],
    ["fix the login bug", "Code.exe - auth.py\ndef login(user, password):", 1],
    ["fix the login bug", "chrome.exe - Claude\nHow can I help you today?", 1],
    ["fix the login bug", "chrome.exe - Cheap flights to Lisbon\nSelect your dates", 0],
    ["learn Spanish verbs", "chrome.exe - Spanish conjugation: hablar\nyo hablo, tu hablas", 1],
    ["learn Spanish verbs", "chrome.exe - Cricket live score\nIndia 212/4", 0],
    ["plan the garden", "chrome.exe - Best shade plants for clay soil", 1],
    ["plan the garden", "chrome.exe - New phone deals, 40% off today", 0],
    ["prepare the sales slides", "POWERPNT.EXE - Q3 sales.pptx\nRevenue by region", 1],
]
# (now, earlier, the same concrete thing)
R = [
    ["chrome.exe - Kestrel X200 drone review\nBattery life 31 minutes", "chrome.exe - Shop\nKestrel X200 drone, in stock, 499", 1],
    ["chrome.exe - Weather today\nSunny 24", "chrome.exe - Recipe: lentil soup\nChop the onions", 0],
    ["Code.exe - parser.py\nclass TokenStream", "chrome.exe - Forum: TokenStream hangs on empty input", 1],
    ["chrome.exe - Inbox\nSettings Help Search", "chrome.exe - Calendar\nSettings Help Search", 0],
    ["chrome.exe - Hotel Miramar booking\n2 nights", "chrome.exe - Map: Hotel Miramar, Beach Road", 1],
    ["chrome.exe - News: elections", "chrome.exe - News: football results", 0],
    ["WINWORD.EXE - Letter to the bank", "steam.exe - Library\nRocket Racers", 0],
    ["chrome.exe - Orion telescope setup guide", "WINWORD.EXE - Shopping list\nOrion telescope, tripod", 1],
]


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", default=None, help="a model in Ollama; default: the one Jimmy uses")
    e = CardEngine(local_llm(ap.parse_args().model))
    e.is_deadline("warm up, 1 May")                       # loads it
    jobs = (("deadline", D, lambda r: e.is_deadline(r[0]) is True),
            # a card is shown when it's NOT related, so that is this question's "yes"
            ("distracted", [[*r[:2], not r[2]] for r in F],
             lambda r: (e.ask(FOCUS_Q.format(intent=r[0], now=r[1]), "related") or {}).get("related") is False),
            ("same thing", R, lambda r: (e.ask(RECALL_Q.format(now=r[0], earlier=f"[Tue 06 Oct 14:02 · {r[1]}]"), "same") or {}).get("same") is True))
    right = wrong_yes = 0
    for name, rows, ask in jobs:
        t, got = time.time(), [ask(r) for r in rows]
        ok, bad = sum(g == bool(r[-1]) for g, r in zip(got, rows)), sum(g and not r[-1] for g, r in zip(got, rows))
        right, wrong_yes = right + ok, wrong_yes + bad
        print(f"{name:11s} {ok}/{len(rows)} right, {bad} wrong yes, {(time.time() - t) / len(rows):.2f} s each", flush=True)
    print(f"{right}/{len(D) + len(F) + len(R)} right; would interrupt wrongly {wrong_yes} times")
    return 0


if __name__ == "__main__":
    sys.exit(main())
