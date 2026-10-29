"""Default code views must be useful, evidenced, bounded and read-only."""
import tempfile
import unittest
from pathlib import Path
import serve


class AutomaticViewsTests(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory()
        self.base=Path(self.temp.name)
        self.root=self.base / 'software'
        self.root.mkdir()

    def tearDown(self):
        self.temp.cleanup()

    def put(self,path,text):
        target=self.root / path
        target.parent.mkdir(parents=True,exist_ok=True)
        target.write_text(text,encoding='utf-8')

    def build(self):
        return serve.bs.build(self.root,self.base / 'cache/state.json',clock=1800000000)

    def test_code_class_and_sql_views_appear_without_writing_to_or_running_the_project(self):
        self.put('pkg/__init__.py','')
        self.put('pkg/base.py','class Base: pass\n')
        self.put('pkg/app.py','from pkg.base import Base\nclass App(Base): pass\nraise RuntimeError("must not execute")\n')
        self.put('db/schema.sql','CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT);\n')
        before=sorted(p.relative_to(self.root).as_posix() for p in self.root.rglob('*'))
        state=self.build()
        views=[v for g in state['automatic_views'] for v in g['views']]
        self.assertEqual({v['notation'] for v in views},{'code.dependencies','uml.class','er.diagram'})
        self.assertTrue(all(v['valid'] for v in views),[(v['title'],v['errors']) for v in views])
        classes=next(v['spec'] for v in views if v['notation']=='uml.class')
        self.assertTrue(any(e['kind']=='generalization' for e in classes['edges']))
        self.assertEqual(state['mode'],'plain')
        self.assertFalse(state['stages'])
        self.assertEqual(before,sorted(p.relative_to(self.root).as_posix() for p in self.root.rglob('*')))
        self.assertEqual(state['automatic_views'],self.build()['automatic_views'])

    def test_diagrams_refresh_from_changed_source_and_do_not_invent_dynamic_calls(self):
        self.put('pkg/__init__.py','')
        self.put('pkg/core.py','def run(): pass\n')
        self.put('pkg/app.py','from pkg.core import run\nrun()\nobj.unknown()\n')
        state=self.build()
        edges=[e for g in state['automatic_views'] for v in g['views'] for e in v['spec']['edges']]
        self.assertTrue(any(e['kind']=='calls' for e in edges))
        self.assertFalse(any('unknown' in str(e) for e in edges))
        self.put('pkg/app.py','value = 1\n')
        updated=self.build()
        self.assertFalse(any(e['kind']=='calls' for g in updated['automatic_views'] for v in g['views'] for e in v['spec']['edges']))

    def test_large_class_catalog_is_bounded_and_omissions_are_disclosed(self):
        self.put('model.py','\n'.join(f'class Item{i}: pass' for i in range(15)))
        views=[v for g in self.build()['automatic_views'] for v in g['views']]
        classes=next(v['spec'] for v in views if v['notation']=='uml.class')
        self.assertEqual(len(classes['elements']),8)
        self.assertTrue(classes['excluded'])

    def test_empty_project_does_not_invent_a_diagram(self):
        self.assertEqual(self.build()['automatic_views'],[])

    def test_every_class_has_a_page_and_members_keep_their_own_evidence(self):
        self.put('model.py','\n'.join(f'class Item{i}:\n    value: int\n    def run(self, count: int) -> bool: pass\n' for i in range(17)))
        views=[v for g in self.build()['automatic_views'] for v in g['views'] if v['notation']=='uml.class']
        self.assertEqual(len(views),3)
        self.assertTrue(all(v['valid'] for v in views), [(v['title'],v['errors']) for v in views])
        classes=[n for v in views for n in v['spec']['elements']]
        self.assertEqual(len({n['id'] for n in classes}),17)
        self.assertEqual(classes[0]['attributes'][0]['type'],'int')
        self.assertEqual(classes[0]['operations'][0]['name'],'run')
        self.assertEqual(classes[0]['operations'][0]['returns'],'bool')
        self.assertEqual(classes[0]['attributes'][0]['evidence'][0]['line'],2)


if __name__=='__main__':
    unittest.main()
