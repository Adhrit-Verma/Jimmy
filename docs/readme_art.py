"""The README's moving pictures (D91): Jimmy's mark, a task being done, a quiet evening, buttons.

    python docs/readme_art.py        # writes docs/img/readme-*.svg; needs fontTools

SVG, because GitHub plays CSS animation in one and it stays sharp and small. Text is drawn as
shapes in the overlay's own typeface (Segoe UI Variable), so it looks the same on a phone or a Mac.
Every element's plain state is its *last* frame: with reduced motion, nothing moves and nothing is
missing. The mark's geometry is overlay/src/Logo.jsx's. Everything shown is invented.
"""
from __future__ import annotations

import random
from functools import lru_cache
from pathlib import Path

from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont

OUT = Path(__file__).resolve().parent / "img"
BARS = (0.38, 0.72, 1.0, 0.62, 0.42)          # Logo.jsx
BG, INK, SOFT, MUTE, FAINT = "#06070a", "#fafafa", "#d4d4d8", "#a1a1aa", "#71717a"
SKY, SKY2, EME = "#7dd3fc", "#0ea5e9", "#34d399"


@lru_cache
def font(weight: int):
    f = TTFont(r"C:\Windows\Fonts\SegUIVar.ttf")
    return f.getGlyphSet(location={"wght": weight, "opsz": 36}), f.getBestCmap(), f["head"].unitsPerEm


def width(s: str, size: float, weight: int = 400, track: float = 0) -> float:
    glyphs, cmap, em = font(weight)
    return sum(glyphs[cmap[ord(c)]].width * size / em + track * size for c in s) - track * size


def text(s: str, x: float, y: float, size: float, fill: str = INK, weight: int = 400, at: str = "start",
         track: float = 0, attrs: str = "") -> str:
    glyphs, cmap, em = font(weight)
    k = size / em
    x -= {"start": 0, "middle": .5, "end": 1}[at] * width(s, size, weight, track)
    pen = SVGPathPen(glyphs, ntos=lambda v: f"{v:.1f}".rstrip("0").rstrip("."))
    for c in s:
        g = glyphs[cmap[ord(c)]]
        g.draw(TransformPen(pen, (k, 0, 0, -k, x, y)))
        x += g.width * k + track * size
    return f'<path d="{pen.getCommands()}" fill="{fill}" {attrs}/>'


def mark(cx: float, cy: float, w: float) -> str:
    """Jimmy's mark, its bars breathing as they do while it listens."""
    h, bw = w * .52, w * .075
    gap = (w * .62 - 5 * bw) / 4
    left, inner = cx - (5 * bw + 4 * gap) / 2, h * .64
    out = (f'<rect x="{cx - w / 2}" y="{cy - h / 2}" width="{w}" height="{h}" rx="{h / 2}" fill="#171717" '
           f'stroke="#2b2b2f" stroke-width="{w * .012:.1f}"/>')
    for i, k in enumerate(BARS):
        bh = inner * k
        out += (f'<rect class="bar" style="animation-delay:{i * .18:.2f}s;--s:{.55 + i % 2 * .25}" x="{left + i * (bw + gap):.1f}" '
                f'y="{cy - bh / 2:.1f}" width="{bw:.1f}" height="{bh:.1f}" rx="{bw / 2:.1f}" fill="url(#sky)"/>')
    return out


def frames(name: str, *stops: tuple[str, str]) -> str:
    return f"@keyframes {name}{{" + "".join(f"{p}{{{css}}}" for p, css in stops) + "}"


def svg(name: str, w: int, h: int, title: str, body: str, css: str = "", defs: str = "", panel: bool = True) -> None:
    base = f'<rect width="{w}" height="{h}" rx="28" fill="{BG}"/>' if panel else ""
    (OUT / f"readme-{name}.svg").write_text(
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}" role="img"><title>{title}</title>'
        f'<defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop stop-color="{SKY}"/><stop offset="1" stop-color="{SKY2}"/></linearGradient>'
        f'<clipPath id="panel"><rect width="{w}" height="{h}" rx="28"/></clipPath>{defs}</defs>'
        "<style>.bar{transform-box:fill-box;transform-origin:center;animation:breathe 1.6s ease-in-out infinite}"
        "@keyframes breathe{50%{transform:scaleY(var(--s))}}" + css +
        "@media (prefers-reduced-motion:reduce){*{animation:none!important}}</style>"
        f'<g clip-path="url(#panel)">{base}{body}</g></svg>\n' if panel else
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}" role="img"><title>{title}</title>{body}</svg>\n',
        encoding="utf-8", newline="\n")


