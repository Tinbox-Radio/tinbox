import { signInMessage, type Challenge, type TokenReply } from "@tinbox/contract";
import { z } from "zod";

/**
 * How a box proves who it is.
 *
 * A box holds an Ed25519 key it made itself; the cloud holds the public half from the day the
 * box enrolled. To sign in, the box asks for a challenge, signs it and gets a token that lasts
 * under an hour. Challenges and tokens are not stored: each carries its own expiry and a seal
 * (HMAC-SHA-256) made with a key derived from the service's secret key, so only this service can
 * have made it. A box that is revoked is refused whatever token it holds, because every request
 * looks the box up.
 */

/** A box has this long to sign a challenge. */
export const CHALLENGE_SECONDS = 120;
/** "A stolen token expires within the hour." */
export const TOKEN_SECONDS = 50 * 60;
/** An enrolment code works for a day: long enough to drive to a mast with it. */
export const ENROL_CODE_HOURS = 24;

export interface BoxIdentity {
  boxId: string;
  orgId: string;
  /** The start of the public key the box signed in with: a token from before a new key is dead. */
  keyMark: string;
}

export interface BoxTokens {
  challenge(boxId: string, now: Date): Promise<Challenge>;
  /** Whether this service made the nonce, for this box, and it has not expired. */
  challengeStands(boxId: string, nonce: string, now: Date): Promise<boolean>;
  issue(identity: BoxIdentity, now: Date): Promise<TokenReply>;
  /** Who a token is for, or null when it is not ours or has expired. */
  read(token: string, now: Date): Promise<BoxIdentity | null>;
}

type Bytes = Uint8Array<ArrayBuffer>;
export type RandomBytes = (bytes: Bytes) => Bytes;

const KEY_BYTES = 32;
const utf8 = (text: string): Bytes => new Uint8Array(new TextEncoder().encode(text));
const fromBase64Url = (text: string): Bytes => new Uint8Array(Buffer.from(text, "base64url"));
const toBase64Url = (bytes: ArrayBuffer | Uint8Array): string =>
  Buffer.from(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)).toString("base64url");
const BASE64URL = /^[A-Za-z0-9_-]+$/;

const TokenPayload = z.strictObject({
  b: z.string().min(1),
  o: z.string().min(1),
  k: z.string().min(1),
  e: z.int().min(0),
});

const seconds = (now: Date): number => Math.floor(now.getTime() / 1000);

/** The first characters of a public key, as a token carries them. */
export const keyMarkOf = (publicKey: string): string => publicKey.slice(0, 12);

/**
 * Makes and reads challenges and tokens with a key derived from the service's secret key
 * (`TINBOX_SECRET_KEY`: 32 bytes in base64), so they hold on every instance of the API.
 */
export async function createBoxTokens(
  keyBase64: string,
  random: RandomBytes = (bytes) => crypto.getRandomValues(bytes),
): Promise<BoxTokens> {
  const raw = new Uint8Array(Buffer.from(keyBase64.trim(), "base64"));
  if (raw.byteLength !== KEY_BYTES) throw new Error("The secret key must be 32 bytes in base64.");
  const master = await crypto.subtle.importKey("raw", raw, "HKDF", false, ["deriveKey"]);
  const key = await crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(KEY_BYTES), info: utf8("tinbox box tokens v1") },
    master,
    { name: "HMAC", hash: "SHA-256", length: 256 },
    false,
    ["sign", "verify"],
  );

  const seal = async (text: string): Promise<string> => toBase64Url(await crypto.subtle.sign("HMAC", key, utf8(text)));
  const sealed = async (text: string, mac: string): Promise<boolean> =>
    BASE64URL.test(mac) && (await crypto.subtle.verify("HMAC", key, fromBase64Url(mac), utf8(text)));

  return {
    async challenge(boxId, now) {
      const expires = seconds(now) + CHALLENGE_SECONDS;
      const salt = toBase64Url(random(new Uint8Array(16)));
      const mac = await seal(`challenge\n${boxId}\n${expires}\n${salt}`);
      return { nonce: `c1.${expires}.${salt}.${mac}`, expiresAt: new Date(expires * 1000).toISOString() };
    },

    async challengeStands(boxId, nonce, now) {
      const [version, expires, salt, mac, ...more] = nonce.split(".");
      if (version !== "c1" || expires === undefined || salt === undefined || mac === undefined || more.length > 0) {
        return false;
      }
      if (!/^\d{1,12}$/.test(expires) || Number(expires) <= seconds(now)) return false;
      return sealed(`challenge\n${boxId}\n${expires}\n${salt}`, mac);
    },

    async issue(identity, now) {
      const expires = seconds(now) + TOKEN_SECONDS;
      const payload = toBase64Url(
        utf8(JSON.stringify({ b: identity.boxId, o: identity.orgId, k: identity.keyMark, e: expires })),
      );
      const mac = await seal(`token\n${payload}`);
      return { token: `t1.${payload}.${mac}`, expiresAt: new Date(expires * 1000).toISOString() };
    },

    async read(token, now) {
      const [version, payload, mac, ...more] = token.split(".");
      if (version !== "t1" || payload === undefined || mac === undefined || more.length > 0) return null;
      if (!BASE64URL.test(payload) || !(await sealed(`token\n${payload}`, mac))) return null;
      let json: unknown;
      try {
        json = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
      } catch {
        return null;
      }
      const parsed = TokenPayload.safeParse(json);
      if (!parsed.success || parsed.data.e <= seconds(now)) return null;
      return { boxId: parsed.data.b, orgId: parsed.data.o, keyMark: parsed.data.k };
    },
  };
}

