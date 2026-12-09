import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FOUR_HOURS, SPOTS_FIXTURE, spotsCsv, spotsFixtureWith } from "./spots-fixture.ts";
import { dateOrder, dayOf, parseCsv, readSpotsExport, SpotsExportError, spotsExportOf } from "./spots-source.ts";

const failure = (run: () => unknown): string => {
  try {
    run();
  } catch (error) {
    return error instanceof SpotsExportError ? error.message : `not a SpotsExportError: ${String(error)}`;
  }
  return "";
};

describe("a CSV file as Export-Csv writes it", () => {
  test("rows by column name, with or without the byte order mark", () => {
    const text = '"id","name"\r\n"1","Optiek"\r\n"2","Fietsen"\r\n';
    const rows = [
      { id: "1", name: "Optiek" },
      { id: "2", name: "Fietsen" },
    ];
    expect(parseCsv(text)).toEqual(rows);
    expect(parseCsv(`﻿${text}`)).toEqual(rows);
  });

  test("a quoted field keeps its commas, quotes and line ends", () => {
    const text = '"id","name"\n"1","Bakkerij ""Het Strand"", Koksijde"\n"2","two\r\nlines"\n';
    expect(parseCsv(text)).toEqual([
      { id: "1", name: 'Bakkerij "Het Strand", Koksijde' },
      { id: "2", name: "two\r\nlines" },
    ]);
  });

  test("fields without quotes, empty fields and a last line without a line end", () => {
    expect(parseCsv("id,name,note\n1,,\n2,x,")).toEqual([
      { id: "1", name: "", note: "" },
      { id: "2", name: "x", note: "" },
    ]);
  });

  test("a table without rows is only its header; an empty file is nothing", () => {
    expect(parseCsv('"id","name"\r\n')).toEqual([]);
    expect(parseCsv("")).toEqual([]);
    expect(parseCsv("﻿")).toEqual([]);
  });

  test("blank lines between rows are skipped", () => {
    expect(parseCsv('"id"\r\n\r\n"1"\r\n\r\n')).toEqual([{ id: "1" }]);
  });

  test("a line with too few or too many fields says where", () => {
    expect(failure(() => parseCsv('"id","name"\n"1"\n'))).toBe("Line 2 has 1 fields, the header has 2.");
    expect(failure(() => parseCsv('"id"\n"1"\n"2","x"\n'))).toBe("Line 3 has 2 fields, the header has 1.");
  });

  test("a quote that never closes is an error, not a field that swallows the rest", () => {
    expect(failure(() => parseCsv('"id"\n"1"\n"2\n'))).toBe("A quoted field never ends.");
  });
});

describe("the export's dates", () => {
  test("a Belgian PC writes the day first, an American one the month", () => {
    expect(dateOrder(["1/03/2027 0:00:00", "30/06/2027 0:00:00"])).toBe("day_first");
    expect(dateOrder(["3/1/2027 12:00:00 AM", "6/30/2027 12:00:00 AM"])).toBe("month_first");
    expect(dateOrder(["2027-03-01 00:00:00", "2027-06-30"])).toBe("year_first");
  });

  test("one date past the 12th settles it for all", () => {
    expect(dayOf("1/03/2027 0:00:00", "day_first")).toBe("2027-03-01");
    expect(dayOf("3/1/2027 12:00:00 AM", "month_first")).toBe("2027-03-01");
    expect(dayOf("2027-03-01T00:00:00", "year_first")).toBe("2027-03-01");
    expect(dayOf("24.06.2020", "day_first")).toBe("2020-06-24");
  });

  test("dates that cannot be told apart, or that disagree, stop the import", () => {
    expect(failure(() => dateOrder(["1/03/2027", "2/04/2027"]))).toContain("Cannot tell the day from the month");
    expect(failure(() => dateOrder(["24/06/2020", "6/24/2020"]))).toContain("Dates in two orders");
    // Day and month the same: either order gives the same day.
    expect(dateOrder(["1/01/2026", "5/05/2026"])).toBe("day_first");
  });

  test("what is not a date is not turned into one", () => {
    expect(failure(() => dayOf("31/02/2027", "day_first"))).toBe('Not a date: "31/02/2027".');
    expect(failure(() => dayOf("soon", "day_first"))).toBe('Not a date: "soon".');
    expect(failure(() => dayOf("", "day_first"))).toBe('Not a date: "".');
    expect(failure(() => dayOf("1/13/2027", "day_first"))).toBe('Not a date: "1/13/2027".');
  });
});

