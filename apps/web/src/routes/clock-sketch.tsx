import { Alert, HourBar, Stat, Stats } from "@tinbox/ui";
import type { Clock } from "../api/programme.ts";
import { clockNotes, clockParts, clockStats, fillsWords, type ClockRow, type Names } from "../lib/clock-words.ts";
import { lengthWords } from "../lib/on-air-words.ts";
import { counted } from "../lib/words.ts";
import { useLang } from "../app/language.tsx";
import { say } from "../lib/language.ts";

/**
 * A clock's sketch above its places: its figures, the hour as a strip, and what to look at.
 * The same for a clock as it is and for one that is being made or changed, whose rows come
 * from what stands in the form.
 */
export function ClockFigures({
  clock,
  rows,
  names,
}: {
  clock: Pick<Clock, "elements">;
  rows: readonly ClockRow[];
  names: Names;
}) {
  const lang = useLang();
  const stats = clockStats(rows, clock);
  const notes = clockNotes(clock, rows, names, lang);
  return (
    <>
      <Stats className="border-b border-line">
        <Stat
          label={say(lang, { en: "Fills", nl: "Vult" })}
          value={lengthWords(stats.filledMs)}
          note={fillsWords(stats, lang)}
        />
        <Stat
          label={say(lang, { en: "Music", nl: "Muziek" })}
          value={lengthWords(stats.music.ms)}
          note={say(lang, {
            en: counted(stats.music.count, "song", "songs"),
            nl: counted(stats.music.count, "nummer", "nummers"),
          })}
        />
        <Stat
          label={say(lang, { en: "Ad breaks", nl: "Reclameblokken" })}
          value={lengthWords(stats.breaks.ms)}
          note={say(lang, {
            en: counted(stats.breaks.count, "ad break", "ad breaks"),
            nl: counted(stats.breaks.count, "reclameblok", "reclameblokken"),
          })}
        />
        <Stat
          label="Bulletins"
          value={lengthWords(stats.bulletins.ms)}
          note={counted(stats.bulletins.count, "bulletin", "bulletins")}
        />
        <Stat
          label={say(lang, { en: "On air", nl: "Op antenne" })}
          value={`${stats.airing} / ${rows.length}`}
          note={say(lang, { en: "places", nl: "plaatsen" })}
        />
      </Stats>
      <div className="border-b border-line px-4 pt-4 pb-3">
        <HourBar parts={clockParts(rows)} />
      </div>
      {notes.length > 0 && (
        <div className="border-b border-line p-4">
          <Alert
            tone="warning"
            quiet
            title={say(lang, {
              en: `${counted(notes.length, "thing", "things")} to look at in this clock`,
              nl: `${counted(notes.length, "punt", "punten")} na te kijken in deze klok`,
            })}
          >
            <ul
              className="m-0 flex list-disc flex-col gap-1 pl-4"
              aria-label={say(lang, { en: "To look at in this clock", nl: "Na te kijken in deze klok" })}
            >
              {notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          </Alert>
        </div>
      )}
    </>
  );
}
