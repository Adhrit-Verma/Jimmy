"""Jimmy's hands, with a virtual cursor (D41).

"Jimmy, click Sign in" / "type hello into the search box": the window in front is
read through UI Automation for things that can be pressed, ticked, picked, opened
or typed into; the best match by name is shown with a cursor of Jimmy's own (the
overlay draws it); only after your yes is it done, through the control's own
pattern (Invoke, Toggle, Select, Expand, SetValue). Your mouse and keyboard are
never touched and no click event is sent, so nothing lands anywhere else.

Never in excluded windows (banking, password managers, Jimmy itself: the bus
checks), never typing into a password box. Control names are screen content,
so untrusted: they are matched, never followed as instructions, and every
action waits for a yes.
"""
from __future__ import annotations

import ctypes
import difflib
import os
import re
import time
from dataclasses import dataclass
from pathlib import Path

_FILLER = {"the", "a", "an", "on", "in", "into", "button", "link", "box", "field", "tab", "menu", "option",
           "checkbox", "check", "icon", "item", "that", "this", "please", "called", "named", "says", "labelled",
           "labeled", "one"}
_HINTS = {"button": "ButtonControl", "link": "HyperlinkControl", "box": "EditControl", "field": "EditControl",
          "search": "EditControl", "tab": "TabItemControl", "menu": "MenuItemControl",
          "checkbox": "CheckBoxControl", "check": "CheckBoxControl"}
# Words that mean "can't take it back": the yes is asked with a warning (D41).
RISKY = re.compile(r"\b(?:send|delete|remove|submit|pay|buy|purchase|order|post|publish|confirm|transfer|"
                   r"sign out|log ?out|uninstall|discard|erase|reset|format|close account|close window)\b", re.I)


@dataclass
class Target:
    name: str
    kind: str                      # UIA control type name, e.g. "ButtonControl"
    rect: tuple[int, int, int, int]  # left, top, right, bottom (physical screen pixels)
    can: frozenset                 # patterns: invoke / toggle / select / expand / value
    password: bool = False
    uia_name: str = ""             # D42: the control's own name, to find it again ("Close")
    hwnd: int = 0                  # D42: the window it lives in
    # D76: what it is like now, so the model knows what's already done and what can't be
    state: str = ""                # "on", "off", "selected", "open", "closed", joined by ", "
    value: str = ""                # what a box holds, or a slider's number (never a password)
    enabled: bool = True
    offscreen: bool = False        # below the fold: found by name, scrolled to before it's used
    near: str = ""                 # D77: what it belongs to, when several share its name ("Play" near "phonk")
    auto_id: str = ""              # the app's own id for it: names icon buttons that have no name

    @property
    def center(self) -> tuple[int, int]:
        return (self.rect[0] + self.rect[2]) // 2, (self.rect[1] + self.rect[3]) // 2


def _words(text: str) -> list[str]:
    return [w for w in re.findall(r"[\w']+", (text or "").lower()) if w not in _FILLER]


def score(phrase: str, t: Target) -> float:
    """How well a spoken name fits a control: words in common, then spelling."""
    want, have = _words(phrase), _words(t.name)
    if not want or not have:
        return 0.0
    overlap = len(set(want) & set(have)) / len(set(want))
    close = difflib.SequenceMatcher(None, " ".join(want), " ".join(have)).ratio()
    s = 0.6 * overlap + 0.4 * close
    hint = next((_HINTS[w] for w in re.findall(r"[a-z]+", phrase.lower()) if w in _HINTS), None)
    if hint and t.kind == hint:
        s += 0.1
    return s


def best(targets: list[Target], phrase: str, typing: bool = False) -> Target | None:
    """The control the phrase names, or None if nothing fits well enough."""
    # Typing needs a box that takes text; pressing needs something other than that.
    pool = [t for t in targets if ("value" in t.can if typing else t.can - {"value"})]
    if typing and not _words(phrase) and len(pool) == 1:
        return pool[0]                       # "type hello": the one box there is
    ranked = sorted(pool, key=lambda t: -score(phrase, t))
    return ranked[0] if ranked and score(phrase, ranked[0]) >= 0.45 else None


def _patterns(ctrl, auto) -> frozenset:
    el, out = ctrl.Element, set()
    for name, prop in (("invoke", "IsInvokePatternAvailableProperty"), ("toggle", "IsTogglePatternAvailableProperty"),
                       ("select", "IsSelectionItemPatternAvailableProperty"),
                       ("expand", "IsExpandCollapsePatternAvailableProperty"),
                       ("value", "IsValuePatternAvailableProperty")):
        try:
            if el.GetCurrentPropertyValue(getattr(auto.PropertyId, prop)):
                out.add(name)
        except Exception:
            pass
    return frozenset(out)


_CAPTION = {"Close", "Minimize", "Maximize", "Restore"}


_PATTERN_PROPS = (("invoke", "IsInvokePatternAvailableProperty"), ("toggle", "IsTogglePatternAvailableProperty"),
                  ("select", "IsSelectionItemPatternAvailableProperty"),
                  ("expand", "IsExpandCollapsePatternAvailableProperty"),
                  ("value", "IsValuePatternAvailableProperty"),
                  ("range", "IsRangeValuePatternAvailableProperty"))      # D76: sliders, spinners


