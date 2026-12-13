/**
 * Test support for whoever stores or analyses audio: scratch folders, the audio fixtures of box/crates/audio, and an
 * analyser that answers from the contract's golden fixture instead of decoding.
 */
import { openSync, readSync, closeSync } from "node:fs";
import { mkdir, mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { AudioAnalysis, type AudioMeasurement } from "@tinbox/contract";
import type { Analyzer } from "./analyzer.ts";
import { sha256OfFile } from "./store.ts";

/** A folder that exists until `dispose()`. */
export async function scratchFolder(): Promise<{ path: string; dispose(): Promise<void> }> {
  const path = await mkdtemp(join(tmpdir(), "tinbox-media-"));
  return { path, dispose: () => rm(path, { recursive: true, force: true }) };
}

const WORKSPACE = join(import.meta.dir, "..", "..", "..");

/** A committed audio fixture: `tone.mp3`, `tone.flac`, `tone.wma`... (2 s of tone each). */
export const audioFixture = (name: string): string => join(WORKSPACE, "box/crates/audio/tests/fixtures", name);

async function goldenMeasurement(): Promise<AudioMeasurement> {
  const golden = AudioAnalysis.parse(
    await Bun.file(join(WORKSPACE, "packages/contract/fixtures/AudioAnalysis.measured.json")).json(),
  );
  if (golden.kind !== "measured") throw new Error("the measured fixture is not a measurement");
  return golden;
}

/**
 * An analyser that does not decode: it hashes the file and answers with the golden measurement,
 * changed by `change(path)` when a test wants a particular file to be different. `calls` lists
 * the files it was asked about, so a test can see what was not analysed again.
 */
export function fakeAnalyzer(
  change: (path: string) => Partial<AudioMeasurement> | "unreadable" = () => ({}),
): Analyzer & {
  calls: string[];
} {
  const calls: string[] = [];
  return {
    calls,
    async analyze(path) {
      calls.push(path);
      const { sha256, bytes } = await sha256OfFile(path);
      const file = { sha256, sizeBytes: bytes };
      const golden = await goldenMeasurement();
      const changed = change(path);
      if (changed === "unreadable") {
        return {
          kind: "unreadable",
          analysisVersion: golden.analysisVersion,
          file,
          reason: "unsupported",
          detail: "not a known audio file",
        };
      }
      return AudioAnalysis.parse({ ...golden, ...changed, file });
    },
  };
}

/** How a file starts, as text: enough to tell the test files below apart. */
function startOf(path: string): string {
  const file = openSync(path, "r");
  try {
    const bytes = new Uint8Array(16);
    return new TextDecoder().decode(bytes.subarray(0, readSync(file, bytes, 0, bytes.byteLength, 0)));
  } finally {
    closeSync(file);
  }
}

/** What the analyser says of a file without any signal: no cue points, no levels, no loudness. */
const NOTHING_TO_HEAR: Partial<AudioMeasurement> = {
  cues: null,
  channels: [
    { rmsDbfs: null, peakDbfs: null },
    { rmsDbfs: null, peakDbfs: null },
  ],
  correlation: null,
  loudness: { integratedLufs: null, rangeLu: null, truePeakDbtp: null },
};

/**
 * A pretend analyser that judges a file by how it starts, for tests that send bytes in: a web
 * page (`<html`) cannot be read, a file that starts with `silence` has nothing to hear, and
 * anything else is audio with the golden measurement.
 */
export function contentAnalyzer(): ReturnType<typeof fakeAnalyzer> {
  return fakeAnalyzer((path) => {
    const start = startOf(path);
    if (start.startsWith("<html")) return "unreadable";
    return start.startsWith("silence") ? NOTHING_TO_HEAR : {};
  });
}

/** What the stand-in bucket was asked to open, as a test checks it. */
export interface OpenedUpload {
  object: string;
  bytes: number;
  origin: string | null;
  ifGenerationMatch: string | null;
}

export interface StandInBucket {
  /** Where it answers: give it to `bucketUploads` as `storage`. */
  url: string;
  /** The one token it takes. */
  token: string;
  opened: readonly OpenedUpload[];
  stop(): Promise<void>;
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * Cloud Storage's resumable uploads as far as Tinbox uses them, writing into `root` as a mounted
 * bucket shows its objects. Opening takes the token and answers with the session's address in
 * `Location`; the address takes one PUT of exactly the bytes announced, with no token, and
 * answers a browser of the origin given at opening (and no other) with CORS, as the real one
 * does. An object that is there is not written over when `ifGenerationMatch=0` is asked.
 */
export async function standInBucket(root: string, bucket = "stand-in-media"): Promise<StandInBucket> {
  const token = `stand-in-${crypto.randomUUID()}`;
  const opened: OpenedUpload[] = [];
  const sessions = new Map<string, OpenedUpload>();
  const cors = (session: OpenedUpload, request: Request): Record<string, string> => {
    const origin = request.headers.get("origin");
    return origin !== null && origin === session.origin
      ? { "access-control-allow-origin": origin, "access-control-expose-headers": "*" }
      : {};
  };

  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      const url = new URL(request.url);
      if (url.pathname !== `/upload/storage/v1/b/${bucket}/o` || url.searchParams.get("uploadType") !== "resumable") {
        return new Response("no such thing", { status: 404 });
      }
      const sessionId = url.searchParams.get("upload_id");
      if (sessionId === null) {
        if (request.method !== "POST") return new Response(null, { status: 405 });
        if (request.headers.get("authorization") !== `Bearer ${token}`) return new Response(null, { status: 401 });
        const object = url.searchParams.get("name") ?? "";
        const bytes = Number(request.headers.get("x-upload-content-length"));
        if (object === "" || !Number.isSafeInteger(bytes) || bytes < 0) return new Response(null, { status: 400 });
        const upload: OpenedUpload = {
          object,
          bytes,
          origin: request.headers.get("origin"),
          ifGenerationMatch: url.searchParams.get("ifGenerationMatch"),
        };
        if (upload.ifGenerationMatch === "0" && (await exists(join(root, object)))) {
          return new Response(null, { status: 412 });
        }
        opened.push(upload);
        const id = crypto.randomUUID();
        sessions.set(id, upload);
        const location = new URL(url.pathname, url);
        location.search = `uploadType=resumable&upload_id=${id}`;
        return new Response(null, { status: 200, headers: { location: location.href } });
      }
      const session = sessions.get(sessionId);
      if (session === undefined) return new Response(null, { status: 404 });
      if (request.method === "OPTIONS") {
        return new Response(null, {
          status: 200,
          headers: {
            ...cors(session, request),
            "access-control-allow-methods": "PUT",
            "access-control-allow-headers": request.headers.get("access-control-request-headers") ?? "",
          },
        });
      }
      if (request.method !== "PUT") return new Response(null, { status: 405, headers: cors(session, request) });
      const body = new Uint8Array(await request.arrayBuffer());
      if (body.byteLength !== session.bytes)
        return new Response(null, { status: 400, headers: cors(session, request) });
      const target = join(root, session.object);
      await mkdir(dirname(target), { recursive: true });
      await Bun.write(target, body);
      sessions.delete(sessionId);
      return Response.json(
        { bucket, name: session.object, size: String(body.byteLength) },
        { status: 200, headers: cors(session, request) },
      );
    },
  });
  return {
    url: server.url.origin,
    token,
    opened,
    stop: () => server.stop(true),
  };
}

