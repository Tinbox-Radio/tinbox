import { isIP } from "node:net";
import { isPublicAddress } from "@tinbox/bulletins/ingest";
import { z } from "zod";

/** Bodies of a station's public streams: the addresses Tinbox listens to from outside. */

const parsed = (text: string): URL | null => (URL.canParse(text) ? new URL(text) : null);
const bare = (hostname: string): string =>
  hostname.startsWith("[") && hostname.endsWith("]") ? hostname.slice(1, -1) : hostname;

/**
 * The address a listener opens. A name is checked each time it is listened to (it may lead
 * anywhere by then); an address given as a number is refused here already when it is not on
 * the public internet, so nobody waits for a look to learn it.
 */
const StreamAddress = z
  .string()
  .trim()
  .max(2000)
  .superRefine((text, ctx) => {
    const url = parsed(text);
    if (url === null || (url.protocol !== "http:" && url.protocol !== "https:") || url.hostname === "") {
      ctx.addIssue({ code: "custom", message: "Must be a web address that starts with http:// or https://." });
    } else if (url.username !== "" || url.password !== "") {
      ctx.addIssue({ code: "custom", message: "Leave the name and password out: a public stream has none." });
    } else if (url.port === "0") {
      ctx.addIssue({ code: "custom", message: "Port 0 is not a port a stream can be on." });
    } else if (isIP(bare(url.hostname)) !== 0 && !isPublicAddress(bare(url.hostname))) {
      ctx.addIssue({ code: "custom", message: "This address is not on the public internet." });
    }
  })
  .transform((text) => parsed(text)?.href ?? text);

const StreamName = z.string().trim().min(1).max(80);

/** How often Tinbox listens, in seconds. Half a minute finds a stream that went off within two minutes. */
const CheckEvery = z.int().min(15).max(3600);

export const NewStreamBody = z.strictObject({
  name: StreamName,
  url: StreamAddress,
  checkEveryS: CheckEvery.default(30),
});

export const StreamChangeBody = z
  .strictObject({
    name: StreamName.optional(),
    url: StreamAddress.optional(),
    checkEveryS: CheckEvery.optional(),
    /** An archived stream is not listened to; its alert, if one is open, ends. */
    archived: z.boolean().optional(),
  })
  .refine((change) => Object.values(change).some((value) => value !== undefined), {
    message: "Give something to change.",
  });

export type NewStreamBody = z.infer<typeof NewStreamBody>;
export type StreamChangeBody = z.infer<typeof StreamChangeBody>;
