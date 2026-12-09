import { z } from "zod";
import type { Api, CallOptions } from "./client.ts";

export const Invitation = z.object({
  orgName: z.string(),
  /** The address the invitation was sent to. */
  email: z.string(),
  /** Whether that address has an account already: then it is accepted by signing in to it. */
  accountExists: z.boolean(),
});
export type Invitation = z.infer<typeof Invitation>;

/** What an invitation link is for. A link that is unknown, used or too old is refused with 404. */
export const readInvitation = (api: Api, token: string, options?: CallOptions): Promise<Invitation> =>
  api.get(`/api/invitations/${encodeURIComponent(token)}`, Invitation, options);

const Accepted = z.object({ orgId: z.string() });

/**
 * Accepts an invitation. Someone new gives a name and a password and is signed in by it; someone
 * with an account sends nothing and must be signed in to that account.
 */
export const acceptInvitation = (
  api: Api,
  token: string,
  account?: { name: string; password: string },
): Promise<{ orgId: string }> =>
  api.send("POST", `/api/invitations/${encodeURIComponent(token)}/accept`, account ?? {}, Accepted);
