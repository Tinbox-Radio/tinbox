import { describe, expect, test } from "bun:test";
import type { AdsBook, Advertiser, Campaign, Spot } from "../api/ads.ts";
import {
  clientShowWords,
  clientLine,
  clientPlays,
  clientRows,
  clientShowAsked,
  clientShowCounts,
  clientSpotRows,
  clientState,
  clientStats,
  clientToLookAt,
  clientsOf,
  contactWords,
  endsSoon,
  leadOf,
  shownClients,
  standingOf,
} from "./advertiser-words.ts";
import { namesOf } from "./campaign-words.ts";

const TODAY = "2026-12-14";

const client = (id: string, name: string, more: Partial<Advertiser> = {}): Advertiser => ({
  id,
  name,
  sectorId: null,
  reference: null,
  contactName: null,
  email: null,
  phone: null,
  address: null,
  vatNumber: null,
  accountManager: null,
  notes: null,
  archived: false,
  ...more,
});

const campaign = (id: string, advertiserId: string, more: Partial<Campaign> = {}): Campaign => ({
  id,
  advertiserId,
  name: `Campaign ${id}`,
  reference: null,
  startsOn: "2026-01-01",
  endsOn: "2026-12-31",
  status: "running",
  cancelledAt: null,
  separation: { advertiser: true, sector: true, voice: false },
  notes: null,
  spots: [{ itemId: `${advertiserId}-spot`, share: 1, startsOn: null, endsOn: null }],
  rules: [
    {
      id: `${id}-rule`,
      stationId: "dune",
      playsPerDay: [2, 2, 2, 2, 2, 2, 2],
      hours: "1".repeat(168),
      breakTypeIds: null,
      position: "any",
      spread: "even",
      weeks: { kind: "all" },
    },
  ],
  ...more,
});

const spot = (itemId: string, advertiserId: string, title: string, more: Partial<Spot> = {}): Spot => ({
  itemId,
  advertiserId,
  voice: null,
  title,
  code: null,
  durationMs: 30_000,
  hasAudio: true,
  archived: false,
  ...more,
});

/**
 * Six clients: a bakery on air to the end of the year, a bike shop on air with more booked
 * after, an optician that starts in January, a café whose summer is over, a florist never
 * booked and a fishmonger that is put away.
 */
const book: AdsBook = {
  advertisers: [
    client("fish", "Harbour Fish", { archived: true }),
    client("flowers", "Petal and Stem", { sectorId: "shops", contactName: "Ada Vos", email: "ada@petal.test" }),
    client("cafe", "Café Luna", { sectorId: "food" }),
    client("lens", "Clearview Opticians", { sectorId: "optics", phone: "059 55 01 01" }),
    client("bikes", "Wheelhouse Cycles", { sectorId: "shops" }),
    client("bakery", "Crumb and Crust", {
      sectorId: "food",
      contactName: "Mila Claes",
      phone: "059 55 01 23",
      email: "mila@crumb.test",
    }),
  ],
  sectors: [
    { id: "food", name: "Food" },
    { id: "optics", name: "Opticians" },
    { id: "shops", name: "Shops" },
  ],
  spots: [
    spot("bakery-spot", "bakery", "Fresh loaf"),
    spot("bakery-old", "bakery", "Autumn loaf", { archived: true }),
    spot("bakery-new", "bakery", "Easter loaf", { hasAudio: false, durationMs: null, voice: "Mila" }),
    spot("bikes-spot", "bikes", "Open day", { code: "CP7" }),
    spot("lens-spot", "lens", "New frames", { hasAudio: false }),
  ],
  campaigns: [
    campaign("loaf", "bakery"),
    campaign("ride", "bikes", { endsOn: "2026-12-20" }),
    campaign("service", "bikes", { status: "planned", startsOn: "2027-01-04", endsOn: "2027-03-31" }),
    campaign("old-ride", "bikes", { status: "finished", startsOn: "2026-03-01", endsOn: "2026-04-30" }),
    campaign("frames", "lens", { status: "planned", startsOn: "2027-01-04", endsOn: "2027-02-28" }),
    campaign("terrace", "cafe", { status: "finished", startsOn: "2026-06-01", endsOn: "2026-08-31" }),
    campaign("brunch", "cafe", { status: "cancelled", startsOn: "2026-12-01", endsOn: "2027-01-31" }),
    campaign("nobody", "gone"),
  ],
};
const names = namesOf(book);
const clients = clientsOf(book, TODAY);
const of = (id: string) => {
  const found = clients.find((one) => one.one.id === id);
  if (found === undefined) throw new Error(`no client ${id}`);
  return found;
};

