import { readdir } from "node:fs/promises";
import { extname, join, relative, sep } from "node:path";
import type { FolderFile } from "./ingest.ts";

/**
 * What counts as an audio file by its name. Formats the box cannot play (WMA, AAC) are on the
 * list on purpose: an item that points at one must show up as unreadable, not as missing.
 */
const AUDIO_EXTENSIONS = new Set([
  ".mp3",
  ".mp2",
  ".wav",
  ".flac",
  ".ogg",
  ".oga",
  ".aif",
  ".aiff",
  ".wma",
  ".m4a",
  ".aac",
]);

/** Every audio file under `root`, at any depth, with its path below `root` (forward slashes). */
export async function listAudioFiles(root: string): Promise<FolderFile[]> {
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && AUDIO_EXTENSIONS.has(extname(entry.name).toLowerCase()))
    .map((entry) => {
      const path = join(entry.parentPath, entry.name);
      return { path, relativePath: relative(root, path).split(sep).join("/") };
    })
    .toSorted((a, b) => (a.relativePath < b.relativePath ? -1 : a.relativePath > b.relativePath ? 1 : 0));
}
