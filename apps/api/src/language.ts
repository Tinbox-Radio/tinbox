import type { Lang } from "@tinbox/monitoring";

export type { Lang };

/**
 * The language a request asks to be answered in, by its `accept-language`: the most wanted of
 * the languages Tinbox speaks, English when it names neither. The web app sends the person's
 * own setting; a program that says nothing gets English.
 */
export function langOf(header: string | undefined | null): Lang {
  if (header === undefined || header === null) return "en";
  const wanted = header
    .split(",")
    .map((part, at) => {
      const [tag = "", ...params] = part.trim().split(";");
      const q = params.map((param) => param.trim()).find((param) => param.startsWith("q="));
      const weight = q === undefined ? 1 : Number(q.slice(2));
      return { tag: tag.trim().toLowerCase(), weight: Number.isFinite(weight) ? weight : 0, at };
    })
    .filter((one) => one.weight > 0)
    .toSorted((a, b) => b.weight - a.weight || a.at - b.at);
  for (const one of wanted) {
    const primary = one.tag.split("-")[0];
    if (primary === "nl") return "nl";
    if (primary === "en") return "en";
  }
  return "en";
}