def glow(idn: str, colour: str, strength: float) -> str:
    return (f'<radialGradient id="{idn}"><stop stop-color="{colour}" stop-opacity="{strength}"/>'
            f'<stop offset=".5" stop-color="{colour}" stop-opacity="{strength * .3:.2f}"/><stop offset="1" stop-color="{colour}" stop-opacity="0"/></radialGradient>')


def ask(cx: float, y: float, words: str, size: float = 27, attrs: str = "") -> str:
    """The pill you talk to: a dot, the name, the request."""
    name = width("Jimmy,", size, 700)
    w = name + width(words, size) + 88
    x = cx - w / 2
    return (f'<g {attrs}><rect x="{x:.1f}" y="{y}" width="{w:.1f}" height="60" rx="30" fill="#15161c"/>'
            f'<circle cx="{x + 32:.1f}" cy="{y + 30}" r="6" fill="{EME}"/>'
            + text("Jimmy,", x + 50, y + 39, size, INK, 700) + text(words, x + 60 + name, y + 39, size, SOFT) + "</g>")


def hero() -> None:
    """A week as Jimmy's bars. You ask about Tuesday; the light runs back and finds the moment."""
    rnd = random.Random(7)
    n, step, x0, base = 118, 10, 55, 730
    hit = 28                                                    # the bar on Tuesday
    week = ""
    for i in range(n):
        h = 14 + 58 * rnd.random() ** 1.6 * (.35 if i % 17 in (0, 1, 15, 16) else 1)
        x = x0 + i * step
        if i == hit:
            continue
        run = f' class="run" style="animation-delay:{2 + (n - i) * .02:.2f}s"' if i > hit else ""
        week += f'<rect{run} x="{x}" y="{base - h:.1f}" width="4" height="{h:.1f}" rx="2" fill="#34363f"/>'
    days = "".join(text(d, x0 + (i + .5) * 17 * step - 5, base + 34, 19, EME if d == "Tue" else FAINT, 600 if d == "Tue" else 400, "middle")
                   for i, d in enumerate(("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")))
    hx = x0 + hit * step + 2
    page = (f'<rect x="146" y="520" width="150" height="104" rx="8" fill="#f8fafc"/><rect x="160" y="536" width="16" height="16" rx="4" fill="#4f46e5"/>'
            '<rect x="184" y="540" width="70" height="7" rx="3.5" fill="#334155"/><rect x="160" y="564" width="122" height="14" rx="4" fill="#fef3c7"/>'
            '<rect x="160" y="588" width="56" height="8" rx="4" fill="#e2e8f0"/><rect x="224" y="588" width="58" height="8" rx="4" fill="#e2e8f0"/>'
            '<rect x="246" y="604" width="36" height="11" rx="4" fill="#4f46e5"/>')
    found = ('<g class="found"><rect x="130" y="504" width="486" height="136" rx="20" fill="#0e1f1b"/>'
             f'<path d="M{hx - 9} 639h18l-9 10z" fill="#0e1f1b"/>' + page
             + text("Tue 14:02 · Chrome", 320, 551, 21, EME) + text("Northwind Fellowship", 320, 586, 26, INK, 600)
             + text("Blurred, encrypted, yours", 320, 616, 19, MUTE) + "</g>")
    said = ('<g class="said">' + text("“The Northwind Fellowship.", 668, 562, 34, INK, 600, track=-.01)
            + text("It closes on Monday.”", 668, 606, 34, INK, 600, track=-.01) + "</g>")
    dots = ('<pattern id="dots" width="26" height="26" patternUnits="userSpaceOnUse"><circle cx="13" cy="13" r="1.3" fill="#fff" opacity=".17"/></pattern>'
            '<radialGradient id="fade" cx=".5" cy=".18" r=".62"><stop stop-color="#fff"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>'
            '<mask id="m"><rect width="1280" height="790" fill="url(#fade)"/></mask>')
    body = ('<rect width="1280" height="790" fill="url(#dots)" mask="url(#m)"/>'
            '<ellipse class="halo" cx="640" cy="118" rx="330" ry="190" fill="url(#g1)"/>'
            f'<ellipse class="found" cx="{hx}" cy="700" rx="260" ry="170" fill="url(#g2)"/>'
            + mark(640, 118, 216)
            + text("Your PC forgets.", 640, 284, 86, FAINT, 700, "middle", -.035)
            + text("Jimmy remembers.", 640, 376, 86, INK, 700, "middle", -.035)
            + ask(640, 414, "what was that fellowship on Tuesday?", attrs='class="ask"')
            + week + f'<rect class="hit" x="{hx - 3}" y="{base - 78}" width="6" height="78" rx="3" fill="{EME}"/>' + days + found + said)
    t = "13s cubic-bezier(.16,1,.3,1) infinite both"
    css = (f".halo{{animation:halo 3.2s ease-in-out infinite;transform-origin:640px 118px}}@keyframes halo{{50%{{opacity:.55}}}}"
           f".ask{{animation:ask {t}}}.found{{animation:found {t}}}.said{{animation:said {t}}}"
           f".hit{{transform-box:fill-box;transform-origin:bottom;animation:hit {t}}}.run{{animation:run 13s linear infinite}}"
           + frames("ask", ("0%,3%", "opacity:0;transform:translateY(10px)"), ("8%,95%", "opacity:1;transform:none"), ("100%", "opacity:0"))
           + frames("run", ("0%", "fill:#34363f"), ("1.2%", "fill:#7dd3fc"), ("6%,100%", "fill:#34363f"))
           + frames("hit", ("0%,29%", "transform:scaleY(.35);fill:#34363f"), ("34%,95%", f"transform:none;fill:{EME}"), ("100%", "transform:scaleY(.35);fill:#34363f"))
           + frames("found", ("0%,31%", "opacity:0;transform:translateY(16px)"), ("38%,95%", "opacity:1;transform:none"), ("100%", "opacity:0"))
           + frames("said", ("0%,39%", "opacity:0;transform:translateY(10px)"), ("46%,95%", "opacity:1;transform:none"), ("100%", "opacity:0")))
    svg("hero", 1280, 790, "Jimmy: your PC forgets, Jimmy remembers", body, css, glow("g1", SKY2, .5) + glow("g2", EME, .22) + dots)