/** The tunes of an export whose one edition names these two files. */
const tunesOf = (before: string, after: string) =>
  spotsExportOf(
    spotsFixtureWith("edition", spotsCsv(["editionid", "tunebeforefile", "tuneafterfile"], [[1, before, after]])),
  ).tunes;

describe("an OnAir Spots export", () => {
  test("clients, commercials and blocks as plain data", () => {
    const source = spotsExportOf(SPOTS_FIXTURE);
    expect(source.branches).toEqual([
      { id: 1, name: "Optiek" },
      { id: 2, name: "Fietsenwinkel" },
      { id: 3, name: "Bakkerij" },
    ]);
    expect(source.accounts[2]).toEqual({
      id: 3,
      number: "AC00000003",
      name: 'Bakkerij "Het Strand", Koksijde',
      branchId: null,
    });
    expect(source.commercials[0]).toEqual({ id: 1, name: "Zeezicht lente 30s", code: "CP00000001" });
    expect(source.blocks).toEqual([
      { minute: 3, name: "reclame na nieuws", blockPosition: 1, event: 4, maxSpots: 3, maxMs: 120_000 },
      { minute: 14, name: "Blok om 14", blockPosition: 2, event: 4, maxSpots: 10, maxMs: 300_000 },
      { minute: 42, name: "Reclame 42", blockPosition: 2, event: 4, maxSpots: 10, maxMs: 300_000 },
    ]);
  });

  test("the tunes around every block are known by the name of their file", () => {
    expect(spotsExportOf(SPOTS_FIXTURE).tunes).toEqual({ before: "tune in", after: "tune out" });
    // A path is cut down to the file; a name with dots keeps them; no file is no tune.
    expect(tunesOf("U:\\Jingles\\Reclame\\pingel 01.mp3", "")).toEqual({ before: "pingel 01", after: null });
    expect(tunesOf("ads/open.v2.wav", "  ")).toEqual({ before: "open.v2", after: null });
    // A database without an edition names no tunes.
    const none = spotsFixtureWith("edition", spotsCsv(["editionid", "tunebeforefile", "tuneafterfile"], []));
    expect(spotsExportOf(none).tunes).toEqual({ before: null, after: null });
  });

  test("a campaign with its client, days and state", () => {
    const source = spotsExportOf(SPOTS_FIXTURE);
    expect(source.campaigns[0]).toEqual({
      id: 1,
      name: "Lente 2027",
      accountIds: [1],
      startsOn: "2027-03-01",
      endsOn: "2027-06-30",
      status: 4,
      branchSeparation: false,
      voiceSeparation: false,
    });
    expect(source.campaigns[1]).toMatchObject({ id: 2, voiceSeparation: true, status: 2 });
  });

  test("a rule with the seven days of its day part; hours outside the clock are hours it may not play", () => {
    const [first, second] = spotsExportOf(SPOTS_FIXTURE).rules;
    expect(first).toMatchObject({ id: 1, campaignId: 1, blockPosition: 1, event: 4, position: null, per: 2 });
    expect(first?.dayParts).toHaveLength(1);
    expect(first?.dayParts[0]?.weeks).toBe(9);
    expect(first?.dayParts[0]?.days).toHaveLength(7);
    expect(first?.dayParts[0]?.days[0]).toEqual({ hours: "000000000010010100100000", plays: 4 });
    expect(FOUR_HOURS.replaceAll("X", "0")).toBe("000000000010010100100000");
    expect(second).toMatchObject({ id: 2, position: 1, per: 1 });
    expect(second?.dayParts[0]?.days.map((day) => day.plays)).toEqual([6, 6, 6, 6, 6, 0, 0]);
    expect(second?.dayParts[0]?.days[6]?.hours).toBe("000000000000000000000000");
  });

  test("a commercial that was taken out says from which day; Spots' empty date is no day", () => {
    const [replaced, successor] = spotsExportOf(SPOTS_FIXTURE).ruleCommercials;
    expect(replaced).toEqual({
      id: 1,
      ruleId: 1,
      commercialId: 1,
      percentage: 100,
      inactiveFrom: "2027-05-01",
      replaces: null,
    });
    expect(successor).toMatchObject({ commercialId: 3, inactiveFrom: null, replaces: 1 });
  });

  test("a campaign booked for two clients names both; a rule without a day part has no days", () => {
    const source = spotsExportOf({
      ...SPOTS_FIXTURE,
      accountcampaign: spotsCsv(
        ["accountid", "campaignid"],
        [
          [4, 1],
          [1, 1],
        ],
      ),
      daypartset: spotsCsv(["ruleid", "dayparttypeid", "daypartid"], [[1, 9, 99]]),
    });
    expect(source.campaigns[0]?.accountIds).toEqual([1, 4]);
    expect(source.campaigns[1]?.accountIds).toEqual([]);
    expect(source.rules[0]?.dayParts).toEqual([]);
  });

  test("a decimal comma and a bit written as True are read", () => {
    const source = spotsExportOf(
      spotsFixtureWith(
        "campaigncommercial",
        spotsCsv(
          ["campaigncommercialid", "ruleid", "commercialid", "percentage", "inactive", "inactivefrom", "replaceid"],
          [
            [1, 1, 1, "33,5", "True", "15/05/2027 0:00:00", ""],
            [2, 1, 3, "66.5", "False", "30/12/1899 0:00:00", "1"],
          ],
        ),
      ),
    );
    expect(source.ruleCommercials).toEqual([
      { id: 1, ruleId: 1, commercialId: 1, percentage: 33.5, inactiveFrom: "2027-05-15", replaces: null },
      { id: 2, ruleId: 1, commercialId: 3, percentage: 66.5, inactiveFrom: null, replaces: 1 },
    ]);
  });

  test("a missing table, a missing column and a wrong value each say where", () => {
    const { rules: _rules, ...withoutRules } = SPOTS_FIXTURE;
    expect(failure(() => spotsExportOf(withoutRules))).toBe("The export has no rules.csv.");
    expect(failure(() => spotsExportOf(spotsFixtureWith("branche", spotsCsv(["brancheid"], [[1]]))))).toBe(
      'branche.csv, line 2: column "branche" is missing or not what it should be.',
    );
    expect(
      failure(() =>
        spotsExportOf(
          spotsFixtureWith(
            "branche",
            spotsCsv(
              ["brancheid", "branche"],
              [
                [1, "Optiek"],
                ["two", "Fietsen"],
              ],
            ),
          ),
        ),
      ),
    ).toBe('branche.csv, line 3: column "brancheid" is missing or not what it should be.');
    expect(failure(() => spotsExportOf(spotsFixtureWith("commercial", '"commercialid"\n"1\n')))).toBe(
      "commercial.csv: A quoted field never ends.",
    );
  });

  test("hours that are not 24 characters of 0, 1 and X stop the import", () => {
    const text = (SPOTS_FIXTURE["daypart"] ?? "").replace(FOUR_HOURS, "XXXXXXX0001001010010XXX");
    expect(failure(() => spotsExportOf(spotsFixtureWith("daypart", text)))).toBe(
      'daypart.csv, line 2: column "mon" is missing or not what it should be.',
    );
  });
});

