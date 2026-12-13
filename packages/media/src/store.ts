import { mkdir, rename, rm, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { isId } from "@tinbox/db";

/**
 * Where audio files live: once per organisation, under the SHA-256 of their bytes. The name is
 * the check: a file that does not hash to its name is not in the store.
 */
export interface MediaStore {
  /**
   * The size of the organisation's file with this hash, or `null` when it is not stored. Where an
   * organisation is named, `SYSTEMS` names the systems released for boxes.
   */
  size(orgId: string, sha256: string): Promise<number | null>;
  /**
   * Copies a local file in. The store hashes the bytes it writes and refuses a file that does not
   * match `sha256`. Storing a file that is already there changes nothing.
   */
  put(orgId: string, sha256: string, path: string): Promise<{ bytes: number; added: boolean }>;
  /**
   * The stored bytes, from byte `from` on (the whole file without it): a download that broke
   * off goes on from where it was. Rejects when the file is not stored.
   */
  read(orgId: string, sha256: string, from?: number): Promise<ReadableStream<Uint8Array>>;
  /**
   * Where the file lies on this machine, for a program that reads a file by its path (the
   * analyser), so that nothing is copied first; a store that is not a folder has none. The file
   * may not be there: whoever reads it finds out.
   */
  localPath?: (orgId: string, sha256: string) => string;
}

export class MediaStoreError extends Error {
  constructor(
    readonly code: "bad_name" | "hash_mismatch" | "not_found",
    message: string,
  ) {
    super(message);
    this.name = "MediaStoreError";
  }
}

const SHA256 = /^[0-9a-f]{64}$/;

/**
 * Who the systems released for boxes belong to in the store: no organisation, so a folder of
 * their own beside the organisations' (`system_release` in @tinbox/db names them).
 */
export const SYSTEMS = "systems";

/** The SHA-256 of a file, lower-case hex, read as a stream. */
export async function sha256OfFile(path: string): Promise<{ sha256: string; bytes: number }> {
  const hasher = new Bun.CryptoHasher("sha256");
  let bytes = 0;
  for await (const chunk of Bun.file(path).stream()) {
    hasher.update(chunk);
    bytes += chunk.byteLength;
  }
  return { sha256: hasher.digest("hex"), bytes };
}

/**
 * A store in a folder: `<root>/<org id>/<first two hex digits>/<sha256>`. The folder may be a
 * disk or a mounted bucket. A file appears under its final name only once it is whole and checked.
 */
export function diskStore(root: string): MediaStore {
  const pathOf = (orgId: string, sha256: string): string => {
    // Both become folder names: nothing but an id and a hash may pass.
    if (orgId !== SYSTEMS && !isId("org", orgId)) {
      throw new MediaStoreError("bad_name", "Not an organisation id.");
    }
    if (!SHA256.test(sha256)) throw new MediaStoreError("bad_name", "Not a SHA-256 in lower-case hex.");
    return join(root, orgId, sha256.slice(0, 2), sha256);
  };

  const size = async (orgId: string, sha256: string): Promise<number | null> => {
    try {
      return (await stat(pathOf(orgId, sha256))).size;
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
      throw error;
    }
  };

  return {
    size,
    localPath: pathOf,

    async put(orgId, sha256, path) {
      const target = pathOf(orgId, sha256);
      const stored = await size(orgId, sha256);
      if (stored !== null) return { bytes: stored, added: false };

      await mkdir(dirname(target), { recursive: true });
      // Written beside its final place, so the rename is one step on one file system.
      const partial = `${target}.${crypto.randomUUID()}.part`;
      try {
        const hasher = new Bun.CryptoHasher("sha256");
        const sink = Bun.file(partial).writer();
        let bytes = 0;
        try {
          for await (const chunk of Bun.file(path).stream()) {
            hasher.update(chunk);
            // Wait for the disk, so a large file is never held in memory.
            await sink.write(chunk);
            await sink.flush();
            bytes += chunk.byteLength;
          }
        } finally {
          await sink.end();
        }
        if (hasher.digest("hex") !== sha256) {
          throw new MediaStoreError("hash_mismatch", "The file's bytes do not match its SHA-256.");
        }
        await rename(partial, target);
        return { bytes, added: true };
      } finally {
        await rm(partial, { force: true });
      }
    },

    async read(orgId, sha256, from = 0) {
      const target = pathOf(orgId, sha256);
      if ((await size(orgId, sha256)) === null) {
        throw new MediaStoreError("not_found", "No such file in the store.");
      }
      const file = Bun.file(target);
      return (from > 0 ? file.slice(from) : file).stream();
    },
  };
}
