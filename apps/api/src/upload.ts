import { cleanFileName } from "@tinbox/bulletins/ingest";
import { invalid } from "./http.ts";

/**
 * A file sent in as it is: the body of the request is the file (`application/octet-stream`) and
 * its name comes in the `x-file-name` header.
 */

/** Writes a request's body to a file as it comes in, and gives up past `maxBytes` with `tooLarge`. */
export async function saveBody(
  body: ReadableStream<Uint8Array> | null,
  path: string,
  maxBytes: number,
  tooLarge: string,
): Promise<number> {
  const sink = Bun.file(path).writer();
  let bytes = 0;
  try {
    if (body !== null) {
      for await (const chunk of body) {
        bytes += chunk.byteLength;
        if (bytes > maxBytes) throw invalid([{ path: "", message: tooLarge }]);
        // Wait for the disk, so a large file is never held in memory.
        // oxlint-disable-next-line no-await-in-loop
        await sink.write(chunk);
        // oxlint-disable-next-line no-await-in-loop
        await sink.flush();
      }
    }
  } finally {
    await sink.end();
  }
  return bytes;
}

/** The file's name as the sender gave it: plain, or percent-encoded when it has letters a header cannot carry. */
export function sentName(header: string | undefined): string | null {
  if (header === undefined) return null;
  try {
    return cleanFileName(decodeURIComponent(header));
  } catch {
    return cleanFileName(header);
  }
}
