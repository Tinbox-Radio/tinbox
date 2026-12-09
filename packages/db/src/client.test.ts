import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createDb } from "./client.ts";
import { createTestDatabase, databaseError, type TestDatabase } from "./testing.ts";

describe("login role check", () => {
  let t: TestDatabase;

  beforeAll(async () => {
    t = await createTestDatabase();
  });

  afterAll(async () => {
    await t.dispose();
  });

  test("the restricted login role passes", async () => {
    await t.db.verifyRole();
  });

  test("a superuser is refused, because row-level security would not apply to it", async () => {
    const superuserUrl = new URL(t.url);
    superuserUrl.username = "postgres";
    superuserUrl.password = "postgres";
    const asSuperuser = createDb({ connectionString: superuserUrl.href, maxConnections: 1 });
    try {
      expect(await databaseError(asSuperuser.verifyRole())).toMatch(/it is a superuser/);
    } finally {
      await asSuperuser.close();
    }
  });

  test("a login role outside tinbox_app is refused", async () => {
    await t.admin("drop role if exists tinbox_test_outsider");
    await t.admin("create role tinbox_test_outsider login password 'outsider'");
    const outsiderUrl = new URL(t.url);
    outsiderUrl.username = "tinbox_test_outsider";
    outsiderUrl.password = "outsider";
    const asOutsider = createDb({ connectionString: outsiderUrl.href, maxConnections: 1 });
    try {
      expect(await databaseError(asOutsider.verifyRole())).toMatch(
        /it is not a member of tinbox_app; it may not SET ROLE tinbox_system/,
      );
    } finally {
      await asOutsider.close();
      await t.admin("drop role if exists tinbox_test_outsider");
    }
  });
});
