import { describe, expect, test } from "bun:test";
import type { Advertiser, Campaign, Sector } from "../api/ads.ts";
import {
  MOST,
  NEW_SECTOR,
  advertiserBodyOf,
  advertiserChange,
  advertiserProblems,
  advertiserSaveWords,
  advertiserSavingWords,
  awayAdvertiserWords,
  blankAdvertiser,
  hasAdvertiserProblems,
  isAdvertiserChanged,
  newSectorHint,
  sectorAsked,
  sectorChoices,
  typedAdvertiserOf,
} from "./advertiser-form-words.ts";

const BAKERIES: Sector = { id: "sec_bakeries", name: "Bakeries" };
const CAFES: Sector = { id: "sec_cafes", name: "Cafés" };
const SECTORS = [BAKERIES, CAFES];

const CRUMB: Advertiser = {
  id: "adv_crumb",
  name: "Crumb and Crust",
  sectorId: BAKERIES.id,
  reference: "C-1001",
  contactName: "Mila Claes",
  email: "mila@crumbandcrust.test",
  phone: "059 55 01 01",
  address: "Quay 12\n8400 Seaside",
  vatNumber: "BE 0123.456.789",
  accountManager: "Jonas",
  notes: null,
  archived: false,
};

const BARE: Advertiser = {
  id: "adv_bare",
  name: "Petal and Stem",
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
};

const campaign = (id: string): Campaign => ({
  id,
  advertiserId: CRUMB.id,
  name: id,
  reference: null,
  startsOn: "2026-12-01",
  endsOn: "2026-12-31",
  status: "running",
  cancelledAt: null,
  separation: { advertiser: true, sector: true, voice: false },
  notes: null,
  spots: [],
  rules: [],
});

describe("the form of a client", () => {
  test("a new client starts empty, a client that exists with what is known of them", () => {
    expect(blankAdvertiser()).toEqual({
      name: "",
      sector: "",
      newSector: "",
      contact: "",
      phone: "",
      email: "",
      address: "",
      vat: "",
      reference: "",
      manager: "",
      notes: "",
    });
    expect(typedAdvertiserOf(CRUMB)).toEqual({
      name: "Crumb and Crust",
      sector: BAKERIES.id,
      newSector: "",
      contact: "Mila Claes",
      phone: "059 55 01 01",
      email: "mila@crumbandcrust.test",
      address: "Quay 12\n8400 Seaside",
      vat: "BE 0123.456.789",
      reference: "C-1001",
      manager: "Jonas",
      notes: "",
    });
    expect(typedAdvertiserOf(BARE)).toEqual({ ...blankAdvertiser(), name: "Petal and Stem" });
  });
});

describe("the sector the form asks for", () => {
  test("none, one the organisation has, or a new one by its name", () => {
    expect(sectorAsked({ sector: "", newSector: "Florists" }, SECTORS)).toEqual({ kind: "none" });
    expect(sectorAsked({ sector: CAFES.id, newSector: "" }, SECTORS)).toEqual({ kind: "known", id: CAFES.id });
    expect(sectorAsked({ sector: NEW_SECTOR, newSector: "  Florists " }, SECTORS)).toEqual({
      kind: "new",
      name: "Florists",
    });
  });

  test("a new sector by the name of one that exists, in any spelling, is that one", () => {
    expect(sectorAsked({ sector: NEW_SECTOR, newSector: " cafes" }, SECTORS)).toEqual({ kind: "known", id: CAFES.id });
    expect(newSectorHint({ sector: NEW_SECTOR, newSector: "BAKERIES" }, SECTORS)).toBe(
      '"Bakeries" is a sector already: the advertiser joins it.',
    );
    expect(newSectorHint({ sector: NEW_SECTOR, newSector: "Florists" }, SECTORS)).toBe(
      "It is made with the advertiser, for others to join.",
    );
  });

  test("the sectors on offer are the organisation's, and the client's own when it is gone from them", () => {
    expect(sectorChoices(SECTORS, { sector: "" })).toEqual(SECTORS);
    expect(sectorChoices(SECTORS, { sector: NEW_SECTOR })).toEqual(SECTORS);
    expect(sectorChoices(SECTORS, { sector: CAFES.id })).toEqual(SECTORS);
    expect(sectorChoices(SECTORS, { sector: "sec_gone" })).toEqual([
      ...SECTORS,
      { id: "sec_gone", name: "A sector that is gone" },
    ]);
  });
});

