import os
import re
from pathlib import Path

import os
import re
from pathlib import Path

words = [
    "guarantee", "prevent", "unhackable", "impossible", "foolproof",
    "spoof", "proof", "secure", "stop", "presence", "physical"
]

extensions = {".md", ".html", ".js", ".py"}
matches = []

for root, dirs, files in os.walk("."):
    if any(p in root for p in [".git", "node_modules", ".pytest_cache", "qa", ".preview"]):
        continue
    for file in files:
        p = Path(root) / file
        if p.suffix in extensions and p.name != "audit_wording.py":
            try:
                text = p.read_text(encoding="utf-8")
                for line_no, line in enumerate(text.splitlines(), start=1):
                    for w in words:
                        if re.search(r"\b" + re.escape(w), line, re.IGNORECASE):
                            # Skip standard DOM preventDefault / preventScroll
                            if "preventDefault" in line or "preventScroll" in line or "prevents iOS zoom" in line:
                                continue
                            # Skip imports like security.py, SECRET_KEY, etc. if technical
                            matches.append((str(p), line_no, w, line.strip()))
                            break
            except Exception as e:
                pass

for path, line_no, word, line in matches:
    print(f"{path}:{line_no} [{word}]: {line[:120]}")

