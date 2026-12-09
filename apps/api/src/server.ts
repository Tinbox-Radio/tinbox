import { createApp } from "./app.ts";

const port = Number(process.env["PORT"] ?? 8080);
const server = Bun.serve({ port, fetch: createApp().fetch });
console.log(`tinbox api listening on ${server.url.href}`);