describe("how a client stands", () => {
  test("its campaigns, sorted by what they say of it today", () => {
    const bikes = of("bikes").standing;
    expect(bikes.live.map((one) => one.id)).toEqual(["ride", "service"]);
    expect(bikes.over.map((one) => one.id)).toEqual(["old-ride"]);
    expect(bikes).toMatchObject({
      running: 1,
      toCome: 1,
      // The last day of anything booked, not of what runs now.
      bookedUntil: "2027-03-31",
      startsOn: null,
      lastRan: "2026-04-30",
    });
    expect(of("lens").standing).toMatchObject({
      running: 0,
      toCome: 1,
      bookedUntil: "2027-02-28",
      startsOn: "2027-01-04",
      lastRan: null,
    });
    // A cancelled campaign never ran to its end: the summer is the last the café was on air.
    expect(of("cafe").standing).toMatchObject({ running: 0, toCome: 0, bookedUntil: null, lastRan: "2026-08-31" });
    expect(of("flowers").standing).toEqual({
      live: [],
      over: [],
      running: 0,
      toCome: 0,
      bookedUntil: null,
      startsOn: null,
      lastRan: null,
    });
    // A campaign of a client that is gone is nobody's.
    expect(clients).toHaveLength(6);
    expect(standingOf([], TODAY).live).toEqual([]);
  });

  test("a booking ends soon when something runs and nothing is booked beyond thirty days", () => {
    expect(endsSoon(of("bakery").standing, TODAY)).toBe(true);
    // Its running campaign ends on Sunday, but the next one is booked.
    expect(endsSoon(of("bikes").standing, TODAY)).toBe(false);
    // Nothing runs yet.
    expect(endsSoon(of("lens").standing, TODAY)).toBe(false);
    expect(endsSoon(of("cafe").standing, TODAY)).toBe(false);
    expect(endsSoon({ running: 1, bookedUntil: "2027-01-13" }, TODAY)).toBe(true);
    expect(endsSoon({ running: 1, bookedUntil: "2027-01-14" }, TODAY)).toBe(false);
  });

  test("the state, in a campaign's words", () => {
    expect(clientState(of("bakery").standing, TODAY, "en")).toEqual({
      word: "Running",
      tone: "ok",
      ends: "Ends in 17 days",
    });
    expect(clientState(of("bikes").standing, TODAY, "en")).toEqual({ word: "Running", tone: "ok", ends: null });
    expect(clientState(of("lens").standing, TODAY, "en")).toEqual({
      word: "Starts 4 Jan 2027",
      tone: "neutral",
      ends: null,
    });
    expect(clientState(of("cafe").standing, TODAY, "en")).toEqual({
      word: "Nothing booked",
      tone: "neutral",
      ends: null,
    });
    expect(clientState(of("flowers").standing, TODAY, "en").word).toBe("Nothing booked");
  });
});