def _spoken_id(auto_id: str) -> str:
    """"btnSearchIcon" -> "search icon": a name for a control that has none (D76). Ids that
    are numbers or generated say nothing and give ""."""
    words = re.findall(r"[A-Z]?[a-z]{2,}|[A-Z]{2,}(?![a-z])", auto_id or "")
    words = [w.lower() for w in words if w.lower() not in ("btn", "txt", "cmb", "chk", "lbl", "ctl", "part", "id")]
    return " ".join(words) if 1 <= len(words) <= 5 and not re.search(r"\d{3,}", auto_id) else ""


def _state_of(get, can: frozenset) -> str:
    """The control's state in words, from the cached pattern properties. `get(name)` reads one."""
    out = []
    if "toggle" in can:
        out.append({0: "off", 1: "on"}.get(get("ToggleToggleStateProperty"), "partly on"))
    if "select" in can and get("SelectionItemIsSelectedProperty"):
        out.append("selected")
    if "expand" in can:
        st = get("ExpandCollapseExpandCollapseStateProperty")
        if st in (0, 1, 2):
            out.append("closed" if st == 0 else "open")
    return ", ".join(out)


# A card or account number in an ordinary box or label: never sent on (D76).
_LONG_NUMBER = re.compile(r"(?<!\d)(?:\d[ -]?){11,18}\d(?!\d)")


def _safe(text: str) -> str:
    return _LONG_NUMBER.sub("(long number)", text)


def _caption_name(c, name: str) -> str:
    """D42: "Close" is the window's or a tab's: say which."""
    parent = c.GetParentControl()
    ptype = parent.ControlTypeName if parent else ""
    if ptype == "TitleBarControl":
        return f"{name} window"
    if ptype == "TabItemControl" and parent.Name:
        return f"{name} (tab {parent.Name[:60]})"
    return name


OFFSCREEN_MAX = 300            # D76: controls below the fold kept for a search by name


def controls(hwnd: int, limit: int = 600, offscreen: bool = False) -> list[Target]:
    """What in this window can be pressed, ticked, picked, opened or typed into.
    D47: one cached UI Automation query (UIA_CACHE); the old walk if that fails."""
    from . import config
    if config.UIA_CACHE:
        try:
            try:
                return _controls_cached(hwnd, limit, offscreen)
            except Exception:                      # a page in the middle of loading: once more
                time.sleep(0.25)
                return _controls_cached(hwnd, limit, offscreen)
        except Exception as exc:
            print(f"[act] cached controls failed ({type(exc).__name__}); the old walk")
    return _controls_walk(hwnd, limit)


def _controls_cached(hwnd: int, limit: int = 600, offscreen: bool = False) -> list[Target]:
    """The same as _controls_walk, with every property each control needs fetched in the
    one FindAllBuildCache call (a cache request) instead of ~10 cross-process reads per
    control. UI Automation's own advice for bulk reads."""
    import uiautomation as auto
    from uiautomation.uiautomation import _AutomationClient

    from .screen import wake_accessibility
    out: list[Target] = []
    P = auto.PropertyId
    with auto.UIAutomationInitializerInThread():
        wake_accessibility(hwnd)
        root = auto.ControlFromHandle(hwnd)
        uia = _AutomationClient.instance().IUIAutomation
        conds = [uia.CreatePropertyCondition(getattr(P, prop), True) for _, prop in _PATTERN_PROPS]
        cond = conds[0]
        for c in conds[1:]:
            cond = uia.CreateOrCondition(cond, c)
        cr = uia.CreateCacheRequest()
        state_props = ("ToggleToggleStateProperty", "SelectionItemIsSelectedProperty",
                       "ExpandCollapseExpandCollapseStateProperty", "ValueValueProperty", "RangeValueValueProperty")
        for pid in (P.NameProperty, P.ControlTypeProperty, P.BoundingRectangleProperty, P.IsOffscreenProperty,
                    P.IsPasswordProperty, P.HelpTextProperty, P.IsEnabledProperty, P.AutomationIdProperty,
                    *[getattr(P, prop) for _, prop in _PATTERN_PROPS], *[getattr(P, x) for x in state_props]):
            cr.AddProperty(pid)
        found = root.Element.FindAllBuildCache(4, cond, cr)             # 4: all descendants
        names = getattr(auto, "ControlTypeNames", {})
        hidden = 0
        for i in range(min(found.Length, limit)):
            try:
                el = found.GetElement(i)
                off = bool(el.CachedIsOffscreen)
                r = el.CachedBoundingRectangle
                if not off and (r.right - r.left <= 2 or r.bottom - r.top <= 2):
                    continue
                kind = names.get(el.CachedControlType, "Control")
                if kind == "MenuItemControl" and el.CachedName == "System" and r.right - r.left < 60:
                    continue                           # the title bar's own menu: never what's meant
                if off:
                    # D76: below the fold, not "gone": kept to be found by name, and scrolled to.
                    hidden += 1
                    if not offscreen or hidden > OFFSCREEN_MAX:
                        continue
                own = name = (el.CachedName or "").strip()
                aid = (el.CachedAutomationId or "").strip()
                if not name:
                    name = (el.CachedHelpText or "").strip() or _spoken_id(aid)
                    if not name and kind == "EditControl":
                        name = "text box"
                if not name:
                    continue
                if kind == "ButtonControl" and name in _CAPTION:
                    name = _caption_name(auto.Control.CreateControlFromElement(el), name)
                can = frozenset(k for k, prop in _PATTERN_PROPS if el.GetCachedPropertyValue(getattr(P, prop)))
                pw = bool(el.CachedIsPassword)

                def get(prop, el=el):
                    return el.GetCachedPropertyValue(getattr(P, prop))
                value = ""
                if "range" in can:
                    value = f"{float(get('RangeValueValueProperty') or 0):g}"
                elif "value" in can and not pw and kind != "HyperlinkControl":      # a link's value is its address
                    value = _safe(" ".join(str(get("ValueValueProperty") or "").split()))[:80]
                if kind == "ComboBoxControl" and not value and not off:
                    value = _chosen_option(el, auto)
                out.append(Target(name[:120], kind, (r.left, r.top, r.right, r.bottom), can, pw, own, hwnd,
                                  _state_of(get, can), value, bool(el.CachedIsEnabled), off, aid))
            except Exception:
                continue
    return out


