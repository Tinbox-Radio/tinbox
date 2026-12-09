import { isIP } from "node:net";
import { z } from "zod";

/** Bodies of a station's devices: what its box reads over the station's own network. */

/**
 * Why an address cannot be a device's, or null when it can. A device is named by its IP address
 * on the box's network: a name would need a name server the box may not reach when the line is
 * down, which is when its readings matter most.
 */
export function addressProblem(host: string): string | null {
  const family = isIP(host);
  if (family === 0) return "Give the device's IP address, such as 192.168.1.101.";
  if (family === 4) {
    const first = Number(host.split(".")[0]);
    if (first === 0 || first >= 224) return "This is not an address a device can have.";
    if (first === 127) return "This address is the box itself.";
    return null;
  }
  const lower = host.toLowerCase();
  if (lower.includes(".")) return "Give this address in its short form, such as 192.168.1.101.";
  if (lower.startsWith("ff")) return "This is not an address a device can have.";
  // Every spelling of "nowhere" (::) and of "this machine" (::1) is zeros with at most a last 1.
  if (/^[0:]*1?$/.test(lower))
    return lower.endsWith("1") ? "This address is the box itself." : "This is not an address a device can have.";
  return null;
}

const DeviceAddress = z
  .string()
  .trim()
  .max(45)
  .superRefine((host, ctx) => {
    const problem = addressProblem(host);
    if (problem !== null) ctx.addIssue({ code: "custom", message: problem });
  });

const DeviceName = z.string().trim().min(1).max(80);
const DriverId = z.string().regex(/^[a-z0-9][a-z0-9-]{1,62}$/);
const Port = z.int().min(1).max(65_535);

/**
 * What the device asks before it answers. Kept exactly as typed, so a space at either end is
 * refused here: it would be invisible, and the device would never answer.
 */
const Community = z
  .string()
  .min(1)
  .max(255)
  .regex(/^[ -~]+$/, { message: "Use letters, digits and signs only." })
  .refine((text) => text === text.trim(), { message: "There is a space at the start or the end." });

/**
 * How often the box asks, in seconds. Five minutes at the slowest: the cloud takes a reading
 * for unknown once it is fifteen minutes old, and a device counts as not answering only after
 * three looks without an answer, so a slower pace would have devices go unknown between looks.
 */
const PollEvery = z.int().min(5).max(300);

const SnmpVersion = z.enum(["v1", "v2c"]);

export const NewDeviceBody = z.strictObject({
  name: DeviceName,
  driver: DriverId,
  host: DeviceAddress,
  port: Port.default(161),
  snmpVersion: SnmpVersion.default("v2c"),
  community: Community,
  pollEveryS: PollEvery.default(30),
});

export const DeviceChangeBody = z
  .strictObject({
    name: DeviceName.optional(),
    driver: DriverId.optional(),
    host: DeviceAddress.optional(),
    port: Port.optional(),
    snmpVersion: SnmpVersion.optional(),
    community: Community.optional(),
    pollEveryS: PollEvery.optional(),
    /** An archived device is not read; its alerts, if any are open, end. */
    archived: z.boolean().optional(),
  })
  .refine((change) => Object.values(change).some((value) => value !== undefined), {
    message: "Give something to change.",
  });

export type NewDeviceBody = z.infer<typeof NewDeviceBody>;
export type DeviceChangeBody = z.infer<typeof DeviceChangeBody>;
