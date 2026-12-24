#!/usr/bin/env python3
"""Fail when YAML names a Ticker category that doesn't exist (that alert would never be sent).

shortcut: templated categories are only listed, check those by hand.
"""
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FILES = [ROOT / "automations.yaml", ROOT / "scripts.yaml",
         *(ROOT / "packages").rglob("*.yaml"), *(ROOT / "blueprints").rglob("*.yaml")]
CATEGORY = re.compile(r"^[\s-]*(?:ticker_)?category:\s*(\S.*?)\s*(?:\s#.*)?$")

stored = json.loads((ROOT / ".storage/ticker_categories").read_text())["data"]
known = set(stored) | {c["name"] for c in stored.values()}

checked = bad = 0
for path in FILES:
    for number, line in enumerate(path.read_text().splitlines(), 1):
        match = CATEGORY.match(line)
        if not match:
            continue
        name = match[1].strip("'\"")
        where = f"{path.relative_to(ROOT)}:{number}"
        if "{{" in name or name[0] in ">|":
            print(f"not checked (template): {where}")
            continue
        checked += 1
        if name not in known:
            bad += 1
            print(f"MISSING CATEGORY {name!r}: {where}")

print(f"{checked} categories checked, {bad} missing")
sys.exit(bad > 0 or checked == 0)
