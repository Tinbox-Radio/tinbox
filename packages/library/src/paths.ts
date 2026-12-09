/**
 * One spelling for a file's path, to match a file found on disk with the path an old system
 * stored for it. Windows, where those paths come from, does not tell `Muziek7` from `MUZIEK7`
 * or a backslash from a slash, and the same accent can be one character or two.
 */
export function pathKey(path: string): string {
  return path
    .normalize("NFC")
    .replaceAll("\\", "/")
    .replace(/^[a-z]:/i, "")
    .replace(/\/{2,}/g, "/")
    .replace(/^\//, "")
    .toLowerCase();
}
