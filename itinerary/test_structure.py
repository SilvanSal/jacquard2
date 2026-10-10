"""Mode detection (jacquard | plain), the project's structure as model elements, and the recency signal."""
import importlib.util
import json
import os
import shutil
import subprocess
import tempfile
import time
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
_spec = importlib.util.spec_from_file_location("structure_builder", HERE / "build-state.py")
bs = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(bs)

CLOCK = bs.parse_ts("2026-10-01T12:00:00Z")
TYPES = ["code", "links", "sources", "trace"]


def write(root: Path, rel: str, text: str = "") -> Path:
    p = root / rel
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(text, encoding="utf-8")
    return p


def state_of(root: Path, now: float = CLOCK) -> dict:
    return bs.Builder(root, root / "state.json", bs.load_catalogue(), now).build()


class ModeTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name) / "plain project"
        self.root.mkdir()
        write(self.root, "app.py", "print('hi')\n")

    def tearDown(self):
        self.temp.cleanup()

    def test_bundled_demo_and_this_repository_are_jacquard(self):
        self.assertEqual(bs.detect_mode(HERE / "demo")["mode"], "jacquard")
        self.assertEqual(bs.detect_mode(HERE.parent)["mode"], "jacquard")

    def test_repository_without_pipeline_records_is_plain(self):
        self.assertEqual(bs.detect_mode(self.root)["mode"], "plain")

    def test_page_records_alone_do_not_make_a_pipeline_project(self):
        # an Ask queued from the page, a note, a problem record: the page's own layer, not the pipeline's
        write(self.root, "specs/.pipeline-state/inbox.jsonl", "{}\n")
        write(self.root, "specs/itinerary-comments.jsonl", "")
        write(self.root, "specs/problems/p1/problem.json", "{}")
        self.assertEqual(bs.detect_mode(self.root)["mode"], "plain")

    def test_stage_results_and_orchestrator_state_make_it_jacquard(self):
        for rel in ("specs/.pipeline-state/continue.md", "specs/constitution.md", "specs/architecture/architecture.md",
                    "specs/pantry/schema.md"):
            with self.subTest(rel=rel):
                root = Path(self.temp.name) / rel.replace("/", "_")
                write(root, rel, "# x\n")
                mode = bs.detect_mode(root)
                self.assertEqual(mode["mode"], "jacquard")
                self.assertIn(rel, mode["reason"])

    def test_plain_state_has_no_pipeline_skeleton_and_keeps_the_page_keys(self):
        jacquard_keys = set(state_of(HERE / "demo", bs.demo_clock(HERE / "demo")))
        st = state_of(self.root)
        self.assertEqual(st["mode"], "plain")
        self.assertEqual(set(st), jacquard_keys)
        self.assertEqual(st["stages"], {})
        self.assertEqual(st["slices"], [])
        self.assertIsNone(st["current"]["stage"])
        self.assertEqual(st["model"]["profile"], "plain")
        kinds = {e["kind"] for e in st["model"]["elements"]}
        self.assertFalse(kinds & {"phase", "stage", "piece", "run"})
        self.assertEqual(bs.validate_model(st["model"], TYPES), [])

    def test_demo_keeps_its_pipeline_model_and_also_carries_the_structure(self):
        st = state_of(HERE / "demo", bs.demo_clock(HERE / "demo"))
        self.assertEqual(st["mode"], "jacquard")
        kinds = {e["kind"] for e in st["model"]["elements"]}
        self.assertTrue({"phase", "stage"} <= kinds)
        self.assertNotIn("region", kinds)          # the structure stays beside the pipeline model, not in it
        s = st["structure"]
        ids = {e["id"] for e in s["elements"]}
        self.assertIn("region:src/pantry", ids)    # src/ is a container: its packages are the regions
        imports = {(r["from"], r["to"]) for r in s["relations"] if r["type"] == "imports"}
        self.assertIn(("file:src/pantry/store.py", "file:src/pantry/models.py"), imports)


class StructureTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name) / "project"
        self.root.mkdir()
        r = self.root
        write(r, "README.md", "# Demo\n")
        write(r, "pkg/__init__.py", "")
        write(r, "pkg/b.py", "def helper():\n    return 1\n")
        write(r, "pkg/a.py", "from pkg.b import helper\n\n\ndef run():\n    return helper()\n")
        write(r, "web/util.mjs", "export function util() { return 1; }\n")
        write(r, "web/app.mjs", "import { util } from './util.mjs';\n\nutil();\nutil();\n")
        write(r, "src/core/engine.py", "X = 1\n")
        # never part of the structure
        write(r, "node_modules/lib/index.js", "module.exports = 1;\n")
        write(r, ".hidden/secret.py", "x = 1\n")
        write(r, "build/out.js", "var a = 1;\n")
        write(r, "generated/thing.py", "x = 1\n")
        write(r, "notes.log", "noise\n")
        write(r, ".gitignore", "generated/\n*.log\n")
        (r / "logo.png").write_bytes(b"\x89PNG\r\n")
        self.saved = {k: getattr(bs, k) for k in ("STRUCT_MAX_FILES", "STRUCT_MAX_RELATIONS", "STRUCT_MAX_EVIDENCE")}

    def tearDown(self):
        for k, v in self.saved.items():
            setattr(bs, k, v)
        self.temp.cleanup()

    def test_regions_files_and_evidenced_imports_and_calls(self):
        st = state_of(self.root)
        s, model = st["structure"], st["model"]
        els = {e["id"]: e for e in model["elements"]}
        self.assertEqual({k for k in els if k.startswith("region:")}, {"region:.", "region:pkg", "region:web", "region:src/core"})
        files = {e["path"] for e in model["elements"] if e["kind"] == "file"}
        self.assertEqual(files, {"README.md", "pkg/__init__.py", "pkg/a.py", "pkg/b.py", "web/app.mjs", "web/util.mjs",
                                 "src/core/engine.py"})
        self.assertEqual(els["file:pkg/a.py"]["parent"], "region:pkg")
        rel = {(r["from"], r["to"], r["type"]): r for r in model["relations"]}
        self.assertIn(("region:pkg", "file:pkg/a.py", "contains"), rel)
        imp = rel[("file:pkg/a.py", "file:pkg/b.py", "imports")]
        self.assertEqual([(e["path"], e["line"]) for e in imp["evidence"]], [("pkg/a.py", 1)])
        self.assertIn("helper", imp["evidence"][0]["snippet"])
        call = rel[("file:pkg/a.py", "file:pkg/b.py", "calls")]
        self.assertEqual([(e["path"], e["line"]) for e in call["evidence"]], [("pkg/a.py", 5)])
        js = rel[("file:web/app.mjs", "file:web/util.mjs", "calls")]
        self.assertEqual(js["weight"], 2)
        self.assertEqual(js["evidence_total"], 2)
        self.assertIn(("file:web/app.mjs", "file:web/util.mjs", "imports"), rel)
        # centrality: distinct neighbouring files; for a region, distinct neighbouring regions
        self.assertEqual(els["file:pkg/b.py"]["centrality"], 1)
        self.assertEqual(els["file:README.md"]["centrality"], 0)
        self.assertEqual(els["region:pkg"]["file_count"], 3)
        self.assertEqual(s["stats"]["imports"], 2)
        self.assertEqual(s["stats"]["calls"], 2)
        self.assertIsNone(s["truncated"])
        self.assertEqual(model["index"]["by_path"]["pkg/a.py"], "file:pkg/a.py")
        self.assertEqual(bs.validate_model(model, TYPES), [])

    def test_deterministic(self):
        a, b = state_of(self.root), state_of(self.root)
        self.assertEqual(json.dumps(a["model"]), json.dumps(b["model"]))
        self.assertEqual(json.dumps(a["structure"]), json.dumps(b["structure"]))

    def test_caps_are_reported_never_silent(self):
        for i in range(4):
            write(self.root, f"pkg/extra{i}.txt", "x\n")
        bs.STRUCT_MAX_FILES, bs.STRUCT_MAX_RELATIONS, bs.STRUCT_MAX_EVIDENCE = 6, 1, 1
        s = state_of(self.root)["structure"]
        t = s["truncated"]
        self.assertEqual(t["files"], {"total": 11, "kept": 6})
        # round-robin: every region keeps files, code first
        kept = [e for e in s["elements"] if e["kind"] == "file"]
        self.assertEqual({e["parent"] for e in kept}, {"region:.", "region:pkg", "region:web", "region:src/core"})
        self.assertFalse(any(e["path"].startswith("pkg/extra") for e in kept))
        self.assertEqual(t["relations"], {"total": 3, "kept": 1})   # imports + calls in web, a.py -> pkg/__init__.py
        self.assertEqual(t["evidence"], {"relations": 1, "kept_per_relation": 1})
        self.assertEqual(t["limits"]["files"], 6)
        rels = [r for r in s["relations"] if r["type"] != "contains"]
        self.assertEqual(len(rels), 1)
        self.assertTrue(all(r["weight"] == len(r["evidence"]) <= 1 for r in rels))
        self.assertEqual(bs.validate_model({"version": 1, "profile": "s", "elements": s["elements"],
                                            "relations": s["relations"], "index": {}}, TYPES), [])
        again = state_of(self.root)["structure"]
        self.assertEqual(json.dumps(s), json.dumps(again))


