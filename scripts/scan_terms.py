import os
import re
from pathlib import Path

patterns = [
    r"\bcheat\w*",
    r"\bsecure\w*",
    r"\bstop\w*",
    r"\bphysical\w*",
    r"\bpresence\b",
]

for root, dirs, files in os.walk("."):
    if any(p in root for p in [".git", "node_modules", ".pytest_cache", "qa", ".preview"]):
        continue
    for file in files:
        if file in ["audit_wording.py", "scan_terms.py"]:
            continue
        p = Path(root) / file
        if p.suffix in [".py", ".js", ".html", ".md", ".css"]:
            try:
                lines = p.read_text(encoding="utf-8").splitlines()
                for i, line in enumerate(lines, 1):
                    for pat in patterns:
                        if re.search(pat, line, re.IGNORECASE):
                            # Filter out routine code
                            if any(x in line for x in ["security.", "SECRET_KEY", "security_layer", "stopPropagation", "stopped = ", "stopAll", "if (stopped)", "stop()"]):
                                continue
                            print(f"{p}:{i} -> {line.strip()[:110]}")
            except Exception:
                pass
