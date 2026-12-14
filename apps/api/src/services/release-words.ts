/**
 * What `release-system.ts` is told on its command line, checked: a bundle and its version, or a
 * version to withdraw. Apart from the script so that it can be tried without a database.
 */
import { parseArgs } from "node:util";
import { SystemVersion } from "@tinbox/contract";
import { z } from "zod";

// A word not given is left out of what parseArgs returns: `optional()`, or Zod asks for the key.
const Words = z.union([
  z.object({ bundle: z.string().min(1), version: SystemVersion, withdraw: z.undefined().optional() }),
  z.object({ withdraw: SystemVersion, bundle: z.undefined().optional(), version: z.undefined().optional() }),
]);

export type ReleaseWords = { release: { bundle: string; version: string } } | { withdraw: string };

/** The words, or null when they are neither a bundle with its version nor a version to withdraw. */
export function releaseWords(args: string[]): ReleaseWords | null {
  let values: Record<string, unknown>;
  try {
    values = parseArgs({
      args,
      options: { bundle: { type: "string" }, version: { type: "string" }, withdraw: { type: "string" } },
    }).values;
  } catch {
    return null;
  }
  const words = Words.safeParse(values);
  if (!words.success) return null;
  if (words.data.withdraw !== undefined) return { withdraw: words.data.withdraw };
  if (words.data.bundle === undefined || words.data.version === undefined) return null;
  return { release: { bundle: words.data.bundle, version: words.data.version } };
}
