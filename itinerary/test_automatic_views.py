"""Default code views must be useful, evidenced, bounded and read-only."""
import tempfile
import unittest
from pathlib import Path
import serve
from automatic_views import class_pages, class_relationships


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

    def test_function_only_folder_keeps_a_source_index_without_inventing_a_class_diagram(self):
        self.put('helpers.py', 'def compute(value):\n    return value + 1\n')
        state = self.build()
        indexed = [g for g in state['automatic_views'] if g.get('functions')]
        self.assertEqual(len(indexed), 1)
        self.assertEqual(indexed[0]['views'], [], 'standalone functions are not UML class operations')
        function = indexed[0]['functions'][0]
        self.assertEqual(function['name'], 'compute')
        self.assertEqual(function['path'], 'helpers.py')
        self.assertEqual(function['line'], 1)
        self.assertEqual(function['snippet'], 'def compute(value):')
        self.assertTrue(function['qualified_name'].endswith('.compute'))
        self.assertTrue(function['id'])

    def test_standalone_functions_are_discoverable_but_class_operations_remain_accurate(self):
        self.put('results.py', '''from dataclasses import dataclass
@dataclass
class Result:
    value: int
    @property
    def doubled(self) -> int:
        return self.value * 2
    def as_row(self) -> tuple[int]:
        return (self.value,)
def calculate(value: int) -> Result:
    return Result(value)
''')
        state = self.build()
        functions = [f for g in state['automatic_views'] for f in g.get('functions', [])]
        self.assertEqual({f['name'] for f in functions}, {'doubled', 'as_row', 'calculate'})
        self.assertTrue(all(set(f) == {'id', 'name', 'qualified_name', 'path', 'line', 'snippet'} for f in functions))
        view = next(v['spec'] for g in state['automatic_views'] for v in g['views'] if v['notation'] == 'uml.class')
        result = next(n for n in view['elements'] if n['label'] == 'Result')
        self.assertEqual([op['name'] for op in result['operations']], ['as_row'])
        self.assertIn('doubled', {a['name'] for a in result['attributes']})
        self.assertIn('Standalone functions', view['why_this_notation'])
        self.assertIn('properties appear as fields', view['why_this_notation'])

    def test_class_type_and_constructor_links_resolve_aliases_and_forward_refs(self):
        self.put('pkg/__init__.py','')
        self.put('pkg/model.py','class Item: pass\nclass Base: pass\n')
        self.put('pkg/service.py', '''from pkg.model import Item as Product, Base
from typing import Annotated, Literal
class Service(Base):
    items: list['Product']
    metadata: Annotated[Product, 'Base']
    label: Literal['Base']
    unknown: 'Missing'
    def run(self, arg: Product) -> 'Product':
        return Product()
''')
        state=self.build()
        views=[v for g in state['automatic_views'] for v in g['views'] if v['notation']=='uml.class']
        self.assertTrue(all(v['valid'] for v in views), [(v['title'],v['errors']) for v in views])
        edges={e['id']:e for v in views for e in v['spec']['edges']}.values()
        self.assertEqual({e['kind'] for e in edges},{'generalization','dependency'})
        self.assertEqual(sum(e['kind']=='dependency' for e in edges),1,'Literal and Annotated metadata must not create type dependencies')
        dependency=next(e for e in edges if e['kind']=='dependency')
        all_evidence=str(dependency['evidence'])
        self.assertIn('items',all_evidence)
        self.assertNotIn('label: Literal',all_evidence)
        self.assertNotIn('unknown',all_evidence)
        self.assertTrue(any(isinstance(e,str) and e.startswith('py-call-') for e in dependency['evidence']))
        item=next(n for v in views for n in v['spec']['elements'] if n['label']=='Item')
        self.assertEqual(dependency['to'],item['id'])

    def test_relationship_pages_cover_every_edge_even_across_old_filename_boundaries(self):
        self.put('model.py','\n'.join(f'class Item{i}:\n    next: "Item{(i+1)%20}"\n' for i in range(20)))
        from facts.python_facts import extract
        classes,edges=class_relationships(extract(self.root)['facts'])
        pages=class_pages(list(classes.values()),classes,edges)
        self.assertEqual(len(edges),20)
        self.assertEqual({e['id'] for _,es in pages for e in es},{e['id'] for e in edges})
        self.assertEqual({c['id'] for cs,_ in pages for c in cs},{c['id'] for c in classes.values()})
        self.assertTrue(all(len(cs)<=8 for cs,_ in pages))
        self.assertGreater(sum(len(cs) for cs,_ in pages),20,'boundary classes repeat to preserve links')

    def test_resolved_static_method_calls_link_the_owning_classes(self):
        self.put('model.py','''class Validator:
    @staticmethod
    def check(value): return value
class Service:
    def run(self):
        return Validator.check(1)
''')
        views=[v for g in self.build()['automatic_views'] for v in g['views'] if v['notation']=='uml.class']
        edges={e['id']:e for v in views for e in v['spec']['edges']}
        self.assertEqual(len(edges),1)
        edge=next(iter(edges.values()))
        self.assertEqual(edge['kind'],'dependency')
        self.assertEqual(edge['label'],'calls check')


if __name__=='__main__':
    unittest.main()
