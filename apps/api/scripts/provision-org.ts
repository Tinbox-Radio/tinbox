/**
 * Creates an organisation and mails its first owner an invitation:
 *
 *   DATABASE_URL=... PUBLIC_URL=... bun apps/api/scripts/provision-org.ts \
 *     --name "Radio Example" --slug radio-example --owner someone@example.com
 *
 * The invitation goes out through Resend with RESEND_API_KEY and TINBOX_MAIL_FROM; without them
 * it is printed instead of sent.
 */
import { parseArgs } from "node:util";
import { createDb } from "@tinbox/db";
import { z } from "zod";
import { mailerFromEnv } from "../src/mailer.ts";
import { Email, Name, Slug } from "../src/schemas.ts";
import { provisionOrg } from "../src/services/provision.ts";

const Env = z.object({ DATABASE_URL: z.url(), PUBLIC_URL: z.url() });
const Args = z.object({ name: Name, slug: Slug, owner: Email });

const env = Env.safeParse(process.env);
const args = Args.safeParse(
  parseArgs({ options: { name: { type: "string" }, slug: { type: "string" }, owner: { type: "string" } } }).values,
);
if (!env.success || !args.success) {
  console.error("Usage: DATABASE_URL=... PUBLIC_URL=... provision-org.ts --name <name> --slug <slug> --owner <email>");
  for (const issue of [...(env.error?.issues ?? []), ...(args.error?.issues ?? [])]) {
    console.error(`  ${issue.path.join(".")}: ${issue.message}`);
  }
  process.exit(1);
}

const db = createDb({ connectionString: env.data.DATABASE_URL, maxConnections: 2 });
try {
  await db.verifyRole();
  const created = await provisionOrg(
    { db, mailer: mailerFromEnv(process.env), publicUrl: env.data.PUBLIC_URL, now: () => new Date() },
    { name: args.data.name, slug: args.data.slug, ownerEmail: args.data.owner },
  );
  console.log(`Created ${created.orgId}; invitation ${created.invitationId} for ${args.data.owner}.`);
} finally {
  await db.close();
}
