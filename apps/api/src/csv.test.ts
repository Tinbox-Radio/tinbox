import { describe, expect, test } from "bun:test";
import { csvOf } from "./csv.ts";

describe("a report as CSV", () => {
  test("texts are quoted, numbers are not, nothing is an empty field", () => {
    expect(csvOf(["Client", "Plays", "Note"], [["Optiek Zeezicht", 12, null]])).toBe(
      '﻿"Client","Plays","Note"\r\n"Optiek Zeezicht",12,\r\n',
    );
  });

  test("quotes, commas and line breaks stay inside their field", () => {
    expect(csvOf(["Client"], [['Bakkerij "Het Strand", Koksijde'], ["two\nlines"]])).toBe(
      '﻿"Client"\r\n"Bakkerij ""Het Strand"", Koksijde"\r\n"two\nlines"\r\n',
    );
  });

  test("a name that starts like a formula is kept as text", () => {
    const text = csvOf(["Client"], [["=HYPERLINK(1)"], ["+32 58 00 00 00"], ["-10%"], ["@home"], ["a=b"]]);
    expect(text.split("\r\n").slice(1, 6)).toEqual([
      '"\'=HYPERLINK(1)"',
      '"\'+32 58 00 00 00"',
      '"\'-10%"',
      '"\'@home"',
      '"a=b"',
    ]);
  });

  test("a number that is none is an empty field, and a negative number stays a number", () => {
    expect(csvOf(["n"], [[Number.NaN], [-5]])).toBe('﻿"n"\r\n\r\n-5\r\n');
  });
});
