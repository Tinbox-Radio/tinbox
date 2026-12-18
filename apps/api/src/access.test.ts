import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { generateKeyPairSync } from "node:crypto";
import { AccessReply, Challenge, TokenReply } from "@tinbox/contract";
import { z } from "zod";
import { TUNNEL, tunnelAddressOf } from "./services/access.ts";
import { createTestApp, newBoxKey, type Person, type Reply, type TestApp } from "./testing.ts";

const AGENT = "2027.1.0";
const GATE_TOKEN = "gate-token-gate-token-gate-token-0123456789";
const ENDPOINT = "203.0.113.7:51820";
const SUPPORT = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIGkJ6Ex0oCq5DfZrgCmZ4T6bTzJ7mqtxJq5n0Zp8m3Qe support@tinbox";
const Id = z.object({ id: z.string() });
const Made = z.object({ box: Id, code: z.string() });

/** A WireGuard public key as `wg pubkey` prints it. */
const tunnelKey = (): string => {
  const jwk = generateKeyPairSync("x25519").publicKey.export({ format: "jwk" });
  return Buffer.from(z.string().parse(jwk.x), "base64url").toString("base64");
};

const made = (reply: Reply): string => {
  expect(reply.status).toBe(201);
  return Id.parse(reply.body).id;
};

