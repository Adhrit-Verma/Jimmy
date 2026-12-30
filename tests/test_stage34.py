"""D97: the exact point of a place the open maps don't have, the road's end, and the second brain as a map.
Offline: invented places and notes, the map services on httpx.MockTransport, a pretend browser.

    .\\.venv\\Scripts\\python.exe tests\\test_stage34.py
"""
from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), str(ROOT / "tests")]

import test_stage33 as t33  # noqa: E402  (its map services, and a JIMMY_DATA of its own)

from ambient import ask, atlas, screen  # noqa: E402
from ambient.atlas import Atlas  # noqa: E402
from jimmy import brain, maps  # noqa: E402

PLACE = "https://www.google.com/maps/place/{}/@13.0,77.5,17z/data=!3m1!4b1!4m6!3m5!1s0x1:0x2!8m2!3d13.0107!4d77.5512!16s"
LIST = "https://www.google.com/maps/search/{}/@13.0,77.5,13z/data=!3m1"


class Browser:
    """Shows `pages` one after another once an address is opened."""
    def __init__(self, *pages, before=""):
        self.pages, self.now, self.opened = list(pages), before, []

    def open(self, url):
        self.opened.append(url)
        return "ok"

    def page(self):
        if self.opened and self.pages:
            self.now = self.pages.pop(0)
        return self.now


def _atlas(b):
    t33.t32.fresh() if hasattr(t33.t32, "fresh") else None
    return Atlas(lambda: None, b.open, page=b.page)


def test_a_place_the_open_maps_dont_have():
    old, atlas.READ_EVERY_S, atlas.READ_S = atlas.READ_EVERY_S, 0, 1
    try:
        b = Browser("https://www.google.com/maps/search/", LIST.format("x"), PLACE.format("Zorblat+Annexe,+Mill+Lane,+Testville"))
        a = _atlas(b)
        said = a.tool("set_home", {"place": "Zorblat Annexe"})
        assert "query=Zorblat%20Annexe" in b.opened[0] and len(b.opened) == 1, b.opened
        assert said.startswith("Saved as your home: Zorblat Annexe, Mill Lane"), said
        assert (maps.home()["lat"], maps.home()["lon"]) == (13.0107, 77.5512), "the pin (!3d!4d), not the middle of the view (@)"
        said = a.tool("directions", {"to": "zorblat annexe", "from": "Bengaluru"})
        assert len(b.opened) == 1 and "Zorblat Annexe is" in said, ("known now: no second look", said)

        b = Browser(PLACE.format("Night+Bazaar"))                         # Google swaps in another place: said, and never kept
        said = _atlas(b).tool("set_home", {"place": "Wibble Court", "name": "office"})
        assert "Google Maps has Night Bazaar for that" in said and "this is my office" in said and "office" not in maps.own_places(), said

        b = Browser(LIST.format("Quuxmart"))                              # several: the user picks, nothing is guessed
        said = _atlas(b).tool("directions", {"to": "Quuxmart Depot"})
        assert "pick the right one" in said and "take me to this place" in said, said

        stale = PLACE.format("Old+Fort")                                  # the page that was open before isn't the answer
        said = _atlas(Browser(stale, stale, LIST.format("y"), before=stale)).tool("set_home", {"place": "Flumox Tower", "name": "office"})
        assert "Google Maps is open with it" in said and "office" not in maps.own_places(), said
    finally:
        atlas.READ_EVERY_S = old
        maps.set_home(None)


def test_google_addresses():
    p = maps.learn_exact("q", PLACE.format("12,+Mill+Lane,+Testville,+Testland"))
    assert p["name"] == "12, Mill Lane" and p["label"] == "Testville, Testland", p
    assert maps.learn_exact("q", LIST.format("cafes")) is None and maps.learn_exact("q", "https://evil.example/maps/") is None
    maps._exact.clear()


