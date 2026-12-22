#!/usr/bin/env python3
"""Findet antippbare UI-Knoten in einem uiautomator-Dump.

Usage: android-ui.py find <window-dump.xml> <text-regex>
Gibt "x y text" für den ersten sichtbaren, aktivierten, klickbaren Treffer aus.
Die Suche ignoriert Groß-/Kleinschreibung (AOSP-Installer nutzt z. B. "INSTALL").
"""

import re
import sys


def main() -> int:
    if len(sys.argv) != 4 or sys.argv[1] != "find":
        print("usage: android-ui.py find <window.xml> <regex>", file=sys.stderr)
        return 2
    path, pattern = sys.argv[2], sys.argv[3]
    with open(path, encoding="utf-8", errors="replace") as handle:
        xml = handle.read()
    rx = re.compile(pattern, re.IGNORECASE)
    candidates = []
    for tag in re.findall(r"<node\b[^>]*>", xml):
        attrs = dict(re.findall(r'([\w-]+)="([^"]*)"', tag))
        text = attrs.get("text", "")
        if not text or not rx.search(text):
            continue
        if attrs.get("enabled") != "true":
            continue
        match = re.match(r"\[(\d+),(\d+)\]\[(\d+),(\d+)\]", attrs.get("bounds", ""))
        if not match:
            continue
        x1, y1, x2, y2 = map(int, match.groups())
        if x2 <= x1 or y2 <= y1:
            continue
        cx, cy = (x1 + x2) // 2, (y1 + y2) // 2
        # Nur Treffer im sichtbaren Bereich (Pixel-6-Emulator: 1080x2400).
        if cx < 0 or cx > 1080 or cy < 120 or cy > 2300:
            continue
        clickable_rank = 0 if attrs.get("clickable") == "true" else 1
        exact_rank = 0 if text.lower() == pattern.lower() else 1
        candidates.append((exact_rank, clickable_rank, cy, cx, text))
    if not candidates:
        print(f"NOT FOUND: {pattern}", file=sys.stderr)
        return 1
    _, _, cy, cx, text = candidates[0]
    print(f"{cx} {cy} {text}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
