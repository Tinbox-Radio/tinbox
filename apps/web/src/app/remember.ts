/** The organisation this browser looked at last, so "/" opens there again. Only a slug is kept. */
const KEY = "tinbox.org";

export function rememberOrg(slug: string): void {
  try {
    localStorage.setItem(KEY, slug);
  } catch {
    // A browser that keeps nothing (private mode, storage full) just starts at the first one.
  }
}

export function rememberedOrg(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

/** Which organisation to open: the one looked at last if the member still has it, else the first. */
export function pickOrg<T extends { slug: string }>(orgs: readonly T[], remembered: string | null): T | null {
  return orgs.find((org) => org.slug === remembered) ?? orgs[0] ?? null;
}
