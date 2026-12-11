import { rm, stat } from "node:fs/promises";
import { join } from "node:path";

/**
 * Uploads that go to the bucket directly, past the API: a long recording is more than Cloud Run
 * lets through in one request (32 MiB). The API opens a resumable upload for the sender, who
 * sends the bytes to the address it gets; the bucket is mounted where the API runs, so the
 * upload is then a file the API measures and stores as it does any other.
 */
export interface DirectUploads {
  /** Where an address of the bucket starts, which the page must be allowed to send to. */
  readonly origin: string;
  /**
   * Opens an upload of `bytes` bytes to `object` and gives the address the bytes are sent to
   * with one PUT. The address is the permission: it holds for this one object, for a week, and
   * answers only pages of `pageOrigin` from a browser.
   */
  open(object: string, bytes: number, pageOrigin: string): Promise<string>;
  /** The object as a file, and its size, or `null` while nothing was sent there in full. */
  file(object: string): Promise<{ path: string; bytes: number } | null>;
  /** Takes the object away; one that is not there is no error. */
  remove(object: string): Promise<void>;
}

export class DirectUploadError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "DirectUploadError";
  }
}

/** Where Google's storage answers. */
export const GOOGLE_STORAGE = "https://storage.googleapis.com";

/** An object's name: folders of letters, digits, `_` and `-`, and nothing that climbs out. */
const OBJECT = /^[\w-]+(?:\/[\w-]+)*$/;

function named(object: string): string {
  if (!OBJECT.test(object)) throw new DirectUploadError(`"${object}" is not an object name an upload may have.`);
  return object;
}

export interface BucketUploadsOptions {
  bucket: string;
  /** Where the same bucket is mounted on this machine (Cloud Storage FUSE). */
  mountedAt: string;
  /** An access token of the service the API runs as (`metadataToken`). */
  token: () => Promise<string>;
  fetch: typeof fetch;
  /** Google's storage, or a stand-in for it in tests. */
  storage?: string;
}

/**
 * Direct uploads to a Cloud Storage bucket, by its JSON API's resumable uploads. The API needs
 * no right beyond writing objects into the bucket (`roles/storage.objectUser`): the address of
 * the upload is the sender's permission, and it is never signed with a key.
 */
export function bucketUploads(options: BucketUploadsOptions): DirectUploads {
  const storage = options.storage ?? GOOGLE_STORAGE;
  const origin = new URL(storage).origin;

  return {
    origin,

    async open(object, bytes, pageOrigin) {
      const address = new URL(`/upload/storage/v1/b/${encodeURIComponent(options.bucket)}/o`, storage);
      address.searchParams.set("uploadType", "resumable");
      address.searchParams.set("name", named(object));
      // Never over an object that is there: a second upload to the same name is a new name.
      address.searchParams.set("ifGenerationMatch", "0");
      const reply = await options.fetch(address, {
        method: "POST",
        headers: {
          authorization: `Bearer ${await options.token()}`,
          "x-upload-content-type": "application/octet-stream",
          "x-upload-content-length": String(bytes),
          // Without it the bucket answers a browser without CORS, and the browser refuses.
          origin: pageOrigin,
          "content-length": "0",
        },
      });
      const location = reply.headers.get("location");
      await reply.body?.cancel();
      if (reply.status !== 200 || location === null) {
        throw new DirectUploadError(`The bucket did not open an upload: it answered ${reply.status}.`);
      }
      const sendTo = new URL(location);
      if (sendTo.origin !== origin) {
        throw new DirectUploadError(`The bucket gave an address elsewhere (${sendTo.origin}).`);
      }
      return sendTo.href;
    },

    async file(object) {
      const path = join(options.mountedAt, named(object));
      try {
        const found = await stat(path);
        return found.isFile() ? { path, bytes: found.size } : null;
      } catch (error) {
        if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
        throw error;
      }
    },

    async remove(object) {
      await rm(join(options.mountedAt, named(object)), { force: true });
    },
  };
}

/** The metadata server of a Google machine (Cloud Run's included), which gives its service's tokens. */
export const METADATA_TOKEN =
  "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token";

/**
 * The service's access token from the metadata server, kept until a minute before it runs out.
 * One token is kept at a time; asking while one is being fetched waits for that one.
 */
export function metadataToken(get: typeof fetch, now: () => Date): () => Promise<string> {
  let kept: { token: string; until: number } | null = null;
  let asking: Promise<string> | null = null;

  const ask = async (): Promise<string> => {
    const reply = await get(METADATA_TOKEN, { headers: { "metadata-flavor": "Google" } });
    if (!reply.ok) {
      await reply.body?.cancel();
      throw new DirectUploadError(`The metadata server gave no token: it answered ${reply.status}.`);
    }
    const body: unknown = await reply.json();
    const token = typeof body === "object" && body !== null && "access_token" in body ? body.access_token : null;
    const seconds = typeof body === "object" && body !== null && "expires_in" in body ? body.expires_in : null;
    if (typeof token !== "string" || typeof seconds !== "number") {
      throw new DirectUploadError("The metadata server's answer holds no token.");
    }
    kept = { token, until: now().getTime() + (seconds - 60) * 1000 };
    return token;
  };

  return async () => {
    if (kept !== null && now().getTime() < kept.until) return kept.token;
    asking ??= ask().finally(() => {
      asking = null;
    });
    return asking;
  };
}
