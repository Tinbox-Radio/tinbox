import { BOX_API_PREFIX, OutboxBatch, type OutboxAck } from "@tinbox/contract";
import { Hono } from "hono";

/**
 * The API as a plain Hono app with no I/O at import time, so tests call
 * app.request() directly. server.ts is the only file that listens.
 */
export function createApp() {
  const app = new Hono();

  app.get("/health", (c) => c.json({ ok: true }));

  const box = new Hono();

  // Scaffold: validates against the contract and acknowledges. Persistence comes with packages/db.
  box.post("/outbox", async (c) => {
    const parsed = OutboxBatch.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid_batch", issues: parsed.error.issues }, 400);
    const highestSeq = Math.max(...parsed.data.entries.map((e) => e.seq));
    const ack: OutboxAck = { highestSeq };
    return c.json(ack);
  });

  app.route(BOX_API_PREFIX, box);
  return app;
}
