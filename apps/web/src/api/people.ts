import { z } from "zod";
import { Anything, type Api, type CallOptions } from "./client.ts";

/** What somebody is in an organisation. An owner may do everything at every station. */
export const OrgRole = z.enum(["owner", "member"]);
export type OrgRole = z.infer<typeof OrgRole>;

/** What a member is at one station. They may hold several, and other ones at another station. */
export const StationRole = z.enum(["admin", "programmer", "ad_sales", "bulletin_editor", "viewer"]);
export type StationRole = z.infer<typeof StationRole>;

/** One role at one station. */
export const Grant = z.object({ stationId: z.string(), role: StationRole });
export type Grant = z.infer<typeof Grant>;

export const Member = z.object({
  userId: z.string(),
  role: OrgRole,
  name: z.string(),
  email: z.string(),
  stationRoles: z.array(Grant),
});
export type Member = z.infer<typeof Member>;

/** An invitation that is out: sent, not accepted, not taken back, and still good. */
export const Invited = z.object({
  id: z.string(),
  email: z.string(),
  role: OrgRole,
  stationRoles: z.array(Grant),
  createdAt: z.iso.datetime(),
  expiresAt: z.iso.datetime(),
});
export type Invited = z.infer<typeof Invited>;

/** Who somebody is in the organisation: what a change of a member and an invitation both say. */
export interface Standing {
  role: OrgRole;
  stationRoles: Grant[];
}

const peopleOf = (orgId: string): string => `/api/orgs/${orgId}`;
const memberOf = (orgId: string, userId: string): string => `${peopleOf(orgId)}/members/${encodeURIComponent(userId)}`;

const Members = z.object({ members: z.array(Member) });
const Invitations = z.object({ invitations: z.array(Invited) });

/** The organisation's people, by name, each with what they are at its stations. For its owners. */
export const readMembers = async (api: Api, orgId: string, options?: CallOptions): Promise<Member[]> =>
  (await api.get(`${peopleOf(orgId)}/members`, Members, options)).members;

/**
 * Says anew who a member is: owner or member, and every role at every station. What is not
 * named is taken away, so a change sends the roles that stay as well.
 */
export const changeMember = (api: Api, orgId: string, userId: string, standing: Standing): Promise<unknown> =>
  api.send("PUT", memberOf(orgId, userId), standing, Anything);

/** Takes somebody out of the organisation. Their account stays theirs. */
export const removeMember = (api: Api, orgId: string, userId: string): Promise<unknown> =>
  api.send("DELETE", memberOf(orgId, userId), undefined, Anything);

/** The invitations that are out, the newest first. */
export const readInvitations = async (api: Api, orgId: string, options?: CallOptions): Promise<Invited[]> =>
  (await api.get(`${peopleOf(orgId)}/invitations`, Invitations, options)).invitations;

const Sent = z.object({ id: z.string(), email: z.string(), expiresAt: z.iso.datetime() });
export type Sent = z.infer<typeof Sent>;

/**
 * Mails an invitation. One link works per address at a time: inviting an address again ends
 * the invitation it had and sends a new one.
 */
export const invite = (api: Api, orgId: string, invitation: Standing & { email: string }): Promise<Sent> =>
  api.send("POST", `${peopleOf(orgId)}/invitations`, invitation, Sent);

/** Ends an invitation: its link no longer works. */
export const takeBackInvitation = (api: Api, orgId: string, invitationId: string): Promise<unknown> =>
  api.send("DELETE", `${peopleOf(orgId)}/invitations/${encodeURIComponent(invitationId)}`, undefined, Anything);
