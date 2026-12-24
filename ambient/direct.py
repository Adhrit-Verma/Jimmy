"""Plain instructions without a model (D77).

"Turn on dark mode, set the language to German and in Sound the volume to 70 percent": each part
names a control and what it should be, word for word. Code can match that in milliseconds; a
cloud step takes a second or more and can be down. So the request is cut into parts here, and the
agent asks `next_call` before it asks the model. The call it returns goes through the same policy,
cursor, yes and check as one from the model.

It only speaks when there's nothing to interpret: the words of a part ARE a control's name. One
part it can't place, and the model gets the rest of the request, with what was done.
"""
from __future__ import annotations

import re

from . import act

_SPLIT = re.compile(r"\s*(?:[,;]\s*(?:and\s+|then\s+)*|\band then\b|\bthen\b|\band\b)\s*", re.I)
# Anything with a condition, a negation or an "all but" needs reading, not matching.
_NOT_PLAIN = re.compile(r"\b(?:not|don'?t|never|unless|if|except|without|instead|every|each|until|when|while|but|"
                        r"undo|again|same|maybe|random|any|some|something|whichever|newest|latest|best|nearest|"
                        r"what|why|how|which|where|who)\b|\?", re.I)
_VAGUE = {"it", "this", "that", "them", "one", "all", "everything", "first", "second", "third", "last", "next", "there"}
_PLACE = r"(?:(?:in|on|under|inside)\s+(?:the\s+)?(?P<{0}>[\w ]{{2,30}}?)(?:\s+(?:tab|section|page|settings))?)"
_VERBS = (
    ("window", re.compile(r"^(?P<w>maximi[sz]e|minimi[sz]e|restore)\s+(?:the\s+)?(?P<x>[\w .+-]{2,30}?)(?:\s+(?:app|window))?$", re.I)),   # D88
    ("media", re.compile(r"^(?:(?P<play>play|resume|unpause|start)|(?P<pause>pause|stop)|(?P<next>next|skip)|(?P<prev>previous))"
                         r"(?:\s+(?:the|my|this|current|next|previous))*\s*(?P<x>songs?|music|tracks?|playback|spotify|playing)"
                         r"(?:\s+(?:on|in)\s+spotify)?$", re.I)),
    ("on", re.compile(r"^(?:turn|switch)\s+on\s+(?P<x>.+)$|^(?:enable|tick|check)\s+(?P<y>.+)$|^(?:turn|switch)\s+(?P<z>.+?)\s+on$", re.I)),
    ("off", re.compile(r"^(?:turn|switch)\s+off\s+(?P<x>.+)$|^(?:disable|untick|uncheck)\s+(?P<y>.+)$|^(?:turn|switch)\s+(?P<z>.+?)\s+off$", re.I)),
    ("pick", re.compile(r"^(?:select|choose|pick)\s+(?P<x>.+)$", re.I)),
    ("press", re.compile(r"^(?:click|press|tap|hit)\s+(?:on\s+)?(?P<x>.+)$", re.I)),
    ("tab", re.compile(r"^(?:open|go to|switch to)\s+(?P<x>.+?)\s+tab$", re.I)),
    ("app", re.compile(r"^(?:open|launch|start|switch to)\s+(?:the\s+)?(?P<x>[\w .+-]{2,30}?)(?:\s+app)?$", re.I)),
    ("to", re.compile(r"^(?:(?:set|change|switch|put|make)\s+)?(?P<x>.+?)\s+to\s+(?P<v>.+)$", re.I)),
)
_FAILED = re.compile(r"isn't there|can't|couldn't|didn't|greyed out|has no option|only goes|never type", re.I)


def _words(text: str) -> list[str]:
    return act._words(re.sub(r"\b(?:my|its|your)\b", " ", text))


def parse(part: str) -> dict | None:
    """One part of a request: {"do", "name", "value", "place"}, or None if it isn't plain."""
    text = part.strip(" .!").strip()
    text = re.sub(r"^(?:please|also|now|can you|could you|jimmy)\s+", "", text, flags=re.I)
    place = ""
    m = re.match("^" + _PLACE.format("p") + r"\s+(?=(?:set|turn|switch|change|select|choose|pick|click|press|enable|"
                 r"disable|tick|check|untick|uncheck|put|make|mute|the\s+\w+.*\sto\s)\b)", text, re.I)
    if m:
        place, text = m["p"], text[m.end():]
    for do, rx in _VERBS:
        m = rx.match(text)
        if not m:
            continue
        d = m.groupdict()
        if do == "window":
            state = {"max": "maximize", "min": "minimize", "res": "restore"}[d["w"][:3].lower()]
            return None if set(_words(d["x"])) <= _VAGUE else {"do": do, "name": d["x"], "value": state, "place": "", "text": part.strip()}
        if do == "media":
            want = next(k for k in ("play", "pause", "next", "prev") if d.get(k))
            if want == "play" and re.search(r"\b(?:next|previous)\b", text, re.I):
                want = "next" if "next" in text.lower() else "prev"
            return {"do": do, "name": want, "value": "", "place": "", "text": part.strip()}
        name = next((d[k] for k in ("x", "y", "z") if d.get(k)), "")
        if not place and do != "to":
            at = re.search(r"\s+" + _PLACE.format("q") + "$", name, re.I)
            if at:
                place, name = at["q"], name[:at.start()]
        if set(_words(name)) <= _VAGUE:              # "it", "all", or nothing: exact names only
            return None
        value = re.sub(r"\s*(?:percent|per cent)\b", "%", (d.get("v") or "").strip())
        return {"do": do, "name": name, "value": value, "place": place, "text": part.strip()}
    return {"do": "named", "name": text, "value": "", "place": place, "text": part.strip()} if len(_words(text)) >= 2 else None


