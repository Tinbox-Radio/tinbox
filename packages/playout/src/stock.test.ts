import { describe, expect, test } from "bun:test";
import { FeedEdition } from "@tinbox/contract";
import { emergencyList, emergencySeed, newestEditions, type ArrivedEdition } from "./stock.ts";
import { audio, shaOf, song, TARGET } from "./testing.ts";

describe("the emergency list", () => {
  test("is the items given, in their order, without those that cannot play", () => {
    const list = emergencyList(
      [
        song("c"),
        song("quiet", { audio: null }),
        song("a"),
        song("broken", { audio: audio("x", { faults: ["silent"] }) }),
      ],
      TARGET,
    );
    expect(list.clips.map((clip) => clip.itemId)).toEqual(["c", "a"]);
    expect(list.files).toEqual([
      { sha256: shaOf("a"), sizeBytes: 4_000_000 },
      { sha256: shaOf("c"), sizeBytes: 4_000_000 },
    ]);
  });

  test("is drawn anew every Monday, and per station", () => {
    // 9 December 2026 is a Wednesday.
    expect(emergencySeed("stn_a", "2026-12-09")).toBe("stn_a:2026-12-07");
    expect(emergencySeed("stn_a", "2026-12-07")).toBe("stn_a:2026-12-07");
    expect(emergencySeed("stn_a", "2026-12-13")).toBe("stn_a:2026-12-07");
    expect(emergencySeed("stn_a", "2026-12-14")).toBe("stn_a:2026-12-14");
    expect(emergencySeed("stn_b", "2026-12-09")).toBe("stn_b:2026-12-07");
  });
});

const arrived = (feedId: string, editionId: string, receivedAt: string, over = {}): ArrivedEdition => ({
  feedId,
  editionId,
  receivedAt: Date.parse(receivedAt),
  audio: song(editionId, { cueInMs: 120, segueMs: 178_000, cueOutMs: 178_000, ...over }),
});

describe("the bulletins a box holds", () => {
  test("are the newest of every feed, in the order of the feeds", () => {
    const held = newestEditions(
      [
        arrived("fed_weather", "edn_w1", "2026-12-09T05:40:00Z"),
        arrived("fed_news", "edn_n1", "2026-12-09T05:55:00Z"),
        arrived("fed_news", "edn_n2", "2026-12-09T06:55:10Z"),
        arrived("fed_news", "edn_n0", "2026-12-08T17:55:00Z"),
      ],
      TARGET,
    );
    expect(held.editions).toEqual([
      {
        feedId: "fed_news",
        editionId: "edn_n2",
        receivedAt: "2026-12-09T06:55:10.000Z",
        clip: {
          itemId: "edn_n2",
          sha256: shaOf("edn_n2"),
          cueInMs: 120,
          segueMs: 178_000,
          cueOutMs: 178_000,
          gainDb: 0,
          flipRight: false,
        },
      },
      expect.objectContaining({ feedId: "fed_weather", editionId: "edn_w1" }),
    ]);
    expect(held.files.map((file) => file.sha256)).toEqual([shaOf("edn_n2"), shaOf("edn_w1")].toSorted());
    for (const edition of held.editions) expect(FeedEdition.safeParse(edition).success).toBe(true);
  });

  test("two that arrived in the same instant: the one made last", () => {
    const held = newestEditions(
      [arrived("fed_news", "edn_b", "2026-12-09T06:55:00Z"), arrived("fed_news", "edn_a", "2026-12-09T06:55:00Z")],
      TARGET,
    );
    expect(held.editions.map((edition) => edition.editionId)).toEqual(["edn_b"]);
  });

  test("a newest one that cannot play is not replaced by an older one", () => {
    // The slot's rule decides what is good; an older bulletin passed off as the newest would not be.
    const held = newestEditions(
      [
        arrived("fed_news", "edn_old", "2026-12-09T05:55:00Z"),
        arrived("fed_news", "edn_new", "2026-12-09T06:55:00Z", { audio: null }),
      ],
      TARGET,
    );
    expect(held).toEqual({ editions: [], files: [] });
  });
});
