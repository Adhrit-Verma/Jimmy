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
_CROSS = re.compile(r"^(?:click|press|hit|tap)\s+(?:on\s+)?(?:the\s+|that\s+)?(?:(?:far|top|right|left|upper|red|little|small|corner|window)\s+)*"
                    r"(?:cross|x|close)(?:\s+(?:button|icon|mark|sign))?(?:\s+(?:in|on|at)\s+(?:the\s+)?(?:[\w-]+\s+){0,3}(?:corner|right|top|window))?$|"
                    r"^close\s+(?:(?:the|this|that|current|whole|front|open|it)\s*)*(?:window|app)?$", re.I)
_CLOSE = re.compile(r"^(?:close|exit|quit)\s+(?:the\s+|my\s+)?(?P<x>(?!.*\b(?:tabs?|panel|dialog|pop ?up|menu|sidebar|chat|files?(?! explorer| manager)|document|curtain|"
                    r"video|ad|everything|all)\b)[\w .+&-]{2,40}?)(?:\s+(?:app|windows?))?$", re.I)
# D92: volume, by app or the whole PC. "your volume" is Jimmy's voice, handled before this.
_LOUD = re.compile(r"^(?:(?P<verb>turn down|lower|reduce|decrease|turn up|raise|increase|set|put|change|make|mute|unmute)\s+)?(?:the\s+|my\s+)?"
                   r"(?:(?P<app>[\w .-]{2,20}?)(?:'s)?\s+)??(?:(?:song|music)s?\s+)?(?:volumes?|sound)(?:\s+(?:of|on|in|for)\s+(?:the\s+|my\s+)?(?P<of>[\w .-]{2,20}?))?"
                   r"(?:\s+(?P<way>up|down|lower|higher))?(?:\s+(?P<by>to|by|at)\s+(?P<n>\d{1,3})\s*(?:%|percent)?)?(?:\s+(?:a bit|a little|please))?$", re.I)
_VERBS = (
    ("window", re.compile(r"^(?P<w>maximi[sz]e|minimi[sz]e|restore)\s+(?:the\s+)?(?P<x>[\w .+-]{2,30}?)(?:\s+(?:app|window))?$", re.I)),   # D88
    ("media", re.compile(r"^(?:(?P<play>play|resume|unpause|start)|(?P<pause>pause|stop)|(?P<next>next|skip)|(?P<prev>previous))"
                         r"(?:\s+(?:the|my|this|current|next|previous))*\s*(?P<x>songs?|music|tracks?|playback|spotify|playing)"
                         r"(?:\s+(?:on|in)\s+spotify)?(?:\s+again)?$", re.I)),
    ("on", re.compile(r"^(?:turn|switch)\s+on\s+(?P<x>.+)$|^(?:enable|tick|check)\s+(?P<y>.+)$|^(?:turn|switch)\s+(?P<z>.+?)\s+on$", re.I)),
    ("off", re.compile(r"^(?:turn|switch)\s+off\s+(?P<x>.+)$|^(?:disable|untick|uncheck)\s+(?P<y>.+)$|^(?:turn|switch)\s+(?P<z>.+?)\s+off$", re.I)),
    ("pick", re.compile(r"^(?:select|choose|pick)\s+(?P<x>.+)$", re.I)),
    ("press", re.compile(r"^(?:click|press|tap|hit)\s+(?:on\s+)?(?P<x>.+)$", re.I)),
    ("tab", re.compile(r"^(?:open|go to|switch to)\s+(?P<x>.+?)\s+tab$", re.I)),
    ("app", re.compile(r"^(?:open|launch|start|switch to)\s+(?:the\s+)?(?P<x>[\w .+-]{2,30}?)(?:\s+app)?$", re.I)),
    ("to", re.compile(r"^(?:(?:set|change|switch|put|make)\s+)?(?P<x>.+?)\s+to\s+(?P<v>.+)$", re.I)),
)
_FAILED = re.compile(r"isn't there|can't|couldn't|didn't|greyed out|has no option|only goes|never type|no player|isn't making|isn't open|I don't see|found no|I found nothing", re.I)


