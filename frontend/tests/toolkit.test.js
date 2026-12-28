// Run: node --test frontend/tests/toolkit.test.js
import assert from "node:assert/strict";
import test from "node:test";
import { compareJson, decodeJwt, generatePassword, htmlTokens, parseJson, printJson, readTime, relative, unwrapJson } from "../toolkit.js";

const node = (text) => parseJson(text).root;
const diff = (a, b) => compareJson(node(a), node(b)).map((d) => `${d.change} ${d.path}`);

test("formatting keeps values exactly and agrees with JSON.stringify", () => {
  assert.equal(printJson(node('{"id":12345678901234567890,"p":1.10,"e":1E5}'), { indent: 0 }), '{"id":12345678901234567890,"p":1.10,"e":1E5}');
  const sample = { a: [1, { b: [] }, {}, "x\n\"я\""], c: null, d: true };
  assert.equal(printJson(node(JSON.stringify(sample))), JSON.stringify(sample, null, 2));
  assert.equal(printJson(node('{"b":1,"a":{"d":1,"c":2}}'), { indent: 0, sort: true }), '{"a":{"c":2,"d":1},"b":1}');
});
test("accepts and refuses the same texts as JSON.parse", () => {
  for (const text of ["", " ", "{", "[1,]", '{"a":1,}', "{a:1}", "{'a':1}", "01", "1.", ".5", "+1", "-", "tru", "nullx", '"\t"', '"\\x"', "[1 2]", '{"a" 1}', "1 2", "NaN", "]", "0", "-0.5e+3", '"\\u00e9"', "[[],{}]", " [1]\n", "1.5.2", '{"a":}', "\u00a01"]) {
    let ok = true;
    try { JSON.parse(text); } catch { ok = false; }
    if (ok) assert.doesNotThrow(() => parseJson(text), text);
    else assert.throws(() => parseJson(text), { name: "Error" }, text);
  }
  assert.throws(() => parseJson('{\n  "a": 1\n  "b": 2\n}'), /comma or } is missing \(line 3, column 3\)/);
});
test("repeated keys and wrapped JSON", () => {
  assert.equal(parseJson('{"a":1,"a":2}').repeated, "a");
  assert.equal(printJson(unwrapJson(node(JSON.stringify(JSON.stringify('{"a":1}')))), { indent: 0 }), '{"a":1}');
  assert.equal(unwrapJson(node('"hello"')), null);
});
test("compare", () => {
  assert.deepEqual(diff('{"a":1,"b":[1,2]}', '{"b":[1,2],"a":1.0}'), []);
  assert.deepEqual(diff('{"a":{"b":1},"l":[1,2],"x":1}', '{"a":{"b":"1"},"l":[1],"y-z":1}'), ["changed a.b", "removed l[1]", "removed x", 'added ["y-z"]']);
  assert.deepEqual(diff("9007199254740993", "9007199254740992"), ["changed (whole document)"]);
  assert.deepEqual(diff('"\\u044f"', '"я"'), []);
});
test("JWT", () => {
  const part = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const jwt = decodeJwt(`Authorization: Bearer ${part({ alg: "RS256" })}.${part({ name: "Иван ??>", exp: 1700000000 })}.sig`);
  assert.match(printJson(jwt.payload), /Иван/);
  assert.equal(jwt.times.exp, 1700000000000);
  assert.throws(() => decodeJwt("a.b"), /three parts/);
  assert.throws(() => decodeJwt("!!.??.x"), /header part/);
});
test("HTML colors", () => {
  const kinds = (s) => htmlTokens(s).filter(([k]) => k).map(([k, t]) => `${k}:${t}`).join(" ");
  assert.equal(kinds('<a href="x>y" hidden>1 &lt; 2</a><br/>'), 't:<a a:href s:"x>y" a:hidden t:> e:&lt; t:</a t:> t:<br t:/ t:>');
  assert.equal(kinds("<!DOCTYPE html><!-- <b> -->"), "c:<!DOCTYPE html> c:<!-- <b> -->");
  assert.equal(kinds('<script>if (a<b) "<p>"</script><i>'), "t:<script t:> t:</script t:> t:<i t:>");
  for (const s of ["", "a < b && c", "<", "<a", '<a b="', "<a =>", "<a = = 'x' / / >", "<!--", "<script>x", "</", "<p\n class=x\n>\r\n&amp", "<style></styles></style>"]) assert.equal(htmlTokens(s).map(([, t]) => t).join(""), s, s);
});
test("time", () => {
  const at = Date.UTC(2023, 10, 14, 22, 13, 20);
  for (const text of ["1700000000", "1700000000000", "1700000000000000", "1700000000000000000", "2023-11-14T22:13:20Z", "2023-11-14 22:13:20+00:00", "2023-11-14 22:13:20 +0000"]) assert.equal(readTime(text)?.ms, at, text);
  assert.equal(readTime("14.11.2023 10:05").ms, new Date(2023, 10, 14, 10, 5).getTime());
  assert.equal(readTime("2023-11-14 10:05").ms, new Date(2023, 10, 14, 10, 5).getTime());
  assert.equal(readTime("0").ms, 0);
  for (const bad of ["", "hello", "31.02.2023", "2023-99-99", "9".repeat(40)]) assert.equal(readTime(bad), null, bad);
  assert.equal(relative(at + 7200e3, at), "in 2 hours");
  assert.equal(relative(at - 86400e3, at), "yesterday");
});
test("password", () => {
  assert.match(generatePassword(200, false), /^[A-Za-z2-9]{200}$/);
});
