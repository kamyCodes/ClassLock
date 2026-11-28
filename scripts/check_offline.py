#!/usr/bin/env python3
"""Fail the build if the shipped UI could reach the network.

Scans everything under app/static for absolute http(s) URLs and resolves every
font, icon and asset reference to a file inside app/static. A short, documented
allow list covers strings that are not fetches: the SVG namespace and the
licence/patent URLs inside the vendored QR decoder.
"""
from __future__ import annotations

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
STATIC = ROOT / "app" / "static"

TEXT_SUFFIXES = {".html", ".css", ".js", ".mjs", ".svg", ".json", ".webmanifest", ".txt", ".md"}

# Documented exceptions: identifiers, not fetches.
ALLOWED_URLS = {
    "http://www.w3.org/2000/svg",  # SVG namespace identifier
    "http://www.d-project.com/",  # vendored QR decoder attribution
    "http://www.opensource.org/licenses/mit-license.php",
    "http://www.denso-wave.com/qrcode/faqpatent-e.html",
    "https://github.com/kazuhikoarase/qrcode-generator",
}

PRETTY_ROUTES = {
    "/",
    "/login",
    "/register",
    "/attend",
    "/student",
    "/lecturer",
    "/lecturer/course",
    "/lecturer/report",
    "/components",
    "/not-found",
    "/session-unavailable",
    "/favicon.svg",
}

URL_RE = re.compile(r"https?://[^\s\"'<>`)]+")
CSS_URL_RE = re.compile(r"url\(\s*([^)]+?)\s*\)", re.IGNORECASE)
ATTR_RE = re.compile(r"\b(?:src|href|poster|data-src)=[\"']([^\"']+)[\"']", re.IGNORECASE)
JS_STATIC_RE = re.compile(r"[\"'`](/static/[^\"'`]+)[\"'`]")

problems: list[str] = []


def relative(path: Path) -> str:
    return str(path.relative_to(ROOT)).replace("\\", "/")


def resolve_asset(ref: str, source: Path) -> Path | None:
    clean = ref.split("?")[0].split("#")[0]
    if clean.startswith("/static/"):
        return STATIC / clean[len("/static/") :]
    if clean.startswith("/"):
        return None
    return source.parent / clean


def check_asset(ref: str, source: Path, line: int) -> None:
    if not ref or ref.startswith(("#", "data:", "mailto:", "tel:")):
        return
    if "${" in ref:
        return  # template literal resolved at runtime
    if ref.startswith(("http://", "https://", "//")):
        problems.append(f"{relative(source)}:{line}: external asset reference {ref}")
        return
    target = resolve_asset(ref, source)
    if target is None:
        return
    if not target.exists():
        problems.append(f"{relative(source)}:{line}: missing local asset {ref}")
        return
    try:
        target.resolve().relative_to(STATIC.resolve())
    except ValueError:
        problems.append(f"{relative(source)}:{line}: asset outside static/ {ref}")


def scan_file(path: Path) -> None:
    text = path.read_text(encoding="utf-8", errors="replace")
    for number, line in enumerate(text.splitlines(), start=1):
        for match in URL_RE.finditer(line):
            if "${" in match.group(0):
                continue
            if match.group(0).rstrip(".,;") not in ALLOWED_URLS:
                problems.append(f"{relative(path)}:{number}: network URL {match.group(0)}")
        if path.suffix == ".css":
            for match in CSS_URL_RE.finditer(line):
                ref = match.group(1).strip().strip("\"'")
                check_asset(ref, path, number)
        if path.suffix in {".html", ".css", ".js", ".mjs", ".svg"}:
            for match in ATTR_RE.finditer(line):
                ref = match.group(1)
                if ref.startswith("/") and ref.split("?")[0] not in PRETTY_ROUTES:
                    if not ref.startswith(("/static/", "/favicon.svg", "/api/")):
                        if re.match(r"^/lecturer/session/\d+", ref):
                            continue
                        problems.append(f"{relative(path)}:{number}: unknown absolute path {ref}")
                        continue
                check_asset(ref, path, number)
        if path.suffix in {".js", ".mjs"}:
            for match in JS_STATIC_RE.finditer(line):
                ref = match.group(1).split("#")[0]
                if "${" in ref:
                    continue
                target = STATIC / ref[len("/static/") :]
                if not target.exists():
                    problems.append(f"{relative(path)}:{number}: missing module/asset {match.group(1)}")


def main() -> int:
    if not STATIC.is_dir():
        print(f"static directory not found: {STATIC}")
        return 1
    scanned = 0
    for path in sorted(STATIC.rglob("*")):
        if not path.is_file() or path.suffix.lower() not in TEXT_SUFFIXES:
            continue
        if "fonts" in path.parts:
            continue
        scanned += 1
        scan_file(path)

    if problems:
        print(f"check_offline: {len(problems)} problem(s)")
        for problem in problems:
            print("  " + problem)
        return 1
    print(f"check_offline: OK — {scanned} files scanned, no external runtime references.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
