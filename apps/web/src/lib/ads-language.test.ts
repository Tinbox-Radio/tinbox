import { describe, expect, test } from "bun:test";
import { formatWords, nthWords, sourceSaving } from "./ad-source-words.ts";
import { clientShowWords } from "./advertiser-words.ts";
import { positionChoices } from "./break-type-form-words.ts";
import { campaignSaveWords } from "./campaign-form-words.ts";
import { oftenWords, showWords, weekHeading, weekNearWords } from "./campaign-words.ts";
import { airedWords, monthHeading, monthNearWords, usedWords } from "./report-words.ts";
import { ruleFormName, ruleSaveWords, weekDays, weeksChoices } from "./rule-form-words.ts";
import { spotSaveWords } from "./spot-form-words.ts";

/** The Ads pages in Dutch: the same ideas in the glossary's Dutch words, with Belgian dates. */
describe("the Ads pages in Dutch", () => {
  test("a campaign and its airing plans", () => {
    expect(oftenWords([4, 4, 4, 4, 4, 2, 2], "nl")).toBe("4 op weekdagen, 2 in het weekend");
    expect(showWords("ending", "nl")).toBe("Eindigt binnenkort");
    expect(campaignSaveWords(true, false, "nl")).toBe("Campagne boeken");
    expect(ruleSaveWords(true, false, "nl")).toBe("Uitzendplan toevoegen");
    expect(ruleFormName(2, "nl")).toBe("Uitzendplan 2 wijzigen");
    expect(weekDays("nl").map((day) => day.short)).toEqual(["ma", "di", "wo", "do", "vr", "za", "zo"]);
    expect(weeksChoices("nl").map((choice) => choice.label)).toEqual([
      "Elke week",
      "Even weken",
      "Oneven weken",
      "Eén week van een cyclus",
    ]);
  });

  test("advertisers, spots and break types", () => {
    expect(clientShowWords("idle", "nl")).toBe("Niets geboekt");
    expect(spotSaveWords(true, false, "nl")).toBe("Spot toevoegen");
    expect(positionChoices("nl").map((choice) => choice.name)).toEqual(["Eerste", "Tweede", "Laatste"]);
  });

  test("another planner's file", () => {
    expect(formatWords("onair_spots", "nl")).toBe("OnAir Spots: een tekstbestand per dag");
    expect(nthWords(1, "nl")).toBe("het tweede van het uur");
    expect(sourceSaving("nl")).not.toBe(sourceSaving("en"));
  });

  test("the reports, with weeks and months as a Belgian writes them", () => {
    expect(weekHeading("2026-12-21", "2026-12-18", "nl")).toBe("Week van 21 dec");
    expect(weekNearWords("2026-12-21", "2026-12-18", "nl")).toBe("Volgende week");
    expect(monthHeading("2026-12", "nl")).toBe("December 2026");
    expect(monthNearWords("2026-11", "2026-12-18", "nl")).toBe("Vorige maand");
    expect(usedWords({ breaks: 3, used: 2 }, "nl")).toBe("2 bevatten een spot");
    expect(airedWords({ aired: 49, missed: 1 }, "nl")).toBe("98% van wat moest");
  });
});
