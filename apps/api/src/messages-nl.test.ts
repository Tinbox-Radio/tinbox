import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DUTCH, inDutch, saidInDutch } from "./messages-nl.ts";

const here = import.meta.dir;

function sourcesIn(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return sourcesIn(path);
    return entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts") && entry.name !== "testing.ts" ? [path] : [];
  });
}

/** Every plain sentence the API says to people: a refusal's words and a field's. */
function sentences(): string[] {
  const files = [...sourcesIn(here), join(here, "../../../packages/bulletins/src/source.ts")];
  const found = new Set<string>();
  const said = [
    /(?:refused|conflict)\(\s*"[a-z_]+",\s*"((?:[^"\\]|\\.)+)"/g,
    /\bmessage: "((?:[^"\\]|\\.)+)"/g,
    /^\s+(?:unreadable|silent): "((?:[^"\\]|\\.)+)",$/gm,
  ];
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    for (const pattern of said) for (const match of text.matchAll(pattern)) if (match[1]) found.add(match[1]);
    // A table of refusals by their code: every line of it.
    for (const table of text.matchAll(/REFUSALS[^=]*= \{([^}]*)\}/g)) {
      for (const line of (table[1] ?? "").matchAll(/^\s+[a-z_]+: "((?:[^"\\]|\\.)+)",$/gm))
        if (line[1]) found.add(line[1]);
    }
  }
  return [...found];
}

describe("the API's words in Dutch", () => {
  test("every sentence of the source has its Dutch", () => {
    const all = sentences();
    expect(all.length).toBeGreaterThan(80);
    expect(all.filter((english) => DUTCH[english] === undefined)).toEqual([]);
  });

  test("a sentence with a number or a name in it keeps them", () => {
    expect(inDutch("A station has at most 10 streams that are listened to.")).toBe(
      "Een zender luistert naar hoogstens 10 streams.",
    );
    expect(inDutch("The file is for 2026-12-18, not for 2026-12-19.")).toBe(
      "Het bestand is voor 2026-12-18, niet voor 2026-12-19.",
    );
  });

  test("an unknown refusal stays as it is, an unknown field check becomes a plain one", () => {
    expect(inDutch("Something new.")).toBe("Something new.");
    expect(inDutch("Too small: expected number to be >=1", "issue")).toBe("Dit klopt niet.");
  });

  test("a refusal is said again with its code, path and status as they were", async () => {
    const answer = new Response(
      JSON.stringify({
        error: {
          code: "invalid_request",
          message: "The request is not valid.",
          issues: [{ path: "name", message: "Give something to change." }],
        },
      }),
      { status: 400, headers: { "content-type": "application/json" } },
    );
    const said = await saidInDutch(answer);
    expect(said.status).toBe(400);
    expect(await said.json()).toEqual({
      error: {
        code: "invalid_request",
        message: "Wat er gevraagd werd, klopt niet.",
        issues: [{ path: "name", message: "Geef iets om te wijzigen." }],
      },
    });
  });
});
