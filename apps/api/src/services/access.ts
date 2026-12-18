import { createHash, timingSafeEqual } from "node:crypto";
import type { AccessReply, AccessRequest } from "@tinbox/contract";
import type { Db } from "@tinbox/db";
import { box, gate, station } from "@tinbox/db/schema";
import { and, eq, isNotNull, isNull, ne } from "drizzle-orm";
import type { BoxCaller } from "./boxes.ts";

/**
 * Reaching a box from afar (`POST /box/v1/access`, `POST /gate/v1/peers`).
 *
 * A box sits behind the station's router, so nobody can call it. Every box keeps a WireGuard
 * tunnel open to the gate, a machine of Tinbox's own, and its SSH listens only in that tunnel.
 * The people who look after boxes log in to the gate and go on from there; the keys they may
 * log in to a box with are the cloud's to say (`sshKeys`), so that a key that is taken away is
 * gone from every box within minutes.
 *
 * Every address in the tunnels lies in one unique local network of Tinbox's own. A box's
 * address follows from its id, so nothing is handed out or kept: the gate holds `::1`. The gate
 * does not pass anything on from one box to another, so a box reaches the gate and no other box.
 */
export const TUNNEL = {
  /** The first 64 bits of every address in the tunnels. */
  prefix: "fd5b:1f0e:7a3c:0",
  /** The gate's own address. */
  gateAddress: "fd5b:1f0e:7a3c::1",
} as const;

/** What the cloud knows of the gate and of who may log in to boxes, from its settings. */
export interface AccessSettings {
  /** Where the gate takes WireGuard (`TINBOX_GATE_ENDPOINT`); without it no box has a tunnel. */
  gateEndpoint?: string;
  /** What the gate signs in to `/gate/v1` with (`TINBOX_GATE_TOKEN`); without it nothing may. */
  gateToken?: string;
  /** The public keys that may log in to every box's SSH (`TINBOX_SUPPORT_SSH_KEYS`). */
  sshKeys: readonly string[];
}

/**
 * A box's address in the tunnels: the prefix, then 64 bits of the SHA-256 of its id with the
 * top bit set, so that no box ever has the gate's address (whose last 64 bits are 1).
 */
export function tunnelAddressOf(boxId: string): string {
  const hash = createHash("sha256").update(boxId).digest();
  const groups = [0, 2, 4, 6].map((at) => {
    const word = (hash[at] ?? 0) * 256 + (hash[at + 1] ?? 0);
    return (at === 0 ? word | 0x8000 : word).toString(16);
  });
  return `${TUNNEL.prefix}:${groups.join(":")}`;
}

/** Whether the gate's token is this one, in a time that does not tell how much of it was right. */
export function isGateToken(settings: AccessSettings, given: string): boolean {
  if (settings.gateToken === undefined) return false;
  const want = createHash("sha256").update(settings.gateToken).digest();
  const got = createHash("sha256").update(given).digest();
  return timingSafeEqual(want, got);
}

/**
 * Keeps the box's tunnel key and says how the box is reached now. A machine that was another
 * box before takes its key along: the box it was (in any organisation) loses it, since the gate
 * can hold a key for one box only.
 */
export async function giveAccess(
  db: Db,
  caller: BoxCaller,
  request: AccessRequest,
  settings: AccessSettings,
): Promise<AccessReply> {
  const gateKey = await db.withSystem("box-access", async (tx) => {
    await tx
      .update(box)
      .set({ tunnelKey: null })
      .where(and(eq(box.tunnelKey, request.tunnelKey), ne(box.id, caller.id)));
    await tx
      .update(box)
      .set({ tunnelKey: request.tunnelKey })
      .where(and(eq(box.orgId, caller.orgId), eq(box.id, caller.id)));
    const [row] = await tx.select({ publicKey: gate.publicKey }).from(gate).where(eq(gate.id, "gate"));
    return row?.publicKey ?? null;
  });
  const endpoint = settings.gateEndpoint;
  return {
    tunnel:
      endpoint === undefined || gateKey === null
        ? null
        : {
            address: tunnelAddressOf(caller.id),
            gate: { publicKey: gateKey, endpoint, address: TUNNEL.gateAddress },
          },
    sshKeys: [...settings.sshKeys],
  };
}

/** A box as the gate knows it. */
export interface Peer {
  boxId: string;
  tunnelKey: string;
  address: string;
  /** `<station>.<box>`, in lowercase letters, digits and dashes: for a person to find a box by. */
  label: string;
}

/**
 * Keeps the gate's key and lists every box it is to let in: enrolled, not taken away, and with a
 * tunnel key, in every organisation.
 */
export async function gatePeers(db: Db, gateKey: string, now: Date): Promise<Peer[]> {
  return db.withSystem("gate", async (tx) => {
    await tx
      .insert(gate)
      .values({ id: "gate", publicKey: gateKey, seenAt: now })
      .onConflictDoUpdate({ target: gate.id, set: { publicKey: gateKey, seenAt: now } });
    const rows = await tx
      .select({ id: box.id, tunnelKey: box.tunnelKey, name: box.name, station: station.slug })
      .from(box)
      .innerJoin(station, and(eq(station.orgId, box.orgId), eq(station.id, box.stationId)))
      .where(and(isNotNull(box.tunnelKey), isNotNull(box.enrolledAt), isNull(box.revokedAt)))
      .orderBy(box.id);
    return rows.flatMap((row) =>
      row.tunnelKey === null
        ? []
        : [
            {
              boxId: row.id,
              tunnelKey: row.tunnelKey,
              address: tunnelAddressOf(row.id),
              label: `${slug(row.station)}.${slug(row.name)}`,
            },
          ],
    );
  });
}

/** One line per box, as the gate's script reads them: `<box id> <tunnel key> <address> <label>`. */
export const peerLines = (peers: readonly Peer[]): string =>
  peers.map((p) => `${p.boxId} ${p.tunnelKey} ${p.address} ${p.label}\n`).join("");

function slug(text: string): string {
  const made = text
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/, "");
  return made === "" ? "box" : made;
}