def _controls_walk(hwnd: int, limit: int = 600) -> list[Target]:
    """D41's walk: each property read on its own."""
    import uiautomation as auto
    from uiautomation.uiautomation import _AutomationClient

    from .screen import wake_accessibility
    out: list[Target] = []
    with auto.UIAutomationInitializerInThread():
        wake_accessibility(hwnd)
        root = auto.ControlFromHandle(hwnd)
        uia = _AutomationClient.instance().IUIAutomation
        conds = [uia.CreatePropertyCondition(getattr(auto.PropertyId, p), True) for p in (
            "IsInvokePatternAvailableProperty", "IsTogglePatternAvailableProperty",
            "IsSelectionItemPatternAvailableProperty", "IsExpandCollapsePatternAvailableProperty",
            "IsValuePatternAvailableProperty")]
        cond = conds[0]
        for c in conds[1:]:
            cond = uia.CreateOrCondition(cond, c)
        found = root.Element.FindAll(4, cond)            # 4: all descendants
        for i in range(min(found.Length, limit)):
            try:
                c = auto.Control.CreateControlFromElement(found.GetElement(i))
                if c.IsOffscreen:
                    continue
                r = c.BoundingRectangle
                if r.width() <= 2 or r.height() <= 2:
                    continue
                own = name = (c.Name or "").strip()
                if not name and c.ControlTypeName == "EditControl":
                    name = (c.GetPropertyValue(auto.PropertyId.HelpTextProperty) or "").strip() or "text box"
                if not name:
                    continue
                if c.ControlTypeName == "ButtonControl" and name in _CAPTION:
                    # D42: "Click X" once picked the window's Close (the whole app) for a tab.
                    name = _caption_name(c, name)
                out.append(Target(name[:120], c.ControlTypeName, (r.left, r.top, r.right, r.bottom),
                                  _patterns(c, auto), bool(c.Element.CurrentIsPassword), own, hwnd))
            except Exception:
                continue
    return out


