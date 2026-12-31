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
    "PLG-43": [("modules", "asked", "cover"), ("posted_picture",)],
    "PLG-46": [("missing_code",)],
    "PLG-47": [("old_folder",)],
    "PLG-48": [("restored",)],
    "PLG-52": [("skeleton_and_thumb",)],
}


def main() -> int:
    steps = json.load(open(sys.argv[1]))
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
