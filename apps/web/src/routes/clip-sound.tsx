import { useLang } from "../app/language.tsx";
import { say, type Lang } from "../lib/language.ts";
import { useQuery } from "@tanstack/react-query";
import { Progress, Waveform } from "@tinbox/ui";
import { useMemo } from "react";
import type { OnAirNow } from "../api/on-air.ts";
import { useApi } from "../app/context.tsx";
import { waveformQuery } from "../app/queries.ts";
import { clipStretch, markOf, titleWords, type Progress as ClipProgress } from "../lib/on-air-words.ts";
import { levelsOf } from "../lib/sound-words.ts";
import { useOrgHome } from "./org.tsx";

const introMark = (lang: Lang) => [
  { key: "intro", label: "Intro", name: say(lang, { en: "Intro ends", nl: "Einde intro" }) },
];

/**
 * How far the clip on air is, drawn as the sound of its file: what has played in colour, what
 * is to come in grey, the head in the on-air red. Until the file's sound is read, and for a clip
 * whose file has none, the plain bar shows instead.
 */
export function ClipSound({
  current,
  progress,
  heard,
  wall = false,
}: {
  current: OnAirNow;
  progress: ClipProgress;
  heard: boolean;
  /** On the wall the drawing is lower, the intro is said in words only, and a short screen keeps the bar: nobody scrolls a wall. */
  wall?: boolean;
}) {
  const lang = useLang();
  const api = useApi();
  const home = useOrgHome();
  const fileId = current.audio?.fileId ?? null;
  const wave = useQuery({ ...waveformQuery(api, home.org.id, fileId ?? ""), enabled: fileId !== null });
  const levels = useMemo(
    () => (wave.data === undefined || wave.data === null ? null : levelsOf(wave.data)),
    [wave.data],
  );
  const fileMs = levels === null ? 0 : levels.peak.length * levels.pointMs;
  const stretch = levels === null ? null : clipStretch(current, progress, fileMs);
  const bar = <Progress value={progress.fraction ?? 0} marks={progress.intro === null ? [] : [progress.intro]} />;
  if (levels === null || stretch === null) return bar;
  const drawn = (
    <Waveform
      aria-label={say(lang, {
        en: `The sound of ${titleWords(current, lang)}, played so far in colour`,
        nl: `De klank van ${titleWords(current, lang)}, wat al speelde in kleur`,
      })}
      levels={levels}
      durationMs={fileMs}
      fromMs={stretch.fromMs}
      toMs={stretch.toMs}
      playedMs={stretch.playedMs}
      headMs={stretch.playedMs}
      live={heard}
      type={markOf(current.content)}
      size={wall ? "small" : "large"}
      marks={
        wall || stretch.introMs === null ? [] : introMark(lang).map((mark) => ({ ...mark, atMs: stretch.introMs ?? 0 }))
      }
    />
  );
  if (!wall) return drawn;
  // A wall of HD (720 lines) has no room to spare for the drawing: it keeps the bar.
  return (
    <>
      <div className="hidden [@media(min-height:900px)]:block">{drawn}</div>
      <div className="[@media(min-height:900px)]:hidden">{bar}</div>
    </>
  );
}
