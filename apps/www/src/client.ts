/**
 * The one script of the website, and nothing depends on it: without it every clip is its
 * first frame. With it a clip plays, muted and over and over, while it is in sight, in the
 * light or dark the reader's system has, unless the reader asked for less motion; a button
 * pauses it and plays it again.
 */
import "./site.css";

const dark = window.matchMedia("(prefers-color-scheme: dark)");
const still = window.matchMedia("(prefers-reduced-motion: reduce)");

function clipOf(holder: HTMLElement): void {
  const light = holder.dataset["light"];
  const night = holder.dataset["dark"];
  const img = holder.querySelector("img");
  if (light === undefined || night === undefined || img === null || still.matches) return;

  const video = document.createElement("video");
  video.muted = true;
  video.loop = true;
  video.playsInline = true;
  video.preload = "none";
  video.setAttribute("aria-label", img.alt);
  if (img.width > 0) video.width = img.width;
  if (img.height > 0) video.height = img.height;
  const choose = () => {
    const want = dark.matches ? night : light;
    if (video.getAttribute("src") === want) return;
    video.poster = img.currentSrc || img.src;
    video.src = want;
  };
  choose();
  dark.addEventListener("change", () => {
    choose();
    if (!paused && seen) void video.play().catch(() => undefined);
  });

  const button = document.createElement("button");
  button.type = "button";
  button.className = "tb-button";
  button.dataset["size"] = "sm";
  const say = () => {
    button.textContent = paused ? (holder.dataset["play"] ?? "Play") : (holder.dataset["pause"] ?? "Pause");
  };
  let paused = false;
  let seen = false;
  say();
  button.addEventListener("click", () => {
    paused = !paused;
    say();
    if (paused) video.pause();
    else void video.play().catch(() => undefined);
  });

  new IntersectionObserver(
    (entries) => {
      seen = entries.some((entry) => entry.isIntersecting);
      if (seen && !paused) void video.play().catch(() => undefined);
      else video.pause();
    },
    { threshold: 0.35 },
  ).observe(holder);

  holder.querySelector("picture")?.replaceWith(video);
  holder.append(button);
}

for (const holder of document.querySelectorAll<HTMLElement>(".www-clip")) clipOf(holder);
