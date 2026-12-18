import { describe, expect, test } from "bun:test";
import type { Fill, FillCounts, Proof, ProofCounts } from "../api/ad-reports.ts";
import {
  airedShare,
  airedWords,
  fillDayRows,
  fillHours,
  fillTotals,
  fillTypeRows,
  filledShare,
  isFull,
  logWords,
  monthAsked,
  monthDays,
  monthFrom,
  monthHeading,
  monthInAddress,
  monthNearWords,
  monthOf,
  nothingWords,
  percentWords,
  proofRows,
  usedWords,
} from "./report-words.ts";

const SECOND = 1000;
const MINUTE = 60 * SECOND;

/** A group of breaks: what it holds and what is free in it. */
const held = (
  breaks: number,
  used: number,
  spots: number,
  freeSpots: number | null,
  spotMs = spots * 20 * SECOND,
  freeMs: number | null = freeSpots === null ? null : freeSpots * 30 * SECOND,
): FillCounts => ({ breaks, used, spots, spotMs, freeSpots, freeMs });

const fill = (over: Partial<Fill> = {}): Fill => ({
  from: "2026-12-14",
  days: 7,
  totals: held(0, 0, 0, 0),
  breakTypes: [],
  hours: [],
  byDay: [],
  ...over,
});

describe("how full the breaks are", () => {
  test("the share is the spots against the places, and against the time where the places have no limit", () => {
    // Nine spots where twelve fit.
    expect(filledShare(held(4, 4, 9, 3))).toBe(0.75);
    // No limit to the places, but one to the time: a minute of spots where four fit.
    expect(filledShare(held(4, 2, 3, null, MINUTE, 3 * MINUTE))).toBe(0.25);
    // Neither is limited: nobody can say how much is free.
    expect(filledShare(held(4, 2, 3, null, MINUTE, null))).toBeNull();
    // Breaks that may hold nothing are not full or empty.
    expect(filledShare(held(2, 0, 0, 0))).toBeNull();
    expect(filledShare(held(2, 0, 0, 6))).toBe(0);
    expect(percentWords(0.754)).toBe("75%");
    expect(percentWords(1)).toBe("100%");
  });

  test("a group is full once every break of it has its places or its time taken", () => {
    expect(isFull(held(3, 3, 9, 0))).toBe(true);
    // Places left, but no second of time.
    expect(isFull(held(3, 3, 6, 3, 4 * MINUTE, 0))).toBe(true);
    expect(isFull(held(3, 3, 8, 1))).toBe(false);
    expect(isFull(held(3, 1, 4, null, MINUTE, null))).toBe(false);
    // Nothing is full where there is no break.
    expect(isFull(held(0, 0, 0, 0))).toBe(false);
  });

  test("the week in one row, and a row per break type as the API lists them", () => {
    const report = fill({
      totals: held(225, 117, 159, 597, 3_685_000, 18_995_000),
      breakTypes: [
        { breakTypeId: "ident", name: "After the ident", maxSpots: 4, maxMs: 2 * MINUTE, ...held(81, 36, 51, 273) },
        { breakTypeId: "news", name: "After the news", maxSpots: 3, maxMs: null, ...held(144, 144, 432, 0) },
        { breakTypeId: "night", name: "Night", maxSpots: null, maxMs: null, ...held(7, 1, 2, null) },
      ],
    });
    expect(fillTotals(report, "en")).toEqual({
      key: "all",
      name: "All ad breaks",
      breaks: 225,
      used: 117,
      spots: 159,
      spotTime: "1:01:25",
      free: 597,
      freeTime: "5:16:35",
      share: 159 / 756,
      filled: "21%",
      full: false,
    });
    expect(
      fillTypeRows(report).map((row) => [row.key, row.name, row.free, row.freeTime, row.filled, row.full]),
    ).toEqual([
      ["ident", "After the ident", 273, "2:16:30", "16%", false],
      ["news", "After the news", 0, "0:00", "100%", true],
      ["night", "Night", null, null, null, false],
    ]);
  });

  test("a row per day the week has a break on, and which of them is today", () => {
    const report = fill({
      byDay: [
        { day: "2026-12-14", ...held(33, 9, 12, 96) },
        { day: "2026-12-15", ...held(24, 12, 16, 56) },
        { day: "2026-12-20", ...held(24, 21, 30, 54) },
      ],
    });
    expect(
      fillDayRows(report, "2026-12-15", "en").map((row) => [row.day, row.name, row.today, row.spots, row.filled]),
    ).toEqual([
      ["2026-12-14", "Mon 14 Dec", false, 12, "11%"],
      ["2026-12-15", "Tue 15 Dec", true, 16, "22%"],
      ["2026-12-20", "Sun 20 Dec", false, 30, "36%"],
    ]);
  });

  test("the hours of the day against the break types: a cell where the hour has a break of the type", () => {
    const report = fill({
      breakTypes: [
        { breakTypeId: "ident", name: "After the ident", maxSpots: 4, maxMs: null, ...held(10, 5, 9, 31) },
        { breakTypeId: "news", name: "After the news", maxSpots: 3, maxMs: null, ...held(14, 14, 33, 9) },
        { breakTypeId: "night", name: "Night", maxSpots: null, maxMs: null, ...held(7, 1, 2, null, MINUTE, null) },
      ],
      // Not in the order of the day, as nothing says the API keeps it.
      hours: [
        { hour: 17, breakTypeId: "news", ...held(7, 7, 21, 0) },
        { hour: 7, breakTypeId: "news", ...held(7, 7, 12, 9) },
        { hour: 7, breakTypeId: "ident", ...held(5, 5, 9, 11) },
        { hour: 2, breakTypeId: "night", ...held(7, 1, 2, null, MINUTE, null) },
      ],
    });
    const hours = fillHours(report);
    expect(hours.types).toEqual([
      { id: "ident", name: "After the ident" },
      { id: "news", name: "After the news" },
      { id: "night", name: "Night" },
    ]);
    expect(hours.rows).toEqual([
      { hour: 2, label: "02:00", cells: [null, null, { spots: 2, room: null, share: null, full: false }] },
      {
        hour: 7,
        label: "07:00",
        cells: [
          { spots: 9, room: 20, share: 0.45, full: false },
          { spots: 12, room: 21, share: 12 / 21, full: false },
          null,
        ],
      },
      { hour: 17, label: "17:00", cells: [null, { spots: 21, room: 21, share: 1, full: true }, null] },
    ]);
  });

  test("how many of the breaks hold a spot", () => {
    expect(usedWords({ breaks: 225, used: 117 }, "en")).toBe("117 hold a spot");
    expect(usedWords({ breaks: 225, used: 1 }, "en")).toBe("1 holds a spot");
    expect(usedWords({ breaks: 225, used: 0 }, "en")).toBe("none holds a spot");
    expect(usedWords({ breaks: 225, used: 225 }, "en")).toBe("all hold a spot");
    expect(usedWords({ breaks: 1, used: 1 }, "en")).toBe("it holds a spot");
  });
});

