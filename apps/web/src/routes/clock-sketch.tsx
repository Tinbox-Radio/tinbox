import { Alert, HourBar, Stat, Stats } from "@tinbox/ui";
import type { Clock } from "../api/programme.ts";
import { clockNotes, clockParts, clockStats, fillsWords, type ClockRow, type Names } from "../lib/clock-words.ts";
import { lengthWords } from "../lib/on-air-words.ts";
import { counted } from "../lib/words.ts";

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
  const stats = clockStats(rows, clock);
  const notes = clockNotes(clock, rows, names);
  return (
    <>
      <Stats className="border-b border-line">
        <Stat label="Fills" value={lengthWords(stats.filledMs)} note={fillsWords(stats)} />
        <Stat label="Music" value={lengthWords(stats.music.ms)} note={counted(stats.music.count, "song", "songs")} />
        <Stat
          label="Breaks"
          value={lengthWords(stats.breaks.ms)}
          note={counted(stats.breaks.count, "break", "breaks")}
        />
        <Stat
          label="Bulletins"
          value={lengthWords(stats.bulletins.ms)}
          note={counted(stats.bulletins.count, "bulletin", "bulletins")}
        />
        <Stat label="On air" value={`${stats.airing} / ${rows.length}`} note="places" />
      </Stats>
      <div className="border-b border-line px-4 pt-4 pb-3">
        <HourBar parts={clockParts(rows)} />
      </div>
      {notes.length > 0 && (
        <div className="border-b border-line p-4">
          <Alert tone="warning" quiet title={`${counted(notes.length, "thing", "things")} to look at in this clock`}>
            <ul className="m-0 flex list-disc flex-col gap-1 pl-4" aria-label="To look at in this clock">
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
