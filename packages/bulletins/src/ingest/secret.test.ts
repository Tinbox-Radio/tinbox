import { describe, expect, test } from "bun:test";
import { createSecretBox, SecretError } from "./secret.ts";

const KEY = Buffer.alloc(32, 7).toString("base64");
const OTHER_KEY = Buffer.alloc(32, 8).toString("base64");

describe("keeping a feed's password", () => {
  test("what is sealed opens again, in its own place", async () => {
    const box = await createSecretBox(KEY);
    const sealed = await box.seal("Zeewind! 106.1 ü", "org_a:fed_1");
    expect(sealed).toMatch(/^v1\.[\w-]{16}\.[\w-]+$/);
    expect(sealed).not.toContain("Zeewind");
    expect(await box.open(sealed, "org_a:fed_1")).toBe("Zeewind! 106.1 ü");
  });

  test("the same password sealed twice looks different each time", async () => {
    const box = await createSecretBox(KEY);
    expect(await box.seal("same", "org_a:fed_1")).not.toBe(await box.seal("same", "org_a:fed_1"));
  });

  test("it does not open on another feed, with another key or after a change", async () => {
    const box = await createSecretBox(KEY);
    const sealed = await box.seal("secret", "org_a:fed_1");
    const [version, iv, body = ""] = sealed.split(".");
    const flipped = `${version}.${iv}.${body.startsWith("A") ? "B" : "A"}${body.slice(1)}`;

    expect(box.open(sealed, "org_a:fed_2")).rejects.toBeInstanceOf(SecretError);
    expect((await createSecretBox(OTHER_KEY)).open(sealed, "org_a:fed_1")).rejects.toBeInstanceOf(SecretError);
    expect(box.open(flipped, "org_a:fed_1")).rejects.toBeInstanceOf(SecretError);
    expect(box.open("secret", "org_a:fed_1")).rejects.toBeInstanceOf(SecretError);
    expect(box.open(`v2.${iv}.${body}`, "org_a:fed_1")).rejects.toBeInstanceOf(SecretError);
    expect(box.open(`${sealed}.more`, "org_a:fed_1")).rejects.toBeInstanceOf(SecretError);
  });

  test("a key that is not 32 bytes is refused before anything is sealed with it", () => {
    expect(createSecretBox("")).rejects.toBeInstanceOf(SecretError);
    expect(createSecretBox(Buffer.alloc(16, 1).toString("base64"))).rejects.toBeInstanceOf(SecretError);
    expect(createSecretBox("not base64 at all")).rejects.toBeInstanceOf(SecretError);
  });
});
