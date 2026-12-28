// Run: node --test frontend/tests/table.test.js   (Excel files need a browser's XML parser)
import assert from "node:assert/strict";
import test from "node:test";
import { csvCell, dateKind, decodeText, excelDate, guessSeparator, parseCsv, rowsToJson } from "../table.js";
import { printJson } from "../toolkit.js";

const convert = (csv, { named = true, detect = true } = {}) => JSON.parse(printJson(rowsToJson(parseCsv(csv, guessSeparator(csv)).map((r) => r.map((c) => csvCell(c, detect))), named).root));

test("CSV", () => {
  assert.deepEqual(parseCsv('a,b\r\n"x, ""y""\nz",2\r\n,\n', ","), [["a", "b"], ['x, "y"\nz', "2"], ["", ""]]);
  assert.deepEqual(parseCsv("a|b\n1|2", "|"), [["a", "b"], ["1", "2"]]);
  assert.deepEqual(parseCsv("a,", ","), [["a", ""]]);
  assert.deepEqual(parseCsv("", ","), []);
  assert.throws(() => parseCsv('a\n"b', ","), /line 2/);
  assert.equal(guessSeparator('"a,b,c";d\n1,2,3;4'), ";");
  assert.equal(guessSeparator("one\ntwo"), ",");
});
test("values keep what matters", () => {
  assert.deepEqual(convert("\uFEFFid;phone;code;ok;sum;long;none\n1;+79991234567;007;TRUE;-1.50;12345678901234567890;\n\n"),
    [{ id: 1, phone: "+79991234567", code: "007", ok: true, sum: -1.5, long: "12345678901234567890", none: null }]);
  assert.deepEqual(convert("a,b\n1,", { detect: false }), [{ a: "1", b: "" }]);
  assert.deepEqual(convert("a,b\n1", { named: false }), [["a", "b"], [1, null]]);
});
test("missing and repeated column names", () => {
  assert.deepEqual(convert("id,,id,id_2\n1,2,3,4,5\n"), [{ id: 1, column_2: 2, id_2: 3, id_2_2: 4, column_5: 5 }]);
});
test("empty columns without a name are left out", () => {
  assert.deepEqual(convert("a,,b,\n1,,,\n"), [{ a: 1, b: null }]);
});
test("encodings", () => {
  assert.equal(decodeText(new Uint8Array([0xcf, 0xf0, 0xe8])), "При");
  assert.equal(decodeText(new TextEncoder().encode("Привет")), "Привет");
  assert.equal(decodeText(new Uint8Array([0xff, 0xfe, 0x1f, 0x04])), "П");
});
test("Excel dates", () => {
  assert.equal(excelDate(45288, "date"), "2023-12-28");
  assert.equal(excelDate(45288.5, "date"), "2023-12-28T12:00:00");
  assert.equal(excelDate(1, "date"), "1900-01-01");
  assert.equal(excelDate(61, "date"), "1900-03-01");
  assert.equal(excelDate(0.75, "date"), "18:00:00");
  assert.equal(excelDate(1.5, "elapsed"), "36:00:00");
  assert.equal(excelDate(43826, "date", true), "2023-12-28");
  assert.deepEqual([dateKind(14), dateKind(0), dateKind(164, "dd.mm.yyyy"), dateKind(164, '#,##0.00 "days"'), dateKind(164, "[Red]0.00"), dateKind(164, "[h]:mm"), dateKind(164, "General")], ["date", null, "date", null, null, "elapsed", null]);
});
