import { Waveform } from "@tinbox/contract";
import type { Tx } from "@tinbox/db";
import { mediaFile } from "@tinbox/db/schema";
import { and, eq } from "drizzle-orm";
import { z } from "zod";

/** A file's waveform as the API gives it: the analysis's, with the file's length. */
export interface WaveformJson {
  fileId: string;
  /** The file's length; the last point may be shorter than the others. */
  durationMs: number;
  /** One point per this many milliseconds from the start of the file. */
  pointMs: number;
  /** Base64, one byte a point: (b - 255) / 2 dBFS, so 255 is full scale and 0 nothing at all. */
  peak: string;
  rms: string;
}

/**
 * The waveform of one of the organisation's files; null when there is no such file, or it has
 * none yet: one that cannot be played, or that an older analyser measured and that has not been
 * measured again.
 */
export async function waveformOf(tx: Tx, orgId: string, fileId: string): Promise<WaveformJson | null> {
  const [row] = await tx
    .select({ durationMs: mediaFile.durationMs, waveform: mediaFile.waveform })
    .from(mediaFile)
    .where(and(eq(mediaFile.orgId, orgId), eq(mediaFile.id, fileId)));
  const waveform = Waveform.safeParse(row?.waveform);
  if (row === undefined || row.durationMs === null || !waveform.success) return null;
  return { fileId, durationMs: row.durationMs, ...waveform.data };
}

const Coded = z.object({ format: z.object({ container: z.string(), codec: z.string() }) });

/** What a browser is told a file is, by how the analyser found it coded. */
export function contentTypeOf(analysis: unknown): string {
  const read = Coded.safeParse(analysis);
  if (!read.success) return "application/octet-stream";
  const { container, codec } = read.data.format;
  if (container === "wav" || container === "wave") return "audio/wav";
  if (container === "flac") return "audio/flac";
  if (container === "ogg") return "audio/ogg";
  if (container === "aiff") return "audio/aiff";
  if (["mp3", "mp2", "mp1"].includes(container) || ["mp3", "mp2", "mp1"].includes(codec)) return "audio/mpeg";
  return "application/octet-stream";
}

/** A file of the organisation to listen to: where it is in the store and what it is. */
export async function soundOf(
  tx: Tx,
  orgId: string,
  fileId: string,
): Promise<{ sha256: string; bytes: number; contentType: string } | null> {
  const [row] = await tx
    .select({ sha256: mediaFile.sha256, bytes: mediaFile.bytes, analysis: mediaFile.analysis })
    .from(mediaFile)
    .where(and(eq(mediaFile.orgId, orgId), eq(mediaFile.id, fileId)));
  if (row === undefined) return null;
  return { sha256: row.sha256, bytes: row.bytes, contentType: contentTypeOf(row.analysis) };
}

/** The part of a file a `Range` header asks for, cut to `most` bytes; null when it asks for none we give. */
export function rangeOf(
  header: string | undefined,
  size: number,
  most: number,
): { from: number; to: number } | "unsatisfiable" | null {
  if (header === undefined) return null;
  const asked = /^bytes=(\d{1,15})-(\d{0,15})$/.exec(header.trim());
  if (asked === null) return null;
  const from = Number(asked[1]);
  const end = asked[2] === undefined || asked[2] === "" ? size - 1 : Number(asked[2]);
  if (from >= size || end < from) return "unsatisfiable";
  return { from, to: Math.min(end, size - 1, from + most - 1) };
}

/** The first `count` bytes of a stream; the rest is not read. */
export function firstBytes(stream: ReadableStream<Uint8Array>, count: number): ReadableStream<Uint8Array> {
  const reader = stream.getReader();
  let left = count;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (left <= 0) {
        controller.close();
        await reader.cancel();
        return;
      }
      const { done, value } = await reader.read();
      if (done) {
        controller.close();
        return;
      }
      const part = value.byteLength > left ? value.subarray(0, left) : value;
      left -= part.byteLength;
      controller.enqueue(part);
    },
    async cancel(reason) {
      await reader.cancel(reason);
    },
  });
}
