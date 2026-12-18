import { describe, expect, test } from "bun:test";
import type { Advertiser, Campaign, Spot } from "../api/ads.ts";
import {
  MOST_VOICE,
  blankSpot,
  campaignsWith,
  canTakeAway,
  spotItemOf,
  hasSpotProblems,
  isVoiceChanged,
  movesFromWords,
  spotProblems,
  spotSaveWords,
  takeAwayWords,
  voiceHint,
  voiceOf,
  voiceProblem,
  type ChosenItem,
} from "./spot-form-words.ts";

const client = (id: string, name: string): Advertiser => ({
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
});
const CRUMB = client("adv_crumb", "Crumb and Crust");
const LUNA = client("adv_luna", "Café Luna");

const spot = (itemId: string, advertiserId: string, voice: string | null = null): Spot => ({
  itemId,
  advertiserId,
  voice,
  title: itemId,
  code: null,
  durationMs: 20_000,
  hasAudio: true,
  archived: false,
});

const campaign = (
  id: string,
  advertiserId: string,
  itemIds: readonly string[],
  status: Campaign["status"],
): Campaign => ({
  id,
  advertiserId,
  name: id,
  reference: null,
  startsOn: "2026-12-01",
  endsOn: "2026-12-31",
  status,
  cancelledAt: null,
  separation: { advertiser: true, sector: true, voice: false },
  notes: null,
  spots: itemIds.map((itemId) => ({ itemId, share: 1, startsOn: null, endsOn: null })),
  rules: [],
});

const BOOK = {
  advertisers: [CRUMB, LUNA],
  spots: [spot("itm_loaf", CRUMB.id, "Mila"), spot("itm_brunch", LUNA.id, "Jonas"), spot("itm_terrace", LUNA.id)],
  campaigns: [
    campaign("cmp_morning", CRUMB.id, ["itm_loaf"], "running"),
    // Over long ago: it still names its spot.
    campaign("cmp_summer", LUNA.id, ["itm_terrace"], "finished"),
  ],
};

const item = (id: string, kind: ChosenItem["kind"] = "spot"): ChosenItem => ({
  id,
  title: id,
  kind,
  code: null,
  lengthMs: 20_000,
});

describe("a spot added to a client", () => {
  test("an item has to be chosen, and only a spot or a promo can be sold", () => {
    expect(spotProblems(blankSpot(), CRUMB.id, BOOK, "en")).toEqual({
      item: "Choose the item of the library that is their spot.",
    });
    expect(spotProblems({ item: item("itm_song", "song"), voice: "" }, CRUMB.id, BOOK, "en").item).toBe(
      "Only a spot or a promo of the library can be an advertiser's spot. This is a song.",
    );
    expect(spotProblems({ item: item("itm_bed", "other"), voice: "" }, CRUMB.id, BOOK, "en").item).toBe(
      "Only a spot or a promo of the library can be an advertiser's spot. This is neither.",
    );
    expect(spotProblems({ item: item("itm_new"), voice: "" }, CRUMB.id, BOOK, "en")).toEqual({});
    expect(spotProblems({ item: item("itm_house", "promo"), voice: "Mila" }, CRUMB.id, BOOK, "en")).toEqual({});
    expect(hasSpotProblems({})).toBe(false);
    expect(hasSpotProblems({ item: "No." })).toBe(true);
  });

  test("what is theirs already is not added twice", () => {
    expect(spotProblems({ item: item("itm_loaf"), voice: "" }, CRUMB.id, BOOK, "en").item).toBe(
      "This is a spot of theirs already.",
    );
  });

  test("another client's spot stays theirs while a campaign names it, also one that is over", () => {
    expect(spotProblems({ item: item("itm_loaf"), voice: "" }, LUNA.id, BOOK, "en").item).toBe(
      "This is a spot of Crumb and Crust, and a campaign of theirs names it: it stays theirs.",
    );
    expect(spotProblems({ item: item("itm_terrace"), voice: "" }, CRUMB.id, BOOK, "en").item).toBe(
      "This is a spot of Café Luna, and a campaign of theirs names it: it stays theirs.",
    );
    expect(movesFromWords({ item: item("itm_loaf"), voice: "" }, LUNA.id, BOOK, "en")).toBeNull();
  });

  test("another client's spot that no campaign names goes over, and the form says so", () => {
    const typed = { item: item("itm_brunch"), voice: "" };
    expect(spotProblems(typed, CRUMB.id, BOOK, "en")).toEqual({});
    expect(movesFromWords(typed, CRUMB.id, BOOK, "en")).toBe(
      "This is a spot of Café Luna now, in no campaign. Adding it here takes it away from them.",
    );
    // Nothing is said of an item that is nobody's, of their own, or while nothing is chosen.
    expect(movesFromWords({ item: item("itm_new"), voice: "" }, CRUMB.id, BOOK, "en")).toBeNull();
    expect(movesFromWords({ item: item("itm_brunch"), voice: "" }, LUNA.id, BOOK, "en")).toBeNull();
    expect(movesFromWords(blankSpot(), CRUMB.id, BOOK, "en")).toBeNull();
    // A client the book does not know is still somebody.
    const stray = { ...BOOK, spots: [spot("itm_stray", "adv_gone")] };
    expect(movesFromWords({ item: item("itm_stray"), voice: "" }, CRUMB.id, stray, "en")).toBe(
      "This is a spot of another advertiser now, in no campaign. Adding it here takes it away from them.",
    );
  });

  test("the item is what the library found", () => {
    expect(spotItemOf({ id: "itm_new", title: "Opening night", kind: "spot", code: "CP7", lengthMs: 20_000 })).toEqual({
      id: "itm_new",
      title: "Opening night",
      kind: "spot",
      code: "CP7",
      lengthMs: 20_000,
    });
  });
});

