import { describe, expect, test } from "bun:test";
import { directUrl, FeedSource, isFetched, SourcePassword } from "./source.ts";

const messages = (input: unknown): string[] => {
  const parsed = FeedSource.safeParse(input);
  return parsed.success ? [] : parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);
};

describe("a feed's source", () => {
  test("an upload needs nothing more", () => {
    expect(FeedSource.parse({ kind: "upload" })).toEqual({ kind: "upload" });
    expect(messages({ kind: "upload", url: "https://example.test/a.mp3" })).not.toEqual([]);
    expect(isFetched({ kind: "upload" })).toBe(false);
  });

  test("a web address is kept in one spelling, without a name", () => {
    const source = FeedSource.parse({ kind: "http", url: "  HTTPS://Example.test/news/latest.mp3?x=1 " });
    expect(source).toEqual({ kind: "http", url: "https://example.test/news/latest.mp3?x=1", username: null });
    expect(isFetched(source)).toBe(true);
  });

  test("an address that is no web address is refused", () => {
    for (const url of [
      "ftp://example.test/a.mp3",
      "file:///etc/passwd",
      "example.test/a.mp3",
      "",
      "javascript:alert(1)",
    ]) {
      expect(messages({ kind: "http", url })).toEqual([
        "url: Must be a web address that starts with http:// or https://.",
      ]);
    }
  });

  test("a password never travels in the address or over plain http", () => {
    expect(messages({ kind: "http", url: "https://radio:secret@example.test/a.mp3" })).toEqual([
      "url: Leave the name and password out of the address.",
    ]);
    expect(messages({ kind: "http", url: "http://example.test/a.mp3", username: "radio" })).toEqual([
      "username: A name and password need an https:// address.",
    ]);
    expect(messages({ kind: "http", url: "https://example.test/a.mp3", username: "radio" })).toEqual([]);
  });

  test("an FTP source gets the usual port and an anonymous account unless told otherwise", () => {
    expect(FeedSource.parse({ kind: "ftp", host: " FTP.Example.Test ", path: "/news/latest.mp3" })).toEqual({
      kind: "ftp",
      host: "ftp.example.test",
      port: 21,
      path: "/news/latest.mp3",
      username: "anonymous",
      secure: false,
    });
  });

  test("nothing in an FTP source can end a line and start a command of its own", () => {
    const base = { kind: "ftp", host: "ftp.example.test", path: "/a.mp3" };
    expect(messages({ ...base, path: "/a.mp3\r\nDELE /a.mp3" })).toEqual([
      "path: Must not hold line breaks or other control characters.",
    ]);
    expect(messages({ ...base, username: "radio\nQUIT" })).toEqual([
      "username: Must not hold line breaks or other control characters.",
    ]);
    expect(SourcePassword.safeParse("secret\r\nDELE /a.mp3").success).toBe(false);
    expect(SourcePassword.safeParse("p@ss word!").success).toBe(true);
  });

  test("an FTP host is a name, not an address with a path or a port in it", () => {
    for (const host of ["ftp://ftp.example.test", "ftp.example.test/news", "ftp.example.test:2121", "-bad.test", ""]) {
      expect(messages({ kind: "ftp", host, path: "/a.mp3" })).toEqual([
        "host: Must be the server's name, such as ftp.example.com.",
      ]);
    }
    expect(messages({ kind: "ftp", host: "192.0.2.10", path: "/a.mp3" })).toEqual([]);
  });
});

describe("the address that gives the file itself", () => {
  test("a Dropbox link is asked for the file, not for its page", () => {
    expect(directUrl("https://www.dropbox.com/scl/fi/abc123/weer.mp3?rlkey=k9&st=x&dl=0")).toBe(
      "https://www.dropbox.com/scl/fi/abc123/weer.mp3?rlkey=k9&st=x&dl=1",
    );
    expect(directUrl("https://www.dropbox.com/s/abc123/weer.mp3")).toBe(
      "https://www.dropbox.com/s/abc123/weer.mp3?dl=1",
    );
    expect(directUrl("https://dropbox.com/s/abc123/weer.mp3?raw=1")).toBe("https://dropbox.com/s/abc123/weer.mp3?dl=1");
  });

  test("a Google Drive link becomes its download", () => {
    const direct = "https://drive.google.com/uc?export=download&id=1AbC_d-9";
    expect(directUrl("https://drive.google.com/file/d/1AbC_d-9/view?usp=sharing")).toBe(direct);
    expect(directUrl("https://drive.google.com/open?id=1AbC_d-9")).toBe(direct);
    // A folder is not a file.
    expect(directUrl("https://drive.google.com/drive/folders/1AbC")).toBe(
      "https://drive.google.com/drive/folders/1AbC",
    );
  });

  test("any other address stays as it is", () => {
    expect(directUrl("https://example.test/news/latest.mp3?dl=0")).toBe("https://example.test/news/latest.mp3?dl=0");
    expect(directUrl("https://dropbox.example.test/a.mp3")).toBe("https://dropbox.example.test/a.mp3");
    expect(directUrl("not an address")).toBe("not an address");
  });
});
