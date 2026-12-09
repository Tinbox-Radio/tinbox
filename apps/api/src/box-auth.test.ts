import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { EnrolRequest, TokenRequest } from "@tinbox/contract";
import {
  CHALLENGE_SECONDS,
  createBoxTokens,
  hashEnrolCode,
  isPublicKey,
  keyMarkOf,
  newEnrolCode,
  normaliseEnrolCode,
  signedByBox,
  TOKEN_SECONDS,
} from "./box-auth.ts";
import { newBoxKey } from "./testing.ts";

const KEY = Buffer.alloc(32, 7).toString("base64");
const OTHER_KEY = Buffer.alloc(32, 8).toString("base64");
const NOW = new Date("2027-01-11T06:00:00Z");
const later = (seconds: number): Date => new Date(NOW.getTime() + seconds * 1000);
const BOX = "box_01jeb7k4tq9v3m2x8c5n0p6r1a";
const OTHER_BOX = "box_01jeb7k4tq9v3m2x8c5n0p6r2b";
const fixture = (name: string): unknown =>
  JSON.parse(readFileSync(join(import.meta.dir, `../../../packages/contract/fixtures/${name}.json`), "utf8"));

describe("a challenge", () => {
  test("stands for the box it was made for, until it expires", async () => {
    const tokens = await createBoxTokens(KEY);
    const challenge = await tokens.challenge(BOX, NOW);
    expect(challenge.expiresAt).toBe(later(CHALLENGE_SECONDS).toISOString());
    expect(await tokens.challengeStands(BOX, challenge.nonce, NOW)).toBe(true);
    expect(await tokens.challengeStands(BOX, challenge.nonce, later(CHALLENGE_SECONDS - 1))).toBe(true);
    expect(await tokens.challengeStands(BOX, challenge.nonce, later(CHALLENGE_SECONDS))).toBe(false);
    expect(await tokens.challengeStands(OTHER_BOX, challenge.nonce, NOW)).toBe(false);
  });

  test("is different every time", async () => {
    const tokens = await createBoxTokens(KEY);
    const first = await tokens.challenge(BOX, NOW);
    const second = await tokens.challenge(BOX, NOW);
    expect(second.nonce).not.toBe(first.nonce);
  });

  test("does not stand when it was changed, or made with another key", async () => {
    const tokens = await createBoxTokens(KEY);
    const { nonce } = await tokens.challenge(BOX, NOW);
    const [version = "", expires = "", salt = "", mac = ""] = nonce.split(".");
    const longer = `${version}.${Number(expires) + 3600}.${salt}.${mac}`;
    expect(await tokens.challengeStands(BOX, longer, NOW)).toBe(false);
    expect(await tokens.challengeStands(BOX, `${version}.${expires}.${salt}.AAAA`, NOW)).toBe(false);
    expect(await tokens.challengeStands(BOX, `${version}.${expires}.${salt}.not base64!`, NOW)).toBe(false);
    expect(await tokens.challengeStands(BOX, `${nonce}.more`, NOW)).toBe(false);
    expect(await tokens.challengeStands(BOX, "", NOW)).toBe(false);
    const others = await createBoxTokens(OTHER_KEY);
    expect(await others.challengeStands(BOX, nonce, NOW)).toBe(false);
  });
});

describe("a token", () => {
  const identity = { boxId: BOX, orgId: "org_01jeb7k4tq9v3m2x8c5n0p6r0z", keyMark: "11qYAYKxCrfV" };

  test("says who it is for, until it expires", async () => {
    const tokens = await createBoxTokens(KEY);
    const reply = await tokens.issue(identity, NOW);
    expect(reply.expiresAt).toBe(later(TOKEN_SECONDS).toISOString());
    expect(await tokens.read(reply.token, NOW)).toEqual(identity);
    expect(await tokens.read(reply.token, later(TOKEN_SECONDS - 1))).toEqual(identity);
    expect(await tokens.read(reply.token, later(TOKEN_SECONDS))).toBeNull();
  });

  test("is refused when it was changed, is not one, or was made with another key", async () => {
    const tokens = await createBoxTokens(KEY);
    const { token } = await tokens.issue(identity, NOW);
    const [version = "", payload = "", mac = ""] = token.split(".");
    const forged = Buffer.from(
      JSON.stringify({ b: OTHER_BOX, o: identity.orgId, k: identity.keyMark, e: 9e9 }),
    ).toString("base64url");
    expect(await tokens.read(`${version}.${forged}.${mac}`, NOW)).toBeNull();
    expect(await tokens.read(`${version}.${payload}.`, NOW)).toBeNull();
    expect(await tokens.read(`t2.${payload}.${mac}`, NOW)).toBeNull();
    expect(await tokens.read("", NOW)).toBeNull();
    expect(await tokens.read("Bearer", NOW)).toBeNull();
    const others = await createBoxTokens(OTHER_KEY);
    expect(await others.read(token, NOW)).toBeNull();
  });

  test("a challenge is never taken for a token, nor a token for a challenge", async () => {
    const tokens = await createBoxTokens(KEY);
    const { nonce } = await tokens.challenge(BOX, NOW);
    const { token } = await tokens.issue(identity, NOW);
    expect(await tokens.read(nonce, NOW)).toBeNull();
    expect(await tokens.challengeStands(BOX, token, NOW)).toBe(false);
  });

  test("the secret key must be 32 bytes", async () => {
    expect(createBoxTokens(Buffer.alloc(16).toString("base64"))).rejects.toThrow("32 bytes");
  });
});

