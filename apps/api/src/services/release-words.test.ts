import { describe, expect, test } from "bun:test";
import { releaseWords } from "./release-words.ts";

describe("what release-system.ts is told", () => {
  test("a bundle with its version, as the Box release workflow gives them", () => {
    expect(releaseWords(["--bundle", "/media/systems/6c/6cf7a66c", "--version", "20261214.4c1e994"])).toEqual({
      release: { bundle: "/media/systems/6c/6cf7a66c", version: "20261214.4c1e994" },
    });
  });

  test("a version to withdraw", () => {
    expect(releaseWords(["--withdraw", "20261214.4c1e994"])).toEqual({ withdraw: "20261214.4c1e994" });
  });

  test("nothing else", () => {
    for (const words of [
      [],
      ["--bundle", "/x"],
      ["--version", "20261214.4c1e994"],
      ["--bundle", "", "--version", "20261214.4c1e994"],
      ["--bundle", "/x", "--version", "Not A Version"],
      ["--withdraw", "20261214.4c1e994", "--bundle", "/x"],
      ["--bundle", "/x", "--version", "20261214.4c1e994", "--other", "y"],
    ]) {
      expect(releaseWords(words)).toBeNull();
    }
  });
});
