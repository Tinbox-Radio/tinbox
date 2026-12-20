import type { Page } from "@playwright/test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { z } from "zod";

/** The widest a clip is, in px: half of what a screen at twice the pixels draws of 1280. */
const CLIP_WIDTH = 1280;

const Frame = z.object({
  data: z.string(),
  sessionId: z.number(),
  metadata: z.object({ timestamp: z.number().optional() }),
});

/**
 * Films what `act` does on the page into a WebM (VP9) at `path`. Chromium hands over every
 * frame it draws (the DevTools screencast, sharper than Playwright's own video), each with
 * when it was drawn; a frame lasts until the next. ffmpeg puts them together, and must be
 * installed. Playwright runs this in Node, not Bun.
 */
export async function filmClip(page: Page, path: string, act: () => Promise<void>): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  const frames: { at: number; jpeg: Buffer }[] = [];
  cdp.on("Page.screencastFrame", (event: unknown) => {
    const frame = Frame.parse(event);
    frames.push({ at: frame.metadata.timestamp ?? Date.now() / 1000, jpeg: Buffer.from(frame.data, "base64") });
    void cdp.send("Page.screencastFrameAck", { sessionId: frame.sessionId }).catch(() => undefined);
  });
  await cdp.send("Page.startScreencast", { format: "jpeg", quality: 90, everyNthFrame: 1 });
  const started = Date.now() / 1000;
  await act();
  const ended = Date.now() / 1000;
  await cdp.send("Page.stopScreencast");
  await cdp.detach();
  if (frames.length === 0) throw new Error(`no frame was drawn for ${path}`);

  const folder = await mkdtemp(join(tmpdir(), "tinbox-clip-"));
  try {
    const lines: string[] = [];
    for (const [n, frame] of frames.entries()) {
      const file = join(folder, `${String(n).padStart(5, "0")}.jpg`);
      await writeFile(file, frame.jpeg);
      const next = frames[n + 1]?.at ?? Math.max(ended, frame.at + 0.1);
      const from = n === 0 ? Math.min(started, frame.at) : frame.at;
      lines.push(`file '${file}'`, `duration ${Math.max(0.01, next - from).toFixed(3)}`);
    }
    // The last frame once more: the concat demuxer leaves out the last one's duration otherwise.
    lines.push(`file '${join(folder, `${String(frames.length - 1).padStart(5, "0")}.jpg`)}'`);
    const list = join(folder, "frames.txt");
    await writeFile(list, `${lines.join("\n")}\n`);
    const args = [
      "-y",
      "-loglevel",
      "error",
      "-f",
      "concat",
      "-safe",
      "0",
      "-i",
      list,
      "-vf",
      `fps=25,scale=${CLIP_WIDTH}:-2:flags=lanczos`,
      "-c:v",
      "libvpx-vp9",
      "-b:v",
      "0",
      "-crf",
      "36",
      "-row-mt",
      "1",
      "-deadline",
      "good",
      "-pix_fmt",
      "yuv420p",
      "-an",
      path,
    ];
    const code = await new Promise<number | null>((done, fail) => {
      const ffmpeg = spawn("ffmpeg", args, { stdio: "inherit" });
      ffmpeg.once("error", fail);
      ffmpeg.once("exit", done);
    });
    if (code !== 0) throw new Error(`ffmpeg could not make ${path}`);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