class GitignoreTests(unittest.TestCase):
    def test_double_star_matches_zero_or_more_folders(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            write(root, ".gitignore", "itinerary/**/state.json" + chr(10))
            rules = bs._gitignore_rules(root)
            for rel in ("itinerary/state.json", "itinerary/demo/state.json", "itinerary/a/b/state.json"):
                self.assertTrue(bs._ignored(rel, "state.json", False, rules), rel)
            self.assertFalse(bs._ignored("other/state.json", "state.json", False, rules))


class RecencyTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name) / "project"
        self.root.mkdir()

    def tearDown(self):
        self.temp.cleanup()

    def test_recent_flag_per_file_and_region_from_file_times(self):
        old = write(self.root, "old/a.py", "x = 1\n")
        new = write(self.root, "fresh/b.py", "y = 1\n")
        mixed_old = write(self.root, "mixed/c.py", "z = 1\n")
        mixed_new = write(self.root, "mixed/d.py", "w = 1\n")
        day = 86400
        for p, age in ((old, 60), (new, 1), (mixed_old, 90), (mixed_new, bs.RECENT_DAYS - 1)):
            os.utime(p, (CLOCK - age * day, CLOCK - age * day))
        s = state_of(self.root)["structure"]
        els = {e["id"]: e for e in s["elements"]}
        self.assertFalse(els["file:old/a.py"]["recent"])
        self.assertTrue(els["file:fresh/b.py"]["recent"])
        self.assertFalse(els["region:old"]["recent"])
        self.assertTrue(els["region:mixed"]["recent"])
        self.assertEqual(els["region:mixed"]["time"]["finished"], bs.iso(CLOCK - (bs.RECENT_DAYS - 1) * day))
        self.assertEqual(els["region:mixed"]["time"]["started"], bs.iso(CLOCK - 90 * day))
        self.assertEqual(s["last_change"], bs.iso(CLOCK - day))
        self.assertEqual(s["recent_days"], bs.RECENT_DAYS)

    @unittest.skipUnless(shutil.which("git"), "git not installed")
    def test_commit_time_from_the_one_git_log_wins_over_the_file_time(self):
        f = write(self.root, "lib/a.py", "x = 1\n")
        git = ["git", "-C", str(self.root), "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false"]
        env = dict(os.environ, GIT_AUTHOR_DATE="2026-08-01T10:00:00Z", GIT_COMMITTER_DATE="2026-08-01T10:00:00Z")
        run = lambda *a: subprocess.run(git + list(a), check=True, capture_output=True, env=env, stdin=subprocess.DEVNULL)
        try:
            run("init", "-q")
            run("add", "-A")
            run("commit", "-q", "-m", "first")
        except (OSError, subprocess.CalledProcessError) as e:
            self.skipTest(f"git unusable here: {e}")
        os.utime(f, (CLOCK, CLOCK))           # a fresh checkout: the file time says nothing about the change
        s = state_of(self.root)["structure"]
        els = {e["id"]: e for e in s["elements"]}
        self.assertEqual(els["file:lib/a.py"]["time"]["finished"], "2026-08-01T10:00:00Z")
        self.assertFalse(els["file:lib/a.py"]["recent"])


if __name__ == "__main__":
    unittest.main()