describe("the list", () => {
  test("what the address asks to see", () => {
    expect(clientShowAsked(undefined)).toBe("booked");
    expect(clientShowAsked("idle")).toBe("idle");
    expect(clientShowAsked("everything")).toBe("booked");
    expect(clientShowWords("idle", "en")).toBe("Nothing booked");
  });

  test("each choice with how many it holds, in an order that reads well", () => {
    expect(clientShowCounts(clients, TODAY)).toEqual({ booked: 3, ending: 1, idle: 2, all: 6 });
    const shown = (show: Parameters<typeof shownClients>[1]) =>
      shownClients(clients, show, TODAY).map((one) => one.one.name);
    // On air first, whose booking ends soonest on top; then who is to come.
    expect(shown("booked")).toEqual(["Crumb and Crust", "Wheelhouse Cycles", "Clearview Opticians"]);
    expect(shown("ending")).toEqual(["Crumb and Crust"]);
    // Who was booked before, then who never was; who is put away is not somebody to call.
    expect(shown("idle")).toEqual(["Café Luna", "Petal and Stem"]);
    expect(shown("all")).toEqual([
      "Crumb and Crust",
      "Wheelhouse Cycles",
      "Clearview Opticians",
      "Café Luna",
      "Petal and Stem",
      "Harbour Fish",
    ]);
  });

  test("a client that is put away still shows as booked while something of theirs is", () => {
    const away = clientsOf(
      { advertisers: [client("fish", "Harbour Fish", { archived: true })], campaigns: [campaign("catch", "fish")] },
      TODAY,
    );
    expect(clientShowCounts(away, TODAY)).toEqual({ booked: 1, ending: 1, idle: 0, all: 1 });
  });

  test("who to ask for, and how", () => {
    expect(contactWords(of("bakery").one)).toEqual({ name: "Mila Claes", reach: "059 55 01 23" });
    expect(contactWords(of("flowers").one)).toEqual({ name: "Ada Vos", reach: "ada@petal.test" });
    expect(contactWords(of("lens").one)).toEqual({ name: null, reach: "059 55 01 01" });
    expect(contactWords(of("cafe").one)).toBeNull();
  });

  test("a line of the list", () => {
    const plays = new Map([
      ["loaf", 14],
      ["ride", 6],
      ["old-ride", 1],
      ["nobody", 99],
    ]);
    expect(clientPlays(of("bikes").standing, plays)).toBe(7);
    expect(clientToLookAt(of("lens").standing, names)).toBe(1);
    expect(clientToLookAt(of("bakery").standing, names)).toBe(0);

    const rows = clientRows(clients, "all", { today: TODAY, names, plays }, "en");
    expect(rows.map((row) => [row.name, row.plays, row.until, row.state.word])).toEqual([
      ["Crumb and Crust", 14, "31 Dec", "Running"],
      ["Wheelhouse Cycles", 7, "31 Mar 2027", "Running"],
      // Nothing runs and nothing of theirs stands in the week: a blank, not a nought.
      ["Clearview Opticians", null, "28 Feb 2027", "Starts 4 Jan 2027"],
      // The last day it was on air.
      ["Café Luna", null, "31 Aug", "Nothing booked"],
      ["Petal and Stem", null, null, "Nothing booked"],
      ["Harbour Fish", null, null, "Nothing booked"],
    ]);
    expect(rows[1]).toEqual({
      id: "bikes",
      name: "Wheelhouse Cycles",
      sector: "Shops",
      archived: false,
      contact: null,
      // What runs names the line; what is to come is counted.
      lead: { id: "ride", name: "Campaign ride", over: false },
      more: 1,
      plays: 7,
      until: "31 Mar 2027",
      state: { word: "Running", tone: "ok", ends: null },
      toLookAt: 0,
    });
    expect(rows[2]).toMatchObject({ lead: { id: "frames", over: false }, more: 0, toLookAt: 1 });
    // With nothing booked, the last campaign that ran names the line, before one that was cancelled.
    expect(rows[3]).toMatchObject({ lead: { id: "terrace", name: "Campaign terrace", over: true }, more: 0 });
    expect(leadOf({ live: [], over: [campaign("brunch", "cafe", { status: "cancelled" })] })?.id).toBe("brunch");
    expect(leadOf({ live: [], over: [] })).toBeUndefined();
    expect(rows[4]).toMatchObject({ lead: null, sector: "Shops", contact: { name: "Ada Vos" } });
    expect(rows[5]).toMatchObject({ archived: true, sector: null });
    // It runs, and has no play at this station this week: that is a nought.
    expect(clientRows(clients, "ending", { today: TODAY, names, plays: new Map() }, "en")[0]?.plays).toBe(0);
  });

  test("the figures above it", () => {
    expect(clientStats(clients, TODAY)).toEqual({
      clients: 5,
      sectors: 3,
      booked: 3,
      onAir: 2,
      endingSoon: 1,
      firstEnds: "2026-12-31",
      idle: 2,
      neverBooked: 1,
      putAway: 1,
    });
    expect(clientStats([], TODAY)).toMatchObject({ clients: 0, sectors: 0, firstEnds: null });
  });
});

describe("one client", () => {
  test("the line under its name", () => {
    expect(clientLine("Shops", of("bikes").standing, 1, "en")).toBe("Shops · 1 running · 1 to come · 1 over · 1 spot");
    expect(clientLine(null, of("flowers").standing, 0, "en")).toBe("No campaign yet · 0 spots");
    expect(clientLine("Food", of("cafe").standing, 2, "en")).toBe("Food · 2 over · 2 spots");
  });

  test("its spots: what a campaign plays first, what is put away last", () => {
    const rows = clientSpotRows("bakery", book, of("bakery").standing, "en");
    expect(rows.map((row) => [row.title, row.used, row.problem])).toEqual([
      ["Fresh loaf", "In 1 campaign", null],
      ["Easter loaf", "In no campaign", "No audio"],
      ["Autumn loaf", "In no campaign", "Archived"],
    ]);
    expect(rows[1]).toMatchObject({ voice: "Mila", lengthMs: null, inUse: false });
    // A campaign that is over does not count as playing a spot.
    expect(clientSpotRows("cafe", book, of("cafe").standing, "en")).toEqual([]);
    expect(clientSpotRows("bikes", book, of("bikes").standing, "en")[0]).toMatchObject({
      code: "CP7",
      used: "In 2 campaigns",
      inUse: true,
    });
  });
});
