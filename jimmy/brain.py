"""Jimmy's second brain (D96): from everything it was told, the few lines this request needs.

The notes stay where they are: what the user asked to remember, what they taught ("the studio" means
"my office"), their goals, their places, the wiki's lines. The store was never the problem; the model was
shown an index and had to know what to ask for. Here every request brings its own notes with it:

- found by meaning-bearing words, a rare word counting more than a common one, and by *sound*, because
  speech is misheard ("jim" finds "gym");
- one step further along what they share, as in a linked notebook: "Asha's birthday" also brings the
  note that says who Asha is;
- a new meaning for the same words replaces the old one (`teach`), so two never contradict each other.

No model, no network, a few milliseconds. `python -m jimmy.brain` checks it.
"""
from __future__ import annotations

import math
import re
from collections import Counter

from .overture import sound

MOST, CHARS = 8, 1100
_COMMON = set("""a an and any are as at be been but by can could did do does for from get give go had has have he her here hers him his how i if in
into is it its just know let like make me mean means more my no not now of off ok on one open or our out please put said say see set she should show
so some tell than that the their them then there these they thing this those to too turn up us use user want was we were what when where which who
why will with would you your jimmy hey yes about again also all want need take day time new map each every without after before""".split())
_MEANS = re.compile(r"^“(.+?)” means (.+)$")


def _keys(text: str) -> dict[str, str]:
    """{sound: word} of the words that carry meaning."""
    out = {}
    for w in re.findall(r"[^\W_]+", text.lower()):
        w = w.removesuffix("s") if len(w) > 4 else w
        if len(w) > 1 and w not in _COMMON:
            out.setdefault(sound(w) or w, w)
    return out


