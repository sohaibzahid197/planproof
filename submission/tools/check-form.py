"""Checks the ready-to-paste fields in SUBMISSION_FORM.md against LabLab's published limits."""
import re
import sys

LIMITS = {"title": (5, 50), "short": (50, 255), "long": (600, 2000)}
text = open("submission/SUBMISSION_FORM.md", encoding="utf-8").read()
ok = True
for name, (lo, hi) in LIMITS.items():
    m = re.search(rf"<!-- field:{name} -->\n(.*?)\n<!-- /field -->", text, re.S)
    if not m:
        print(f"{name}: MISSING")
        ok = False
        continue
    n = len(m.group(1).strip())
    good = lo <= n <= hi
    ok &= good
    print(f"{name}: {n} characters (limit {lo}-{hi}) {'OK' if good else 'OUT OF RANGE'}")
sys.exit(0 if ok else 1)