def parts(request: str) -> list[dict | None]:
    """The request in order. A piece that isn't an instruction of its own belongs to the one
    before ("set the name to Tom and Jerry"). [] = not a plain request at all."""
    if re.search(r"[^\x00-\x7f‘’“”]", request):
        return []                                    # Hindi: the model reads it
    out: list[dict | None] = []
    raw: list[str] = []
    where = ""
    for piece in _SPLIT.split(request):
        if not piece.strip():
            continue
        at = re.match("^(?:then\\s+)?" + _PLACE.format("p") + "$", piece.strip(" ."), re.I)
        if at:                                       # "in Sound, set ...": for the part after it
            where = at["p"]
            continue
        p = parse(piece)
        if p and where and not p["place"]:
            p["place"] = where
        where = ""
        if raw and p is None and out[-1] and out[-1]["do"] == "to" and len(piece.split()) == 1:
            raw[-1] += " and " + piece
            out[-1] = parse(raw[-1])
            continue
        raw.append(piece)
        out.append(None if _NOT_PLAIN.search(piece) else p)
    return out if out and out[0] else []


def _named(name: str, targets: list, ok) -> act.Target | None:
    """The one control whose name is these words, in any order. Two of them: none."""
    want = set(_words(name))
    hits = [t for t in targets if ok(t) and set(_words(t.name)) == want]
    return hits[0] if len(hits) == 1 else None


def next_call(part: dict, targets: list) -> tuple[str, dict] | None:
    """The tool call for this part on this screen, or None: not here, or not certain."""
    def call(tool, t, **more):
        return tool, {"id": targets.index(t) + 1, "name": t.name, **more}
    do, name = part["do"], part["name"]
    live = [t for t in targets if t.enabled and not t.password]
    whole = _named(part["text"] if not part["place"] else name, live, lambda t: True)
    if whole is not None and do in ("named", "pick", "press"):      # "mute notifications", "select all"
        return call("set_control", whole, value="on") if "toggle" in whole.can else \
            call("click", whole) if whole.can & {"invoke", "select"} else None
    if do in ("on", "off"):
        t = _named(name, live, lambda t: "toggle" in t.can)
        return call("set_control", t, value=do) if t else None
    if do == "to":
        t = _named(name, live, lambda t: t.can & {"range", "expand", "value"} and t.kind != "HyperlinkControl")
        if t is None:
            return None
        if "range" in t.can:
            return call("set_control", t, value=part["value"]) if re.fullmatch(r"-?\d+(?:\.\d+)?%?", part["value"]) else None
        if "expand" in t.can:
            return call("set_control", t, value=part["value"])
        return call("type_text", t, text=part["value"])
    if do == "app":                                  # "open Account" with an Account tab here is that tab
        t = _named(name, live, lambda t: t.kind in ("TabItemControl", "ButtonControl", "MenuItemControl"))
        return call("click", t) if t else None
    if do == "tab":
        t = _named(name, live, lambda t: t.kind == "TabItemControl")
        return call("click", t) if t else None
    if do in ("pick", "press"):
        t = _named(name, live, lambda t: t.can & {"invoke", "select"} and "toggle" not in t.can)
        return call("click", t) if t else None
    return None


_PLAYER = {"play": ("play", "resume"), "pause": ("pause",), "next": ("next", "skip forward", "next track"),
           "prev": ("previous", "skip back", "previous track")}


def player_call(want: str, targets: list) -> tuple[str, dict] | None:
    """The player's own button: the lowest one with exactly that name (a playlist has a "Play" too,
    higher up). "done" when it's playing already."""
    def lowest(names):
        hits = [t for t in targets if t.enabled and "invoke" in t.can and t.name.strip().lower() in names]
        return max(hits, key=lambda t: t.rect[1], default=None)
    t, other = lowest(_PLAYER[want]), lowest(_PLAYER[{"play": "pause", "pause": "play"}.get(want, want)])
    if want in ("play", "pause") and other and (t is None or other.rect[1] > t.rect[1]):
        return "done", {"summary": "It's already playing." if want == "play" else "It's already paused."}
    return ("click", {"id": targets.index(t) + 1, "name": t.name}) if t else None


def tab_call(place: str, targets: list) -> tuple[str, dict] | None:
    """Open the tab or section a part names ("in Sound …"), if it isn't open already."""
    t = _named(place, [x for x in targets if x.enabled], lambda t: t.kind in ("TabItemControl", "ListItemControl", "TreeItemControl")
               and "select" in t.can)
    if t is None or "selected" in t.state:
        return None
    return "click", {"id": targets.index(t) + 1, "name": t.name}


def failed(said: str) -> bool:
    return bool(_FAILED.search(said or ""))
