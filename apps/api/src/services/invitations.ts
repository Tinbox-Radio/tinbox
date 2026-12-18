import type { Lang } from "../language.ts";
import { createHash } from "node:crypto";
import { newId, type Db, type Tx } from "@tinbox/db";
import {
  authUser,
  invitation,
  member,
  org,
  station,
  stationRole,
  type InvitedStationRole,
  type OrgRole,
} from "@tinbox/db/schema";
import { and, eq, gt, inArray, isNull } from "drizzle-orm";
import { writeAudit } from "../audit.ts";
import type { Auth } from "../auth.ts";
import { invalid, notFound, unauthenticated } from "../http.ts";
import type { Mailer } from "../mailer.ts";
import type { SessionUser } from "../principal.ts";

export const INVITATION_DAYS = 7;

export const hashToken = (token: string): string => createHash("sha256").update(token).digest("hex");

/** 256 random bits, safe in a URL. */
export const newToken = (): string => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");

const isOpen = (now: Date) =>
  and(isNull(invitation.acceptedAt), isNull(invitation.revokedAt), gt(invitation.expiresAt, now));

export interface InvitationInput {
  orgId: string;
  email: string;
  orgRole: OrgRole;
  stationRoles: InvitedStationRole[];
  /** A user id, or `operator`. */
  invitedBy: string;
  now: Date;
}

/**
 * Writes an invitation and returns its token, which exists nowhere else: the database keeps only
 * the hash. An earlier open invitation for the same address is revoked, so one link works at a time.
 */
export async function createInvitation(
  tx: Tx,
  input: InvitationInput,
): Promise<{ id: string; token: string; expiresAt: Date }> {
  const stationIds = [...new Set(input.stationRoles.map((grant) => grant.stationId))];
  if (stationIds.length > 0) {
    const known = await tx
      .select({ id: station.id })
      .from(station)
      .where(and(eq(station.orgId, input.orgId), inArray(station.id, stationIds), isNull(station.archivedAt)));
    if (known.length !== stationIds.length) {
      throw invalid([{ path: "stationRoles", message: "Unknown or archived station." }]);
    }
  }
  await tx
    .update(invitation)
    .set({ revokedAt: input.now })
    .where(and(eq(invitation.orgId, input.orgId), eq(invitation.email, input.email), isOpen(input.now)));

  const id = newId("invitation");
  const token = newToken();
  const expiresAt = new Date(input.now.getTime() + INVITATION_DAYS * 24 * 60 * 60 * 1000);
  await tx.insert(invitation).values({
    id,
    orgId: input.orgId,
    email: input.email,
    orgRole: input.orgRole,
    stationRoles: input.stationRoles,
    tokenHash: hashToken(token),
    invitedBy: input.invitedBy,
    createdAt: input.now,
    expiresAt,
  });
  return { id, token, expiresAt };
}

export async function sendInvitationMail(
  mailer: Mailer,
  mail: { to: string; orgName: string; token: string; publicUrl: string; lang?: Lang },
): Promise<void> {
  const link = new URL(`/invite/${mail.token}`, mail.publicUrl).href;
  // In the language of who invited: the invitee has no setting yet, and the page the link
  // opens offers the other language.
  await mailer.send(
    mail.lang === "nl"
      ? {
          to: mail.to,
          subject: `Je bent uitgenodigd voor ${mail.orgName} op Tinbox`,
          text: `Je bent uitgenodigd om lid te worden van ${mail.orgName} op Tinbox.\n\nOpen deze link binnen ${INVITATION_DAYS} dagen om de uitnodiging aan te nemen:\n${link}\n\nVerwachtte je dit niet, dan mag je deze mail negeren.`,
        }
      : {
          to: mail.to,
          subject: `You are invited to ${mail.orgName} on Tinbox`,
          text: `You have been invited to join ${mail.orgName} on Tinbox.\n\nOpen this link within ${INVITATION_DAYS} days to accept:\n${link}\n\nIf you did not expect this, ignore this mail.`,
        },
  );
}

export interface InvitationDeps {
  db: Db;
  auth: Auth;
  now: () => Date;
}

