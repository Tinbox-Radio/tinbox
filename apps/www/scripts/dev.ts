/**
 * The website on http://localhost:4700, built again whenever a file under `src/` changes
 * (reload the page to see it). The waitlist form goes to a local API (`bun run dev:api`, with
 * TINBOX_SITE_URL=http://localhost:4700).
 */
import { watch } from "node:fs";
import { join } from "node:path";
import { buildSite } from "./build.ts";

const port = Number(process.env["PORT"] ?? "4700");
const root = join(import.meta.dir, "..");
const dist = join(root, "dist");
const options = {
  siteUrl: `http://localhost:${port}`,
  apiUrl: process.env["TINBOX_API_URL"] ?? "http://127.0.0.1:8080",
  quiet: true,
};

await buildSite(options);
let again: ReturnType<typeof setTimeout> | null = null;
const watcher = watch(join(root, "src"), { recursive: true }, () => {
  if (again !== null) clearTimeout(again);
  again = setTimeout(() => {
    again = null;
    buildSite(options).then(
      () => process.stdout.write("built again\n"),
      (error: unknown) => process.stderr.write(`${String(error)}\n`),
    );
  }, 150);
});

const server = Bun.serve({
  port,
  async fetch(request) {
    const path = decodeURIComponent(new URL(request.url).pathname);
    if (path.includes("..")) return new Response("Not found", { status: 404 });
    const file = Bun.file(join(dist, path.endsWith("/") ? `${path}index.html` : path));
    return (await file.exists()) ? new Response(file) : new Response("Not found", { status: 404 });
  },
});
process.stdout.write(`the website is at http://localhost:${port}\n`);

const stop = (): void => {
  watcher.close();
  if (again !== null) clearTimeout(again);
  void server.stop(true);
};
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
