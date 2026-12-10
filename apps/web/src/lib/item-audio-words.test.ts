import { describe, expect, test } from "bun:test";
import { ApiError } from "../api/client.ts";
import type { LibraryItem } from "../api/library.ts";
import {
  CUES_CHOICES,
  MAX_ITEM_AUDIO_BYTES,
  asksForCues,
  audioFileProblem,
  audioRefusedWords,
  cuesAsked,
  cuesChoiceOf,
  cuesProblem,
  cuesWords,
  givenWords,
  sendWords,
} from "./item-audio-words.ts";

type Cues = NonNullable<LibraryItem["cues"]>;
type Audio = NonNullable<LibraryItem["audio"]>;

const cues = (source: Cues["source"]): Cues => ({
  inMs: 300,
  introMs: 12_300,
  outroMs: null,
  segueMs: 250_000,
  outMs: 254_000,
  source,
});

const AUDIO: Audio = {
  id: "med_1",
  bytes: 6_300_000,
  analysed: true,
  durationMs: 254_000,
  loudnessLufs: -9.4,
  format: null,
  faults: [],
};

const item = (over: Partial<LibraryItem> = {}): LibraryItem => ({
  id: "itm_1",
  kind: "song",
  title: "Harbour Wall",
  artists: [{ id: "art_1", name: "The Tidelines" }],
  categoryIds: [],
  attributes: {},
  year: null,
  album: null,
  code: null,
  dayPartId: null,
  cues: null,
  lengthMs: null,
  audio: null,
  sourcePath: null,
  archived: false,
  createdAt: "2026-12-01T09:00:00.000Z",
  updatedAt: "2026-12-01T09:00:00.000Z",
  ...over,
});

describe("sending a file in for an item", () => {
  test("a first file is sent in, a later one takes the place of the one it has", () => {
    expect(sendWords(item())).toBe("Send a file in");
    expect(sendWords(item({ audio: AUDIO }))).toBe("Replace the file");
  });

  test("what shows of a file before it is sent", () => {
    expect(audioFileProblem(null)).toBe("Choose the audio file to send in.");
    expect(audioFileProblem({ size: 0 })).toBe("This file is empty.");
    expect(audioFileProblem({ size: MAX_ITEM_AUDIO_BYTES + 1 })).toBe(
      "The file is larger than an item's audio can be (1 GB).",
    );
    expect(audioFileProblem({ size: MAX_ITEM_AUDIO_BYTES })).toBeNull();
    expect(audioFileProblem({ size: 1 })).toBeNull();
  });

  test("the cue points are asked about only when a file replaces another and they are not Tinbox's own", () => {
    // A first file: what a person or an import set was set for this recording.
    expect(asksForCues(item({ cues: cues("manual") }))).toBe(false);
    expect(asksForCues(item({ cues: cues("import") }))).toBe(false);
    expect(asksForCues(item())).toBe(false);
    // Another file: what was set by ear may not fit it.
    expect(asksForCues(item({ audio: AUDIO, cues: cues("manual") }))).toBe(true);
    expect(asksForCues(item({ audio: AUDIO, cues: cues("import") }))).toBe(true);
    expect(asksForCues(item({ audio: AUDIO, cues: cues(null) }))).toBe(true);
    // What Tinbox measured it measures again, and an item without any gets the file's.
    expect(asksForCues(item({ audio: AUDIO, cues: cues("analysis") }))).toBe(false);
    expect(asksForCues(item({ audio: AUDIO }))).toBe(false);
  });

  test("what becomes of the cue points is said where it is not asked", () => {
    expect(cuesWords(item())).toBe("Tinbox measures where its audio starts and ends, and those become its cue points.");
    expect(cuesWords(item({ audio: AUDIO }))).toBe(
      "Tinbox measures where its audio starts and ends, and those become its cue points.",
    );
    expect(cuesWords(item({ cues: cues("analysis") }))).toBe(
      "Its cue points were measured, and are measured again from this file.",
    );
    expect(cuesWords(item({ audio: AUDIO, cues: cues("analysis") }))).toBe(
      "Its cue points were measured, and are measured again from this file.",
    );
    expect(cuesWords(item({ cues: cues("import") }))).toBe("The cue points it has stay as they are.");
    expect(cuesWords(item({ audio: AUDIO, cues: cues("import") }))).toBeNull();
  });

  test("a choice about the cue points must be made where it is asked, and is sent only then", () => {
    const asked = item({ audio: AUDIO, cues: cues("manual") });
    expect(cuesProblem(asked, null)).toBe("Say what happens to the cue points.");
    expect(cuesProblem(asked, "keep")).toBeNull();
    expect(cuesProblem(asked, "measure")).toBeNull();
    expect(cuesProblem(item(), null)).toBeNull();

    expect(cuesAsked(asked, "measure")).toBe("measure");
    expect(cuesAsked(asked, "keep")).toBe("keep");
    // Where nothing is asked, the rule of an analysis holds, whatever a field once held.
    expect(cuesAsked(item({ cues: cues("manual") }), "measure")).toBe("keep");
    expect(cuesAsked(item(), null)).toBe("keep");

    expect(CUES_CHOICES.map((choice) => choice.value)).toEqual(["keep", "measure"]);
    expect(cuesChoiceOf("measure")).toBe("measure");
    expect(cuesChoiceOf("keep")).toBe("keep");
    expect(cuesChoiceOf("")).toBeNull();
    expect(cuesChoiceOf("anything")).toBeNull();
  });

  test("what is said once the file is taken", () => {
    expect(givenWords({ changed: true, item: item({ audio: AUDIO, lengthMs: 249_700 }) })).toBe(
      "The file is stored, and the item plays it from now on: 4:10 on air.",
    );
    expect(givenWords({ changed: true, item: item({ audio: AUDIO }) })).toBe(
      "The file is stored, and the item plays it from now on.",
    );
    expect(givenWords({ changed: false, item: item({ audio: AUDIO, lengthMs: 249_700 }) })).toBe(
      "The item plays this very file already, so nothing changed.",
    );
  });

  test("why a file was not taken: the API's words about the file, never an exception's", () => {
    expect(audioRefusedWords(new ApiError(400, "not_audio", "The file holds no audio that Tinbox can play."))).toBe(
      "The file holds no audio that Tinbox can play.",
    );
    expect(
      audioRefusedWords(
        new ApiError(400, "invalid_request", "The request is not valid.", [
          { path: "", message: "The file is larger than an item's audio can be (1 GB)." },
        ]),
      ),
    ).toBe("The file is larger than an item's audio can be (1 GB).");
    expect(audioRefusedWords(new TypeError("Failed to fetch"))).toBe(
      "Something went wrong on this page. Reload it and try again.",
    );
  });
});