/** Whether `signature` is the box's own over the challenge: Ed25519 with the key it enrolled. */
export async function signedByBox(
  publicKey: string,
  boxId: string,
  nonce: string,
  signature: string,
): Promise<boolean> {
  try {
    const key = await crypto.subtle.importKey("raw", fromBase64Url(publicKey), { name: "Ed25519" }, false, ["verify"]);
    return await crypto.subtle.verify(
      { name: "Ed25519" },
      key,
      fromBase64Url(signature),
      new Uint8Array(signInMessage(boxId, nonce)),
    );
  } catch {
    // A key or a signature that is not one: the answer is no, not an error of ours.
    return false;
  }
}

/** Whether the text is an Ed25519 public key a signature can be checked with. */
export async function isPublicKey(publicKey: string): Promise<boolean> {
  try {
    await crypto.subtle.importKey("raw", fromBase64Url(publicKey), { name: "Ed25519" }, false, ["verify"]);
    return true;
  } catch {
    return false;
  }
}

/**
 * The letters of an enrolment code. A code is typed at the box itself, on whatever keyboard is
 * plugged in there, and the box does not know which keyboard that is: these sixteen are in the
 * same place on a QWERTY, an AZERTY and a QWERTZ keyboard. There is no vowel among them, so a
 * code spells no word, and no digit, which an AZERTY keyboard has behind Shift.
 */
const CODE_LETTERS = "BCDFGHJKLNPRSTVX";
const CODE_SYMBOLS = 15;
const CODE_GROUP = 5;

/**
 * A new enrolment code, 60 bits, as a person reads it: `BKDFG HJXLN PRSTV`. The groups are
 * told apart by a space, the one key between letters that is the same on every keyboard.
 */
export function newEnrolCode(random: RandomBytes = (bytes) => crypto.getRandomValues(bytes)): string {
  const symbols = [...random(new Uint8Array(CODE_SYMBOLS))].map((byte) => CODE_LETTERS.charAt(byte % 16)).join("");
  const groups: string[] = [];
  for (let from = 0; from < symbols.length; from += CODE_GROUP) groups.push(symbols.slice(from, from + CODE_GROUP));
  return groups.join(" ");
}

/**
 * A code as it was typed, in the one spelling that is hashed: its letters in upper case.
 * Whatever else was typed among them (spaces, and what a keyboard the box does not know gave
 * for a dash) is passed over. Null when it cannot be a code.
 */
export function normaliseEnrolCode(typed: string): string | null {
  const text = typed.toUpperCase().replaceAll(/[^A-Z]/g, "");
  if (text.length !== CODE_SYMBOLS) return null;
  for (const symbol of text) if (!CODE_LETTERS.includes(symbol)) return null;
  return text;
}

/** What is kept of a code: its SHA-256, so the database alone enrols nobody. */
export async function hashEnrolCode(normalised: string): Promise<string> {
  return Buffer.from(await crypto.subtle.digest("SHA-256", utf8(`tinbox enrol v1\n${normalised}`))).toString("hex");
}
