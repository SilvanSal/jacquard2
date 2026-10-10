import json
import unittest
from pathlib import Path
import sys as _sys
from pathlib import Path as _Path
_sys.path.insert(0, str(_Path(__file__).resolve().parents[2]))  # repo root: works from any cwd
from itinerary.facts.python_facts import extract
from itinerary.views.viewspec import validate
from itinerary.views.preview import Handler

ROOT = Path(__file__).resolve().parents[1]

class ExampleTests(unittest.TestCase):
    def test_saved_facts_match_current_demo_sources(self):
        saved = json.loads((ROOT / 'facts/demo-facts.json').read_text(encoding='utf-8'))
        self.assertEqual(saved, extract(ROOT / 'demo', ['src', 'tests']))
        self.assertEqual(saved['errors'], [])
        self.assertEqual(len({f['id'] for f in saved['facts']}), len(saved['facts']))
        for fact in saved['facts']:
            source = (ROOT / 'demo' / fact['path']).read_text(encoding='utf-8').splitlines()
            self.assertEqual(fact['snippet'], source[fact['line'] - 1].strip()[:240])

    def test_examples_validate_against_extracted_evidence(self):
        facts = extract(ROOT / 'demo', ['src', 'tests'])
        paths = sorted((ROOT / 'views/examples').glob('*.json'))
        self.assertEqual(len(paths), 2)
        for path in paths:
            with self.subTest(view=path.name):
                self.assertEqual(validate(json.loads(path.read_text(encoding='utf-8')), facts), [])

    def test_synthetic_bpmn_fixture_validates_without_application_claims(self):
        path = ROOT / 'views/fixtures/bpmn-notation.json'
        spec = json.loads(path.read_text(encoding='utf-8'))
        self.assertEqual(validate(spec), [])
        self.assertIn('synthetic', spec['problem'])
        self.assertIn('not a diagram of pantry', spec['views'][0]['why_this_notation'])

    def test_read_only_preview_confines_static_paths(self):
        handler = object.__new__(Handler)
        for path in ['/views/', '/views/render.js', '/facts/demo-facts.json', '/fonts/Geist-var.woff2']:
            handler.path = path
            self.assertTrue(handler.allowed(), path)
        for path in ['/facts/python_facts.py', '/demo/src/pantry/store.py', '/views/../serve.py', '/views/%2e%2e/serve.py', '/.git/config', '/views/not-found.json']:
            handler.path = path
            self.assertFalse(handler.allowed(), path)

if __name__ == '__main__':
    unittest.main()