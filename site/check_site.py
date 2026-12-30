"""Site rules: pages and links exist, every page says who it is, versions and security headers agree."""
import json, pathlib, re, sys

root = pathlib.Path(__file__).parent
BASE, DOWNLOAD = "https://jimmy-r80u.onrender.com", "https://github.com/Adhrit-Verma/Jimmy/releases/latest/download/Jimmy-Setup.exe"
errors = []
ids = {}
pages = sorted(root.rglob("*.html"))
for page in pages:
    ids["/" + page.parent.relative_to(root).as_posix().strip(".") + ("/" if page.parent != root else "")] = set(re.findall(r'\bid="([^"]+)"', page.read_text(encoding="utf-8")))
sitemap = (root / "sitemap.xml").read_text(encoding="utf-8")
for path in ids:
    name, page = path, root / path.strip("/") / "index.html"
    html = page.read_text(encoding="utf-8")
    for href, frag in re.findall(r'(?:href|src)="(/[^"#?]*)(?:#([^"]*))?"', html):
        target = root / href.lstrip("/")
        if not (target.is_file() or (target / "index.html").is_file()):
            errors.append(f"{name}: broken link {href}")
        elif frag and href in ids and frag not in ids[href]:
            errors.append(f"{name}: no #{frag} on {href}")
    for need in (f'<link rel="canonical" href="{BASE}{path}">', f'og:image" content="{BASE}/og.png"', DOWNLOAD, "<h1", 'name="description"'):
        if need not in html:
            errors.append(f"{name}: missing {need}")
    if f"<loc>{BASE}{path}</loc>" not in sitemap:
        errors.append(f"{name}: not in sitemap.xml")
version = json.loads((root.parent / "overlay" / "package.json").read_text(encoding="utf-8"))["version"]
newest = re.search(r'<h2>([\d.]+)</h2>', (root / "changelog/index.html").read_text(encoding="utf-8"))[1]
if not version.startswith(newest):
    errors.append(f"changelog starts at {newest}, the app is {version}")
sys.path.insert(0, str(root))
from serve import HEADERS
if HEADERS["Content-Security-Policy"] not in (root.parent / "render.yaml").read_text(encoding="utf-8"):
    errors.append("the Content-Security-Policy differs between serve.py and render.yaml")
print("\n".join(errors) or "ok")
sys.exit(1 if errors else 0)
