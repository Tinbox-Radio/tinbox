import { isUniqueViolation, newId, type Db } from "@tinbox/db";
import { org } from "@tinbox/db/schema";
import { writeAudit } from "../audit.ts";
import { conflict } from "../http.ts";
import type { Mailer } from "../mailer.ts";
import { createInvitation, sendInvitationMail } from "./invitations.ts";

export interface ProvisionInput {
  name: string;
  slug: string;
  ownerEmail: string;
}

/**
 * Creates an organisation and invites its first owner. An operator's action (scripts/provision-org.ts):
 * there is no public sign-up, a new customer starts here.
 */
export async function provisionOrg(
  deps: { db: Db; mailer: Mailer; publicUrl: string; now: () => Date },
  input: ProvisionInput,
): Promise<{ orgId: string; invitationId: string }> {
  const orgId = newId("org");
  const now = deps.now();
  let created: { id: string; token: string };
  try {
    created = await deps.db.withSystem("provisioning", async (tx) => {
      await tx.insert(org).values({ id: orgId, name: input.name, slug: input.slug, createdAt: now });
      const invited = await createInvitation(tx, {
        orgId,
        email: input.ownerEmail.toLowerCase(),
        orgRole: "owner",
        stationRoles: [],
        invitedBy: "operator",
        now,
      });
      await writeAudit(tx, {
        orgId,
        actor: { kind: "system", id: "operator" },
        action: "org.create",
        entityType: "org",
        entityId: orgId,
        after: { name: input.name, slug: input.slug, ownerEmail: input.ownerEmail.toLowerCase() },
      });
      return invited;
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw conflict("slug_taken", "An organisation with this slug exists already.");
    throw error;
  }
  await sendInvitationMail(deps.mailer, {
    to: input.ownerEmail.toLowerCase(),
    orgName: input.name,
    token: created.token,
    publicUrl: deps.publicUrl,
  });
  return { orgId, invitationId: created.id };
}
