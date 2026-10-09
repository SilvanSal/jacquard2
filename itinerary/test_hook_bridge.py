"""Run the repository's composer checks and the real shell hook against a disposable inbox."""
import json
import os
import re
import shlex
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


class HookBridgeTests(unittest.TestCase):
    def test_composer_server_and_real_hook_keep_complete_context(self):
        here = Path(__file__).resolve().parent
        hooks = here.parent / "hooks"
        suite = hooks / "test-hooks.sh"
        if not suite.is_file():
            self.skipTest("parent pipeline hook suite is not installed")
        bash = "C:/Program Files/Git/bin/bash.exe" if os.name == "nt" else shutil.which("bash")
        if not bash or not Path(bash).is_file():
            self.skipTest("shell bridge requires Bash")
        text = suite.read_text(encoding="utf-8")
        embedded = re.search(r'cat > "\$W/t.py" <<\'PY\'\n(.*?)\nPY', text, re.S)
        self.assertIsNotNone(embedded)
        with tempfile.TemporaryDirectory(prefix="itinerary-hook-check-") as directory:
            work = Path(directory).resolve()
            # All generated files and cleanup stay in the resolved disposable directory.
            runner = work / "composer-check.py"
            runner.write_text(embedded.group(1), encoding="utf-8")
            env = dict(os.environ, PYTHONDONTWRITEBYTECODE="1")
            env["PATH"] = str(Path(sys.executable).parent) + os.pathsep + env.get("PATH", "")
            checked = subprocess.run([sys.executable, "-B", str(runner), str(here), str(work)],
                                     env=env, capture_output=True, text=True, encoding="utf-8", timeout=60)
            self.assertEqual(checked.returncode, 0, checked.stderr)
            self.assertNotIn("FAIL  ", checked.stdout, checked.stdout)
            self.assertEqual(checked.stdout.count("PASS  "), 29, checked.stdout)
            inbox = work / "srv-inbox.jsonl"
            env.update(CLAUDE_PROJECT_DIR=work.as_posix(), ITINERARY_INBOX=inbox.as_posix())
            def run_hook():
                return subprocess.run([bash, (hooks / "itinerary-inbox.sh").as_posix()], env=env,
                                      input="", capture_output=True, text=True, encoding="utf-8", timeout=15)
            packets = []
            for _ in range(2):
                result = run_hook()
                self.assertEqual(result.returncode, 0, result.stderr)
                if result.stdout:
                    packets.append(json.loads(result.stdout)["hookSpecificOutput"]["additionalContext"])
            complete = ""
            for packet in packets:
                self.assertLessEqual(len(packet), 9000)
                complete += packet
                for ref in re.findall(r"REQUIRED READ: `([^`]+)`", packet):
                    path = Path(shlex.split(ref)[0])
                    self.assertTrue(path.resolve().is_relative_to(work))
                    complete += "\n" + path.read_text(encoding="utf-8")
            for expected in ("Why a separate list?", "Expired items should be removable", "Likely missing"):
                self.assertIn(expected, complete)
            entries = [json.loads(line) for line in inbox.read_text(encoding="utf-8").splitlines()]
            self.assertEqual(len(entries), 2)
            self.assertTrue(all(entry["delivery_status"] == "uncertain" for entry in entries))
            for entry in entries:
                self.assertTrue(any(entry["delivery_md"] in packet for packet in packets),
                                "the actual hook must preserve each frozen body byte for byte")
            again = run_hook()
            self.assertEqual(again.returncode, 0)
            self.assertEqual(again.stdout, "")


if __name__ == "__main__":
    unittest.main()