/**
 * A waveform such as the analyser would give a song of this length, for tests and pictures that
 * need one without decoding a file: it rises in its first seconds, goes through quieter verses
 * and louder choruses with a beat in them, and fades out over its last eight. The same `seed`
 * gives the same waveform.
 */
export function pretendWaveform(seed: string, durationMs: number): { pointMs: number; peak: string; rms: string } {
  const steps = Math.ceil(durationMs / 10);
  const pointMs = Math.max(2, Math.ceil(steps / 20_000)) * 10;
  const points = Math.ceil(durationMs / pointMs);
  // A small generator of its own, so that the seed alone decides.
  let state = Number.parseInt(createHashOf(seed).slice(0, 8), 16) || 1;
  const random = (): number => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 4_294_967_296;
  };
  const peak = new Uint8Array(points);
  const rms = new Uint8Array(points);
  const fadeOutMs = Math.min(8000, durationMs / 4);
  const riseMs = Math.min(2500, durationMs / 8);
  for (let point = 0; point < points; point += 1) {
    const at = point * pointMs;
    // Verse and chorus take turns every 24 s; a beat every half second.
    const chorus = Math.floor(at / 24_000) % 2 === 1;
    const beat = (at % 500) / 500;
    let level = (chorus ? -9 : -13) - 5 * beat + 2 * (random() - 0.5);
    if (at < riseMs) level -= 30 * (1 - at / riseMs);
    const left = durationMs - at;
    if (left < fadeOutMs) level -= 50 * (1 - left / fadeOutMs) ** 1.5;
    rms[point] = levelByte(level);
    peak[point] = levelByte(Math.min(-0.3, level + 6 + 4 * random()));
  }
  return { pointMs, peak: base64(peak), rms: base64(rms) };
}

const levelByte = (db: number): number => Math.max(0, Math.min(255, Math.round(255 + 2 * db)));
const base64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString("base64");
const createHashOf = (text: string): string => new Bun.CryptoHasher("sha256").update(text).digest("hex");
