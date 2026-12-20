/**
 * Makes the website's pictures and clips of the app anew (`media/media.e2e.ts`): builds the
 * web app, takes them all in Chromium against the real API on a test database (`bun run db:up`
 * first), and writes `public/media/media.json` with every picture's size. Needs ffmpeg for the
 * clips. Commit what it writes.
 */
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { APP_LANGS } from "../src/locales/index.ts";
import { MEDIA_NAMES, picturePath, type MediaManifest, type MediaName } from "../src/media.ts";

const root = join(import.meta.dir, "..");
const run = async (command: string[], cwd: string): Promise<void> => {
  const child = Bun.spawn(command, { cwd, stdout: "inherit", stderr: "inherit" });
  if ((await child.exited) !== 0) throw new Error(`${command.join(" ")} failed`);
};

/** A PNG's size in px, from its header. */
export function pngSize(bytes: Uint8Array): { width: number; height: number } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 24 || view.getUint32(12) !== 0x49484452) throw new Error("not a PNG");
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

/** What media.json says: each picture's size as the page lays it out (taken at twice the pixels). */
export async function measureMedia(publicDir: string): Promise<MediaManifest> {
  const manifest: MediaManifest = {};
  for (const lang of APP_LANGS) {
    const sizes: Partial<Record<MediaName, { width: number; height: number }>> = {};
    for (const name of MEDIA_NAMES) {
      const size = pngSize(new Uint8Array(await readFile(join(publicDir, picturePath(lang, name, "light")))));
      sizes[name] = { width: size.width / 2, height: size.height / 2 };
    }
    manifest[lang] = sizes;
  }
  return manifest;
}

if (import.meta.main) {
  if (Bun.which("ffmpeg") === null) throw new Error("The clips need ffmpeg: install it first.");
  await run(["bun", "run", "--filter", "@tinbox/web", "build"], join(root, "..", ".."));
  await run(["bunx", "playwright", "test", "-c", "media/playwright.config.ts"], root);
  const manifest = await measureMedia(join(root, "public"));
  await writeFile(join(root, "public", "media", "media.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  process.stdout.write("public/media is made anew: commit it\n");
}
