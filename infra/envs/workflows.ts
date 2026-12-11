/**
 * Reads this repository's GitHub workflows for the tests that pin what they may do
 * (`deploy.test.ts`, `box-stick.test.ts`). A workflow is not run by any test: what it is
 * started by, what it may ask of GitHub and in which order it works is read from its file.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";

export const ROOT = join(import.meta.dir, "..", "..");
export const WORKFLOWS = join(ROOT, ".github", "workflows");

export type Json = Record<string, unknown>;

function isRecord(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function record(value: unknown, what: string): Json {
  if (!isRecord(value)) throw new Error(`${what} is not a mapping`);
  return value;
}

export function list(value: unknown, what: string): unknown[] {
  if (!Array.isArray(value)) throw new Error(`${what} is not a list`);
  return value;
}

export async function workflow(name: string): Promise<{ text: string; parsed: Json }> {
  const text = await readFile(join(WORKFLOWS, name), "utf8");
  return { text, parsed: record(Bun.YAML.parse(text), name) };
}

/** What starts a workflow. YAML reads a bare `on` as the word true: both spellings are looked at. */
export function startedBy(parsed: Json): Json {
  return record(parsed["on"] ?? parsed["true"], "on");
}

/** One job of a workflow, by the name it has in the file. */
export function job(parsed: Json, name: string): Json {
  return record(record(parsed["jobs"], "jobs")[name], name);
}

/** A job's steps, each as what it runs or uses. */
export function steps(of: Json): Json[] {
  return list(of["steps"], "steps").map((step) => record(step, "a step"));
}

export const text = (value: unknown): string => (typeof value === "string" ? value : "");
