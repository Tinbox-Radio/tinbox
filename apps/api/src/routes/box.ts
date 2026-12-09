import { OutboxBatch, type OutboxAck } from "@tinbox/contract";
import { Hono } from "hono";

/** Box endpoints (`/box/v1`). Scaffold: validates against the contract and acknowledges. */
export const boxRoutes = () =>
  new Hono().post("/outbox", async (c) => {
    const parsed = OutboxBatch.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "invalid_batch", issues: parsed.error.issues }, 400);
    const highestSeq = Math.max(...parsed.data.entries.map((e) => e.seq));
    const ack: OutboxAck = { highestSeq };
    return c.json(ack);
  });
