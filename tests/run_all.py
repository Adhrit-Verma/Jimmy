"""Every offline suite, in parallel; non-zero exit if any fails (CI gates releases on this, D68).

    .venv\\Scripts\\python.exe tests\\run_all.py
"""
from __future__ import annotations

import os
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

HERE = Path(__file__).resolve().parent
SUITES = sorted(HERE.glob("test_*.py"))


def run(path: Path) -> tuple[str, int, str]:
    p = subprocess.run([sys.executable, str(path)], env={**os.environ, "JIMMY_POOL": "0"},      # D88: never the real providers
                       capture_output=True, text=True, encoding="utf-8",
                       errors="replace", cwd=HERE.parent, timeout=900)
    out = p.stdout + p.stderr
    # D71: some suites catch each failure, print "FAIL  name" and still exit 0; stage 13 failed
    # that way unnoticed from 1.0.3 on. A FAIL line is a failure whatever the exit code says.
    failed = p.returncode or any(line.startswith("FAIL") for line in out.splitlines())
    return path.name, int(bool(failed)), out[-1500:]


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")        # a failing suite may print anything
    with ThreadPoolExecutor(max_workers=6) as pool:
        results = list(pool.map(run, SUITES))
    for name, code, tail in results:
        print(f"{'ok  ' if code == 0 else 'FAIL'} {name}")
        if code:
            print(tail)
    failed = [n for n, c, _ in results if c]
    print(f"\n{len(results) - len(failed)}/{len(results)} suites passed")
    sys.exit(1 if failed else 0)
