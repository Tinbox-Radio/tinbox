import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Waveform } from "@tinbox/contract";
import { z } from "zod";
import { contentTypeOf, rangeOf } from "./services/media.ts";
import { createTestApp, giveAudio, type Person, type TestApp } from "./testing.ts";

const Id = z.object({ id: z.string() });
const Given = z.object({ item: z.object({ audio: z.object({ id: z.string(), bytes: z.number() }) }) });
const WaveformReply = Waveform.extend({ fileId: z.string(), durationMs: z.number() });

/** Bytes that the pretend analyser takes for two seconds of audio. */
const AUDIO = new TextEncoder().encode(`audio:${"0123456789".repeat(100)}`);

const coded = (container: string, codec: string) => ({ format: { container, codec } });

describe("a file of the library, to look at and to listen to", () => {
  let api: TestApp;
  let org: { orgId: string; owner: Person };
  let viewer: Person;
  let fileId = "";
  let oldFileId = "";

  const listen = (id: string, as: Person, range?: string): Promise<Response> =>
    Promise.resolve(
      api.app.request(`/api/orgs/${org.orgId}/library/files/${id}/sound`, {
        headers: { cookie: as.cookie, ...(range === undefined ? {} : { range }) },
      }),
    );

  beforeAll(async () => {
    api = await createTestApp();
    org = await api.newOrg("seaside");
    const station = await api.call("POST", `/api/orgs/${org.orgId}/stations`, {
      cookie: org.owner.cookie,
      body: { name: "Seaside", slug: "seaside", timezone: "Europe/Brussels" },
    });
    viewer = await api.newMember(org, "viewer@seaside.test", [
      { stationId: Id.parse(station.body).id, role: "viewer" },
    ]);
    const item = async (title: string): Promise<string> =>
      Id.parse(
        (
          await api.call("POST", `/api/orgs/${org.orgId}/library/items`, {
            cookie: org.owner.cookie,
            body: { kind: "song", title },
          })
        ).body,
      ).id;
    const song = await item("Low Tide");
    const given = await api.call("PUT", `/api/orgs/${org.orgId}/library/items/${song}/audio`, {
      cookie: org.owner.cookie,
      bytes: AUDIO,
      headers: { "x-file-name": "low-tide.mp3" },
    });
    fileId = Given.parse(given.body).item.audio.id;
    oldFileId = await giveAudio(api, org.orgId, await item("Old Pier"), 200_000, { waveform: false });
  });

  afterAll(async () => {
    await api.dispose();
  });

  test("anyone who sees the library gets a file's waveform", async () => {
    const reply = await api.call("GET", `/api/orgs/${org.orgId}/library/files/${fileId}/waveform`, {
      cookie: viewer.cookie,
    });
    expect(reply.status).toBe(200);
    const waveform = WaveformReply.parse(reply.body);
    expect(waveform).toMatchObject({ fileId, durationMs: 2000, pointMs: 20 });
    // The golden tone: 0.2 s of silence, then the tone at about -6 dBFS.
    const peak = Uint8Array.from(atob(waveform.peak), (char) => char.charCodeAt(0));
    expect(peak.length).toBe(100);
    expect(peak[0]).toBe(0);
    expect(peak[20]).toBe(242);
  });

  test("a file that an older analyser measured has no waveform yet, and an unknown one none at all", async () => {
    for (const id of [oldFileId, "media_01jzzzzzzzzzzzzzzzzzzzzzzz"]) {
      const reply = await api.call("GET", `/api/orgs/${org.orgId}/library/files/${id}/waveform`, {
        cookie: viewer.cookie,
      });
      expect(reply.status).toBe(404);
    }
  });

  test("a file is listened to in parts, as an audio element asks", async () => {
    const whole = await listen(fileId, viewer);
    expect(whole.status).toBe(200);
    expect(whole.headers.get("accept-ranges")).toBe("bytes");
    expect(whole.headers.get("content-length")).toBe(String(AUDIO.byteLength));
    expect(new Uint8Array(await whole.arrayBuffer())).toEqual(AUDIO);

    const first = await listen(fileId, viewer, "bytes=0-");
    expect(first.status).toBe(206);
    expect(first.headers.get("content-range")).toBe(`bytes 0-${AUDIO.byteLength - 1}/${AUDIO.byteLength}`);

    const part = await listen(fileId, viewer, "bytes=6-15");
    expect(part.status).toBe(206);
    expect(part.headers.get("content-range")).toBe(`bytes 6-15/${AUDIO.byteLength}`);
    expect(await part.text()).toBe("0123456789");

    const past = await listen(fileId, viewer, `bytes=${AUDIO.byteLength}-`);
    expect(past.status).toBe(416);
  });

  test("a file whose record has no bytes behind it is not found", async () => {
    expect((await listen(oldFileId, viewer)).status).toBe(404);
    expect(api.errors).toEqual([]);
  });

  test("a range is cut to the part a reply gives at most", () => {
    expect(rangeOf(undefined, 100, 10)).toBeNull();
    expect(rangeOf("bytes=0-", 100, 10)).toEqual({ from: 0, to: 9 });
    expect(rangeOf("bytes=95-", 100, 10)).toEqual({ from: 95, to: 99 });
    expect(rangeOf("bytes=5-7", 100, 10)).toEqual({ from: 5, to: 7 });
    expect(rangeOf("bytes=100-", 100, 10)).toBe("unsatisfiable");
    expect(rangeOf("bytes=-500", 100, 10)).toBeNull();
    expect(rangeOf("bytes=0-1,5-6", 100, 10)).toBeNull();
  });

  test("a browser is told what a file is by how it is coded", () => {
    expect(contentTypeOf(coded("mp3", "mp3"))).toBe("audio/mpeg");
    expect(contentTypeOf(coded("mp2", "mp2"))).toBe("audio/mpeg");
    expect(contentTypeOf(coded("wav", "pcm_s16le"))).toBe("audio/wav");
    expect(contentTypeOf(coded("flac", "flac"))).toBe("audio/flac");
    expect(contentTypeOf(coded("ogg", "vorbis"))).toBe("audio/ogg");
    expect(contentTypeOf(coded("aiff", "pcm_s16be"))).toBe("audio/aiff");
    expect(contentTypeOf({})).toBe("application/octet-stream");
  });
});