describe("a month in the address", () => {
  const today = "2026-12-14";

  test("the address names a month, and anything else is this month", () => {
    expect(monthOf(today)).toBe("2026-12");
    expect(monthAsked("2026-11", today)).toBe("2026-11");
    expect(monthAsked("2027-02", today)).toBe("2027-02");
    expect(monthAsked(undefined, today)).toBe("2026-12");
    for (const junk of ["2026-13", "2026-00", "2026-1", "2026-11-05", "next", ""]) {
      expect(monthAsked(junk, today)).toBe("2026-12");
    }
    // This month is not written, so the plain address always opens it.
    expect(monthInAddress("2026-12", today)).toBeUndefined();
    expect(monthInAddress("2026-11", today)).toBe("2026-11");
  });

  test("the months around a month, over the turn of a year", () => {
    expect(monthFrom("2026-12", 1)).toBe("2027-01");
    expect(monthFrom("2027-01", -1)).toBe("2026-12");
    expect(monthFrom("2026-06", -6)).toBe("2025-12");
    expect(monthFrom("2026-06", 0)).toBe("2026-06");
    expect(monthFrom("2026-01", 25)).toBe("2028-02");
  });

  test("a month's first and last day, in a leap year too", () => {
    expect(monthDays("2026-12")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(monthDays("2026-11")).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    expect(monthDays("2027-02")).toEqual({ from: "2027-02-01", to: "2027-02-28" });
    expect(monthDays("2028-02")).toEqual({ from: "2028-02-01", to: "2028-02-29" });
  });

  test("a month as a heading, and how it stands to this one", () => {
    expect(monthHeading("2026-12")).toBe("December 2026");
    expect(monthHeading("2027-01")).toBe("January 2027");
    expect(monthNearWords("2026-12", today, "en")).toBe("This month");
    expect(monthNearWords("2026-11", today, "en")).toBe("Last month");
    expect(monthNearWords("2027-01", today, "en")).toBe("Next month");
    expect(monthNearWords("2026-10", today, "en")).toBeNull();
    expect(monthNearWords("2025-12", today, "en")).toBeNull();
  });
});

const counts = (planned: number, aired: number, missed: number, unplanned = 0): ProofCounts => ({
  planned,
  aired,
  missed,
  unplanned,
  pending: planned - aired - missed,
  plays: aired + unplanned,
});

describe("proof of play", () => {
  test("how much of what was due went on air: what is still to come and what nobody planned is left out", () => {
    expect(airedShare(counts(500, 98, 2))).toBe(0.98);
    expect(airedWords(counts(500, 98, 2), "en")).toBe("98% of what was due");
    // Forty plays nobody planned change nothing.
    expect(airedWords(counts(500, 98, 2, 40), "en")).toBe("98% of what was due");
    expect(airedWords(counts(120, 120, 0), "en")).toBe("100% of what was due");
    expect(airedWords(counts(120, 0, 3), "en")).toBe("0% of what was due");
    expect(airedShare(counts(454, 0, 0))).toBeNull();
    expect(airedWords(counts(454, 0, 0), "en")).toBe("nothing was due yet");
  });

  test("it is never everything while a spot was missed, and never nothing while one aired", () => {
    expect(airedWords(counts(2000, 1999, 1), "en")).toBe("99% of what was due");
    expect(airedWords(counts(2000, 1, 1999), "en")).toBe("1% of what was due");
  });

  const report: Pick<Proof, "advertisers"> = {
    advertisers: [
      {
        advertiserId: "crumb",
        name: "Crumb and Crust",
        ...counts(52, 1, 3),
        campaigns: [
          {
            campaignId: "morning",
            name: "Fresh every morning",
            ...counts(51, 0, 3),
            spots: [
              { itemId: "spring", title: "Bakery spring", code: "CP1", ...counts(40, 0, 3) },
              { itemId: "winter", title: "Bakery winter", code: null, ...counts(11, 0, 0) },
            ],
          },
          {
            campaignId: null,
            name: null,
            ...counts(1, 1, 0),
            spots: [{ itemId: "spring", title: "Bakery spring", code: "CP1", ...counts(1, 1, 0) }],
          },
        ],
      },
      {
        advertiserId: null,
        name: null,
        ...counts(1, 0, 0, 2),
        campaigns: [
          {
            campaignId: null,
            name: null,
            ...counts(1, 0, 0, 2),
            spots: [{ itemId: "promo", title: "Radio Dune in your pocket", code: null, ...counts(1, 0, 0, 2) }],
          },
        ],
      },
    ],
  };

  test("the table's rows: a client, under it its campaigns, under each its spots", () => {
    const rows = proofRows(report, "en");
    expect(rows.map((row) => [row.level, row.name, row.code, row.advertiserId, row.campaignId])).toEqual([
      ["advertiser", "Crumb and Crust", null, "crumb", null],
      ["campaign", "Fresh every morning", null, "crumb", "morning"],
      ["spot", "Bakery spring", "CP1", "crumb", "morning"],
      ["spot", "Bakery winter", null, "crumb", "morning"],
      // Placed by hand, outside any campaign.
      ["campaign", "Outside a campaign", null, "crumb", null],
      ["spot", "Bakery spring", "CP1", "crumb", null],
      // The station's own spots are nobody's.
      ["advertiser", "Spots of no advertiser", null, null, null],
      ["campaign", "Outside a campaign", null, null, null],
      ["spot", "Radio Dune in your pocket", null, null, null],
    ]);
    // The same spot stands under two campaigns, and each row is still its own.
    expect(new Set(rows.map((row) => row.key)).size).toBe(rows.length);
    // A row's counts are the API's, and nothing else of the row comes with them.
    expect(rows[0]?.counts).toEqual(counts(52, 1, 3));
    expect(rows[2]?.counts).toEqual(counts(40, 0, 3));
    expect(rows[8]?.counts).toEqual(counts(1, 0, 0, 2));
    expect(proofRows({ advertisers: [] }, "en")).toEqual([]);
  });

  test("how far the play log reaches, on the station's clock", () => {
    const now = new Date("2026-12-14T11:11:00Z");
    expect(logWords({ logUntil: "2026-12-14T11:10:30Z" }, "Europe/Brussels", now, "en")).toBe(
      "What went on air is known up to 12:10. A spot planned after that is still to come.",
    );
    expect(logWords({ logUntil: "2026-12-11T22:58:10Z" }, "Europe/Brussels", now, "en")).toBe(
      "What went on air is known up to 11 Dec 23:58. A spot planned after that is still to come.",
    );
    expect(logWords({ logUntil: null }, "Europe/Brussels", now, "en")).toBe(
      "The station's box has not said what it played yet, so nothing counts as aired or missed.",
    );
  });

  test("a month without a planned spot and without a play", () => {
    expect(nothingWords("November 2026", false, "en")).toBe("No spot was planned or on air in November 2026");
    expect(nothingWords("November 2026", true, "en")).toBe(
      "Nothing of this advertiser was planned or on air in November 2026",
    );
  });
});
