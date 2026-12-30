"""The parity checklist must refuse a row that no longer says what to check or how.

usage: python3 -I tools/checklist_test.py
"""
import json
import pathlib
import shutil
import subprocess
import sys
import tempfile
import unittest

TOOL = pathlib.Path(__file__).resolve().with_name("checklist.py")
OPEN = {"id": "A-1", "function": "Opens.", "source": "a.ts:1", "check": "Open it.", "status": "open"}
PASSED = {**OPEN, "status": "passed", "evidence": "Opened."}


class Checklist(unittest.TestCase):
    def check(self, row):
        """Runs the tool on a checklist of its own that holds only `row`."""
        with tempfile.TemporaryDirectory() as at:
            root = pathlib.Path(at)
            (root / "tools").mkdir()
            (root / "parity").mkdir()
            shutil.copy(TOOL, root / "tools")
            (root / "parity/ids.txt").write_text("A-1\n", encoding="utf-8")
            (root / "parity/part.json").write_text(json.dumps([row]), encoding="utf-8")
            done = subprocess.run([sys.executable, "-I", root / "tools" / TOOL.name], capture_output=True, text=True)
            return done.returncode, done.stderr

    def test_whole_rows_pass(self):
        for row in (OPEN, PASSED):
            self.assertEqual(self.check(row), (0, ""))

    def test_a_row_stripped_of_what_it_is_checked_against_is_refused(self):
        for row in (OPEN, PASSED):
            for field in ("function", "source", "check"):
                without = {k: v for k, v in row.items() if k != field}
                for stripped in (without, {**without, field: " "}):
                    with self.subTest(stripped):
                        self.assertEqual(self.check(stripped), (1, f"part.json A-1: has no '{field}'\n"))


if __name__ == "__main__":
    unittest.main()