describe("who speaks a spot", () => {
  test("nobody named is nothing, and spaces around a name do not count", () => {
    expect(voiceOf("")).toBeNull();
    expect(voiceOf("   ")).toBeNull();
    expect(voiceOf("  Mila ")).toBe("Mila");
    expect(isVoiceChanged({ voice: "Mila" }, " Mila ")).toBe(false);
    expect(isVoiceChanged({ voice: "Mila" }, "Jonas")).toBe(true);
    expect(isVoiceChanged({ voice: "Mila" }, "")).toBe(true);
    expect(isVoiceChanged({ voice: null }, " ")).toBe(false);
  });

  test("a name keeps to what the API takes", () => {
    expect(voiceProblem("x".repeat(MOST_VOICE), "en")).toBeNull();
    expect(voiceProblem("x".repeat(MOST_VOICE + 1), "en")).toBe("This takes 120 characters at most.");
    expect(spotProblems({ item: item("itm_new"), voice: "x".repeat(MOST_VOICE + 1) }, CRUMB.id, BOOK, "en")).toEqual({
      voice: "This takes 120 characters at most.",
    });
  });

  test("the field names the voices the other spots have, each once", () => {
    expect(voiceHint({ spots: [] }, "en")).toBe(
      "Who speaks it. A campaign can keep spots with one voice out of the same ad break.",
    );
    expect(voiceHint(BOOK, "en")).toBe(
      "Who speaks it, spelled as on the other spots (Jonas, Mila). A campaign can keep spots with one voice out of the same ad break.",
    );
    const many = {
      spots: ["F", "B", "A", "E", "C", "D", "A", "G"].map((voice, index) => spot(`itm_${index}`, CRUMB.id, voice)),
    };
    expect(voiceHint(many, "en")).toStartWith(
      "Who speaks it, spelled as on the other spots (A, B, C, D, E and 2 more).",
    );
  });

  test("the button says what it does", () => {
    expect(spotSaveWords(true, false, "en")).toBe("Add the spot");
    expect(spotSaveWords(true, true, "en")).toBe("Adding the spot…");
    expect(spotSaveWords(false, false, "en")).toBe("Save");
    expect(spotSaveWords(false, true, "en")).toBe("Saving…");
  });
});

describe("a spot taken away", () => {
  test("only a spot that no campaign names, whatever the campaign's standing", () => {
    expect(campaignsWith("itm_loaf", BOOK)).toBe(1);
    expect(canTakeAway("itm_loaf", BOOK)).toBe(false);
    expect(canTakeAway("itm_terrace", BOOK)).toBe(false);
    expect(canTakeAway("itm_brunch", BOOK)).toBe(true);
  });

  test("the question says what becomes of it", () => {
    expect(takeAwayWords({ title: "Brunch at Luna" }, LUNA, "en")).toEqual({
      question: 'Take "Brunch at Luna" away from Café Luna?',
      said: "It stays in the library and is nobody's spot until it is added to an advertiser again. No campaign names it.",
      yes: "Take it away",
      doing: "Taking it away…",
    });
  });
});