/** What the invitation page shows before the invitee accepts. Unknown, used and expired links all look alike. */
export async function lookUpInvitation(
  deps: InvitationDeps,
  token: string,
): Promise<{ orgName: string; email: string; accountExists: boolean }> {
  const found = await deps.db.withSystem("invitation", async (tx) => {
    const [row] = await tx
      .select({ email: invitation.email, orgName: org.name })
      .from(invitation)
      .innerJoin(org, eq(org.id, invitation.orgId))
      .where(and(eq(invitation.tokenHash, hashToken(token)), isOpen(deps.now())));
    if (!row) return null;
    const [account] = await tx.select({ id: authUser.id }).from(authUser).where(eq(authUser.email, row.email));
    return { ...row, accountExists: account !== undefined };
  });
  if (!found) throw notFound();
  return found;
}

export interface AcceptInput {
  /** The signed-in user, if any. */
  sessionUser: SessionUser | null;
  /** For someone without an account: the account to make. */
  name: string | undefined;
  password: string | undefined;
}

/**
 * Accepts an invitation. Someone with an account must be signed in to it; someone without one
 * gives a name and password, and getting the link by mail counts as proof of the address.
 * Returns the cookies of the new session when an account was made.
 */
export async function acceptInvitation(
  deps: InvitationDeps,
  token: string,
  input: AcceptInput,
): Promise<{ orgId: string; sessionHeaders: Headers | null }> {
  const tokenHash = hashToken(token);
  const pending = await deps.db.withSystem("invitation", async (tx) => {
    const [row] = await tx
      .select({ id: invitation.id, email: invitation.email })
      .from(invitation)
      .where(and(eq(invitation.tokenHash, tokenHash), isOpen(deps.now())));
    if (!row) return null;
    const [account] = await tx.select({ id: authUser.id }).from(authUser).where(eq(authUser.email, row.email));
    return { ...row, accountId: account?.id ?? null };
  });
  if (!pending) throw notFound();

  let userId: string;
  let sessionHeaders: Headers | null = null;
  if (pending.accountId !== null) {
    if (input.sessionUser?.id !== pending.accountId) throw unauthenticated();
    userId = pending.accountId;
  } else {
    if (input.name === undefined || input.password === undefined) {
      throw invalid([{ path: "password", message: "Choose a name and a password to make your account." }]);
    }
    const signedUp = await deps.auth.api.signUpEmail({
      body: { email: pending.email, name: input.name, password: input.password },
      returnHeaders: true,
    });
    userId = signedUp.response.user.id;
    sessionHeaders = signedUp.headers;
  }

  const orgId = await deps.db.withSystem("invitation", async (tx) => {
    const now = deps.now();
    // Locked, so two people opening the same link at once cannot both use it.
    const [row] = await tx
      .select()
      .from(invitation)
      .where(and(eq(invitation.id, pending.id), isOpen(now)))
      .for("update");
    if (!row) return null;

    if (sessionHeaders !== null) {
      await tx.update(authUser).set({ emailVerified: true, updatedAt: now }).where(eq(authUser.id, userId));
    }
    await tx.insert(member).values({ orgId: row.orgId, userId, role: row.orgRole }).onConflictDoNothing();

    const wanted = row.stationRoles;
    if (wanted.length > 0) {
      // Stations archived since the invitation was sent are skipped.
      const live = await tx
        .select({ id: station.id })
        .from(station)
        .where(and(eq(station.orgId, row.orgId), isNull(station.archivedAt)));
      const liveIds = new Set(live.map((s) => s.id));
      const grants = wanted.filter((grant) => liveIds.has(grant.stationId));
      if (grants.length > 0) {
        await tx
          .insert(stationRole)
          .values(grants.map((grant) => ({ orgId: row.orgId, stationId: grant.stationId, userId, role: grant.role })))
          .onConflictDoNothing();
      }
    }
    await tx.update(invitation).set({ acceptedAt: now }).where(eq(invitation.id, row.id));
    await writeAudit(tx, {
      orgId: row.orgId,
      actor: { kind: "user", id: userId },
      action: "member.join",
      entityType: "member",
      entityId: userId,
      after: { role: row.orgRole, stationRoles: wanted, invitationId: row.id },
    });
    return row.orgId;
  });
  if (orgId === null) throw notFound();
  return { orgId, sessionHeaders };
}
