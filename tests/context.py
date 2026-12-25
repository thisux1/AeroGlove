"""Puts the firmware and the simulator on the path, laid out flat as on the boards."""

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
for folder in ("controller", "drone", "shared", "sim"):
    sys.path.insert(0, str(ROOT / folder))
sys.dont_write_bytecode = True
