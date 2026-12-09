import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { newId } from "./ids.ts";
import {
  auditLog,
  authAccount,
  authSession,
  authUser,
  authVerification,
  member,
  org,
  station,
  stationRole,
} from "./schema/index.ts";
import { createTestDatabase, databaseError, type TestDatabase } from "./testing.ts";

/** Two organisations, each with one station. Every test asks: can one see or touch the other? */
describe("row-level security", () => {
  let t: TestDatabase;
  const a = { org: newId("org"), station: newId("station") };
  const b = { org: newId("org"), station: newId("station") };

  beforeAll(async () => {
    t = await createTestDatabase();
    for (const [side, slug] of [
      [a, "radio-a"],
      [b, "radio-b"],
    ] as const) {
      await t.db.withOrg(side.org, async (tx) => {
        await tx.insert(org).values({ id: side.org, name: slug, slug });
        await tx
          .insert(station)
          .values({ id: side.station, orgId: side.org, name: slug, slug: "main", timezone: "Europe/Brussels" });
      });
    }
  });

  afterAll(async () => {
    await t.dispose();
  });

  test("an organisation sees its own rows and nothing else", async () => {
    const seen = await t.db.withOrg(a.org, async (tx) => ({
      orgs: await tx.select().from(org),
      stations: await tx.select().from(station),
    }));
    expect(seen.orgs.map((row) => row.id)).toEqual([a.org]);
    expect(seen.stations.map((row) => row.id)).toEqual([a.station]);
  });

  test("asking for another organisation's row by id finds nothing", async () => {
    const rows = await t.db.withOrg(a.org, (tx) => tx.select().from(station).where(eq(station.id, b.station)));
    expect(rows).toEqual([]);
  });

  test("a row cannot be written into another organisation", async () => {
    const attempt = t.db.withOrg(a.org, (tx) =>
      tx.insert(station).values({ id: newId("station"), orgId: b.org, name: "x", slug: "x", timezone: "UTC" }),
    );
    expect(await databaseError(attempt)).toMatch(/row-level security/);
  });

  test("a row cannot be moved to another organisation", async () => {
    const attempt = t.db.withOrg(a.org, (tx) =>
      tx.update(station).set({ orgId: b.org }).where(eq(station.id, a.station)),
    );
    expect(await databaseError(attempt)).toMatch(/row-level security/);
  });

  test("updates and deletes do not reach another organisation's rows", async () => {
    await t.db.withOrg(a.org, async (tx) => {
      const updated = await tx.update(station).set({ name: "hijacked" }).where(eq(station.id, b.station)).returning();
      const deleted = await tx.delete(station).where(eq(station.id, b.station)).returning();
      expect(updated).toEqual([]);
      expect(deleted).toEqual([]);
    });
    const [row] = await t.admin("select name from station where id = $1", [b.station]);
    expect(row).toEqual({ name: "radio-b" });
  });

  test("a row cannot point at another organisation's station", async () => {
    const attempt = t.db.withOrg(a.org, (tx) =>
      tx.insert(auditLog).values({
        orgId: a.org,
        stationId: b.station,
        actorKind: "system",
        actorId: "test",
        action: "station.update",
        entityType: "station",
        entityId: b.station,
      }),
    );
    expect(await databaseError(attempt)).toMatch(/audit_log_station_fk/);
  });

  test("the organisation does not stick to the connection after the transaction", async () => {
    await t.db.withOrg(a.org, (tx) => tx.select().from(station));
    // The pool has handed the same connections back; a transaction for B must only see B.
    for (let i = 0; i < 8; i++) {
      const rows = await t.db.withOrg(b.org, (tx) => tx.select().from(station));
      expect(rows.map((row) => row.id)).toEqual([b.station]);
    }
  });

  test("a failed transaction rolls back and leaves no organisation behind", async () => {
    const failing = t.db.withOrg(a.org, async (tx) => {
      await tx.update(station).set({ name: "never" }).where(eq(station.id, a.station));
      throw new Error("boom");
    });
    expect(await databaseError(failing)).toBe("boom");
    const rows = await t.db.withOrg(a.org, (tx) => tx.select().from(station));
    expect(rows.map((row) => row.name)).toEqual(["radio-a"]);
  });

  test("withSystem sees every organisation", async () => {
    const rows = await t.db.withSystem("fan-out", (tx) => tx.select().from(station));
    expect(rows.map((row) => row.id).toSorted()).toEqual([a.station, b.station].toSorted());
  });

  test("the system role does not stick to the connection either", async () => {
    for (let i = 0; i < 8; i++) {
      await t.db.withSystem("fan-out", (tx) => tx.select().from(station));
      const rows = await t.db.withOrg(a.org, (tx) => tx.select().from(station));
      expect(rows.map((row) => row.id)).toEqual([a.station]);
    }
  });

  test("withOrg refuses anything that is not an organisation id", async () => {
    for (const notAnOrg of ["", a.station, "org_", `${a.org}'; drop table station; --`]) {
      const attempt = t.db.withOrg(notAnOrg, (tx) => tx.select().from(station));
      expect(await databaseError(attempt)).toBe("withOrg needs an organisation id");
    }
  });

  describe("sign-in tables", () => {
    const users = { inA: newId("user"), inB: newId("user"), nowhere: newId("user") };

    beforeAll(async () => {
      for (const [id, name] of Object.entries({ [users.inA]: "ann", [users.inB]: "bob", [users.nowhere]: "nora" })) {
        await t.admin("insert into auth_user (id, name, email) values ($1, $2, $3)", [
          id,
          name,
          `${name}@example.test`,
        ]);
        await t.admin("insert into auth_session (id, user_id, token, expires_at) values ($1, $2, $3, now())", [
          newId("session"),
          id,
          `token-${name}`,
        ]);
        await t.admin(
          "insert into auth_account (id, user_id, account_id, provider_id, password) values ($1, $2, $2, 'credential', 'hash')",
          [newId("account"), id],
        );
      }
      await t.admin("insert into auth_verification (id, identifier, value, expires_at) values ($1, 'x', 'y', now())", [
        newId("verification"),
      ]);
      await t.admin("insert into member (org_id, user_id, role) values ($1, $2, 'owner'), ($3, $4, 'owner')", [
        a.org,
        users.inA,
        b.org,
        users.inB,
      ]);
    });

    test("a request sees the users of its own organisation only", async () => {
      const seen = await t.db.withOrg(a.org, (tx) => tx.select({ id: authUser.id }).from(authUser));
      expect(seen).toEqual([{ id: users.inA }]);
    });

    test("a request cannot read any session, password hash or verification", async () => {
      const seen = await t.db.withOrg(a.org, async (tx) => ({
        sessions: await tx.select().from(authSession),
        accounts: await tx.select().from(authAccount),
        verifications: await tx.select().from(authVerification),
      }));
      expect(seen).toEqual({ sessions: [], accounts: [], verifications: [] });
    });

    test("a request cannot change or add a user", async () => {
      const changed = await t.db.withOrg(a.org, (tx) =>
        tx.update(authUser).set({ email: "evil@example.test" }).returning(),
      );
      expect(changed).toEqual([]);
      const added = t.db.withOrg(a.org, (tx) =>
        tx.insert(authUser).values({ id: newId("user"), name: "x", email: "x@example.test" }),
      );
      expect(await databaseError(added)).toMatch(/row-level security/);
    });

    test("the system handle reads and writes them, which is how Better Auth works", async () => {
      const system = t.db.systemHandle("sign-in");
      expect(await system.select().from(authSession)).toHaveLength(3);
      expect(await system.select().from(authUser)).toHaveLength(3);
    });

    test("a station role needs a member of the same organisation and a station of it", async () => {
      await t.db.withOrg(a.org, (tx) =>
        tx.insert(stationRole).values({ orgId: a.org, stationId: a.station, userId: users.inA, role: "programmer" }),
      );
      const notAMember = t.db.withOrg(a.org, (tx) =>
        tx.insert(stationRole).values({ orgId: a.org, stationId: a.station, userId: users.inB, role: "viewer" }),
      );
      expect(await databaseError(notAMember)).toMatch(/station_role_member_fk/);
      const otherStation = t.db.withOrg(a.org, (tx) =>
        tx.insert(stationRole).values({ orgId: a.org, stationId: b.station, userId: users.inA, role: "viewer" }),
      );
      expect(await databaseError(otherStation)).toMatch(/station_role_station_fk/);
    });

    test("removing a member removes their station roles", async () => {
      await t.db.withOrg(a.org, async (tx) => {
        await tx.delete(member).where(eq(member.userId, users.inA));
        expect(await tx.select().from(stationRole)).toEqual([]);
      });
    });
  });

  test("the audit trail can be written and read, never changed or removed", async () => {
    await t.db.withOrg(a.org, async (tx) => {
      await tx.insert(auditLog).values({
        orgId: a.org,
        stationId: a.station,
        actorKind: "user",
        actorId: newId("user"),
        action: "station.update",
        entityType: "station",
        entityId: a.station,
        before: { name: "old" },
        after: { name: "radio-a" },
      });
    });
    const rows = await t.db.withOrg(a.org, (tx) => tx.select().from(auditLog));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.after).toEqual({ name: "radio-a" });
    expect(await t.db.withOrg(b.org, (tx) => tx.select().from(auditLog))).toEqual([]);

    for (const attempt of [
      () => t.db.withOrg(a.org, (tx) => tx.update(auditLog).set({ action: "x" })),
      () => t.db.withOrg(a.org, (tx) => tx.delete(auditLog)),
      () => t.db.withSystem("fan-out", (tx) => tx.delete(auditLog)),
    ]) {
      expect(await databaseError(attempt())).toMatch(/permission denied for table audit_log/);
    }
  });
});
