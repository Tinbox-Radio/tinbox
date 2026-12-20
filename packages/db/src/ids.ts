/**
 * Ids are `<prefix>_<26 chars>`: a ULID in lower case (48 bits of milliseconds, then 80 random
 * bits, Crockford base 32). They sort by creation time, are safe in URLs and say what they name.
 * The app makes every id; the database never does, so a row's id is known before it is written.
 */
export const ID_PREFIXES = {
  org: "org",
  station: "stn",
  user: "usr",
  session: "ses",
  account: "acc",
  verification: "ver",
  invitation: "inv",
  box: "box",
  media: "med",
  item: "itm",
  artist: "art",
  category: "cat",
  dayPart: "dpt",
  attribute: "atr",
  attributeValue: "atv",
  feed: "fed",
  feedEdition: "edn",
  breakType: "brk",
  clock: "clk",
  clockElement: "cel",
  dayTemplate: "dtp",
  scheduleHour: "shr",
  scheduleEntry: "sen",
  play: "ply",
  sector: "sec",
  advertiser: "adv",
  campaign: "cmp",
  campaignRule: "crl",
  adSource: "ads",
  adPlacement: "apl",
  alert: "alr",
  alertNotice: "ntc",
  stream: "str",
  device: "dev",
  waitlist: "wtl",
} as const;

export type IdKind = keyof typeof ID_PREFIXES;

const ALPHABET = "0123456789abcdefghjkmnpqrstvwxyz";
const TIME_CHARS = 10;
const RANDOM_BYTES = 10;

export interface IdSource {
  /** Milliseconds since the Unix epoch. */
  now(): number;
  /** Fills and returns the given array with random bytes. */
  random(bytes: Uint8Array): Uint8Array;
}

export const systemIdSource: IdSource = {
  now: () => Date.now(),
  random: (bytes) => crypto.getRandomValues(bytes),
};

function encodeTime(ms: number): string {
  if (!Number.isSafeInteger(ms) || ms < 0 || ms >= 2 ** 48) throw new RangeError(`time out of range for an id: ${ms}`);
  let out = "";
  let rest = ms;
  for (let i = 0; i < TIME_CHARS; i++) {
    out = ALPHABET.charAt(rest % 32) + out;
    rest = Math.floor(rest / 32);
  }
  return out;
}

/** 80 bits as 16 base-32 characters, 5 bits at a time. */
function encodeRandom(bytes: Uint8Array): string {
  let out = "";
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += ALPHABET.charAt((buffer >>> bits) & 31);
    }
    buffer &= (1 << bits) - 1;
  }
  return out;
}

export function newId(kind: IdKind, source: IdSource = systemIdSource): string {
  const random = source.random(new Uint8Array(RANDOM_BYTES));
  return `${ID_PREFIXES[kind]}_${encodeTime(source.now())}${encodeRandom(random)}`;
}

const ID_BODY = /^[0-9a-hjkmnp-tv-z]{26}$/;

export function isId(kind: IdKind, value: string): boolean {
  const prefix = `${ID_PREFIXES[kind]}_`;
  return value.startsWith(prefix) && ID_BODY.test(value.slice(prefix.length));
}
