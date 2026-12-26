#!/usr/bin/env python3
"""
Puts the simulator, the pilot page and the pairing of phones on Cloudflare:

    python publish.py --build-only    # only fills build/site
    python publish.py

Needs Node.js, and `npx wrangler login` once. The site is the repository's own files, copied.
"""

import argparse
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SITE = ROOT / "build" / "site"
FOLDERS = ("sim", "shared", "controller", "drone")
SERVED = {".html", ".css", ".js", ".py", ".webp", ".glb"}
NOT_SERVED = {"main.py", "serve.py", "imu_monitor.py", "accel_calibrate.py", "drone_monitor.py"}

REDIRECTS = "/ /sim/ 302\n"
# No other site may frame a page that flies a real drone.
HEADERS = """/*
  Content-Security-Policy: frame-ancestors 'none'
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
"""


def build():
    shutil.rmtree(SITE, ignore_errors=True)
    for folder in FOLDERS:
        (SITE / folder).mkdir(parents=True)
        for path in sorted((ROOT / folder).iterdir()):
            if path.suffix in SERVED and path.name not in NOT_SERVED:
                shutil.copyfile(path, SITE / folder / path.name)
    (SITE / "_redirects").write_text(REDIRECTS)
    (SITE / "_headers").write_text(HEADERS)


def main():
    parser = argparse.ArgumentParser(description="Publish the simulator on Cloudflare Pages.")
    parser.add_argument("--build-only", action="store_true", help="fill build/site and stop")
    parser.add_argument("--branch", default="main", help="any other name goes to a preview address")
    args = parser.parse_args()

    build()
    print(f"{sum(path.is_file() for path in SITE.rglob('*'))} files in {SITE.relative_to(ROOT)}", flush=True)
    if args.build_only:
        return 0
    wrangler = ["npx", "--yes", "wrangler@4"]
    # The site is bound to the pairing rooms, so they go first.
    subprocess.run([*wrangler, "deploy", "--config", "pair/wrangler.jsonc"], cwd=ROOT, check=True)
    # Without --branch, wrangler would send any branch but main to a preview address.
    return subprocess.call([*wrangler, "pages", "deploy", "--branch", args.branch], cwd=ROOT)


if __name__ == "__main__":
    sys.exit(main())