def _locate(hwnd: int, t: Target, auto):
    """The live control a Target stands for: same name (or the app's id for a nameless one)
    and kind, nearest to where it was. The window may have changed since it was read."""
    from uiautomation.uiautomation import _AutomationClient
    P = auto.PropertyId
    root = auto.ControlFromHandle(hwnd)
    uia = _AutomationClient.instance().IUIAutomation
    cond = uia.CreatePropertyCondition(P.NameProperty, t.uia_name if (t.uia_name or t.auto_id) else t.name)
    if t.auto_id:                                    # both, so two nameless icons aren't confused
        cond = uia.CreateAndCondition(cond, uia.CreatePropertyCondition(P.AutomationIdProperty, t.auto_id))
    for key, prop in _PATTERN_PROPS:                 # WPF lists a dropdown's option twice: only one can be picked
        if key in t.can:
            cond = uia.CreateAndCondition(cond, uia.CreatePropertyCondition(getattr(P, prop), True))
    found = root.Element.FindAll(4, cond)
    best_c, best_d = None, 1e9
    for i in range(found.Length):
        c = auto.Control.CreateControlFromElement(found.GetElement(i))
        if c.ControlTypeName != t.kind:
            continue
        r = c.BoundingRectangle
        d = abs((r.left + r.right) // 2 - t.center[0]) + abs((r.top + r.bottom) // 2 - t.center[1])
        if d < best_d:
            best_c, best_d = c, d
    if best_c is not None or not (t.uia_name or t.name):
        return best_c
    # D78: Windows matches a name exactly, and a page's names can carry spaces and line breaks we
    # tidied away (YouTube's titles: "isn't there any more", eight times, for a video in plain view).
    # So: everything of that kind, names compared tidied, the nearest one.
    kind = next((k for k, v in getattr(auto, "ControlTypeNames", {}).items() if v == t.kind), None)
    if kind is None:
        return None
    tidy = lambda s: " ".join((s or "").split()).casefold()  # noqa: E731
    want = tidy(t.uia_name or t.name)
    cr = uia.CreateCacheRequest()
    cr.AddProperty(P.NameProperty)
    cr.AddProperty(P.BoundingRectangleProperty)
    found = root.Element.FindAllBuildCache(4, uia.CreatePropertyCondition(P.ControlTypeProperty, kind), cr)
    best_el = None
    for i in range(found.Length):
        el = found.GetElement(i)
        if tidy(el.CachedName) == want or (len(want) > 100 and tidy(el.CachedName).startswith(want)):
            r = el.CachedBoundingRectangle
            d = abs((r.left + r.right) // 2 - t.center[0]) + abs((r.top + r.bottom) // 2 - t.center[1])
            if d < best_d:
                best_el, best_d = el, d
    return auto.Control.CreateControlFromElement(best_el) if best_el is not None else None


def _into_view(c, auto) -> None:
    """D76: scroll a control below the fold into view (ScrollItemPattern; a virtual list's
    item is realized first). No mouse wheel."""
    for pid, verb in ((auto.PatternId.VirtualizedItemPattern, "Realize"), (auto.PatternId.ScrollItemPattern, "ScrollIntoView")):
        try:
            p = c.GetPattern(pid)
            if p:
                getattr(p, verb)(waitTime=0)
        except Exception:
            pass


def perform(hwnd: int, t: Target, text: str | None = None, type_s: float = 0.0) -> str:
    """Do it, after your yes. The control is found again (same name, type, place):
    the window may have changed while you decided. Returns what to say."""
    import uiautomation as auto
    with auto.UIAutomationInitializerInThread():
        c = _locate(hwnd, t, auto)
        if c is None:
            return f"“{t.name}” isn't there any more."
        if not c.IsEnabled:
            return f"“{t.name}” is greyed out, so I can't use it yet."
        if t.offscreen or c.IsOffscreen:
            _into_view(c, auto)
        said = press(c, t.name, text, auto, type_s)
        if t.kind == "ListItemControl" and text is None:
            _close_dropdown(hwnd, auto)
        return said


def press_twin(hwnd: int, t: Target) -> str:
    """D78: the press did nothing, and another control with the same name lies at the same place: a
    page's heading and the link around it look like one thing (YouTube's video titles), and only the
    link does something. Presses that one; "" if there's none."""
    import uiautomation as auto
    from uiautomation.uiautomation import _AutomationClient
    P = auto.PropertyId
    with auto.UIAutomationInitializerInThread():
        uia = _AutomationClient.instance().IUIAutomation
        cond = uia.CreateAndCondition(uia.CreatePropertyCondition(P.NameProperty, t.uia_name or t.name),
                                      uia.CreatePropertyCondition(P.IsInvokePatternAvailableProperty, True))
        found = auto.ControlFromHandle(hwnd).Element.FindAll(4, cond)
        rank = {"HyperlinkControl": 0, "ButtonControl": 1}
        near = []
        for i in range(found.Length):
            c = auto.Control.CreateControlFromElement(found.GetElement(i))
            r = c.BoundingRectangle
            if c.ControlTypeName != t.kind and r.left < t.rect[2] and r.right > t.rect[0] and r.top < t.rect[3] and r.bottom > t.rect[1]:
                near.append((rank.get(c.ControlTypeName, 2), i, c))
        if not near:
            return ""
        c = min(near, key=lambda x: x[:2])[2]
        c.GetPattern(auto.PatternId.InvokePattern).Invoke(waitTime=0)
        return f"Done: “{t.name}” (its {c.ControlTypeName.removesuffix('Control').lower()})."


def set_control(hwnd: int, t: Target, want: str) -> str:
    """D76: put a control in a state, not "press it and hope": a switch on or off, a slider
    or spinner at a number, a dropdown on one of its options. Reads the state first (already
    there: nothing is pressed) and reads it back after. UI Automation patterns only."""
    import uiautomation as auto
    with auto.UIAutomationInitializerInThread():
        c = _locate(hwnd, t, auto)
        if c is None:
            return f"“{t.name}” isn't there any more."
        if not c.IsEnabled:
            return f"“{t.name}” is greyed out, so I can't use it yet."
        if c.Element.CurrentIsPassword:
            return "I never type into password boxes."
        if t.offscreen or c.IsOffscreen:
            _into_view(c, auto)
        low = want.strip().lower()
        tp = c.GetPattern(auto.PatternId.TogglePattern)
        if tp and low in ("on", "off"):
            goal = 1 if low == "on" else 0
            if tp.ToggleState == goal:
                return f"“{t.name}” is already {low}."
            for _ in range(2):                       # a three-state box may need two
                tp.Toggle(waitTime=0)
                time.sleep(0.05)
                if tp.ToggleState == goal:
                    return f"“{t.name}” is {low} now."
            return f"“{t.name}” didn't turn {low}."
        rp = c.GetPattern(auto.PatternId.RangeValuePattern)
        num = re.search(r"-?\d+(?:\.\d+)?", low)
        if rp and num and not rp.IsReadOnly:
            lo, hi, n = rp.Minimum, rp.Maximum, float(num[0])
            if "%" in low:
                n = lo + (hi - lo) * n / 100
            if not lo <= n <= hi:
                return f"“{t.name}” only goes from {lo:g} to {hi:g}."
            rp.SetValue(n, waitTime=0)
            return f"“{t.name}” is at {rp.Value:g} now."
        if c.GetPattern(auto.PatternId.ExpandCollapsePattern):
            return _pick_option(c, t, want, auto)
        sp = c.GetPattern(auto.PatternId.SelectionItemPattern)
        if sp and low in ("on", "selected"):
            sp.Select(waitTime=0)
            return f"“{t.name}” is selected now."
        return f"I can't set “{t.name}” to “{want}”: click it, or type into it."


def _pick_option(c, t: Target, want: str, auto) -> str:
    """Open a dropdown, pick the option whose name fits, close it, and read it back. If
    nothing fits, the options are named so the next try can be right."""
    from uiautomation.uiautomation import _AutomationClient
    ep = c.GetPattern(auto.PatternId.ExpandCollapsePattern)
    uia = _AutomationClient.instance().IUIAutomation
    if ep.ExpandCollapseState == 0:
        ep.Expand(waitTime=0)
    cond = uia.CreatePropertyCondition(auto.PropertyId.ControlTypeProperty, auto.ControlType.ListItemControl)
    items: list = []
    end = time.monotonic() + 1.5
    while time.monotonic() < end and not items:
        # A WPF or browser list is inside the box; a WinForms or WinUI one is its own popup.
        f = c.Element.FindAll(4, cond)
        items = [auto.Control.CreateControlFromElement(f.GetElement(i)) for i in range(f.Length)]
        if not items and (box := ctypes.windll.user32.FindWindowW("ComboLBox", None)):
            # by window class, not a UI Automation search of the whole desktop: that took 4 s
            lb = auto.ControlFromHandle(box)
            if lb and lb.ProcessId == c.ProcessId:
                f = lb.Element.FindAll(4, cond)
                items = [auto.Control.CreateControlFromElement(f.GetElement(i)) for i in range(f.Length)]
        if not items:
            time.sleep(0.08)
    try:
        names = [(x.Name or "").strip() for x in items]
        low = want.strip().lower()
        hit = next((i for i, n in enumerate(names) if n.lower() == low), None)
        if hit is None:
            fits = sorted(((score(want, Target(n, "ListItemControl", (0, 0, 0, 0), frozenset())), i)
                           for i, n in enumerate(names) if n), reverse=True)
            if fits and fits[0][0] >= 0.6 and (len(fits) == 1 or fits[0][0] - fits[1][0] >= 0.1):
                hit = fits[0][1]
        if hit is None:
            return f"“{t.name}” has no option “{want}”. It has: {', '.join(n for n in names[:25] if n) or 'nothing I can read'}."
        sp = items[hit].GetPattern(auto.PatternId.SelectionItemPattern)
        if not sp:
            return f"I can't pick “{names[hit]}” in “{t.name}”."
        _into_view(items[hit], auto)
        sp.Select(waitTime=0)
        return (f"“{t.name}” is “{names[hit]}” now." if sp.IsSelected else
                f"I picked “{names[hit]}” in “{t.name}”, but it didn't stay.")
    finally:
        try:
            if ep.ExpandCollapseState != 0:
                ep.Collapse(waitTime=0)
        except Exception:
            pass


def read_text(hwnd: int, limit: int = 6000) -> str:
    """D76: what the window says: its document (TextPattern) or its labels and values, in
    reading order. Password boxes are never read. One cached query, like `controls`."""
    import uiautomation as auto
    from uiautomation.uiautomation import _AutomationClient

    from .screen import wake_accessibility
    P, CT = auto.PropertyId, auto.ControlType
    with auto.UIAutomationInitializerInThread():
        wake_accessibility(hwnd)
        root = auto.ControlFromHandle(hwnd)
        uia = _AutomationClient.instance().IUIAutomation
        kinds = [CT.TextControl, CT.EditControl, CT.DocumentControl, CT.ListItemControl, CT.DataItemControl,
                 CT.HeaderItemControl, CT.StatusBarControl]
        cond = uia.CreatePropertyCondition(P.ControlTypeProperty, kinds[0])
        for k in kinds[1:]:
            cond = uia.CreateOrCondition(cond, uia.CreatePropertyCondition(P.ControlTypeProperty, k))
        cr = uia.CreateCacheRequest()
        for pid in (P.NameProperty, P.ValueValueProperty, P.BoundingRectangleProperty, P.IsOffscreenProperty,
                    P.IsPasswordProperty, P.ControlTypeProperty):
            cr.AddProperty(pid)
        found = root.Element.FindAllBuildCache(4, cond, cr)
        rows, seen = [], set()
        for i in range(min(found.Length, 1500)):
            el = found.GetElement(i)
            if el.CachedIsOffscreen or el.CachedIsPassword:
                continue
            name = " ".join((el.CachedName or "").split())
            val = " ".join(str(el.GetCachedPropertyValue(P.ValueValueProperty) or "").split())
            line = f"{name}: {val}" if name and val and val != name else name or val
            r = el.CachedBoundingRectangle
            if line and (line, r.top // 12) not in seen:
                seen.add((line, r.top // 12))
                rows.append((r.top // 12, r.left, line))
        rows.sort()
        out, last = [], None
        for top, _, line in rows:
            if out and top == last:
                out[-1] += " | " + line
            else:
                out.append(line)
            last = top
        return _safe("\n".join(out))[:limit]


def _close_dropdown(hwnd: int, auto) -> None:
    """D76: an option picked in an open dropdown only counts once the list closes (WPF, whose
    open list isn't under its box in the tree: so the window's open dropdown is looked for)."""
    from uiautomation.uiautomation import _AutomationClient
    P, uia = auto.PropertyId, _AutomationClient.instance().IUIAutomation
    cond = uia.CreateAndCondition(
        uia.CreatePropertyCondition(P.ControlTypeProperty, auto.ControlType.ComboBoxControl),
        uia.CreatePropertyCondition(P.ExpandCollapseExpandCollapseStateProperty, 1))
    el = auto.ControlFromHandle(hwnd).Element.FindFirst(4, cond)
    if el:
        auto.Control.CreateControlFromElement(el).GetPattern(auto.PatternId.ExpandCollapsePattern).Collapse(waitTime=0)


def find_in_lists(hwnd: int, want: str, budget_s: float = 1.5) -> list[Target]:
    """D76: rows of a long list that don't exist yet. A virtual list makes only the rows you
    see; its ItemContainerPattern is asked for the rest by exact name, else the list is paged
    through (ScrollPattern) within the budget. A row found is made real and scrolled into view, so it can be pressed."""
    import uiautomation as auto
    from uiautomation.uiautomation import _AutomationClient
    P, out, end = auto.PropertyId, [], time.monotonic() + budget_s
    with auto.UIAutomationInitializerInThread():
        uia = _AutomationClient.instance().IUIAutomation
        found = auto.ControlFromHandle(hwnd).Element.FindAll(
            4, uia.CreatePropertyCondition(P.IsItemContainerPatternAvailableProperty, True))
        for i in range(found.Length):
            box = auto.Control.CreateControlFromElement(found.GetElement(i))
            if box.IsOffscreen or box.ControlTypeName == "ComboBoxControl":
                continue
            raw = box.GetPattern(auto.PatternId.ItemContainerPattern).pattern
            hit = None
            for name in dict.fromkeys((want, want.title(), want.capitalize())):
                hit = raw.FindItemByProperty(None, P.NameProperty, name)
                if hit:
                    break
            sp = None if hit else box.GetPattern(auto.PatternId.ScrollPattern)
            if sp and sp.VerticallyScrollable:          # not the exact name: page through it
                start, at = sp.VerticalScrollPercent, 0.0
                step = max(2.0, min(50.0, 90.0 * sp.VerticalViewSize / max(1.0, 100.0 - sp.VerticalViewSize)))
                rows = uia.CreatePropertyCondition(P.ControlTypeProperty, auto.ControlType.ListItemControl)
                while not hit and time.monotonic() < end:
                    sp.SetScrollPercent(-1, min(at, 100.0), waitTime=0)
                    time.sleep(0.04)
                    f = box.Element.FindAll(4, rows)
                    fits = [(score(want, Target(e.CurrentName or "", "ListItemControl", (0, 0, 0, 0), frozenset())), k)
                            for k, e in enumerate(f.GetElement(k) for k in range(f.Length))]
                    if fits and max(fits)[0] >= 0.7:
                        hit = f.GetElement(max(fits)[1])
                    if at >= 100:
                        break
                    at += step
                if not hit:
                    sp.SetScrollPercent(-1, start, waitTime=0)      # nothing: left as it was
            if hit:
                c = auto.Control.CreateControlFromElement(hit)
                _into_view(c, auto)
                r = c.BoundingRectangle
                can = _patterns(c, auto)
                out.append(Target((c.Name or want)[:120], c.ControlTypeName, (r.left, r.top, r.right, r.bottom), can,
                                  False, c.Name or "", hwnd, "selected" if "select" in can and c.GetPattern(
                                      auto.PatternId.SelectionItemPattern).IsSelected else "", "", bool(c.IsEnabled)))
    return out


def _chosen_option(el, auto) -> str:
    """What a dropdown without a readable value is on: its selected item's name."""
    try:
        p = auto.Control.CreateControlFromElement(el).GetPattern(auto.PatternId.SelectionPattern)
        got = p.GetSelection() if p else []
        return (got[0].Name or "").strip()[:80] if got else ""
    except Exception:
        return ""


def _type_out(vp, text: str, secs: float) -> None:
    """D78: the text grows in the box over `secs`, like typing, through the box's own Value
    pattern (no key is sent). Whatever happens on the way, the caller sets the whole text last."""
    try:
        held = str(vp.Value or "")
        start = len(held) if text.startswith(held) else 0          # adding to what's there: from its end
        n = min(len(text) - start, max(1, int(secs / 0.05)))
        t0 = time.monotonic()
        for k in range(1, n):
            vp.SetValue(text[:start + (len(text) - start) * k // n], waitTime=0)
            time.sleep(max(0.0, t0 + secs * k / n - time.monotonic()))
            if time.monotonic() - t0 > secs + 0.4:
                return                                              # a slow box: enough
    except Exception:
        pass


def press(c, name: str, text: str | None, auto, type_s: float = 0.0) -> str:
    """What "click" or "type" means for this control, through its own patterns.
    D45: a text box (Chrome's address bar has Value, not Invoke) is "clicked" by
    putting the cursor in it, through UI Automation: no mouse event."""
    if text is not None:
        if c.Element.CurrentIsPassword:
            return "I never type into password boxes."
        vp = c.GetPattern(auto.PatternId.ValuePattern)
        if not vp or vp.IsReadOnly:
            return f"I can't type into “{name}”."
        if type_s and 3 <= len(text) <= 200:
            _type_out(vp, text, type_s)
        vp.SetValue(text, waitTime=0)
        return f"Typed into “{name}”."
    for pid, verb in ((auto.PatternId.InvokePattern, "Invoke"), (auto.PatternId.TogglePattern, "Toggle"),
                      (auto.PatternId.SelectionItemPattern, "Select")):
        p = c.GetPattern(pid)
        if p:
            getattr(p, verb)(waitTime=0)
            return f"Done: “{name}”."
    p = c.GetPattern(auto.PatternId.ExpandCollapsePattern)
    if p and p.ExpandCollapseState != 3:             # 3: a leaf, nothing to open
        (p.Collapse if p.ExpandCollapseState == 1 else p.Expand)(waitTime=0)     # 1: expanded
        return f"Opened “{name}”."
    if c.GetPattern(auto.PatternId.ValuePattern):
        c.SetFocus()
        return f"Focused “{name}”."
    # D76: an older control (MSAA) with only a default action: UI Automation runs that too.
    p = c.GetPattern(auto.PatternId.LegacyIAccessiblePattern)
    if p and p.DefaultAction:
        p.DoDefaultAction(waitTime=0)
        return f"Done: “{name}”."
    return f"I can't press “{name}” without your mouse."


def value_of(hwnd: int, t: Target) -> str | None:
    """D48: what a box holds now (ValuePattern.Value), to check a typing step. None if
    it can't be read (no such control any more, no Value, a password box)."""
    import uiautomation as auto
    with auto.UIAutomationInitializerInThread():
        c = _locate(hwnd, t, auto)
        if c is None or c.Element.CurrentIsPassword:
            return None
        vp = c.GetPattern(auto.PatternId.ValuePattern)
        return str(vp.Value) if vp else None


def submit(hwnd: int, t: Target) -> str:
    """D42: press Enter in a box (to run what was typed there). The box is focused
    through UI Automation and Enter is sent only if the focus really landed there,
    so the key can't go anywhere else."""
    import uiautomation as auto
    with auto.UIAutomationInitializerInThread():
        box = _locate(hwnd, t, auto)
        if box is None:
            return f"\u201c{t.name}\u201d isn't there any more."
        box.SetFocus()
        focused = auto.GetFocusedControl()
        if not focused or not auto.ControlsAreSame(focused, box):
            return f"I couldn't put the cursor in \u201c{t.name}\u201d, so I didn't press Enter."
        auto.SendKeys("{Enter}", waitTime=0.05)
        return f"Searched in \u201c{t.name}\u201d."


def close_app(name: str) -> str:
    """D42: close an app's windows the way its own X does (WM_CLOSE): it may ask to
    save. Only after the user's yes (the agent asks)."""
    import ctypes

    from .screen import _exe_for_pid
    user32 = ctypes.windll.user32
    want = re.sub(r"[^a-z0-9]", "", name.lower()).replace("google", "")
    hits = []

    def cb(hwnd, _):
        if user32.IsWindowVisible(hwnd) and user32.GetWindowTextLengthW(hwnd):
            pid = ctypes.c_ulong()
            user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
            exe = re.sub(r"[^a-z0-9]", "", Path(_exe_for_pid(pid.value)).stem.lower())
            if want and (exe == want or exe.startswith(want) or want.startswith(exe)) and exe != "electron":
                hits.append(hwnd)
        return True
    user32.EnumWindows(ctypes.WINFUNCTYPE(ctypes.c_bool, ctypes.c_void_p, ctypes.c_void_p)(cb), 0)
    for h in hits:
        user32.PostMessageW(h, 0x0010, 0, 0)        # WM_CLOSE
    return f"Closed {name}." if hits else f"I don't see {name} open."


# --- D45: other windows: list, switch to, minimize / maximize / restore ---------------
# Shell surfaces, not windows to act on: the tray overflow, the taskbar, Start and Search.
# After closing Spotify the tray popup was in front, and three requests ran against it.
# D71: the desktop (Progman / WorkerW) is not shell: its icons are controls to read and press.
SHELL_CLASSES = {"NotifyIconOverflowWindow", "Shell_TrayWnd", "Shell_SecondaryTrayWnd", "Windows.UI.Core.CoreWindow",
                 "TopLevelWindowForOverflowXamlIsland", "XamlExplorerHostIslandWindow"}


def top_windows() -> list[tuple[int, str, str, str]]:
    """(hwnd, exe, title, class) of the visible, titled top-level windows, front first."""
    import ctypes

    from .screen import _exe_for_pid
    user32 = ctypes.windll.user32
    out: list[tuple[int, str, str, str]] = []

    def cb(hwnd, _):
        n = user32.GetWindowTextLengthW(hwnd)
        if not user32.IsWindowVisible(hwnd) or not n or user32.GetWindow(hwnd, 4):     # 4: GW_OWNER
            return True
        title = ctypes.create_unicode_buffer(n + 1)
        user32.GetWindowTextW(hwnd, title, n + 1)
        cls = ctypes.create_unicode_buffer(256)
        user32.GetClassNameW(hwnd, cls, 256)
        if cls.value in SHELL_CLASSES:
            return True
        pid = ctypes.c_ulong()
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
        out.append((int(hwnd), _exe_for_pid(pid.value), title.value, cls.value))
        return True
    user32.EnumWindows(ctypes.WINFUNCTYPE(ctypes.c_bool, ctypes.c_void_p, ctypes.c_void_p)(cb), 0)
    return out


def pick_window(name: str, windows: list[tuple[int, str, str, str]]) -> tuple[int, str, str, str] | None:
    """The window an app name means: its exe, then its title, then the closest spelling."""
    from .insights import app_name
    want = re.sub(r"[^a-z0-9]", "", (name or "").lower()).replace("google", "")
    if not want:
        return None
    labels = [(w, re.sub(r"[^a-z0-9]", "", app_name(w[1]).lower()).replace("google", "")) for w in windows]
    for test in (lambda lab, w: lab == want, lambda lab, w: lab.startswith(want) or want.startswith(lab),
                 lambda lab, w: want in re.sub(r"[^a-z0-9]", "", w[2].lower())):
        hit = next((w for w, lab in labels if lab and test(lab, w)), None)
        if hit:
            return hit
    close = difflib.get_close_matches(want, [lab for _, lab in labels if lab], n=1, cutoff=0.6)
    return next((w for w, lab in labels if close and lab == close[0]), None)


def window_state(hwnd: int, state: str) -> bool:
    """Minimize / maximize / restore through UI Automation's WindowPattern (invariant 12)."""
    import uiautomation as auto
    with auto.UIAutomationInitializerInThread():
        wp = auto.ControlFromHandle(hwnd).GetPattern(auto.PatternId.WindowPattern)
        if not wp:
            return False
        want = {"restore": 0, "maximize": 1, "minimize": 2}[state]
        wp.SetWindowVisualState(want, waitTime=0.1)
        try:
            return int(wp.WindowVisualState) == want          # D48: read it back, don't assume
        except Exception:
            return True


def focus_window(hwnd: int) -> bool:
    """Bring a window to the front through UI Automation: restore it if minimized, then SetFocus."""
    import uiautomation as auto
    with auto.UIAutomationInitializerInThread():
        c = auto.ControlFromHandle(hwnd)
        wp = c.GetPattern(auto.PatternId.WindowPattern)
        if wp and wp.WindowVisualState == 2:            # minimized
            wp.SetWindowVisualState(0, waitTime=0.1)
        c.SetFocus()
        # D77: read back, not assumed: Windows may refuse to hand over the front
        u = ctypes.windll.user32
        for _ in range(10):
            if u.GetForegroundWindow() == hwnd:
                return True
            time.sleep(0.05)
        if wp:                                          # minimize + restore puts it in front
            wp.SetWindowVisualState(2, waitTime=0.1)
            wp.SetWindowVisualState(0, waitTime=0.2)
        return u.GetForegroundWindow() == hwnd


# --- opening apps ----------------------------------------------------------------

def _start_menu() -> list[Path]:
    roots = [Path(os.environ.get("APPDATA", "")) / "Microsoft/Windows/Start Menu/Programs",
             Path(os.environ.get("PROGRAMDATA", "")) / "Microsoft/Windows/Start Menu/Programs"]
    return [p for r in roots if r.exists() for p in r.rglob("*.lnk")]


def find_app(name: str, shortcuts: list[Path] | None = None) -> Path | None:
    """A Start-menu shortcut for "Chrome", "spotify", "VS Code": exact, then starts
    with, then the closest spelling. Uninstallers and help links are never picked."""
    want = re.sub(r"[^a-z0-9 ]", "", name.lower()).strip()
    want = {"vs code": "visual studio code", "vscode": "visual studio code", "chrome": "google chrome",
            "word": "word", "excel": "excel"}.get(want, want)
    if not want:
        return None
    links = [p for p in (shortcuts if shortcuts is not None else _start_menu())
             if not re.search(r"uninstall|help|readme|documentation|release notes", p.stem, re.I)]
    names = {p: re.sub(r"[^a-z0-9 ]", "", p.stem.lower()) for p in links}
    for test in (lambda n: n == want, lambda n: n.startswith(want), lambda n: want in n.split()):
        hits = sorted((p for p, n in names.items() if test(n)), key=lambda p: len(p.stem))
        if hits:
            return hits[0]
    close = difflib.get_close_matches(want, list(names.values()), n=1, cutoff=0.8)
    return next((p for p, n in names.items() if close and n == close[0]), None)


def open_app(name: str) -> str:
    """Start an app you named. Opening isn't input to another app; it's what you asked."""
    proto = re.sub(r"[^a-z0-9]", "", name.lower())
    # D78: Windows' own two, by name, before any shortcut: "Settings" opened "WSL Settings".
    if proto in ("settings", "windowssettings", "systemsettings"):
        os.startfile("ms-settings:")
        return "Opening Settings."
    if proto in ("explorer", "fileexplorer", "files", "myfiles"):
        os.startfile(str(Path.home()))
        return "Opening File Explorer."
    link = find_app(name)
    if link:
        os.startfile(str(link))
        return f"Opening {link.stem}."
    # Store apps (Spotify, WhatsApp) have no shortcut but register a link type
    # ("spotify:"); only one that exists is opened, or Windows asks for an app.
    proto = re.sub(r"[^a-z0-9]", "", name.lower())
    try:
        import winreg
        with winreg.OpenKey(winreg.HKEY_CLASSES_ROOT, proto) as k:
            winreg.QueryValueEx(k, "URL Protocol")
    except OSError:
        return f"I couldn't find an app called “{name}”."
    os.startfile(f"{proto}:")
    return f"Opening {name.strip().title()}."