def task() -> None:
    """One sentence, three controls: the page really turns dark, and each step is ticked."""
    T = 11
    at = {"dark": 24, "lang": 45, "save": 66}                   # percent: when each press lands
    t = f"{T}s cubic-bezier(.16,1,.3,1) infinite both"

    def on(name: str, pct: float) -> str:                       # appears at pct, stays, resets at the end
        return frames(name, (f"0%,{pct}%", "opacity:0"), (f"{pct + 3}%,96%", "opacity:1"), ("100%", "opacity:0"))

    def page(bg: str, ink: str, line: str, field: str, o: float = 0) -> str:
        return (f'<rect x="{90 - o}" y="{170 - o}" width="{640 + 2 * o}" height="{370 + 2 * o}" rx="18" fill="{bg}"/>' + text("Settings", 126, 226, 30, ink, 700)
                + text("Dark mode", 126, 296, 25, ink) + f'<rect x="126" y="326" width="568" height="1.5" fill="{line}"/>'
                + text("Language", 126, 380, 25, ink) + f'<rect x="504" y="348" width="190" height="48" rx="10" fill="{field}"/>'
                + f'<path d="M664 368l7 7 7-7" fill="none" stroke="{ink}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>'
                + f'<rect x="126" y="418" width="568" height="1.5" fill="{line}"/>')

    light = '<g>' + page("#f8fafc", "#0f172a", "#e2e8f0", "#e8edf3") + "</g>"
    dark = '<g class="dark">' + page("#17181f", "#f4f4f5", "#2a2c36", "#262833", 1) + "</g>"
    ui = (light + dark + '<rect x="630" y="268" width="64" height="36" rx="18" fill="#94a3b8"/>'
          f'<rect class="dark" x="630" y="268" width="64" height="36" rx="18" fill="{SKY2}"/><circle class="knob" cx="676" cy="286" r="14" fill="#fff"/>'
          + '<g class="en">' + text("English", 524, 380, 24, "#f4f4f5") + "</g>" + '<g class="de">' + text("Deutsch", 524, 380, 24, "#f4f4f5") + "</g>"
          + '<g class="en0">' + text("English", 524, 380, 24, "#0f172a") + "</g>"
          + f'<rect x="574" y="456" width="120" height="52" rx="26" fill="{SKY2}"/>'
          + '<g class="s0">' + text("Save", 634, 490, 24, "#fff", 600, "middle") + "</g>"
          + '<g class="s1">' + text("Saved", 634, 490, 24, "#fff", 600, "middle") + "</g>")
    steps = ""
    for i, (key, label) in enumerate((("dark", "Dark mode is on"), ("lang", "Language is Deutsch"), ("save", "Saved"))):
        y = 274 + i * 72
        steps += (f'<circle cx="826" cy="{y - 9}" r="17" fill="#1b1d25"/>' + text(label, 862, y, 28, FAINT)
                  + f'<g class="t-{key}"><circle cx="826" cy="{y - 9}" r="17" fill="#0f3a2e"/><path d="M818 {y - 9}l6 6 11-12" fill="none" stroke="{EME}" '
                  f'stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>' + text(label, 862, y, 28, INK) + "</g>")
    steps += '<g class="t-save">' + text("“Done.”", 809, 500, 34, SKY, 600) + "</g>"
    spots = {"dark": (664, 288), "lang": (640, 374), "save": (678, 492)}
    ripples = "".join(f'<circle class="r-{k}" cx="{x}" cy="{y}" r="34" fill="none" stroke="{SKY}" stroke-width="4" opacity="0"/>' for k, (x, y) in spots.items())
    cursor = (f'<g class="cur" transform="translate(678 492)"><path d="M0 0l9 31 7-13 14-6z" fill="{SKY}" stroke="{BG}" stroke-width="2.5" stroke-linejoin="round"/></g>')
    stops = [("0%,10%", "transform:translate(420px,600px)")]
    for k, (x, y) in spots.items():
        stops.append((f"{at[k] - 3}%,{at[k] + 6}%", f"transform:translate({x}px,{y}px)"))
    css = (f".cur{{animation:cur {T}s cubic-bezier(.45,.05,.25,1) infinite both}}" + frames("cur", *stops, ("96%", "transform:translate(678px,492px);opacity:1"), ("100%", "transform:translate(678px,492px);opacity:0"))
           + "".join(f".{c}{{animation:{c} {t}}}" for c in ("dark", "de", "s1", "t-dark", "t-lang", "t-save", "knob", "en", "en0", "s0"))
           + on("dark", at["dark"]) + on("de", at["lang"]) + on("s1", at["save"])
           + on("t-dark", at["dark"] + 2) + on("t-lang", at["lang"] + 2) + on("t-save", at["save"] + 2)
           + frames("knob", (f"0%,{at['dark']}%", "transform:translateX(-28px)"), (f"{at['dark'] + 3}%,96%", "transform:none"), ("100%", "transform:translateX(-28px)"))
           + ".en,.en0,.s0{opacity:0}"
           + frames("en", (f"0%,{at['dark']}%", "opacity:0"), (f"{at['dark'] + 3}%,{at['lang']}%", "opacity:1"), (f"{at['lang'] + 2}%,100%", "opacity:0"))
           + frames("en0", (f"0%,{at['dark']}%", "opacity:1"), (f"{at['dark'] + 3}%,95%", "opacity:0"), ("97%,100%", "opacity:1"))
           + frames("s0", (f"0%,{at['save']}%", "opacity:1"), (f"{at['save'] + 2}%,98%", "opacity:0"), ("100%", "opacity:1"))
           + "".join(f".r-{k}{{transform-box:fill-box;transform-origin:center;animation:r-{k} {T}s ease-out infinite both}}"
                     + frames(f"r-{k}", (f"0%,{p - .5}%", "opacity:0;transform:scale(.2)"), (f"{p}%", "opacity:.9;transform:scale(.3)"), (f"{p + 6}%,100%", "opacity:0;transform:scale(1.2)"))
                     for k, p in at.items()))
    svg("task", 1280, 590, "Jimmy turns on dark mode, sets the language to German and saves, with its own cursor",
        '<ellipse cx="900" cy="330" rx="520" ry="330" fill="url(#g1)"/>'
        + ask(640, 54, "turn on dark mode, set the language to German and save") + ui + steps + ripples + cursor, css, glow("g1", SKY2, .22))


