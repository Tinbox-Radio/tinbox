import { isIP } from "node:net";

/**
 * Which addresses Tinbox reads a feed from. A source is an address a customer typed, read by a
 * machine inside Tinbox's own network: without this check it could be pointed at that network
 * (a database, a cloud's metadata service, another customer's box) and made to fetch from it.
 * Only addresses on the public internet pass.
 */

type Bytes = readonly number[];

function parseV4(text: string): Bytes | null {
  const parts = text.split(".");
  if (parts.length !== 4) return null;
  const bytes = parts.map((part) => (/^\d{1,3}$/.test(part) ? Number(part) : Number.NaN));
  return bytes.every((byte) => byte >= 0 && byte <= 255) ? bytes : null;
}

/** The 16-bit groups on one side of "::", or of a whole address without it. */
function groupsOf(half: string): number[] | null {
  if (half === "") return [];
  const groups = half.split(":").map((group) => (/^[0-9a-f]{1,4}$/i.test(group) ? Number.parseInt(group, 16) : -1));
  return groups.every((group) => group >= 0) ? groups : null;
}

/** The 16 bytes of an IPv6 address in any of its spellings, with or without an IPv4 tail. */
function parseV6(text: string): Bytes | null {
  const zone = text.indexOf("%");
  let rest = zone === -1 ? text : text.slice(0, zone);
  const tail: number[] = [];
  const lastColon = rest.lastIndexOf(":");
  if (rest.includes(".")) {
    const v4 = parseV4(rest.slice(lastColon + 1));
    if (v4 === null) return null;
    tail.push(...v4);
    rest = `${rest.slice(0, lastColon)}:0:0`;
  }
  const halves = rest.split("::");
  if (halves.length > 2) return null;
  const head = groupsOf(halves[0] ?? "");
  const end = halves.length === 2 ? groupsOf(halves[1] ?? "") : [];
  if (head === null || end === null) return null;
  const missing = 8 - head.length - end.length;
  if (halves.length === 2 ? missing < 1 : missing !== 0) return null;
  const groups = [...head, ...Array.from({ length: missing }, () => 0), ...end];
  const bytes = groups.flatMap((group) => [group >> 8, group & 0xff]);
  if (tail.length === 4) bytes.splice(12, 4, ...tail);
  return bytes;
}

const startsWith = (bytes: Bytes, prefix: Bytes, bits: number): boolean => {
  for (let bit = 0; bit < bits; bit += 8) {
    const width = Math.min(8, bits - bit);
    const mask = (0xff << (8 - width)) & 0xff;
    if (((bytes[bit / 8] ?? 0) & mask) !== ((prefix[bit / 8] ?? 0) & mask)) return false;
  }
  return true;
};

/** IPv4 blocks that are not the public internet (RFC 6890 and its updates). */
const V4_NOT_PUBLIC: readonly (readonly [Bytes, number])[] = [
  [[0, 0, 0, 0], 8], // "this network"
  [[10, 0, 0, 0], 8], // private
  [[100, 64, 0, 0], 10], // shared address space (carrier NAT)
  [[127, 0, 0, 0], 8], // loopback
  [[169, 254, 0, 0], 16], // link-local: where clouds keep their metadata service
  [[172, 16, 0, 0], 12], // private
  [[192, 0, 0, 0], 24], // protocol assignments
  [[192, 0, 2, 0], 24], // documentation
  [[192, 88, 99, 0], 24], // 6to4 relays
  [[192, 168, 0, 0], 16], // private
  [[198, 18, 0, 0], 15], // benchmarking
  [[198, 51, 100, 0], 24], // documentation
  [[203, 0, 113, 0], 24], // documentation
  [[224, 0, 0, 0], 4], // multicast
  [[240, 0, 0, 0], 4], // reserved, and broadcast
];

const isPublicV4 = (bytes: Bytes): boolean => !V4_NOT_PUBLIC.some(([prefix, bits]) => startsWith(bytes, prefix, bits));

/** IPv6 blocks inside 2000::/3 that are not plain public addresses. */
const V6_NOT_PUBLIC: readonly (readonly [Bytes, number])[] = [
  [[0x20, 0x01, 0x00, 0x00], 23], // protocol assignments, Teredo among them
  [[0x20, 0x01, 0x0d, 0xb8], 32], // documentation
  [[0x20, 0x02], 16], // 6to4: an IPv4 address in disguise
  [[0x3f, 0xff, 0x00], 20], // documentation (3fff::/20)
];

function isPublicV6(bytes: Bytes): boolean {
  // ::ffff:a.b.c.d is IPv4 by another name.
  const mapped = startsWith(bytes, [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xff], 96);
  if (mapped) return isPublicV4(bytes.slice(12));
  // Only global unicast (2000::/3) is public: loopback, link-local, unique local, multicast and
  // every translation prefix lie outside it.
  if (!startsWith(bytes, [0x20], 3)) return false;
  return !V6_NOT_PUBLIC.some(([prefix, bits]) => startsWith(bytes, prefix, bits));
}

/** Is this IP address (not a name) one on the public internet? Anything unreadable is not. */
export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) {
    const bytes = parseV4(address);
    return bytes !== null && isPublicV4(bytes);
  }
  if (family === 6) {
    const bytes = parseV6(address);
    return bytes !== null && isPublicV6(bytes);
  }
  return false;
}
