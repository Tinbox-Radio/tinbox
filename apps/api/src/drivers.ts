import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { parseDriver, type Driver } from "@tinbox/monitoring";

/**
 * The device drivers Tinbox knows: one YAML file per model in the repository's `drivers/`
 * folder, read once when the service starts. A file that is not a driver stops the start, with
 * the file's name and what is wrong with it: a driver that half works would read a transmitter
 * wrong and say nothing.
 */
export type Drivers = ReadonlyMap<string, Driver>;

export const DRIVERS_FOLDER = join(import.meta.dir, "..", "..", "..", "drivers");

const SUFFIX = ".yaml";

export class DriverError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "DriverError";
  }
}

/** One driver file's text made a driver; `fileId` is the file's name without `.yaml`. */
export function readDriver(text: string, fileId: string): Driver {
  let content: unknown;
  try {
    content = Bun.YAML.parse(text);
  } catch (cause) {
    throw new DriverError(`Driver ${fileId} is not YAML.`, { cause });
  }
  const parsed = parseDriver(content, fileId);
  if (!parsed.ok) throw new DriverError(`Driver ${fileId} cannot be used:\n  ${parsed.problems.join("\n  ")}`);
  return parsed.driver;
}

/** Every driver in a folder, by its id, in the order of their names. */
export async function loadDrivers(folder: string = DRIVERS_FOLDER): Promise<Drivers> {
  const names = (await readdir(folder)).filter((name) => name.endsWith(SUFFIX)).toSorted();
  const files = await Promise.all(
    names.map(async (name) => ({
      id: name.slice(0, -SUFFIX.length),
      text: await readFile(join(folder, name), "utf8"),
    })),
  );
  return new Map(files.map((file) => [file.id, readDriver(file.text, file.id)]));
}
