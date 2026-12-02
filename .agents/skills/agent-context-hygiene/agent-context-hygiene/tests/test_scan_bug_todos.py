import importlib.util
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "scan_bug_todos.py"
spec = importlib.util.spec_from_file_location("scan_bug_todos", SCRIPT)
scanner = importlib.util.module_from_spec(spec)
assert spec and spec.loader
spec.loader.exec_module(scanner)


class ScanBugTodosTests(unittest.TestCase):
    def test_finds_todo_and_fixme_case_insensitively(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            (root / "src").mkdir()
            (root / "src" / "a.py").write_text(
                "# TODO(bug/12345): remove after fix\n"
                "# fixme (BUG/ABC-9) when migration lands\n"
                "print('TODO(bug/777)')\n",
                encoding="utf-8",
            )
            found = scanner.scan_file(root / "src" / "a.py", root, 10000)
            self.assertEqual([(x["marker"], x["bug_id"]) for x in found], [
                ("TODO", "12345"), ("FIXME", "ABC-9"), ("TODO", "777")
            ])

    def test_skips_binary_and_oversized_files(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            binary = root / "binary.dat"
            binary.write_bytes(b"TODO(bug/12)\x00binary")
            large = root / "large.txt"
            large.write_text("TODO(bug/13)", encoding="utf-8")
            self.assertEqual(scanner.scan_file(binary, root, 1000), [])
            self.assertEqual(scanner.scan_file(large, root, 2), [])

    def test_markdown_report_disclaims_automatic_decision(self):
        root = Path("/repo")
        report = scanner.markdown_report(root, [], "test source")
        self.assertIn("does not check tracker status", report)
        self.assertIn("No matching references", report)


if __name__ == "__main__":
    unittest.main()