def _words(text: str) -> list[str]:
    return act._words(re.sub(r"\b(?:my|its|your)\b", " ", text))


def parse(part: str, where: str = "") -> dict | None:
    """One part of a request: {"do", "name", "value", "place"}, or None if it isn't plain."""
    text = part.strip(" .!").strip()
    text = re.sub(r"^(?:please|also|now|can you|could you|jimmy)\s+", "", text, flags=re.I)
    place = ""
    m = re.match("^" + _PLACE.format("p") + r"\s+(?=(?:set|turn|switch|change|select|choose|pick|click|press|enable|"
                 r"disable|tick|check|untick|uncheck|put|make|mute|the\s+\w+.*\sto\s)\b)", text, re.I)
    if m:
        place, text = m["p"], text[m.end():]
    flat = {"value": "", "place": "", "text": part.strip()}
    if _CROSS.match(text):
        return {"do": "close", "name": "", **flat}
    if m := _CLOSE.match(text):
        return {"do": "close", "name": m["x"], **flat}
    if not (place or where) and (m := _LOUD.match(text)) and (m["verb"] or m["way"] or m["n"]) and not re.search(r"\byour\b", text, re.I):
        low = f"{m['verb'] or ''} {m['way'] or ''}".lower()
        way = "-" if re.search(r"down|lower|reduce|decrease", low) else "+" if re.search(r"up|raise|increase|higher", low.replace("unmute", "")) else ""
        level = next((w for w in ("unmute", "mute") if w in low), "") or (
            m["n"] if m["n"] and m["by"].lower() != "by" else f"{way}{m['n'] or 20}" if way else "")
        if level:
            app = (m["of"] or m["app"] or "").strip()
            return {"do": "volume", "name": "" if app.lower() in ("system", "pc", "computer", "laptop", "song", "music") else app,
                    **{**flat, "value": level}}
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
            return {"do": do, "name": want, "value": "", "place": "spotify" if "spotify" in text.lower() else "", "text": part.strip()}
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


# --- a whole request that names its own tool (D92) ---------------------------------------------
# "how far is the airport", "plan two days in Jaipur": nothing for a model to work out, so nobody
# waits for one. Each pattern is the whole sentence; anything more in it, and the model reads it.
_N = {w: i for i, w in enumerate("one two three four five six seven".split(), 1)} | {"a": 1, "the": 1}
_DAY = (r"(?:(?:on|for|this|next|coming)\s+)*(?:the day after tomorrow|day after tomorrow|today|tonight|tomorrow|weekend|"
        r"(?:mon|tues|wednes|thurs|fri|satur|sun)day|\d{1,2}(?:st|nd|rd|th)?(?: of)? [a-z]{3,9}|[a-z]{3,9} \d{1,2}(?:st|nd|rd|th)?)")
_BY = r"(?:\s+(?:by|on)\s+(?P<by>car|bike|bicycle|cycle|foot|walking))?"
_HERE = r"(?:near\s?by|near (?:me|here|my (?:home|place|house))|around(?: here| me)?|close by|close to me|here)"
_NOT_A_PLACE = re.compile(r"\b(?:my|this|that|these|it|file|folder|page|tab|window|screen|document|email|chat|video|code|project|deadline|"
                          r"meeting|week|month|year|christmas|days?|timeline|history|memory|settings)\b", re.I)