describe("reading the export from disk", () => {
  let folder: string;

  beforeAll(async () => {
    folder = await mkdtemp(join(tmpdir(), "spots-export-"));
    await mkdir(join(folder, "zip", "tables"), { recursive: true });
    await mkdir(join(folder, "flat"));
    await mkdir(join(folder, "short"));
    for (const [name, text] of Object.entries(SPOTS_FIXTURE)) {
      // oxlint-disable-next-line no-await-in-loop
      await writeFile(join(folder, "zip", "tables", `${name}.csv`), text);
      // oxlint-disable-next-line no-await-in-loop
      await writeFile(join(folder, "flat", `${name}.csv`), text);
      // oxlint-disable-next-line no-await-in-loop
      if (name !== "rules") await writeFile(join(folder, "short", `${name}.csv`), text);
    }
  });

  afterAll(async () => {
    await rm(folder, { recursive: true, force: true });
  });

  test("from the unpacked zip, or from the folder of tables itself", async () => {
    const expected = spotsExportOf(SPOTS_FIXTURE);
    expect(await readSpotsExport(join(folder, "zip"))).toEqual(expected);
    expect(await readSpotsExport(join(folder, "flat"))).toEqual(expected);
  });

  test("a table that is not there is named", async () => {
    let message = "";
    try {
      await readSpotsExport(join(folder, "short"));
    } catch (error) {
      message = error instanceof SpotsExportError ? error.message : "";
    }
    expect(message).toContain("The export has no rules.csv in");
  });
});
