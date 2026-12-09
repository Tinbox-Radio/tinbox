/**
 * One spelling for a value as JSON: the keys of every object in order, no spaces. Two day logs
 * are the same when their spellings are, whatever order their keys were written in, so a hash of
 * it says whether a box must fetch the day again.
 */
export function stableJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    const text = JSON.stringify(value);
    // `undefined`, a function or a symbol: JSON has no word for them.
    if (text === undefined) throw new TypeError("not a JSON value");
    return text;
  }
  if (Array.isArray(value)) return `[${value.map((entry) => stableJson(entry)).join(",")}]`;
  const parts: string[] = [];
  for (const [key, entry] of Object.entries(value).toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (entry === undefined) continue;
    parts.push(`${JSON.stringify(key)}:${stableJson(entry)}`);
  }
  return `{${parts.join(",")}}`;
}