describe("what shows to be wrong", () => {
  test("a client needs a name with a letter or a digit in it", () => {
    expect(advertiserProblems(blankAdvertiser())).toEqual({ name: "Give the advertiser a name." });
    expect(advertiserProblems({ ...blankAdvertiser(), name: " ´ " })).toEqual({ name: "Give the advertiser a name." });
    expect(hasAdvertiserProblems(advertiserProblems({ ...blankAdvertiser(), name: "Café Luna" }))).toBe(false);
    expect(hasAdvertiserProblems(advertiserProblems(typedAdvertiserOf(CRUMB)))).toBe(false);
  });

  test("a new sector needs a name, and only when a new sector is asked for", () => {
    const typed = { ...blankAdvertiser(), name: "Petal and Stem" };
    expect(advertiserProblems({ ...typed, sector: NEW_SECTOR })).toEqual({
      newSector: "Give the sector a name, or choose another.",
    });
    expect(advertiserProblems({ ...typed, sector: NEW_SECTOR, newSector: "Florists" })).toEqual({});
    // What was typed as a new sector does not count once another choice is made.
    expect(advertiserProblems({ ...typed, sector: CAFES.id, newSector: "x".repeat(300) })).toEqual({});
  });

  test("a mail address looks like one, or is left out", () => {
    const typed = { ...blankAdvertiser(), name: "Petal and Stem" };
    for (const email of ["ada", "ada@", "@petal.test", "ada@petal", "ada vos@petal.test", "ada@petal..test"]) {
      expect(advertiserProblems({ ...typed, email })).toEqual({ email: "This does not look like a mail address." });
    }
    for (const email of ["", "  ", "ada@petal.test", " ada.vos@mail.petal.test "]) {
      expect(advertiserProblems({ ...typed, email })).toEqual({});
    }
  });

  test("no text is longer than the API takes, counted without the white space around it", () => {
    const typed = { ...blankAdvertiser(), name: "Petal and Stem" };
    expect(advertiserProblems({ ...typed, phone: `  ${"1".repeat(MOST.phone)}  ` })).toEqual({});
    expect(advertiserProblems({ ...typed, phone: "1".repeat(MOST.phone + 1) })).toEqual({
      phone: "This takes 60 characters at most.",
    });
    expect(advertiserProblems({ ...typed, name: "n".repeat(201), notes: "n".repeat(4001) })).toEqual({
      name: "This takes 200 characters at most.",
      notes: "This takes 4000 characters at most.",
    });
    // A mail address that is too long says that, not that it does not look like one.
    expect(advertiserProblems({ ...typed, email: "a".repeat(255) })).toEqual({
      email: "This takes 254 characters at most.",
    });
  });
});

describe("what is sent", () => {
  test("a new client goes whole, with nothing where nothing was typed", () => {
    expect(
      advertiserBodyOf({ ...blankAdvertiser(), name: "  Petal and Stem ", email: " ada@petal.test " }, null),
    ).toEqual({
      name: "Petal and Stem",
      sectorId: null,
      reference: null,
      contactName: null,
      email: "ada@petal.test",
      phone: null,
      address: null,
      vatNumber: null,
      accountManager: null,
      notes: null,
    });
    expect(advertiserBodyOf(typedAdvertiserOf(CRUMB), BAKERIES.id)).toEqual({
      name: "Crumb and Crust",
      sectorId: BAKERIES.id,
      reference: "C-1001",
      contactName: "Mila Claes",
      email: "mila@crumbandcrust.test",
      phone: "059 55 01 01",
      address: "Quay 12\n8400 Seaside",
      vatNumber: "BE 0123.456.789",
      accountManager: "Jonas",
      notes: null,
    });
  });

  test("a change is only what differs, and nothing when nothing does", () => {
    const typed = typedAdvertiserOf(CRUMB);
    expect(advertiserChange(CRUMB, typed, BAKERIES.id)).toBeNull();
    // White space around a text is not a change.
    expect(advertiserChange(CRUMB, { ...typed, name: " Crumb and Crust ", notes: "  " }, BAKERIES.id)).toBeNull();
    expect(advertiserChange(CRUMB, { ...typed, name: "Crumb & Crust", phone: "" }, BAKERIES.id)).toEqual({
      name: "Crumb & Crust",
      phone: null,
    });
    expect(advertiserChange(CRUMB, typed, null)).toEqual({ sectorId: null });
    expect(advertiserChange(CRUMB, { ...typed, notes: "Pays late." }, CAFES.id)).toEqual({
      sectorId: CAFES.id,
      notes: "Pays late.",
    });
    expect(advertiserChange(BARE, { ...typedAdvertiserOf(BARE), contact: "Ada Vos" }, null)).toEqual({
      contactName: "Ada Vos",
    });
  });

  test("a sector that has to be made is a change too", () => {
    const typed = typedAdvertiserOf(CRUMB);
    expect(isAdvertiserChanged(CRUMB, typed, SECTORS)).toBe(false);
    expect(isAdvertiserChanged(CRUMB, { ...typed, sector: NEW_SECTOR, newSector: "Patisseries" }, SECTORS)).toBe(true);
    // A new sector by the name of the client's own is no change.
    expect(isAdvertiserChanged(CRUMB, { ...typed, sector: NEW_SECTOR, newSector: "bakeries" }, SECTORS)).toBe(false);
    expect(isAdvertiserChanged(CRUMB, { ...typed, sector: "" }, SECTORS)).toBe(true);
    expect(isAdvertiserChanged(CRUMB, { ...typed, vat: "" }, SECTORS)).toBe(true);
  });
});

