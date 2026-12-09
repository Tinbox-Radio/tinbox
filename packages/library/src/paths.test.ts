import { describe, expect, test } from "bun:test";
import { pathKey } from "./paths.ts";

describe("pathKey", () => {
  test("Windows does not tell upper from lower case, and neither does the key", () => {
    expect(pathKey("MUZIEK7/Sabien Tiels - Hou je morgen nog van mij (1995).mp3")).toBe(
      pathKey("Muziek7/sabien tiels - hou je morgen nog van mij (1995).MP3"),
    );
  });

  test("backslashes, a drive letter and a leading slash are spelling", () => {
    const key = "reclame/commercials voor playout/cp00000028.wma";
    expect(pathKey("U:\\Reclame\\commercials voor playout\\CP00000028.wma")).toBe(key);
    expect(pathKey("/Reclame/commercials voor playout/CP00000028.wma")).toBe(key);
    expect(pathKey("Reclame//commercials voor playout/CP00000028.wma")).toBe(key);
  });

  test("an accent typed as one character or as two is the same accent", () => {
    expect(pathKey("Muziek/Beyonce\u0301 - Halo.mp3")).toBe(pathKey("Muziek/Beyoncé - Halo.mp3"));
  });

  test("an accent is not dropped: two files may differ only by it", () => {
    expect(pathKey("Muziek/Rene.mp3")).not.toBe(pathKey("Muziek/René.mp3"));
  });

  test("a colon inside a name is not a drive letter", () => {
    expect(pathKey("Muziek/a:b.mp3")).toBe("muziek/a:b.mp3");
  });
});
