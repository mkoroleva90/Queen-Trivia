import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCsv } from "./index.ts";

const records = (text: string): string[][] => {
  const result = parseCsv(text);
  assert.equal(result.ok, true, JSON.stringify(result));
  return result.ok ? result.records : [];
};

test("plain fields, and the three kinds of line break", () => {
  assert.deepEqual(records("a,b,c\n1,2,3"), [["a", "b", "c"], ["1", "2", "3"]]);
  assert.deepEqual(records("a,b\r\n1,2\r\n"), [["a", "b"], ["1", "2"]]);
  assert.deepEqual(records("a,b\r1,2\r"), [["a", "b"], ["1", "2"]]);
});

test("a line break at the end adds no record; a blank line in the middle is kept", () => {
  assert.deepEqual(records("a\n"), [["a"]]);
  assert.deepEqual(records("a\n\nb\n"), [["a"], [""], ["b"]]);
  assert.deepEqual(records(""), []);
});

test("empty fields at either end of a record are kept", () => {
  assert.deepEqual(records(",a,,b,"), [["", "a", "", "b", ""]]);
  assert.deepEqual(records(",,\n"), [["", "", ""]]);
});

test("a quoted field can hold a comma", () => {
  assert.deepEqual(records('1,"breakfast, lunch, or tea",3'), [["1", "breakfast, lunch, or tea", "3"]]);
});

test("a quoted field can hold line breaks, and they are kept as written", () => {
  assert.deepEqual(records('1,"first\nsecond\r\nthird",3\n4,5,6'), [["1", "first\nsecond\r\nthird", "3"], ["4", "5", "6"]]);
});

test("a quote inside a quoted field is written twice", () => {
  assert.deepEqual(records('"The sign says ""Closed"".",x'), [['The sign says "Closed".', "x"]]);
  assert.deepEqual(records('"""",""'), [['"', ""]]);
});

test("only the straight double quote wraps a field: curly punctuation is ordinary text", () => {
  const text = "\u201cthe tide, they say\u201d,it\u2019s \u2014 so";
  assert.deepEqual(records(text), [["\u201cthe tide", " they say\u201d", "it\u2019s \u2014 so"]]);
  assert.deepEqual(records(`"\u201cthe tide, they say\u201d",x`), [["\u201cthe tide, they say\u201d", "x"]]);
});

test("a straight quote in the middle of an unquoted field is ordinary text", () => {
  assert.deepEqual(records('6" nails,x'), [['6" nails', "x"]]);
});

test("spaces are not trimmed", () => {
  assert.deepEqual(records(" a , b "), [[" a ", " b "]]);
});

test("a byte-order mark is not part of the first field", () => {
  assert.deepEqual(records("\ufeffMission,Prompt\n1,x"), [["Mission", "Prompt"], ["1", "x"]]);
});

test("text that ends inside a quoted field is refused, with the line it began on", () => {
  assert.deepEqual(parseCsv('a,b\n1,"never closed\nmore\n'), { ok: false, problem: "unterminated_quote", line: 2 });
});
