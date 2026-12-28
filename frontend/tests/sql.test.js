// Run: node --test frontend/tests/*.js
import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import { fillTokens, joinTokens, prettySql, sqlDanger, sqlTokens, valueNames } from "../sql.js";

const kinds = (s) => sqlTokens(s).filter(([k, t]) => k && t).map(([k, t]) => `${k}:${t}`).join(" ");
const fill = (s, values) => joinTokens(fillTokens(s, values));

test("colors", () => {
  assert.equal(kinds("SELECT id FROM \"Order\" WHERE n = 5 -- it's"), "t:SELECT t:FROM a:\"Order\" t:WHERE n:5 c:-- it's");
  assert.equal(kinds("select 'it''s; -- no' /* x\ny */"), "t:select s:'it''s; -- no' c:/* x\ny */");
  assert.equal(kinds("SELECT $$ a 'b' $$, col1, selected"), "t:SELECT s:$$ a 'b' $$");
  assert.equal(kinds("x = '{{a}}-1' AND {{ b }}"), "v:{{a}} s:-1' t:AND v:{{ b }}".replace("v:{{a}}", "s:' v:{{a}}"));
  for (const s of ["", "'open", "\"open", "/* open", "$$ open", "$x$ a $x$", "E'a\\'b' c", "E'\\", "{{", "{{}}", "a{{b}}c", "id::text ->> 'k' #> '{a}'", "сумма > 1.5", "`a` {{x}}"]) assert.equal(joinTokens(sqlTokens(s)), s, s);
});
test("values", () => {
  assert.deepEqual(valueNames("a = '{{external_id}}' or b = {{ external_id }} or {{Дата от}} -- {{no}}"), ["external_id", "Дата от"]);
  assert.equal(fill("id = '{{id}}' and n in ({{n}})", { id: "O'Neil ", n: "1, 2" }), "id = 'O''Neil' and n in (1, 2)");
  assert.equal(fill("a = '{{a}}' and b = {{b}}", { a: "$& {{b}}" }), "a = '$& {{b}}' and b = {{b}}");
});
test("warnings", () => {
  for (const s of ["SELECT * FROM a", "select 'delete from x'", "-- drop table a\nselect 1", "select * from a for update", "select updated_at, deleted from a"]) assert.equal(sqlDanger(s), null, s);
  for (const s of ["UPDATE a SET b = 1 WHERE id = 2", "insert into a values (1) on conflict do update set b = 1", "DROP TABLE a", "with x as (select 1) delete from a where id in (select 1)"]) assert.equal(sqlDanger(s), "changes", s);
  for (const s of ["UPDATE a SET b = 1", "select 1 from b where c; DELETE FROM a;", "TRUNCATE a"]) assert.equal(sqlDanger(s), "everything", s);
});
test("formatting", () => {
  const library = createRequire(import.meta.url)("../vendor/sql-formatter.min.js");
  const pretty = (s, options) => prettySql(library, s, options);
  assert.equal(pretty("select id,name from orders o where o.external_id='{{external_id}}' and n in ({{ids}}) limit 5;"),
    "SELECT\n  id,\n  name\nFROM\n  orders o\nWHERE\n  o.external_id = '{{external_id}}'\n  AND n IN ({{ids}})\nLIMIT\n  5;");
  for (const s of ["select data->>'a  B' as x, id::text from \"My Table\" where a @> '{\"k\": 1}'::jsonb -- why\norder by 1", "with x as (select 1) insert into a(b) select * from x on conflict (b) do update set b=excluded.b returning id",
    "select $$ keep   this $$", "update a set b=now()-interval '1 day' where id={{id}}", "select row_number() over (partition by a order by b desc) from t"]) {
    const once = pretty(s);
    assert.equal(pretty(once), once, s);
  }
  assert.match(pretty("SELECT `a` FROM b", { language: "mysql", keywordCase: "lower" }), /^select\n {2}`a`/);
  assert.throws(() => pretty("select (("), /ends too early/);
  assert.throws(() => pretty("select 1\nfrom a) b"), /line 2, column 7/);
  assert.throws(() => prettySql({ format: () => "SELECT 2" }, "SELECT 1"), /left as it is/);
});
