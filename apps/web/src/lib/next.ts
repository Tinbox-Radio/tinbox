/** The screens of signing in themselves: nobody is sent back to those after signing in. */
const SIGNING_IN = /^\/(?:sign-in|forgot-password|reset-password)(?:[/?#]|$)/;

/**
 * Where to go after signing in. `next` comes from the address bar, so anyone can write anything
 * there: only a path inside this app is followed, and everything else leads to the start.
 */
export function safeNext(next: string | undefined): string {
  if (next === undefined || !next.startsWith("/")) return "/";
  // "//host" and "/\host" are read by browsers as another site.
  if (next.startsWith("//") || next.includes("\\")) return "/";
  for (const sign of next) {
    const code = sign.codePointAt(0) ?? 0;
    if (code < 0x20 || code === 0x7f) return "/";
  }
  return SIGNING_IN.test(next) ? "/" : next;
}