def quiet() -> None:
    """An evening: everything that happened, and the six times Jimmy spoke."""
    rnd = random.Random(3)
    x0, x1, base = 70, 1210, 268
    noise = "".join(f'<rect x="{x}" y="{base - h:.1f}" width="3" height="{h:.1f}" rx="1.5" fill="#22242b"/>'
                    for x in range(x0, x1, 8) for h in [6 + 40 * rnd.random() ** 2])
    spoke = (150, 330, 512, 742, 910, 1118)
    dots = "".join(f'<rect class="spoke" style="animation-delay:{i * 1.3:.1f}s" x="{x - 3}" y="{base - 62}" width="6" height="62" rx="3" fill="url(#sky)"/>' for i, x in enumerate(spoke))
    hours = "".join(text(f"{18 + i}:00", x0 + i * (x1 - x0) / 5.7 + 4, base + 34, 19, FAINT) for i in range(6))
    w = width("Tomorrow: Northwind Fellowship", 25, 600) + 92
    card = (f'<g><rect x="{742 - w / 2:.0f}" y="112" width="{w:.0f}" height="66" rx="20" fill="#15161c"/><path d="M733 177h18l-9 10z" fill="#15161c"/>'
            f'<rect x="{742 - w / 2 + 24:.0f}" y="133" width="6" height="24" rx="3" fill="url(#sky)"/>'
            + text("Tomorrow: Northwind Fellowship", 742 - w / 2 + 48, 154, 25, INK, 600) + "</g>")
    css = (".spoke{transform-box:fill-box;transform-origin:bottom;animation:spoke 7.8s ease-in-out infinite}"
           + frames("spoke", ("0%,14%,100%", "transform:none"), ("6%", "transform:scaleY(1.22)")))
    svg("quiet", 1280, 340, "An evening of hundreds of moments, and the six when Jimmy said something",
        f'<ellipse cx="742" cy="{base}" rx="420" ry="200" fill="url(#g1)"/>' + text("One evening. Six cards.", 70, 78, 38, INK, 700, track=-.02) + noise + dots + card + hours, css, glow("g1", SKY2, .16))


def button(name: str, label: str, fill: str, ink: str, icon: str) -> None:
    w = width(label, 25, 600) + 100
    svg(name, round(w), 68, label, f'<rect width="{w:.0f}" height="68" rx="34" fill="{fill}"/><g transform="translate(30 22)" fill="none" stroke="{ink}" '
        f'stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round">{icon}</g>' + text(label, 66, 43, 25, ink, 600), panel=False)


if __name__ == "__main__":
    hero()
    task()
    quiet()
    button("download", "Download for Windows", "#38bdf8", "#06202e", '<path d="M12 1v14M6 10l6 6 6-6M2 22h20"/>')
    button("film", "Watch the film, 66 s", "#1b1d25", "#fafafa", '<path d="M5 2l16 10L5 22z"/>')
    button("site", "Website", "#1b1d25", "#fafafa", '<circle cx="12" cy="12" r="10.5"/><path d="M1.5 12h21M12 1.5c4 4 4 17 0 21M12 1.5c-4 4-4 17 0 21"/>')
    for f in sorted(OUT.glob("readme-*.svg")):
        print(f"{f.name:24}{f.stat().st_size / 1024:6.1f} KB")
