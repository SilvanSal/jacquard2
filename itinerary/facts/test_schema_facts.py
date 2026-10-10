from __future__ import annotations
import sys, tempfile, unittest
import json
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from itinerary.facts.schema_facts import extract

class SchemaFactsTests(unittest.TestCase):
    def setUp(self): self.temp=tempfile.TemporaryDirectory(); self.root=Path(self.temp.name)
    def tearDown(self): self.temp.cleanup()
    def put(self,name,source):
        p=self.root/name; p.parent.mkdir(parents=True,exist_ok=True); p.write_text(source,encoding="utf-8"); return p

    def test_sql_comments_quoted_defaults_and_constraints(self):
        self.put("schema.sql", """-- CREATE TABLE ghost (id INT);
CREATE TABLE `users` (
 id INTEGER PRIMARY KEY,
 label TEXT DEFAULT 'comma, ) and -- still text',
 note TEXT DEFAULT (lower('a,b')),
 zone TEXT DEFAULT CURRENT_TIMESTAMP AT TIME ZONE 'UTC',
 active BOOLEAN NOT NULL DEFAULT 1,
 UNIQUE (label, active)
);
/* ALTER TABLE users ADD CONSTRAINT nope FOREIGN KEY (x) REFERENCES y(id); */
CREATE UNIQUE INDEX ix_users_label ON users (label);
""")
        facts=extract(self.root)["facts"]
        self.assertEqual([f["table"] for f in facts if f["kind"]=="table"],["users"])
        cols={f["column_name"]:f for f in facts if f["kind"]=="column"}
        self.assertEqual(set(cols),{"id","label","note","zone","active"})
        self.assertEqual(cols["label"]["default"],"'comma, ) and -- still text'")
        self.assertEqual(cols["note"]["default"],"(lower('a,b'))")
        self.assertEqual(cols["zone"]["default"],"CURRENT_TIMESTAMP AT TIME ZONE 'UTC'")
        self.assertFalse(cols["active"]["nullable"])
        self.assertTrue(any(f["kind"]=="primary_key" and f["columns"]==["id"] for f in facts))
        self.assertTrue(any(f["kind"]=="unique" and f["columns"]==["label","active"] for f in facts))
        self.assertTrue(any(f["kind"]=="index" and f["index"]=="ix_users_label" and f["unique"] for f in facts))
        self.assertFalse(any(f.get("table")=="ghost" for f in facts))

    def test_alter_fk_line_evidence(self):
        self.put("m.sql","CREATE TABLE customers (id INTEGER PRIMARY KEY);\nALTER TABLE orders ADD CONSTRAINT fk_customer FOREIGN KEY (customer_id) REFERENCES customers(id);\n")
        fk=next(f for f in extract(self.root)["facts"] if f["kind"]=="foreign_key")
        self.assertEqual((fk["line"],fk["table"],fk["columns"],fk["target_table"],fk["target_columns"]),(2,"orders",["customer_id"],"customers",["id"]))
        self.assertTrue(fk["snippet"].startswith("ALTER TABLE"))

    def test_multiline_python_ddl_line_provenance(self):
        self.put("models.py",'prefix=1\nSCHEMA = """CREATE TABLE stock (\n    sku TEXT NOT NULL,\n    count INTEGER DEFAULT 0\n)"""\n')
        result=extract(self.root); self.assertFalse(result["errors"])
        table=next(f for f in result["facts"] if f["kind"]=="table")
        cols=[f for f in result["facts"] if f["kind"]=="column"]
        self.assertEqual(table["line"],2)
        self.assertEqual({f["column_name"] for f in cols},{"sku","count"})
        self.assertEqual({f["line"] for f in cols},{3,4})
        self.assertTrue(all(f["path"]=="models.py" and f["snippet"] for f in result["facts"]))
        for fact in result["facts"]:
            self.assertEqual(fact["snippet"],(self.root/fact["path"]).read_text(encoding="utf-8").splitlines()[fact["line"]-1].strip()[:240])

    def test_demo_schema_has_only_three_not_null_columns(self):
        result=extract(Path(__file__).resolve().parents[1]/"demo")
        cols=[f for f in result["facts"] if f["kind"]=="column" and f.get("table")=="items"]
        self.assertEqual({f["column_name"] for f in cols},{"name","qty","best_before"})
        self.assertTrue(all(f["nullable"] is False for f in cols))
        self.assertFalse(any(f["kind"] in {"primary_key","foreign_key"} and f.get("table")=="items" for f in result["facts"]))

    def test_sqlalchemy_django_and_unresolved_dynamic_metadata(self):
        self.put("models.py", """from sqlalchemy.orm import DeclarativeBase, mapped_column
from sqlalchemy import Integer, ForeignKey
class Base(DeclarativeBase): pass
class Account(Base):
 __tablename__ = 'accounts'
 id = mapped_column(Integer, primary_key=True)
 balance = mapped_column(Integer, nullable=False, default=0)
 owner_id = mapped_column(Integer, ForeignKey('users.id'))
class User(models.Model):
 email = models.EmailField(unique=True, null=False)
 score = models.IntegerField(default=dynamic_default())
 class Meta:
  db_table = 'users'
""")
        facts=extract(self.root)["facts"]; cols={f["name"]:f for f in facts if f["kind"]=="column"}
        self.assertEqual(cols["accounts.id"]["type"],"Integer"); self.assertIsNone(cols["accounts.id"]["nullable"])
        self.assertEqual(cols["accounts.balance"]["default"],0)
        self.assertTrue(any(f["kind"]=="foreign_key" and f.get("target_table")=="users" for f in facts))
        self.assertTrue(any(f["kind"]=="unique" and f["name"]=="users.email" for f in facts))
        self.assertTrue(cols["users.score"]["unresolved"])
        table_fact=next(f for f in facts if f["kind"]=="table" and f["table"]=="accounts")
        self.assertEqual((table_fact["line"],table_fact["snippet"]),(5,"__tablename__ = 'accounts'"))

    def test_python_adjacent_and_escaped_literals_keep_exact_source_positions(self):
        self.put("embedded.py", '''SCHEMA = "CREATE TABLE one (a INT); " "CREATE TABLE two (b INT);"
JOINED = "CREATE TABLE \\
  continued (x TEXT);"
ESCAPED = "CREATE TABLE encoded (a INT,\\n b TEXT);"
''')
        facts=extract(self.root)["facts"]
        tables={f["table"]:f for f in facts if f["kind"]=="table"}
        self.assertEqual(set(tables),{"one","two","continued","encoded"})
        self.assertEqual((tables["one"]["line"],tables["two"]["line"]),(1,1))
        self.assertNotEqual(tables["one"]["column"],tables["two"]["column"])
        self.assertEqual(tables["continued"]["line"],3)
        self.assertEqual(tables["encoded"]["line"],4)
        lines=(self.root/"embedded.py").read_text(encoding="utf-8").splitlines()
        for fact in tables.values():
            self.assertEqual(fact["snippet"],lines[fact["line"]-1].strip()[:240])

    def test_qualified_composite_check_and_functional_index(self):
        self.put("qualified.sql", """CREATE TABLE \"public\".\"orders\" (
 id INTEGER,
 region TEXT,
 CONSTRAINT pk_orders PRIMARY KEY (id, region),
 CONSTRAINT fk_orders FOREIGN KEY (id, region) REFERENCES \"public\".customers(id, region),
 CONSTRAINT positive CHECK (id > 0)
);
CREATE INDEX ix_lower ON public.orders (lower(region));
""")
        facts=extract(self.root)["facts"]
        table=next(f for f in facts if f["kind"]=="table")
        pk=next(f for f in facts if f["kind"]=="primary_key")
        fk=next(f for f in facts if f["kind"]=="foreign_key")
        idx=next(f for f in facts if f["kind"]=="index")
        self.assertEqual(table["table"],"public.orders")
        self.assertEqual(pk["columns"],["id","region"])
        self.assertEqual((fk["columns"],fk["target_table"],fk["target_columns"]),(["id","region"],"public.customers",["id","region"]))
        self.assertTrue(idx["unresolved"])
        self.assertEqual(idx["expressions"],["lower(region)"])
        self.assertFalse(any(f.get("name", "").endswith("positive") for f in facts))

    def test_sql_ctas_and_index_expressions_do_not_invent_columns(self):
        self.put("queries.sql", """CREATE TABLE derived AS SELECT lower(name) FROM users;
CREATE INDEX ix_desc ON users (email DESC);
CREATE INDEX ix_expr ON users (a + b);
""")
        facts=extract(self.root)["facts"]
        self.assertFalse(any(f["kind"]=="table" and f["table"]=="derived" for f in facts))
        desc=next(f for f in facts if f["kind"]=="index" and f["index"]=="ix_desc")
        expr=next(f for f in facts if f["kind"]=="index" and f["index"]=="ix_expr")
        self.assertEqual(desc["columns"],["email"]); self.assertFalse(desc["unresolved"])
        self.assertEqual(expr["columns"],[]); self.assertEqual(expr["expressions"],["a+b"]); self.assertTrue(expr["unresolved"])

    def test_js_static_ddl_skips_regex_and_dynamic_template(self):
        self.put("embedded.mjs", """const phantom = /CREATE TABLE ghost\\(id INT\\)/;
const schema = `CREATE TABLE real (id INTEGER NOT NULL)`;
const dynamic = `CREATE TABLE ${name} (id INT)`;
""")
        facts=extract(self.root)["facts"]
        self.assertTrue(any(f["kind"]=="table" and f["table"]=="real" for f in facts))
        self.assertFalse(any(f["kind"]=="table" and f["table"]=="ghost" for f in facts))

    def test_orm_mapping_filters_annotations_and_uses_physical_names(self):
        self.put("models.py", """from typing import ClassVar
from sqlalchemy import Column as C, Integer
from sqlalchemy.orm import Mapped, mapped_column
class Record(Base):
 __tablename__ = 'records'
 cache: ClassVar[dict] = {}
 label: str = 'not a database column'
 id: Mapped[int] = mapped_column('db_id', Integer, primary_key=True, nullable=False, default=0)
 old = C('old_name', Integer, nullable=False)
 dynamic_name = C(name_from_config, Integer)
 bad = mapped_column(Integer, primary_key='yes', unique=unknown())
class Member(models.Model):
 user = models.ForeignKey('auth.User', on_delete=models.CASCADE, db_column='user_id', to_field='username')
 class Meta:
  db_table = 'members'
class Candidate(Base):
 __tablename__ = table_name()
 id = C(Integer)
""")
        facts=extract(self.root)["facts"]
        cols={f["field_name"]:f for f in facts if f["kind"]=="column" and f.get("model")=="Record"}
        self.assertEqual(set(cols),{"id","old","dynamic_name","bad"})
        self.assertEqual((cols["id"]["column_name"],cols["old"]["column_name"]),("db_id","old_name"))
        self.assertIsNone(cols["dynamic_name"]["column_name"])
        self.assertTrue(cols["dynamic_name"]["column_name_unresolved"])
        self.assertTrue(cols["bad"]["primary_key_unresolved"])
        self.assertTrue(cols["bad"]["unique_unresolved"])
        self.assertTrue(any(f["kind"]=="foreign_key" and f.get("target_model")=="auth.User" and f.get("target_table") is None for f in facts))
        candidate=next(f for f in facts if f["kind"]=="model_candidate" and f["model"]=="Candidate")
        self.assertIsNone(candidate["table"])
        self.assertFalse(any(f["kind"]=="column" and f.get("table")=="candidate" for f in facts))

    def test_orm_positional_types_constraints_and_verbose_names_are_distinct(self):
        self.put("models.py", """from sqlalchemy import Column, Integer, ForeignKey as FK
class Order(Base):
 __tablename__ = 'orders'
 owner_id = Column(Integer, FK('users.id'), nullable=False, default=0)
 dynamic = Column(name_from_config, Integer)
 dynamic_fk = Column(Integer, FK(target_from_config))
class User(models.Model):
 label = models.CharField('Display name', max_length=40, null=False, default='')
 class Meta:
  db_table = 'users'
""")
        facts = extract(self.root)["facts"]
        cols = {f["name"]: f for f in facts if f["kind"] == "column"}
        self.assertEqual((cols["orders.owner_id"]["column_name"], cols["orders.owner_id"]["type"]), ("owner_id", "Integer"))
        self.assertIsNone(cols["orders.dynamic"]["column_name"])
        self.assertEqual(cols["users.label"]["type"], "CharField")
        fks = {f["name"]: f for f in facts if f["kind"] == "foreign_key"}
        self.assertEqual((fks["orders.owner_id"]["target_table"], fks["orders.owner_id"]["target_columns"]), ("users", ["id"]))
        self.assertFalse(fks["orders.owner_id"]["unresolved"])
        self.assertTrue(fks["orders.dynamic_fk"]["unresolved"])
        self.assertIsNone(fks["orders.dynamic_fk"]["target_table"])

    def test_orm_invalid_json_literals_are_unknown_and_json_safe(self):
        self.put("model.py", """class Record(Base):
 value = mapped_column(default=1e999)
 choices = mapped_column(default={1, 2})
 weird = mapped_column(default=1j)
""")
        result=extract(self.root)
        self.assertEqual(json.loads(json.dumps(result, allow_nan=False)), result)
        cols=[f for f in result["facts"] if f["kind"]=="column"]
        self.assertEqual(len(cols),3)
        self.assertTrue(all(f["default"] is None and f["default_unresolved"] for f in cols))

    def test_js_escaped_physical_lines_and_newlines_keep_source_anchors(self):
        # Keep a literal backslash followed by a physical newline, not a decoded
        # newline escape: JavaScript line continuation removes this from the value.
        text = 'const first = "CREATE TABLE one (' + '\\' + '\n' + ' id INT)";\n'
        text += 'const second = "CREATE TABLE two (\\n sku TEXT)";\n'
        self.put("lines.js", text)
        result = extract(self.root)
        self.assertFalse(result["errors"], result["errors"])
        columns = {f["table"]: f for f in result["facts"] if f["kind"] == "column"}
        self.assertEqual(columns["one"]["line"], 2)
        self.assertEqual(columns["two"]["line"], 3)
        for fact in result["facts"]:
            self.assertEqual(fact["snippet"], text.splitlines()[fact["line"] - 1].strip()[:240])
            fragment = text.splitlines()[fact["line"] - 1][fact["column"]:]
            self.assertTrue(fragment.startswith(fact.get("column_name", fact.get("table", ""))), fragment)

    def test_django_relation_column_and_many_to_many_are_not_guessed(self):
        self.put("relations.py", """class Member(models.Model):
 user = models.ForeignKey('auth.User', on_delete=models.CASCADE, db_column='user_id')
 manager = models.ForeignKey('auth.User', on_delete=models.CASCADE)
 tags = models.ManyToManyField('Tag')
 class Meta:
  db_table = 'members'
""")
        result = extract(self.root)
        cols = {f["field_name"]: f for f in result["facts"] if f["kind"] == "column"}
        self.assertEqual(cols["user"]["column_name"], "user_id")
        self.assertIsNone(cols["manager"]["column_name"])
        self.assertTrue(cols["manager"]["column_name_unresolved"])
        self.assertNotIn("tags", cols)
        self.assertTrue(all(f.get("target_table") is None and f["unresolved"] for f in result["facts"] if f["kind"] == "foreign_key"))

    def test_escaped_identifier_quotes_do_not_truncate_names(self):
        self.put("quoted.sql", "CREATE TABLE `odd``table` (`co``l` TEXT);\nCREATE TABLE [brack]]et] ([co]]l] INT);\n")
        result = extract(self.root)
        self.assertFalse(result["errors"], result["errors"])
        self.assertEqual({f["table"] for f in result["facts"] if f["kind"] == "table"}, {"odd`table", "brack]et"})
        self.assertEqual({f["column_name"] for f in result["facts"] if f["kind"] == "column"}, {"co`l", "co]l"})

    def test_determinism_confined_paths_and_per_file_errors(self):
        self.put("ok.sql","CREATE TABLE x (id INTEGER);\n"); self.put("bad.py","class Bad(:\n")
        self.put("bad.sql", "CREATE TABLE unfinished (name TEXT /*oops\n")
        first=extract(self.root); self.assertEqual(first,extract(self.root))
        self.assertEqual({e["path"] for e in first["errors"]},{"bad.py","bad.sql"})
        self.assertEqual(next(e["line"] for e in first["errors"] if e["path"]=="bad.sql"),1)
        self.assertEqual(first["facts"],sorted(first["facts"],key=lambda f:(f["path"],f["line"],f["kind"],f["id"])))
        with self.assertRaises(ValueError): extract(self.root,[self.root.parent])
        with self.assertRaises(ValueError): extract(self.root,["../outside.sql"])

if __name__=="__main__": unittest.main()