def _shared(a: dict, b: dict, df: Counter, n: int) -> list[str]:
    """What links two notes: rare words both have. The same word, not one that sounds alike ("km" isn't "come")."""
    return [k for k in a if b.get(k) == a[k] and len(a[k]) > 2 and 1 < df[k] <= max(3, n // 10)]


def recall(question: str, notes: list[str], most: int = MOST, chars: int = CHARS) -> list[str]:
    """The notes this request needs, best first; [] when none has anything to do with it."""
    notes = list(dict.fromkeys(n for n in (" ".join(x.split()) for x in notes) if n))
    keys = [_keys(n) for n in notes]
    df = Counter(k for ks in keys for k in ks)
    rare = lambda k: math.log(1 + len(notes) / df[k])  # noqa: E731
    want = _keys(question)
    low = f" {' '.join(re.findall(r'[^\W_]+', question.lower()))} "

    def score(i: int, ks: dict) -> float:
        s = sum(rare(k) * (1.0 if ks[k] == want[k] else 0.7) for k in ks if k in want)
        if m := _MEANS.match(notes[i]):                                   # taught words, said again: the first to know
            said = " ".join(re.findall(r"[^\W_]+", m[1].lower()))
            s = 50 + s if f" {said} " in low or (_keys(m[1]) and _keys(m[1]).keys() <= want.keys()) else 0.0
        return s
    got = sorted(((score(i, ks), i) for i, ks in enumerate(keys)), reverse=True)
    first = [i for s, i in got if s > 0][:most]
    linked = Counter()
    for i in first[:3]:                                                   # one step along what they share
        for j, ks in enumerate(keys):
            if j not in first and (both := _shared(ks, keys[i], df, len(notes))):
                linked[j] += sum(map(rare, both))
    out, left = [], chars
    for i in first + [j for j, _ in linked.most_common(3)]:
        if len(out) == most or left <= 0:
            break
        line = notes[i][:240]
        out.append(line)
        left -= len(line)
    return out


def notes(memory, places: dict[str, dict] | None = None, wiki: str = "") -> list[str]:
    """Everything kept about the user, one line each."""
    out = [m["text"] for m in memory.memories(200)]
    out += [f"Goal: {g['text']}" for g in memory.goals()]
    out += [_place_line(k, p) for k, p in (places or {}).items()]
    return out + [x.strip(" -*#") for x in wiki.splitlines() if len(x.strip(" -*#")) > 15 and not x.startswith(("---", "#"))]


def _place_line(k: str, p: dict) -> str:
    return f"The user's {k} is {p['name']}" + (f", {p['label'].split(',')[0]}" if p.get("label") else "") + " (on the map)."


_PAGES = {"projects": "project", "people": "person", "interests": "interest"}


def graph(memory, places: dict[str, dict] | None = None, pages: list[dict] = (), used: list[str] = (), most: int = 160) -> dict:
    """The same notes, to draw (D97): {nodes: [{kind, name, text, used}], links: [[i, j, [words]]]}. A link is what
    `recall` walks along: a rare word two notes share. `used`: the lines the last request was given."""
    got = []                                                              # (kind, name, text, the lines recall would show for it)
    for m in memory.memories(200):
        t = _MEANS.match(m["text"])
        got.append(("word", t[1], m["text"], [m["text"]]) if t else ("fact", m["text"], m["text"], [m["text"]]))
    got += [("goal", g["text"], g["text"], [f"Goal: {g['text']}", g["text"]]) for g in memory.goals()]
    got += [("reminder", r["text"], r["text"], [r["text"]]) for r in memory.reminders()]
    got += [("place", k, _place_line(k, p), [_place_line(k, p)]) for k, p in (places or {}).items()]
    for pg in pages:
        if kind := _PAGES.get(str(pg.get("path", "")).split("/")[0]):
            title = str(pg.get("title") or pg["path"])
            got.append((kind, title, f"{title}. {pg.get('description') or ''}\n{pg.get('body') or ''}".strip(),
                        [x.strip(" -*#") for x in str(pg.get("body") or "").splitlines()]))
    got = got[:most]
    keys, taken = [_keys(t) for _, _, t, _ in got], {" ".join(u.split()) for u in used}
    df = Counter(k for ks in keys for k in ks)
    pairs = []
    for i, a in enumerate(keys):
        for j in range(i):
            if both := _shared(a, keys[j], df, len(got)):
                pairs.append((sum(math.log(1 + len(got) / df[k]) for k in both), j, i, [a[k] for k in both][:3]))
    links, deg = [], Counter()
    for _, j, i, why in sorted(pairs, key=lambda p: (-p[0], p[1], p[2])):  # the strongest few of each: a map, not a hairball
        if deg[i] < 4 and deg[j] < 4:
            deg.update((i, j))
            links.append([j, i, why])
    return {"nodes": [{"kind": k, "name": " ".join(n.split())[:60], "text": t[:600], "used": any(" ".join(x.split())[:240] in taken for x in lines if x)}
                      for k, n, t, lines in got], "links": links}


def teach(memory, words: str, means: str) -> str:
    """The user explained what they mean by some words: kept, replacing what they meant before."""
    words, means = " ".join((words or "").split())[:80].strip(" .“”\""), " ".join((means or "").split())[:200].strip(" .")
    if not words or not means:
        return ""
    line = f"“{words}” means {means}."
    for m in memory.memories(200):
        if (old := _MEANS.match(m["text"])) and sound(old[1]) == sound(words):
            memory.update_memory(m["id"], line)
            return line
    memory.remember(line, "learned")
    return line


if __name__ == "__main__":
    book = ["Asha is my sister, she lives in Testville.", "Asha's birthday is on 4 March.", "“the studio” means my office on Hill Road.", "I like filter coffee.",
            "Goal: finish the portfolio", "The user's gym is Iron Barn (on the map).", "The dentist is Dr Rao."]
    assert recall("when is Asha's birthday", book)[0].startswith("Asha's birthday") and any("sister" in x for x in recall("when is Asha's birthday", book))
    assert recall("how far is the studio", book)[0].startswith("“the studio”")
    assert any("gym" in x for x in recall("take me to the jim", book)), "misheard, found by its sound"
    assert recall("what is the weather like", book) == [] and recall("turn it off", book) == []
    assert not any("studio" in x for x in recall("office hours", book)), "a meaning comes up for its own words, not for what it means"
    print("ok")
