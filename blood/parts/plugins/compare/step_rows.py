#!/usr/bin/env python3
"""Turns what drive.py wrote into rows of the checklist: python3 step_rows.py <steps.json> expected|actual

`expected` with LNReader's steps gives the lines of measure/parts/plugins.jsonl; `actual` with Blood's gives the rows
measure/run_parity.py compares with them.
"""

import json
import sys

# Each row with the answers that show it: a step alone, or a step and the way to one of its answers.
ROWS = {
    "PLG-03": [("two_repositories", "available"), ("two_repositories", "screen")],
    "PLG-04": [("unreachable", "one repository away"), ("unreachable", "one that was never reached")],
    "PLG-05": [("two_repositories", "asked on a pull")],
    "PLG-06": [("unreachable", "both away"), ("unreachable", "banner tapped")],
    "PLG-07": [("empty",)],
    "PLG-08": [("two_repositories", "asked on opening"), ("skeleton_and_thumb", "at the top")],
    "PLG-09": [("website",)],
    "PLG-10": [("install", k) for k in ("alpha", "stalled", "installed", "code", "right code", "screen")],
    "PLG-11": [("install", "beta"), ("install", "code")],
    "PLG-12": [("install", k) for k in ("alpha", "broken", "installed")],
    "PLG-14": [("update", "marked"), ("update", "alpha")],
    "PLG-15": [("update", k) for k in ("screen", "all", "installed", "code", "screen after")],
    "PLG-16": [("details",)],
    "PLG-17": [("uninstall",), ("removed_while_updating",)],
    "PLG-18": [("settings", k) for k in ("screen", "at first", "switch", "reopened")] + [("modules", "told", "settings")],
    "PLG-19": [("settings", k) for k in ("choices", "select", "reopened")],
    "PLG-20": [("settings", "groups"), ("settings", "reopened")],
    "PLG-21": [("settings", "text"), ("settings", "reopened")],
    "PLG-34": [("modules",)],
    "PLG-35": [("modules",)],
    "PLG-36": [("modules",)],
    "PLG-42": [("web_storage",)],
    "PLG-43": [("cover",), ("posted_picture",)],
    "PLG-46": [("missing_code",)],
    "PLG-47": [("old_folder",)],
    "PLG-48": [("restored",)],
    "PLG-52": [("skeleton_and_thumb",)],
}

# LNReader's buttons on a plugin's settings give the words drawn in them a second time, beside their own name; a screen
# reader stops at the button only. Blood gives the name alone. The stored values and the pictures show the choice itself.
IN_BUTTONS = {"Chapter order", "Newest first", "Oldest first", "Groups"}


def settled(settings: dict) -> None:
    for screen in ("screen", "reopened"):
        words = [w for w in settings[screen] if w not in IN_BUTTONS]
        settings[screen] = words[:-2] + sorted(words[-2:])  # A text field's name and its value, which the two give in either order.


def only_beta(removed: dict) -> None:
    """What became of Beta alone: the step before ends with Gamma gone on the phone in this app, but in Node for LNReader."""
    for when in ("installed at once", "installed after the download"):
        removed[when] = [p for p in removed[when] if not p.startswith("gamma ")]
    removed["code"] = {f: h for f, h in removed["code"].items() if not f.startswith("gamma/")}
    removed["screen"] = [w for w in removed["screen"] if "Beta" in w]


def per_thumb(scrolled: dict) -> None:
    """How many pixels of the list one pixel of the thumb moves, for each drag: a row is 168 pixels high. The rows alone
    vary by some with how much of the drag's start the emulator loses. To the nearest even number, as a row more or less
    is half a percent."""
    for to, said in scrolled.items():
        if to.startswith("dragged to ") and "thumb" in said:
            scrolled[to] = round(int(said["rows"][0].split()[-1]) * 168 / said["thumb"] / 2) * 2


def main() -> int:
    steps = json.load(open(sys.argv[1]))
    if "failed" not in steps["settings"]:
        settled(steps["settings"])
    if "failed" not in steps["modules"]:
        steps["cover"] = steps["modules"]["asked"].pop("cover")  # A plugin's own requests are other rows than its pictures.
    if "failed" not in steps["removed_while_updating"]:
        only_beta(steps["removed_while_updating"])
    if "failed" not in steps["skeleton_and_thumb"]:
        per_thumb(steps["skeleton_and_thumb"])
    for row, places in ROWS.items():
        out = {}
        for place in places:
            said = steps
            for key in [*place, None]:
                if isinstance(said, dict) and "failed" in said:
                    sys.exit(f"{row}: a step failed: {said['failed']}")
                if key is not None:
                    said = said[key]
            out[" ".join(place)] = said
        print(json.dumps({"id": row, sys.argv[2]: out}, ensure_ascii=False, sort_keys=True))
    return 0


if __name__ == "__main__":
    sys.exit(main())
