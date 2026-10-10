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
        self.assertEqual([p.name for p in paths], ['add-item.json', 'best-before-lineage.json', 'construct-item-activity.json', 'construct-item.json',
                                                   'items-table.json', 'pantry-item-class.json'])
        for path in paths:
            with self.subTest(view=path.name):
                self.assertEqual(validate(json.loads(path.read_text(encoding='utf-8')), facts), [])

    def test_synthetic_bpmn_fixture_validates_without_application_claims(self):
        path = ROOT / 'views/fixtures/bpmn-notation.json'
        spec = json.loads(path.read_text(encoding='utf-8'))
        self.assertEqual(validate(spec), [])
        self.assertIn('synthetic', spec['problem'])
        self.assertIn('not a diagram of pantry', spec['views'][0]['why_this_notation'])

    def test_inline_citations_quote_the_demo_source(self):
        # Examples cite the demo code either by fact id or inline; inline snippets must be the cited line, verbatim.
        def citations(node):
            if isinstance(node, dict):
                if {'path', 'line', 'snippet'} <= set(node):
                    yield node
                for value in node.values():
                    yield from citations(value)
            elif isinstance(node, list):
                for value in node:
                    yield from citations(value)
        checked = 0
        for path in sorted((ROOT / 'views/examples').glob('*.json')):
            for cite in citations(json.loads(path.read_text(encoding='utf-8'))):
                source = (ROOT / 'demo' / cite['path']).read_text(encoding='utf-8').splitlines()
                self.assertEqual(cite['snippet'], source[cite['line'] - 1].strip(), f"{path.name}: {cite['path']}:{cite['line']}")
                checked += 1
        self.assertGreater(checked, 5)

    def test_notation_fixtures_validate_without_application_claims(self):
        for name in ('er', 'class', 'activity'):
            with self.subTest(fixture=name):
                spec = json.loads((ROOT / f'views/fixtures/{name}-notation.json').read_text(encoding='utf-8'))
                self.assertEqual(validate(spec), [])
                self.assertIn('synthetic', spec['problem'])
                for view in spec['views']:
                    self.assertIn('not a diagram of pantry', view['why_this_notation'])

    def test_read_only_preview_confines_static_paths(self):
        handler = object.__new__(Handler)
        for path in ['/views/', '/views/render.js', '/views/diagrams.js', '/views/fixtures/er-notation.json', '/facts/demo-facts.json', '/fonts/Geist-var.woff2']:
            handler.path = path
            self.assertTrue(handler.allowed(), path)
        for path in ['/facts/python_facts.py', '/demo/src/pantry/store.py', '/views/../serve.py', '/views/%2e%2e/serve.py', '/.git/config', '/views/not-found.json']:
            handler.path = path
            self.assertFalse(handler.allowed(), path)

if __name__ == '__main__':
    unittest.main()