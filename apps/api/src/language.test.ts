import { describe, expect, test } from "bun:test";
import { langOf } from "./language.ts";

describe("the language a request asks for", () => {
  test("Dutch, Flemish or English as the header says, by weight and then by order", () => {
    expect(langOf("nl-BE, nl;q=0.9, en;q=0.5")).toBe("nl");
    expect(langOf("nl")).toBe("nl");
    expect(langOf("en-GB,en;q=0.9,nl;q=0.8")).toBe("en");
    expect(langOf("fr-BE, nl;q=0.8, en;q=0.5")).toBe("nl");
    expect(langOf("en;q=0.2, nl;q=0.7")).toBe("nl");
  });

  test("English when the header says nothing Tinbox speaks, or nothing at all", () => {
    expect(langOf(undefined)).toBe("en");
    expect(langOf("")).toBe("en");
    expect(langOf("fr, de")).toBe("en");
    expect(langOf("nl;q=0")).toBe("en");
    expect(langOf("*")).toBe("en");
  });
});
