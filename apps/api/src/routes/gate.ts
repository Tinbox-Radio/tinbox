import { TunnelKey } from "@tinbox/contract";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import type { AppDeps } from "../deps.ts";
import { jsonBody, notFound, refused, unauthenticated } from "../http.ts";
import { gatePeers, isGateToken, peerLines } from "../services/access.ts";

/** Where the gate's requests go. */
export const GATE_API_PREFIX = "/gate/v1";

/** The gate's own request: its key, as `wg pubkey` prints it. */
const PeersRequest = z.strictObject({ publicKey: TunnelKey });

/**
 * What the gate calls (`/gate/v1`), with `Authorization: Bearer <TINBOX_GATE_TOKEN>`. Where the
 * cloud has no gate token nothing here exists.
 *
 * `POST /peers` tells the gate's key and answers every box it is to let in, one a line
 * (`peerLines`): plain text, so that the gate's small script needs nothing to read it.
 */
export const gateRoutes = (deps: AppDeps) =>
  new Hono().post(
    "/peers",
    async (c, next) => {
      if (deps.access.gateToken === undefined) throw notFound();
      const token = /^Bearer (\S+)$/.exec(c.req.header("authorization") ?? "")?.[1];
      if (token === undefined || !isGateToken(deps.access, token)) throw unauthenticated();
      await next();
    },
    bodyLimit({
      maxSize: 1024,
      onError: () => {
        throw refused("too_large", "The request is too large.");
      },
    }),
    jsonBody(PeersRequest),
    async (c) => {
      const peers = await gatePeers(deps.db, c.req.valid("json").publicKey, deps.now());
      return c.text(peerLines(peers), 200, { "cache-control": "no-store" });
    },
  );
