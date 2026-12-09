/**
 * Test support for streams: a stream server that runs inside the test and speaks the way real
 * ones do (an Icecast's HTTP, a SHOUTcast's `ICY 200 OK`), and a listener that answers from a
 * script without any network.
 */
import { createServer, type Server, type Socket } from "node:net";
import type { AddressPolicy } from "@tinbox/bulletins/ingest";
import type { StreamDownReason } from "../model.ts";
import { ListenError, type Capture, type StreamListener } from "./listen.ts";

/** Lets tests reach the servers they start on this machine, under made-up names, and nothing else. */
export function localStreams(names: readonly string[] = ["stream.test"]): AddressPolicy {
  return {
    resolve: (host) => Promise.resolve(names.includes(host) ? ["127.0.0.1"] : []),
    allow: (address) => address === "127.0.0.1",
  };
}

/** What the server does with one connection, once it has read the request. */
export type StreamAnswer = (socket: Socket, request: string) => void;

export interface StreamTestServer {
  port: number;
  /** By path: what the server does when asked for it. A test changes these to change the stream. */
  paths: Map<string, StreamAnswer>;
  /** Every request received: its first line and its headers, lower case. */
  requests: { line: string; headers: Record<string, string> }[];
  close(): Promise<void>;
}

/**
 * Plays `sound` over and over, as a stream does: a first burst at once, then a piece every few
 * milliseconds until the listener leaves. `first` is the answer's first line.
 */
export function plays(
  sound: Uint8Array,
  options: { first?: string; headers?: Record<string, string>; pieceBytes?: number; everyMs?: number } = {},
): StreamAnswer {
  const piece = Math.max(1, options.pieceBytes ?? 4096);
  return (socket) => {
    const headers = { "content-type": "audio/mpeg", ...options.headers };
    const head = Object.entries(headers).map(([name, value]) => `${name}: ${value}\r\n`);
    socket.write(`${options.first ?? "HTTP/1.0 200 OK"}\r\n${head.join("")}\r\n`);
    let at = 0;
    const send = (): void => {
      const end = Math.min(at + piece, sound.byteLength);
      socket.write(sound.subarray(at, end));
      at = end >= sound.byteLength ? 0 : end;
    };
    send();
    const timer = setInterval(send, options.everyMs ?? 2);
    socket.once("close", () => clearInterval(timer));
  };
}

/** One whole answer, and the connection is closed. */
export function says(
  status: number,
  headers: Record<string, string> = {},
  body: string | Uint8Array = "",
): StreamAnswer {
  return (socket) => {
    const head = Object.entries(headers).map(([name, value]) => `${name}: ${value}\r\n`);
    socket.write(`HTTP/1.1 ${status} Whatever\r\n${head.join("")}\r\n`);
    socket.end(body);
  };
}

/** Whatever bytes the test wants, then the connection is closed. */
export const sends =
  (raw: string | Uint8Array): StreamAnswer =>
  (socket) =>
    void socket.end(raw);

/** Takes the connection and never says a word. */
export const saysNothing: StreamAnswer = () => {};

/** A stream server on a port of its own. Paths it does not know answer 404, as an Icecast does. */
export async function streamTestServer(): Promise<StreamTestServer> {
  const sockets = new Set<Socket>();
  const paths = new Map<string, StreamAnswer>();
  const requests: StreamTestServer["requests"] = [];
  const server: Server = createServer((socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
    socket.on("error", () => {});
    let text = "";
    const onData = (data: Uint8Array): void => {
      text += Buffer.from(data).toString("latin1");
      const end = text.indexOf("\r\n\r\n");
      if (end === -1) return;
      socket.off("data", onData);
      const [line = "", ...rest] = text.slice(0, end).split("\r\n");
      const headers: Record<string, string> = {};
      for (const header of rest) {
        const colon = header.indexOf(":");
        if (colon > 0) headers[header.slice(0, colon).toLowerCase()] = header.slice(colon + 1).trim();
      }
      requests.push({ line, headers });
      const path = line.split(" ")[1] ?? "/";
      (paths.get(path) ?? says(404, { "content-type": "text/html" }, "<html>No such mount</html>"))(socket, text);
    };
    socket.on("data", onData);
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("the test server has no port");
  return {
    port: address.port,
    paths,
    requests,
    close: () =>
      new Promise((resolve) => {
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
      }),
  };
}

/** What a scripted stream gives at one look: sound, or the reason it cannot be listened to. */
export type ScriptedSound = { sound: Uint8Array; contentType?: string | null } | { down: StreamDownReason };

/**
 * A listener that reads no network. Each look takes the next answer of the script; the last one
 * stays. `asked` lists the addresses it was asked to listen to.
 */
export function scriptedListener(answers: ScriptedSound[]): StreamListener & { asked: string[] } {
  const asked: string[] = [];
  const listen = (address: string): Promise<Capture> => {
    asked.push(address);
    const answer = answers.length > 1 ? answers.shift() : answers[0];
    if (answer === undefined) return Promise.reject(new ListenError("unreachable"));
    if ("down" in answer) return Promise.reject(new ListenError(answer.down));
    return Promise.resolve({ bytes: answer.sound, contentType: answer.contentType ?? "audio/mpeg" });
  };
  return Object.assign(listen, { asked });
}
