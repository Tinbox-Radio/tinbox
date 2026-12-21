/**
 * The one script of the website, and nothing depends on it: without it every clip is its
 * first frame. With it a clip plays, muted and over and over, while it is in sight, in the
 * light or dark the reader's system has, unless the reader asked for less motion; a button
 * pauses it and plays it again.
 */
import { countryTyped } from "./country-match.ts";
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

/**
 * The country list made a field to type in, with the browser's own suggestions (`<datalist>`)
 * and its autofill (`country-name`). What is sent is still the code, in a hidden field of the
 * select's name; a name the list does not have is said at the field and the form waits.
 */
function countryField(select: HTMLSelectElement): void {
  const field = select.closest<HTMLElement>(".tb-field");
  if (field === null) return;
  const countries = [...select.options].filter((o) => o.value !== "").map((o): [string, string] => [o.value, o.text]);
  const listId = `${select.id}-list`;

  const list = document.createElement("datalist");
  list.id = listId;
  for (const [, name] of countries) {
    const option = document.createElement("option");
    option.value = name;
    list.append(option);
  }
  const input = document.createElement("input");
  input.type = "text";
  input.className = "www-country";
  input.id = select.id;
  input.setAttribute("list", listId);
  input.autocomplete = "country-name";
  input.placeholder = select.dataset["search"] ?? "";
  const described = select.getAttribute("aria-describedby");
  if (described !== null) input.setAttribute("aria-describedby", described);
  const sent = document.createElement("input");
  sent.type = "hidden";
  sent.name = select.name;

  const unknown = select.dataset["unknown"] ?? "";
  // While typing a name is only half there: the field turns red only once it is left with a
  // name the list does not have, and back as soon as what is typed is a country.
  const check = (left: boolean) => {
    const code = countryTyped(input.value, countries);
    sent.value = code ?? "";
    input.setCustomValidity(code === null ? unknown : "");
    if (code === null && left) field.dataset["invalid"] = "";
    else if (code !== null) delete field.dataset["invalid"];
  };
  input.addEventListener("input", () => check(false));
  input.addEventListener("change", () => {
    check(true);
    // A name typed in another spelling is shown as the list has it.
    const code = countryTyped(input.value, countries);
    const name = countries.find(([c]) => c === code)?.[1];
    if (name !== undefined) input.value = name;
  });

  select.replaceWith(input, sent, list);
}

for (const select of document.querySelectorAll<HTMLSelectElement>("select[name=country][data-search]")) {
  countryField(select);
}
