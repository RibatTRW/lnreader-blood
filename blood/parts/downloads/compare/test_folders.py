import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


SCRIPT = Path(__file__).with_name("folders.py")


class FolderComparison(unittest.TestCase):
    def test_full_binary_comparison_including_missing_and_different_files(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            left, right = root / "left", root / "right"
            left.mkdir()
            right.mkdir()
            (left / "same").write_bytes(b"\x00\xff")
            (right / "same").write_bytes(b"\x00\xff")
            (left / "page").write_bytes(b"abcde")
            (right / "page").write_bytes(b"abXde!")
            (left / "only-left").write_bytes(b"left")
            (right / "only-right").write_bytes(b"right")
            run = subprocess.run([sys.executable, str(SCRIPT), str(left), str(right)], capture_output=True, text=True)
            self.assertEqual(run.returncode, 1, run.stderr)
            result = json.loads(run.stdout)
            self.assertEqual(result["only_left"], ["only-left"])
            self.assertEqual(result["only_right"], ["only-right"])
            self.assertEqual(result["files"], [
                {"path": "page", "left_bytes": 5, "right_bytes": 6, "different_bytes": 2, "first_difference": 2},
                {"path": "same", "left_bytes": 2, "right_bytes": 2, "different_bytes": 0, "first_difference": None},
            ])
            (right / "page").write_bytes(b"abcde")
            (left / "only-left").unlink()
            (right / "only-right").unlink()
            same = subprocess.run([sys.executable, str(SCRIPT), str(left), str(right)], capture_output=True, text=True)
            self.assertEqual(same.returncode, 0, same.stderr)
            self.assertTrue(json.loads(same.stdout)["equal"])


if __name__ == "__main__":
    unittest.main()