_PLACE_OF_MINE = r"(?P<name>home|house|office|work|workplace|gym|college|school|hostel|shop)(?: address| location| place)?"
_POINTED = re.compile(r"^(?:copied|clipboard|this|here|(?:my |the )?(?:current )?location)$", re.I)       # the map knows what these are (atlas._meant)
_WHOLE = tuple((tool, re.compile(rx + r"$", re.I)) for tool, rx in (
    # D96: "paste the text I copied in the clipboard and use it as my home"
    ("set_home", r"(?:[\w' ]+ )?(?P<place>copied|clipboard)\b[\w' ,]*? (?:as|to be|for) (?:my|the) " + _PLACE_OF_MINE),
    ("set_home", r"(?:set|save|change|make|update|use) my " + _PLACE_OF_MINE + r" (?:to|as|from|with|using) (?:[\w' ]+ )?(?P<place>copied|clipboard)\b[\w' ]*"),
    ("set_home", r"(?:set|save|use|keep|make|mark) (?P<place>this|here|(?:my |the )?(?:current )?location)(?: (?:place|page|address))? (?:as|to be) my " + _PLACE_OF_MINE),
    ("set_home", r"(?P<place>this|here)(?: (?:place|page|address))? is my " + _PLACE_OF_MINE),
    ("directions", r"from (?P<from>.+?) (?:to|till|until) (?P<to>.+?),? how (?:long|far|much time|many (?:minutes|hours|kilometers|km))(?: (?:is it|does it take|will it take|would it take|to (?:go|get|reach)|it takes))?(?: (?P<traffic>(?:with|in) (?:the )?(?:live |current )?traffic))?" + _BY),
    ("directions", r"how (?:long|far)(?: (?:is it|does it take|will it take|would it take|is))? (?:to )?(?!(?:to|get|go|drive|walk|cycle|bike|reach|travel|does|will|would) )(?P<to>.+?)(?: from (?P<from>.+?))? (?P<traffic>(?:with|in) (?:the )?(?:live |current )?traffic)(?: (?:right )?now)?"),
    ("directions", r"how far(?: away)? is (?:it to )?(?P<to>.+?)(?: from (?P<from>.+?))?" + _BY),
    ("directions", r"how long (?:does|would|will|to) (?:it )?(?:take )?(?:me )?to (?P<go>get|go|drive|walk|cycle|bike|reach|travel) (?:to )?(?P<to>.+?)(?: from (?P<from>.+?))?(?: (?P<traffic>(?:with|in) (?:the )?(?:live |current )?traffic))?" + _BY),
    ("directions", r"(?:how (?:do|can|should) i (?:get|go) to|(?:show me |get me |give me )?(?:the )?(?:directions?|route|way) to) (?P<to>.+?)(?: from (?P<from>.+?))?" + _BY),
    ("directions", r"(?:how(?:'s| is)|what(?:'s| is)|check|show me|is there(?: any| much| a lot of)?) (?P<traffic>(?:the )?traffic)(?: like)? (?:to|on the way to|going to|towards) (?P<to>.+?)(?: from (?P<from>.+?))?(?: (?:right )?now)?"),
    ("find_place", r"(?:find|show|look for|search for|is there|are there|where(?:'s| is| are))(?: me)? (?:(?:a|an|any|some|the)\s+)?(?:(?:good|nice|nearest|closest|best|cheap)\s+)*"
                   r"(?:(?:place|places|spot) for )?(?P<query>[\w' -]{3,40}?)(?: open)?(?: (?P<here>" + _HERE + r")| (?:in|near|around|close to) (?P<near>[\w' ,.-]{3,50}))"),
    ("weather", r"(?:what(?:'s| is|s)|how(?:'s| is)|show me|tell me|check)(?: me)? (?:the )?(?:weather|forecast)(?: going to be| gonna be)?(?: like)?(?: (?:in|at|for) (?P<where>(?!the )[a-z' ,.-]{3,40}?))??(?: (?P<when>" + _DAY + r"))?"),
    ("weather", r"(?:will|is) it (?:going to )?(?:rain|be (?:hot|cold|sunny|cloudy))(?: (?:in|at) (?P<where>[a-z' ,.-]{3,40}?))??(?: (?P<when>" + _DAY + r"))?"),
    ("weather", r"(?:do|will) i need an umbrella(?: (?P<when>" + _DAY + r"))?"),
    ("plan_trip", r"(?:plan|make|create)(?: me)? (?:a |an |my )?(?P<days>\d|one|two|three|four|five|six|seven)[- ]?days?(?: (?:trip|tour|visit|itinerary|plan))? (?:to|in|for|at) (?P<where>[a-z' .-]{3,40}?)"
                  r"(?: (?:from|starting) (?P<start>" + _DAY + r"))?(?:,? (?:and )?(?:i (?:like|love)|with|for) (?P<likes>.+))?"),
    ("plan_trip", r"(?:plan|make|create)(?: me)? (?:a |my )?(?:trip|tour|itinerary) (?:to|in|for) (?P<where>[a-z' .-]{3,40}?) for (?P<days>\d|one|two|three|four|five|six|seven) days?(?: (?:from|starting) (?P<start>" + _DAY + r"))?"),
    ("book", r"(?:book|reserve|get|find|i (?:need|want))(?: me)? (?:a |an |some )?(?P<what>flight|hotel|hotel room|bus|train|cab|taxi|uber)(?: tickets?)?s?"
             r"(?: from (?P<from>[a-z' .-]{3,40}?))?(?: (?:to|in|at|near) (?P<to>[a-z' ,.-]{3,40}?))?(?: (?P<date>" + _DAY + r"))?"),
    ("set_home", r"(?:my (?P<name>home|house) is|(?:set|save|change) my " + _PLACE_OF_MINE.replace("<name>", "<name2>") + r" (?:to|as|is))(?: in| at)? (?P<place>.+)"),
    ("set_home", r"my " + _PLACE_OF_MINE + r" is (?:in|at|on) (?P<place>.+)"),
    ("set_home", r"i live(?: in| at)? (?P<place>.+)"),
    ("find_files", r"(?:find|where(?:'s| is)|look for|search for)(?: me)? (?:my|the) (?P<what>[\w' -]{2,40}? (?:file|document|pdf|spreadsheet|presentation|folder))"),
))


