/**
 * Test support for bulletins: a small FTP server that runs inside the test, a fetcher that
 * answers from a script, and a key for sealing passwords.
 */
import { createServer, type Server, type Socket } from "node:net";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  FetchError,
  type AddressPolicy,
  type Fetched,
  type FetchErrorCode,
  type FetchRequest,
  type SourceFetcher,
} from "./fetch.ts";

/** A key for `createSecretBox` in tests: 32 bytes, in base64. */
export const TEST_SECRET_KEY = Buffer.alloc(32, 42).toString("base64");

/** Lets tests reach the servers they start on this machine, under made-up names, and nothing else. */
export function localPolicy(names: readonly string[] = ["feeds.test"]): AddressPolicy {
  return {
    resolve: (host) => Promise.resolve(names.includes(host) ? ["127.0.0.1"] : []),
    allow: (address) => address === "127.0.0.1",
  };
}

export interface FtpTestFile {
  bytes: Uint8Array;
  modified: Date;
}

export interface FtpTestServer {
  port: number;
  /** What the server holds, by path. A test changes it to change the source. */
  files: Map<string, FtpTestFile>;
  /** Every command received, in order; a password is never kept. */
  commands: string[];
  user: string;
  password: string;
  /** Switch a feature off to be an older server. */
  supports: { size: boolean; mdtm: boolean; epsv: boolean };
  /** The address PASV names for the data connection; a server may lie here. */
  pasvHost: string;
  /** Send only this many bytes of a file, as when it is still being written. */
  sendOnly: number | null;
  /** Accept connections and never say a word. */
  silent: boolean;
  close(): Promise<void>;
}

const mdtm = (date: Date): string => date.toISOString().replaceAll(/[-:T]/g, "").slice(0, 14);

/** An FTP server with one account, enough of the protocol to log in and fetch a file. */
export async function ftpTestServer(): Promise<FtpTestServer> {
  const sockets = new Set<Socket>();
  const listeners = new Set<Server>();
  const state: Omit<FtpTestServer, "port" | "close"> = {
    files: new Map(),
    commands: [],
    user: "radio",
    password: "zeewind",
    supports: { size: true, mdtm: true, epsv: true },
    pasvHost: "127.0.0.1",
    sendOnly: null,
    silent: false,
  };

  const track = (socket: Socket): void => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
    socket.on("error", () => {});
  };

  const session = (control: Socket): void => {
    track(control);
    if (state.silent) return;
    const say = (line: string): void => void control.write(`${line}\r\n`);
    let user = "";
    let signedIn = false;
    let data: Promise<Socket> | null = null;

    /** Opens a port for one data connection and says where it is. */
    const passive = (announce: (port: number) => string): void => {
      const listener = createServer();
      listeners.add(listener);
      data = new Promise((resolve) => {
        listener.once("connection", (socket) => {
          track(socket);
          listener.close();
          listeners.delete(listener);
          resolve(socket);
        });
      });
      listener.listen(0, "127.0.0.1", () => {
        const address = listener.address();
        say(announce(typeof address === "object" && address !== null ? address.port : 0));
      });
    };

    const handle = (line: string): void => {
      const [verb = "", ...rest] = line.split(" ");
      const command = verb.toUpperCase();
      const argument = rest.join(" ");
      state.commands.push(command === "PASS" ? "PASS ***" : line);

      if (command === "USER") {
        user = argument;
        return say("331 Password, please");
      }
      if (command === "PASS") {
        signedIn = user === state.user && argument === state.password;
        return say(signedIn ? "230 Welcome" : "530 Login incorrect");
      }
      if (command === "QUIT") {
        say("221 Bye");
        return void control.end();
      }
      if (!signedIn) return say("530 Log in first");

      const file = state.files.get(argument);
      switch (command) {
        case "FEAT":
          return say("211 No features");
        case "TYPE":
        case "STRU":
        case "OPTS":
          return say("200 OK");
        case "PWD":
          return say('257 "/"');
        case "SIZE":
          if (!state.supports.size) return say("502 Not implemented");
          return say(file ? `213 ${file.bytes.byteLength}` : "550 No such file");
        case "MDTM":
          if (!state.supports.mdtm) return say("502 Not implemented");
          return say(file ? `213 ${mdtm(file.modified)}` : "550 No such file");
        case "EPSV":
          if (!state.supports.epsv) return say("500 Unknown command");
          return passive((port) => `229 Entering Extended Passive Mode (|||${port}|)`);
        case "PASV":
          return passive(
            (port) => `227 Entering Passive Mode (${state.pasvHost.replaceAll(".", ",")},${port >> 8},${port & 255})`,
          );
        case "RETR": {
          if (!file) return say("550 No such file");
          if (data === null) return say("425 Use PASV first");
          const pending = data;
          data = null;
          say("150 Here it comes");
          const send = async (): Promise<void> => {
            const socket = await pending;
            const bytes = state.sendOnly === null ? file.bytes : file.bytes.subarray(0, state.sendOnly);
            socket.end(bytes, () => say("226 Transfer complete"));
          };
          void send();
          return;
        }
        default:
          return say("502 Not implemented");
      }
    };

    say("220 Tinbox test server");
    let buffer = "";
    control.on("data", (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      for (let end = buffer.indexOf("\r\n"); end !== -1; end = buffer.indexOf("\r\n")) {
        handle(buffer.slice(0, end));
        buffer = buffer.slice(end + 2);
      }
    });
  };

  const server = createServer(session);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (typeof address !== "object" || address === null) throw new Error("the test server has no port");

  return Object.assign(state, {
    port: address.port,
    async close() {
      for (const socket of sockets) socket.destroy();
      for (const listener of listeners) listener.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  });
}

/** What a scripted source gives at the next look: a file's bytes, "unchanged", or a failure. */
export type ScriptedAnswer =
  | { bytes: Uint8Array; fileName?: string; modifiedAt?: Date }
  | "unchanged"
  | { fail: FetchErrorCode; message?: string };

/**
 * A fetcher that reads no network: each look takes the next answer of `answers` (the last one
 * repeats). `requests` lists what it was asked, to see which password and state it was given.
 */
export function scriptedFetcher(
  answers: ScriptedAnswer[],
): SourceFetcher & { requests: FetchRequest[]; answers: ScriptedAnswer[] } {
  const requests: FetchRequest[] = [];
  const fetcher = async (request: FetchRequest): Promise<Fetched> => {
    requests.push(request);
    const answer = answers.length > 1 ? answers.shift() : answers[0];
    if (answer === undefined) throw new FetchError("unreachable", "The test gave this source nothing to say.");
    const looks = requests.length;
    if (answer === "unchanged") return { kind: "unchanged", state: request.previous ?? { etag: `look-${looks}` } };
    if ("fail" in answer) throw new FetchError(answer.fail, answer.message ?? `The source failed (${answer.fail}).`);
    const path = join(request.folder, "download");
    await writeFile(path, answer.bytes);
    return {
      kind: "file",
      path,
      bytes: answer.bytes.byteLength,
      fileName: answer.fileName ?? "bulletin.mp3",
      modifiedAt: answer.modifiedAt ?? null,
      state: { etag: `look-${looks}` },
    };
  };
  return Object.assign(fetcher, { requests, answers });
}

/** The code of the `FetchError` a look fails with; "no failure" when it does not fail. */
export async function fetchFailure(attempt: Promise<Fetched>): Promise<string> {
  try {
    await attempt;
  } catch (error) {
    if (error instanceof FetchError) return error.code;
    throw error;
  }
  return "no failure";
}