def test_the_address_bar_is_an_address():
    """Edge and Chrome name the box, and the name came first: no page address was ever clean."""
    import uiautomation as auto

    class EditControl:
        Name, ControlTypeName = "Address and search bar", "EditControl"

        def GetValuePattern(self):
            return type("V", (), {"Value": "https://example.org/a/b?secret=1"})()

        def GetChildren(self):
            return []
    old = auto.ControlFromHandle, screen.wake_accessibility
    auto.ControlFromHandle, screen.wake_accessibility = lambda h: EditControl(), lambda h: None
    try:
        url = screen.window_text(1).url
    finally:
        auto.ControlFromHandle, screen.wake_accessibility = old
    assert url == "https://example.org/a/b?secret=1" and screen.clean_url(url) == "https://example.org/a/b", url


def test_where_the_road_ends():
    end = {"name": "Hill Fort", "lat": 10.0, "lon": 20.0}
    way = {"km": 5.0, "min": 9, "via": "", "legs": [], "steps": [], "mode": "car", "line": [[20.1, 10.0], [20.0, 10.004]]}
    old = atlas._places, maps.route, maps.traffic, maps.place
    atlas._places, maps.route, maps.traffic, maps.place = lambda q, o: [end], lambda p, m: way, lambda p: None, lambda *a, **k: {"name": "Town", "lat": 10.0, "lon": 20.1}
    try:
        assert "The road stops 440 m from it." in atlas.directions({"to": "Hill Fort"})[0]
        way["line"][-1] = [20.0, 10.0003]
        assert "stops" not in atlas.directions({"to": "Hill Fort"})[0], "a door by the road needs no word"
    finally:
        atlas._places, maps.route, maps.traffic, maps.place = old


class Notes:
    def __init__(self, *facts):
        self.facts = facts

    def memories(self, n=100):
        return [{"id": i, "text": t} for i, t in enumerate(self.facts)]

    def goals(self, state="active"):
        return [{"text": "Run 5 km in spring"}]

    def reminders(self):
        return [{"text": "Buy a birthday present for Asha"}]


def test_the_brain_as_a_map():
    mem = Notes("Asha's birthday is on 4 March", "“the studio” means my office on Hill Road.", "The bus will come at nine")
    places = {"office": {"name": "Hill Road 12", "label": "Testville"}}
    pages = [{"path": "people/asha.md", "title": "Asha", "body": "- visits in March"}, {"path": "me/remembered.md", "title": "Told", "body": "- x"}]
    used = brain.recall("when is Asha's birthday", brain.notes(mem, places))
    g = brain.graph(mem, places, pages, used)
    at = {(n["kind"], n["name"]): i for i, n in enumerate(g["nodes"])}
    assert set(at) == {("fact", "Asha's birthday is on 4 March"), ("word", "the studio"), ("fact", "The bus will come at nine"), ("goal", "Run 5 km in spring"),
                       ("reminder", "Buy a birthday present for Asha"), ("place", "office"), ("person", "Asha")}, "each thing once; a list page isn't a thing"
    links = {frozenset(x[:2]): x[2] for x in g["links"]}
    assert "birthday" in links[frozenset((at["fact", "Asha's birthday is on 4 March"], at["reminder", "Buy a birthday present for Asha"]))]
    assert frozenset((at["word", "the studio"], at["place", "office"])) in links
    assert not any(at["goal", "Run 5 km in spring"] in k and at["fact", "The bus will come at nine"] in k for k in links), "km isn't come"
    assert g["nodes"][at["fact", "Asha's birthday is on 4 March"]]["used"] and not g["nodes"][at["fact", "The bus will come at nine"]]["used"]
    many = brain.graph(Notes(*(f"note {i} about topic{i % 40}" for i in range(400))), {}, [])
    assert len(many["nodes"]) == 160 and max(sum(i in x[:2] for x in many["links"]) for i in range(160)) <= 4


def test_show_me_your_brain():
    for said in ("show me your second brain", "open the brain map", "show me your brain"):
        assert ask.command(said) and ask.command(said)[0] == "open" and "brain" in ask.command(said)[1], said
    assert not ask.command("what is a brain made of")


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_") and callable(fn):
            try:
                fn()
                print("ok  ", name)
            except Exception as exc:
                import traceback
                print("FAIL", name, type(exc).__name__, exc)
                traceback.print_exc()