def whole(request: str) -> tuple[str, dict] | None:
    """(tool, arguments) for a request that is one plain question or errand of this kind."""
    from jimmy import maps
    text = re.sub(r"^(?:(?:please|also|now|hey|ok|okay|so|jimmy|can you|could you|will you)[\s,]+)+", "", request.strip(), flags=re.I)
    text = re.sub(r"[\s,]*(?:please|for me)?[\s.?!]*$", "", text, flags=re.I)
    for tool, rx in _WHOLE:
        if not (m := rx.match(text)):
            continue
        a = {k.rstrip("2"): v.strip(" ,.") for k, v in m.groupdict().items() if v}
        by = {"walk": "walk", "walking": "walk", "foot": "walk", "cycle": "bicycle", "bike": "bicycle", "bicycle": "bicycle"}
        if tool == "directions":
            a["by"] = by.get((a.get("by") or a.pop("go", "")).lower(), "car")
            a.pop("go", None)
            if maps._HERE.match(a.get("from", "")):
                a.pop("from", None)
        if tool == "find_place" and a.pop("here", "here").lower() == "here":
            if not maps.kind_of(a["query"]):                  # "is there a problem here": only kinds of place, unless "near me"
                return None
        known = lambda v: _POINTED.match(v) or maps._MINE.match(re.sub(r"^my ", "", v, flags=re.I))  # noqa: E731
        if any(not known(a.get(k, "")) and _NOT_A_PLACE.search(a.get(k, "")) or re.search(r"\b(?:and|then|for|from|with|nights?)\b", a.get(k, ""), re.I)
               for k in ("to", "from", "query", "near", "where", "place")):
            return None                                      # more was said than this pattern holds
        if "days" in a:
            a["days"] = _N.get(a["days"].lower(), a["days"])
        return tool, a
    return None


def parts(request: str) -> list[dict | None]:
    """The request in order. A piece that isn't an instruction of its own belongs to the one
    before ("set the name to Tom and Jerry"). [] = not a plain request at all."""
    if re.search(r"[^\x00-\x7f‘’“”]", request):
        return []                                    # Hindi: the model reads it
    if w := whole(request):
        return [{"do": "tool", "name": w[0], "value": w[1], "place": "", "text": request.strip()}]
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
        p = parse(piece, where)
        if p and where and not p["place"]:
            p["place"] = where
        where = ""
        if raw and p is None and out[-1] and out[-1]["do"] == "to" and len(piece.split()) == 1:
            raw[-1] += " and " + piece
            out[-1] = parse(raw[-1])
            continue
        raw.append(piece)
        out.append(None if _NOT_PLAIN.search(re.sub(r"\s+again$", "", piece) if p and p["do"] == "media" else piece) else p)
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
