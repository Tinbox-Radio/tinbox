import { describe, expect, test } from "bun:test";
import type { Stream } from "../api/system.ts";
import {
  addressProblem,
  stopWords,
  streamChange,
  streamNameProblem,
  streamsWords,
  unheardWords,
} from "./stream-words.ts";

const stream = (over: Partial<Stream> = {}): Stream => ({
  id: "str_1",
  name: "Radio Dune 128",
  url: "https://stream.radiodune.test/live.mp3",
  state: "ok",
  checkedAt: "2026-12-14T09:25:00.000Z",
  trouble: null,
  badSince: null,
  levelDbfs: -12.4,
  format: null,
  hearsSilence: true,
  ...over,
});

describe("a station's streams, as things to set up", () => {
  test("a name for a stream", () => {
    expect(streamNameProblem("Radio Dune 64")).toBeNull();
    expect(streamNameProblem("  ")).toBe("Give the stream a name.");
    expect(streamNameProblem("x".repeat(80))).toBeNull();
    expect(streamNameProblem("x".repeat(81))).toBe("A name is 80 characters at most.");
  });

  test("an address is a web address without a name or password in it", () => {
    expect(addressProblem("https://stream.radiodune.test/live.mp3")).toBeNull();
    expect(addressProblem("  http://stream.radiodune.test:8000/;  ")).toBeNull();
    expect(addressProblem("")).toBe("Give the address a player opens to hear the stream.");
    expect(addressProblem("stream.radiodune.test/live.mp3")).toBe("An address starts with http:// or https://.");
    expect(addressProblem("ftp://stream.radiodune.test/live.mp3")).toBe("An address starts with http:// or https://.");
    expect(addressProblem("https://")).toBe("An address starts with http:// or https://.");
    expect(addressProblem("https://dj:secret@stream.radiodune.test/live")).toBe(
      "Leave the name and password out: a public stream has none.",
    );
    expect(addressProblem(`https://stream.radiodune.test/${"x".repeat(2000)}`)).toBe(
      "An address is 2000 characters at most.",
    );
  });

  test("a change sends only what differs, and nothing when nothing does", () => {
    const now = stream();
    expect(streamChange(now, { name: " Radio Dune 128 ", url: now.url })).toBeNull();
    expect(streamChange(now, { name: "Radio Dune", url: now.url })).toEqual({ name: "Radio Dune" });
    expect(streamChange(now, { name: now.name, url: " https://stream.radiodune.test/low.mp3 " })).toEqual({
      url: "https://stream.radiodune.test/low.mp3",
    });
    expect(streamChange(now, { name: "Dune", url: "https://other.test/a" })).toEqual({
      name: "Dune",
      url: "https://other.test/a",
    });
    // The API keeps an address the way a browser writes it: the same address typed another way is no change.
    const bare = stream({ url: "https://stream.radiodune.test/" });
    expect(streamChange(bare, { name: bare.name, url: "https://stream.radiodune.test" })).toBeNull();
    expect(streamChange(bare, { name: bare.name, url: "HTTPS://Stream.RadioDune.test/" })).toBeNull();
  });

  test("the streams in a line", () => {
    expect(streamsWords([stream()])).toBe("1 stream");
    expect(streamsWords([stream(), stream({ id: "str_2", state: "unknown" })])).toBe("2 streams");
    expect(streamsWords([stream(), stream({ id: "str_2", state: "down" })])).toBe("2 streams · 1 is not well");
    expect(streamsWords([stream({ state: "silent" }), stream({ id: "str_2", state: "down" })])).toBe(
      "2 streams · 2 are not well",
    );
  });

  test("a stream without a look to show says why", () => {
    expect(unheardWords(stream())).toBeNull();
    expect(unheardWords(stream({ state: "down" }))).toBeNull();
    expect(unheardWords(stream({ state: "unknown", checkedAt: null }))).toBe(
      "Tinbox has not listened to it yet. It does within half a minute, and at once when asked.",
    );
    expect(unheardWords(stream({ state: "unknown" }))).toBe(
      "Tinbox has not listened to it lately, so nothing can be said of it now.",
    );
  });

  test("ending the listening is asked first, and says what goes with it", () => {
    const asked = stopWords(stream());
    expect(asked.question).toBe("Stop listening to Radio Dune 128?");
    expect(asked.said).toContain("An alert that is open about it ends.");
    expect([asked.yes, asked.doing]).toEqual(["Stop listening", "Stopping…"]);
  });
});