describe("a box's signature", () => {
  test("holds for its own key, box and challenge, and for nothing else", async () => {
    const box = newBoxKey();
    const stranger = newBoxKey();
    const signature = box.sign(BOX, "the nonce as it came");
    expect(await signedByBox(box.publicKey, BOX, "the nonce as it came", signature)).toBe(true);
    expect(await signedByBox(box.publicKey, OTHER_BOX, "the nonce as it came", signature)).toBe(false);
    expect(await signedByBox(box.publicKey, BOX, "another nonce", signature)).toBe(false);
    expect(await signedByBox(stranger.publicKey, BOX, "the nonce as it came", signature)).toBe(false);
  });

  test("the contract's golden key and signature are a pair: what the Rust agent signs, the cloud takes", async () => {
    // box/crates/agent signs the same challenge with the same key (the bytes 1 to 32) and must
    // get this very signature.
    const enrol = EnrolRequest.parse(fixture("EnrolRequest"));
    const token = TokenRequest.parse(fixture("TokenRequest"));
    expect(await signedByBox(enrol.publicKey, token.boxId, token.nonce, token.signature)).toBe(true);
    expect(await signedByBox(enrol.publicKey, OTHER_BOX, token.nonce, token.signature)).toBe(false);
  });

  test("what is not a key or not a signature is refused, not an error", async () => {
    const box = newBoxKey();
    const signature = box.sign(BOX, "nonce nonce nonce");
    expect(await signedByBox("short", BOX, "nonce nonce nonce", signature)).toBe(false);
    expect(await signedByBox(box.publicKey, BOX, "nonce nonce nonce", "AAAA")).toBe(false);
    expect(await isPublicKey(box.publicKey)).toBe(true);
    expect(await isPublicKey("AAAA")).toBe(false);
    expect(keyMarkOf(box.publicKey)).toBe(box.publicKey.slice(0, 12));
  });
});

describe("an enrolment code", () => {
  test("is twelve symbols in three groups, without letters that read as digits", () => {
    const bytes = Uint8Array.from({ length: 12 }, (_, index) => index * 21);
    const code = newEnrolCode((into) => {
      into.set(bytes);
      return into;
    });
    expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
    expect(newEnrolCode()).not.toBe(newEnrolCode());
  });

  test("is read the same however it is typed", () => {
    expect(normaliseEnrolCode("K7QD-M2XP-9RTA")).toBe("K7QDM2XP9RTA");
    expect(normaliseEnrolCode(" k7qd m2xp 9rta ")).toBe("K7QDM2XP9RTA");
    expect(normaliseEnrolCode("k7qdm2xp9rta")).toBe("K7QDM2XP9RTA");
    // O is zero, I and L are one: the code has none of those letters.
    expect(normaliseEnrolCode("OIL0-1100-OOOO")).toBe("011011000000");
  });

  test("is refused when it cannot be one", () => {
    expect(normaliseEnrolCode("K7QD-M2XP")).toBeNull();
    expect(normaliseEnrolCode("K7QD-M2XP-9RTA-0000")).toBeNull();
    expect(normaliseEnrolCode("K7QD-M2XP-9RT!")).toBeNull();
    expect(normaliseEnrolCode("K7QD-M2XP-9RTU")).toBeNull();
  });

  test("is kept as a hash only", async () => {
    const hash = await hashEnrolCode("K7QDM2XP9RTA");
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(await hashEnrolCode("K7QDM2XP9RTA")).toBe(hash);
    expect(await hashEnrolCode("K7QDM2XP9RTB")).not.toBe(hash);
  });
});
