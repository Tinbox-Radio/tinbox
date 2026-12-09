import { z } from "zod";

/**
 * How a feed gets its audio. People send it (`upload`), or Tinbox reads an address itself: a web
 * address (`http`, which is also how a shared file in Dropbox or Google Drive is read) or a file
 * on an FTP server (`ftp`). A password is never part of the source: it is kept apart, sealed.
 */

/** A path or a name goes into an FTP command as it is, so nothing in it may end a line. */
// oxlint-disable-next-line no-control-regex
const PLAIN = /^[^\u0000-\u001f\u007f]*$/;
const PLAIN_MESSAGE = "Must not hold line breaks or other control characters.";

const HOST = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;

const parsed = (text: string): URL | null => (URL.canParse(text) ? new URL(text) : null);

const WebAddress = z
  .string()
  .trim()
  .max(2000)
  .superRefine((text, ctx) => {
    const url = parsed(text);
    if (url === null || (url.protocol !== "http:" && url.protocol !== "https:") || url.hostname === "") {
      ctx.addIssue({ code: "custom", message: "Must be a web address that starts with http:// or https://." });
    } else if (url.username !== "" || url.password !== "") {
      ctx.addIssue({ code: "custom", message: "Leave the name and password out of the address." });
    }
  })
  .transform((text) => parsed(text)?.href ?? text);

export const UploadSource = z.strictObject({ kind: z.literal("upload") });

export const HttpSource = z
  .strictObject({
    kind: z.literal("http"),
    url: WebAddress,
    /** For an address behind a name and password; the password is kept apart. */
    username: z.string().min(1).max(200).regex(PLAIN, PLAIN_MESSAGE).nullable().default(null),
  })
  .superRefine((source, ctx) => {
    if (source.username !== null && !source.url.startsWith("https:")) {
      ctx.addIssue({ code: "custom", path: ["username"], message: "A name and password need an https:// address." });
    }
  });

export const FtpSource = z.strictObject({
  kind: z.literal("ftp"),
  host: z.string().trim().toLowerCase().regex(HOST, "Must be the server's name, such as ftp.example.com."),
  port: z.number().int().min(1).max(65535).default(21),
  /** The file on the server, from its root or from where the account starts. */
  path: z.string().min(1).max(1000).regex(PLAIN, PLAIN_MESSAGE),
  username: z.string().min(1).max(200).regex(PLAIN, PLAIN_MESSAGE).default("anonymous"),
  /** Asks the server for encryption (explicit TLS) and refuses to go on without it. */
  secure: z.boolean().default(false),
});

export const FeedSource = z.discriminatedUnion("kind", [UploadSource, HttpSource, FtpSource]);
export type FeedSource = z.infer<typeof FeedSource>;
export type HttpSource = z.infer<typeof HttpSource>;
export type FtpSource = z.infer<typeof FtpSource>;

/** A source's password: what a server may be sent as it is. */
export const SourcePassword = z.string().min(1).max(500).regex(PLAIN, PLAIN_MESSAGE);

/** Does Tinbox read this source itself? */
export const isFetched = (source: FeedSource): source is HttpSource | FtpSource => source.kind !== "upload";

const DRIVE_FILE = /^\/file\/d\/([\w-]+)(?:\/|$)/;

/**
 * The address that gives the file itself. A link someone shared from Dropbox or Google Drive
 * opens a page about the file; the same link asked the right way gives its bytes, and keeps
 * giving the newest ones when the file is replaced. Any other address is left as it is.
 */
export function directUrl(address: string): string {
  const url = parsed(address);
  if (url === null) return address;
  const host = url.hostname.toLowerCase();

  if (host === "www.dropbox.com" || host === "dropbox.com") {
    url.searchParams.delete("raw");
    url.searchParams.set("dl", "1");
    return url.href;
  }

  if (host === "drive.google.com") {
    const id = DRIVE_FILE.exec(url.pathname)?.[1] ?? (url.pathname === "/open" ? url.searchParams.get("id") : null);
    if (id) return `https://drive.google.com/uc?export=download&id=${encodeURIComponent(id)}`;
  }
  return url.href;
}