describe("what is said around the form", () => {
  test("another sector for a client with something booked says that their campaigns are planned again", () => {
    const typed = typedAdvertiserOf(CRUMB);
    const one = { live: [campaign("cmp_1")] };
    const two = { live: [campaign("cmp_1"), campaign("cmp_2")] };
    expect(advertiserSavingWords(CRUMB, typed, SECTORS, one)).toBeNull();
    expect(advertiserSavingWords(CRUMB, { ...typed, sector: CAFES.id }, SECTORS, one)).toBe(
      "Another sector plans their campaign again at every station: which spots share a break with theirs follows the sector.",
    );
    expect(advertiserSavingWords(CRUMB, { ...typed, sector: "" }, SECTORS, two)).toBe(
      "Another sector plans their 2 campaigns again at every station: which spots share a break with theirs follows the sector.",
    );
    expect(
      advertiserSavingWords(CRUMB, { ...typed, sector: NEW_SECTOR, newSector: "Patisseries" }, SECTORS, one),
    ).not.toBeNull();
    // Their own sector typed anew is no other sector; nothing booked moves nothing; a new client has nothing.
    expect(
      advertiserSavingWords(CRUMB, { ...typed, sector: NEW_SECTOR, newSector: "Bakeries" }, SECTORS, one),
    ).toBeNull();
    expect(advertiserSavingWords(CRUMB, { ...typed, sector: CAFES.id }, SECTORS, { live: [] })).toBeNull();
    expect(advertiserSavingWords(undefined, { sector: CAFES.id, newSector: "" }, SECTORS, undefined)).toBeNull();
  });

  test("the button says what it does", () => {
    expect(advertiserSaveWords(true, false)).toBe("Add the advertiser");
    expect(advertiserSaveWords(true, true)).toBe("Adding the advertiser…");
    expect(advertiserSaveWords(false, false)).toBe("Save");
    expect(advertiserSaveWords(false, true)).toBe("Saving…");
  });

  test("putting a client away says what becomes of what is booked for them", () => {
    expect(awayAdvertiserWords(CRUMB, { live: [] })).toEqual({
      question: 'Put "Crumb and Crust" away?',
      said: "They leave the advertisers with nothing booked and show only under All. What aired for them stays in the reports.",
      yes: "Put them away",
      doing: "Putting them away…",
    });
    expect(awayAdvertiserWords(CRUMB, { live: [campaign("cmp_1")] }).said).toBe(
      "Nothing changes on air: their 1 campaign that runs or is to come plays on. They stay among the booked advertisers until then, and after that show only under All.",
    );
    expect(awayAdvertiserWords(CRUMB, { live: [campaign("cmp_1"), campaign("cmp_2")] }).said).toBe(
      "Nothing changes on air: their 2 campaigns that run or are to come play on. They stay among the booked advertisers until then, and after that show only under All.",
    );
    expect(awayAdvertiserWords({ ...CRUMB, archived: true }, { live: [] })).toEqual({
      question: 'Bring "Crumb and Crust" back?',
      said: "They stand among the organisation's advertisers again, also while nothing is booked for them.",
      yes: "Bring them back",
      doing: "Bringing them back…",
    });
  });
});
