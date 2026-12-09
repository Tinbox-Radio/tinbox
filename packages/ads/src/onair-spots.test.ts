import { describe, expect, test } from "bun:test";
import { parseOnAirSpots } from "./onair-spots.ts";

/** A line as OnAir Spots writes it: fixed columns, the tune lines without the advertiser column. */
function line(time: string, name: string, title: string, advertiser?: string): string {
  const head = `${time} ${name.padEnd(20)} ${title.padEnd(40)}`;
  return advertiser === undefined ? head : `${head} ${advertiser.padEnd(25)}`;
}

/** The file as bytes in Windows-1252, with the line ends the program writes. */
function file(lines: readonly string[]): Uint8Array {
  const text = lines.join("\r\n") + "\r\n";
  return Uint8Array.from(text, (char) => {
    const code = char.charCodeAt(0);
    if (code > 255) throw new RangeError(`not in Latin-1: ${char}`);
    return code;
  });
}

const DAY = [
  line("202612090703", "pingel 01", "PINGLE BEFORE"),
  line("202612090703", "CP00000310", "fietsen de molen", "De Molen"),
  line("202612090703", "CP00000312", "Optiek Zeezicht - 2026", "Zeezicht"),
  line("202612090703", "pingel 02", "PINGLE AFTER"),
  "",
  line("202612090742", "pingel 01", "PINGLE BEFORE"),
  line("202612090742", "CP00000314", "jingel - promo nieuw", "Radio Voorbeeld"),
  line("202612090742", "pingel 02", "PINGLE AFTER"),
  "",
  line("202612091814", "pingel 01", "PINGLE BEFORE"),
  line("202612091814", "CP00000228", "MAIS SPOT", "Maïs boer Voorbeeld"),
  line("202612091814", "pingel 02", "PINGLE"),
];

describe("the daily file of OnAir Spots", () => {
  test("the layout is the one the program writes: 74 columns for a tune, 100 for a spot", () => {
    expect(DAY[0]).toBe("202612090703 pingel 01            PINGLE BEFORE                           ");
    expect(DAY[0]).toHaveLength(74);
    expect(DAY[1]).toBe(
      "202612090703 CP00000310           fietsen de molen                         De Molen                 ",
    );
    expect(DAY[1]).toHaveLength(100);
  });

  test("gives the day, its breaks by hour and minute, and each break's spots in order", () => {
    const parsed = parseOnAirSpots(file(DAY));
    expect(parsed.problems).toEqual([]);
    expect(parsed.day).toBe("2026-12-09");
    expect(parsed.breaks).toEqual([
      {
        hour: 7,
        minute: 3,
        key: "03",
        spots: [
          { code: "CP00000310", title: "fietsen de molen", advertiser: "De Molen" },
          { code: "CP00000312", title: "Optiek Zeezicht - 2026", advertiser: "Zeezicht" },
        ],
      },
      {
        hour: 7,
        minute: 42,
        key: "42",
        spots: [{ code: "CP00000314", title: "jingel - promo nieuw", advertiser: "Radio Voorbeeld" }],
      },
      {
        hour: 18,
        minute: 14,
        key: "14",
        spots: [{ code: "CP00000228", title: "MAIS SPOT", advertiser: "Maïs boer Voorbeeld" }],
      },
    ]);
  });

  test("the tunes around a break are not spots", () => {
    const codes = parseOnAirSpots(file(DAY)).breaks.flatMap((entry) => entry.spots.map((spot) => spot.code));
    expect(codes.some((code) => code.startsWith("pingel"))).toBe(false);
  });

  test("a break with tunes and no spot is no break", () => {
    const parsed = parseOnAirSpots(
      file([line("202612090703", "pingel 01", "PINGLE BEFORE"), line("202612090703", "pingel 02", "PINGLE AFTER")]),
    );
    expect(parsed.breaks).toEqual([]);
    expect(parsed.day).toBe("2026-12-09");
  });

  test("breaks are told apart by their time, also without the blank line", () => {
    const parsed = parseOnAirSpots(
      file([line("202612090814", "CP1", "one", "A"), line("202612090842", "CP2", "two", "B")]),
    );
    expect(parsed.breaks.map((entry) => [entry.key, entry.spots.length])).toEqual([
      ["14", 1],
      ["42", 1],
    ]);
  });

  test("reads Unix line ends and a missing last line end", () => {
    const text = [line("202612090814", "CP1", "one", "A"), line("202612090814", "CP2", "two", "B")].join("\n");
    const parsed = parseOnAirSpots(new TextEncoder().encode(text));
    expect(parsed.breaks[0]?.spots).toHaveLength(2);
    expect(parsed.problems).toEqual([]);
  });

  test("an empty file has no day and no breaks", () => {
    expect(parseOnAirSpots(new Uint8Array())).toEqual({ day: null, breaks: [], problems: [] });
  });

  test("a line that is not in the layout is reported with its number, and the rest is read", () => {
    const parsed = parseOnAirSpots(
      file([
        line("202612090814", "CP1", "one", "A"),
        "this is not a line",
        line("2026120908xx", "CP2", "two", "B"),
        line("202612092514", "CP3", "three", "C"),
        line("202612090814", "", "no file", "D"),
        line("202612090814", "CP4", "four", "E"),
      ]),
    );
    expect(parsed.problems.map((problem) => [problem.kind, problem.line])).toEqual([
      ["bad_line", 2],
      ["bad_line", 3],
      ["bad_line", 4],
      ["bad_line", 5],
    ]);
    expect(parsed.breaks[0]?.spots.map((spot) => spot.code)).toEqual(["CP1", "CP4"]);
  });

  test("lines for another date than the file's first are reported and left out", () => {
    const parsed = parseOnAirSpots(
      file([line("202612090814", "CP1", "one", "A"), "", line("202612100814", "CP2", "two", "B")]),
    );
    expect(parsed.day).toBe("2026-12-09");
    expect(parsed.breaks).toHaveLength(1);
    expect(parsed.problems).toEqual([{ kind: "other_day", line: 3, day: "2026-12-10" }]);
  });

  test("a spot without an advertiser is still a spot", () => {
    const parsed = parseOnAirSpots(file([line("202612090814", "CP1", "one", "")]));
    expect(parsed.breaks[0]?.spots).toEqual([{ code: "CP1", title: "one", advertiser: "" }]);
  });
});