describe("reaching a box from afar", () => {
  let api: TestApp;
  let orgId: string;
  let owner: Person;
  let main: string;

  const signIn = async (boxId: string, key: ReturnType<typeof newBoxKey>): Promise<string> => {
    const { nonce } = Challenge.parse(await (await api.box("POST", "/challenge", { body: { boxId } })).json());
    const reply = await api.box("POST", "/token", {
      body: { boxId, nonce, signature: key.sign(boxId, nonce), agentVersion: AGENT },
    });
    expect(reply.status).toBe(200);
    return TokenReply.parse(await reply.json()).token;
  };
  const newBox = async (name: string, org = orgId, person = owner, station = main) => {
    const reply = await api.call("POST", `/api/orgs/${org}/stations/${station}/boxes`, {
      cookie: person.cookie,
      body: { name },
    });
    expect(reply.status).toBe(201);
    const { box, code } = Made.parse(reply.body);
    const key = newBoxKey();
    expect(
      (await api.box("POST", "/enrol", { body: { code, publicKey: key.publicKey, agentVersion: AGENT } })).status,
    ).toBe(200);
    return { id: box.id, token: await signIn(box.id, key) };
  };
  const access = async (token: string, key: string): Promise<AccessReply> => {
    const reply = await api.box("POST", "/access", { token, body: { tunnelKey: key } });
    expect(reply.status).toBe(200);
    return AccessReply.parse(await reply.json());
  };
  const gate = (key: string, token = GATE_TOKEN) =>
    api.app.request("/gate/v1/peers", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ publicKey: key }),
    });
  const peers = async (key: string): Promise<string[]> => {
    const reply = await gate(key);
    expect(reply.status).toBe(200);
    expect(reply.headers.get("content-type")).toStartWith("text/plain");
    return (await reply.text()).split("\n").filter((line) => line !== "");
  };

  beforeAll(async () => {
    api = await createTestApp({ access: { gateEndpoint: ENDPOINT, gateToken: GATE_TOKEN, sshKeys: [SUPPORT] } });
    const org = await api.newOrg("dune");
    orgId = org.orgId;
    owner = org.owner;
    main = made(
      await api.call("POST", `/api/orgs/${orgId}/stations`, {
        cookie: owner.cookie,
        body: { name: "Radio Dune", slug: "dune-fm", timezone: "Europe/Brussels" },
      }),
    );
  });

  afterAll(async () => {
    await api.dispose();
  });

  test("a box's address in the tunnels follows from its id, and is never the gate's", () => {
    const a = tunnelAddressOf("box_a");
    expect(tunnelAddressOf("box_a")).toBe(a);
    expect(tunnelAddressOf("box_b")).not.toBe(a);
    expect(a).toStartWith(`${TUNNEL.prefix}:`);
    expect(a.split(":")).toHaveLength(8);
    // The top bit of the box's part is set.
    expect(Number.parseInt(a.split(":")[4] ?? "", 16)).toBeGreaterThanOrEqual(0x8000);
    expect(a).not.toBe(TUNNEL.gateAddress);
  });

  test("before the gate told its key a box gets no tunnel, only who may log in", async () => {
    const rack = await newBox("Rack");
    expect(await access(rack.token, tunnelKey())).toEqual({ tunnel: null, sshKeys: [SUPPORT] });
  });

  test("once the gate told its key, a box gets its tunnel, and the gate lists the box", async () => {
    const gateKey = tunnelKey();
    const studio = await newBox("Studio B");
    const key = tunnelKey();
    expect(await peers(gateKey)).not.toContainEqual(expect.stringContaining(studio.id));
    expect(await access(studio.token, key)).toEqual({
      tunnel: {
        address: tunnelAddressOf(studio.id),
        gate: { publicKey: gateKey, endpoint: ENDPOINT, address: TUNNEL.gateAddress },
      },
      sshKeys: [SUPPORT],
    });
    expect(await peers(gateKey)).toContain(`${studio.id} ${key} ${tunnelAddressOf(studio.id)} dune-fm.studio-b`);
  });

  test("a gate made anew tells another key, and boxes take it at their next ask", async () => {
    const box = await newBox("Spare");
    await peers(tunnelKey());
    const newer = tunnelKey();
    await peers(newer);
    expect((await access(box.token, tunnelKey())).tunnel?.gate.publicKey).toBe(newer);
  });

  test("a machine made another box takes its key along, in any organisation", async () => {
    const gateKey = tunnelKey();
    const key = tunnelKey();
    const before = await newBox("Before");
    await access(before.token, key);
    const cove = await api.newOrg("cove");
    const coveStation = made(
      await api.call("POST", `/api/orgs/${cove.orgId}/stations`, {
        cookie: cove.owner.cookie,
        body: { name: "Cove", slug: "cove", timezone: "Europe/Brussels" },
      }),
    );
    const after = await newBox("After", cove.orgId, cove.owner, coveStation);
    await access(after.token, key);
    const listed = await peers(gateKey);
    expect(listed.filter((line) => line.includes(key))).toEqual([
      `${after.id} ${key} ${tunnelAddressOf(after.id)} cove.after`,
    ]);
  });

  test("a box whose access was taken away is no peer of the gate any more", async () => {
    const gateKey = tunnelKey();
    const gone = await newBox("Gone");
    await access(gone.token, tunnelKey());
    expect((await peers(gateKey)).some((line) => line.startsWith(`${gone.id} `))).toBe(true);
    const removed = await api.call("DELETE", `/api/orgs/${orgId}/stations/${main}/boxes/${gone.id}`, {
      cookie: owner.cookie,
    });
    expect(removed.status).toBeLessThan(300);
    expect((await peers(gateKey)).some((line) => line.startsWith(`${gone.id} `))).toBe(false);
  });

  test("a key that is not a WireGuard key is refused, and only a box may ask", async () => {
    const box = await newBox("Odd");
    expect((await api.box("POST", "/access", { token: box.token, body: { tunnelKey: "nope" } })).status).toBe(400);
    expect((await api.box("POST", "/access", { body: { tunnelKey: tunnelKey() } })).status).toBe(401);
  });

  test("only the gate's token lets the gate in, and a cloud without one has no gate", async () => {
    expect((await gate(tunnelKey(), "wrong-token-wrong-token-wrong-token-000")).status).toBe(401);
    const plain = await api.app.request("/gate/v1/peers", { method: "POST", body: "{}" });
    expect(plain.status).toBe(401);
    expect((await gate("not a key")).status).toBe(400);

    const bare = await createTestApp();
    try {
      const reply = await bare.app.request("/gate/v1/peers", {
        method: "POST",
        headers: { authorization: `Bearer ${GATE_TOKEN}`, "content-type": "application/json" },
        body: JSON.stringify({ publicKey: tunnelKey() }),
      });
      expect(reply.status).toBe(404);
      expect(bare.errors).toEqual([]);
    } finally {
      await bare.dispose();
    }
  });

  test("nothing in this file became a 500", () => {
    expect(api.errors).toEqual([]);
  });
});
