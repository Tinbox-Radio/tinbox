import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { GLOSSARY, TERMS } from "./glossary.ts";
import { LANGUAGES, type Lang } from "./language.ts";

const SRC = join(import.meta.dir, "..");
const FOLDERS = ["lib", "routes", "app"];

/** Every sentence written for people: a string or template after `en:` or `nl:`, `${...}` left out. */
function sentencesIn(source: string): { lang: Lang; text: string; line: number }[] {
  const found: { lang: Lang; text: string; line: number }[] = [];
  const pattern = /\b(en|nl):\s*("(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.|\$\{[^}]*\})*`)/g;
  for (const match of source.matchAll(pattern)) {
    const lang = match[1] === "nl" ? "nl" : "en";
    const text = (match[2] ?? "").slice(1, -1).replace(/\$\{[^}]*\}/g, " ");
    const line = source.slice(0, match.index).split("\n").length;
    found.push({ lang, text, line });
  }
  return found;
}

const wordPattern = (word: string): RegExp => {
  const stem = word.endsWith("*") ? word.slice(0, -1) : word;
  const escaped = stem.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![\\p{L}])${escaped}${word.endsWith("*") ? "" : "(?![\\p{L}])"}`, "iu");
};

const sourceFiles = (): string[] =>
  FOLDERS.flatMap((folder) =>
    readdirSync(join(SRC, folder))
      .filter((name) => /\.tsx?$/.test(name) && !name.includes(".test.") && name !== "glossary.ts")
      .map((name) => join(folder, name)),
  );

describe("the glossary", () => {
  test("no term avoids its own word or another term's word", () => {
    for (const lang of LANGUAGES) {
      const words = new Set(TERMS.map((term) => term.word[lang].toLowerCase()));
      for (const term of TERMS) {
        for (const avoided of term.avoid?.[lang] ?? []) {
          expect({ term: term.name, avoided, isAWord: words.has(avoided.toLowerCase()) }).toMatchObject({
            isAWord: false,
          });
        }
      }
    }
  });

  test("finds the sentences of a source", () => {
    const source = 'say(lang, { en: "Put it away", nl: `Zet ${name} weg` })';
    expect(sentencesIn(source)).toEqual([
      { lang: "en", text: "Put it away", line: 1 },
      { lang: "nl", text: "Zet   weg", line: 1 },
    ]);
    expect(wordPattern("reclamepauze*").test("Een reclamepauzes")).toBe(true);
    expect(wordPattern("blok").test("bloktype")).toBe(false);
    expect(wordPattern(GLOSSARY.station.avoid.nl[0] ?? "").test("Elk station")).toBe(true);
  });

  test("every sentence written for people uses the glossary's words", () => {
    const strays: string[] = [];
    for (const file of sourceFiles()) {
      for (const sentence of sentencesIn(readFileSync(join(SRC, file), "utf8"))) {
        for (const term of TERMS) {
          for (const avoided of term.avoid?.[sentence.lang] ?? []) {
            if (wordPattern(avoided).test(sentence.text)) {
              strays.push(
                `${file}:${sentence.line} says "${avoided}" (${sentence.lang}); the glossary's word is "${term.word[sentence.lang]}"`,
              );
            }
          }
        }
      }
    }
    expect(strays).toEqual([]);
  });
});
