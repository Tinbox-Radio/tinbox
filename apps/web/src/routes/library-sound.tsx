import { useLang } from "../app/language.tsx";
import { say } from "../lib/language.ts";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  Alert,
  Button,
  Cell,
  EmptyState,
  HeadCell,
  Icon,
  Mono,
  Panel,
  Row,
  Table,
  Waveform,
  type WaveLevels,
} from "@tinbox/ui";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { changeItem, soundAddress, type LibraryItem, type SentCues } from "../api/library.ts";
import { useApi } from "../app/context.tsx";
import { waveformQuery } from "../app/queries.ts";
import { cueRows, cueSourceWords, cuesPastFileWords, cueWords, kindMark } from "../lib/library-words.ts";
import {
  cueName,
  cueMarks,
  cuesMoved,
  detailAround,
  isCueKey,
  levelsOf,
  listenFrom,
  listenWords,
  moveCue,
  movedWords,
  playerWords,
  sentOf,
  type CueKey,
} from "../lib/sound-words.ts";
import { errorWords } from "../lib/words.ts";
import { useLibraryChanged } from "./library-item-form.tsx";

/**
 * An item's cue points with its sound: the waveform with a flag on every cue point, a player
 * to listen from any of them, and the table of what happens where. Who may change the library
 * drags a flag (or takes it with Tab and moves it with the arrow keys) and saves; `onChange`
 * opens the form where they are typed, and while it is open the `form` stands in the panel.
 */
export function CuePoints({
  item,
  orgId,
  edits,
  onChange,
  form,
}: {
  item: LibraryItem;
  orgId: string;
  /** Whether the person may change the library: only then do the flags move. */
  edits: boolean;
  onChange: (() => void) | null;
  form: ReactNode;
}) {
  const lang = useLang();
  const api = useApi();
  const audio = item.audio;
  const fileId = audio?.durationMs === null || audio === null ? null : audio.id;
  const wave = useQuery({ ...waveformQuery(api, orgId, fileId ?? ""), enabled: fileId !== null });
  const levels = useMemo(
    () => (wave.data === undefined || wave.data === null ? null : levelsOf(wave.data)),
    [wave.data],
  );
  const player = usePlayer(fileId === null ? null : soundAddress(orgId, fileId));
  const stored = useMemo(() => sentOf(item.cues), [item.cues]);
  const [moved, setMoved] = useState<SentCues>(stored);
  const [chosen, setChosen] = useState<CueKey | null>(null);
  // The item changed (saved here or in the form): the flags stand where it says.
  const [shown, setShown] = useState(stored);
  if (shown !== stored) {
    setShown(stored);
    setMoved(stored);
  }
  const changed = useLibraryChanged();
  const save = useMutation({
    mutationFn: (cues: SentCues) => changeItem(api, orgId, item.id, { cues }),
    onSuccess: async () => {
      await changed();
      setChosen(null);
    },
  });

  const change =
    onChange === null ? undefined : (
      <Button
        size="sm"
        aria-label={say(lang, {
          en: say(lang, { en: "Change the cue points", nl: "Cuepunten wijzigen" }),
          nl: "Cuepunten wijzigen",
        })}
        onClick={onChange}
      >
        {say(lang, { en: "Change", nl: "Wijzigen" })}
      </Button>
    );
  if (form !== null) {
    return (
      <Panel
        title={say(lang, { en: say(lang, { en: "Cue points", nl: "Cuepunten" }), nl: "Cuepunten" })}
        aria-label={say(lang, { en: say(lang, { en: "Cue points", nl: "Cuepunten" }), nl: "Cuepunten" })}
        padded={false}
      >
        {form}
      </Panel>
    );
  }

  const fileMs = audio?.durationMs ?? null;
  const differs = cuesMoved(stored, moved, lang);
  const listen = (key: CueKey) => {
    const atMs = moved[key];
    if (atMs !== null) player.play(listenFrom(key, atMs));
  };
  const sound =
    fileId === null || fileMs === null ? null : (
      <Sound
        name={item.title}
        levels={levels}
        reading={wave.isPending}
        failed={wave.isError ? errorWords(wave.error, lang) : null}
        fileMs={fileMs}
        type={kindMark(item.kind)}
        cues={moved}
        chosen={chosen}
        onChoose={setChosen}
        onMove={
          edits && !save.isPending
            ? (key, atMs) => {
                save.reset();
                setMoved((was) => moveCue(was, key, atMs, fileMs));
              }
            : null
        }
        player={player}
      />
    );
  const keep =
    differs.length === 0 ? null : (
      <output className="flex flex-wrap items-center gap-3 border-t border-line px-4 py-3">
        <span className="min-w-0 flex-1 text-text-secondary">
          {say(lang, { en: "Moved:", nl: "Verplaatst:" })} {movedWords(differs, lang)}.
        </span>
        <Button size="sm" variant="primary" disabled={save.isPending} onClick={() => save.mutate(moved)}>
          {save.isPending
            ? say(lang, { en: "Saving…", nl: "Bewaren…" })
            : say(lang, { en: "Save the cue points", nl: "Cuepunten bewaren" })}
        </Button>
        <Button
          size="sm"
          disabled={save.isPending}
          onClick={() => {
            save.reset();
            setMoved(stored);
          }}
        >
          {say(lang, { en: "Put them back", nl: "Zet ze terug" })}
        </Button>
      </output>
    );

  if (item.cues === null) {
    return (
      <Panel
        title={say(lang, { en: say(lang, { en: "Cue points", nl: "Cuepunten" }), nl: "Cuepunten" })}
        aria-label={say(lang, { en: say(lang, { en: "Cue points", nl: "Cuepunten" }), nl: "Cuepunten" })}
        actions={change}
        padded={false}
      >
        {sound}
        <EmptyState
          title={say(lang, { en: say(lang, { en: "No cue points", nl: "Geen cuepunten" }), nl: "Geen cuepunten" })}
        >
          {item.audio === null
            ? say(lang, { en: "They come with the audio.", nl: "Ze komen met de audio." })
            : say(lang, {
                en: "The file plays from its first second to its last.",
                nl: "Het bestand speelt van de eerste tot de laatste seconde.",
              })}
        </EmptyState>
      </Panel>
    );
  }
  const source = cueSourceWords(item.cues, lang);
  const past = cuesPastFileWords(item, lang);
  const rows = cueRows({ ...item.cues, ...moved }, lang);
  return (
    <Panel
      title={say(lang, { en: say(lang, { en: "Cue points", nl: "Cuepunten" }), nl: "Cuepunten" })}
      aria-label={say(lang, { en: say(lang, { en: "Cue points", nl: "Cuepunten" }), nl: "Cuepunten" })}
      actions={change}
      padded={false}
    >
      {past !== null && (
        <div className="border-b border-line p-4">
          <Alert
            tone="warning"
            quiet
            title={say(lang, {
              en: say(lang, { en: "These do not fit the file", nl: "Deze passen niet bij het bestand" }),
              nl: "Deze passen niet bij het bestand",
            })}
          >
            {past}
          </Alert>
        </div>
      )}
      {sound}
      {keep}
      {save.isError && (
        <div className="border-t border-line p-4">
          <Alert tone="error" title={errorWords(save.error, lang)} />
        </div>
      )}
      <div className="overflow-x-auto border-t border-line">
        <Table aria-label={say(lang, { en: say(lang, { en: "Cue points", nl: "Cuepunten" }), nl: "Cuepunten" })}>
          <thead>
            <tr>
              <HeadCell>{say(lang, { en: "At", nl: "Op" })}</HeadCell>
              <HeadCell>{say(lang, { en: "Point", nl: "Punt" })}</HeadCell>
              <HeadCell className="max-sm:hidden">
                {say(lang, { en: "What happens there", nl: "Wat daar gebeurt" })}
              </HeadCell>
              {sound !== null && (
                <HeadCell>
                  <span className="sr-only">
                    {say(lang, { en: say(lang, { en: "Listen", nl: "Luisteren" }), nl: "Luisteren" })}
                  </span>
                </HeadCell>
              )}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <Row key={row.key} aria-selected={chosen === row.key ? true : undefined}>
                <Cell>
                  <Mono>{cueWords(row.atMs)}</Mono>
                </Cell>
                <Cell>{row.label}</Cell>
                <Cell className="text-text-secondary max-sm:hidden">{row.means}</Cell>
                {sound !== null && (
                  <Cell className="text-right">
                    <Button size="sm" aria-label={listenWords(row.key, lang)} onClick={() => listen(row.key)}>
                      {say(lang, { en: say(lang, { en: "Listen", nl: "Luisteren" }), nl: "Luisteren" })}
                    </Button>
                  </Cell>
                )}
              </Row>
            ))}
          </tbody>
        </Table>
      </div>
      {source !== null && (
        <p className="m-0 border-t border-line px-4 py-3 text-label font-normal text-text-muted">
          {say(lang, { en: "Places in the file, from its start.", nl: "Plaatsen in het bestand, vanaf het begin." })}{" "}
          {source}
        </p>
      )}
    </Panel>
  );
}

/** The file's waveform with the cue points on it, the player, and a close look at the flag in hand. */
function Sound({
  name,
  levels,
  reading,
  failed,
  fileMs,
  type,
  cues,
  chosen,
  onChoose,
  onMove,
  player,
}: {
  name: string;
  levels: WaveLevels | null;
  reading: boolean;
  failed: string | null;
  fileMs: number;
  type: ReturnType<typeof kindMark>;
  cues: SentCues;
  chosen: CueKey | null;
  onChoose: (key: CueKey | null) => void;
  onMove: ((key: CueKey, atMs: number) => void) | null;
  player: Player;
}) {
  const lang = useLang();
  const marks = cueMarks(cues, lang);
  const aired = { fromMs: cues.inMs ?? 0, toMs: cues.outMs ?? fileMs };
  const head = player.started ? player.atMs : undefined;
  const chosenAt = chosen === null ? null : cues[chosen];
  const common = {
    levels: levels ?? { pointMs: 1, peak: new Uint8Array(), rms: new Uint8Array() },
    durationMs: fileMs,
    type,
    aired,
    marks,
    chosen,
    headMs: head,
    timeWords: cueWords,
    onMarkChoose: (key: string) => onChoose(isCueKey(key) ? key : null),
    onMarkMove:
      onMove === null
        ? undefined
        : (key: string, atMs: number): void => {
            if (isCueKey(key)) onMove(key, atMs);
          },
    onSeek: (atMs: number) => player.play(atMs),
  };
  return (
    <div className="flex flex-col gap-3 p-4">
      <div className="flex flex-wrap items-center gap-3">
        <Button
          size="sm"
          onClick={() => (player.playing ? player.pause() : player.play())}
          aria-label={
            player.playing
              ? say(lang, { en: "Pause", nl: "Pauze" })
              : say(lang, { en: `Listen to ${name}`, nl: `Luister naar ${name}` })
          }
        >
          <Icon name={player.playing ? "pause" : "play"} size={13} />
          {player.playing ? say(lang, { en: "Pause", nl: "Pauze" }) : say(lang, { en: "Listen", nl: "Luisteren" })}
        </Button>
        <Mono className="text-text-secondary">{playerWords(player.atMs, fileMs, lang)}</Mono>
        {onMove !== null && levels !== null && (
          <span className="ml-auto text-label font-normal text-text-muted max-sm:hidden">
            {say(lang, {
              en: "Drag a flag to move a cue point; a press on the sound listens from there.",
              nl: "Sleep een vlag om een cuepunt te verplaatsen; een klik op de klank luistert vanaf daar.",
            })}
          </span>
        )}
      </div>
      {player.failed && (
        <Alert
          tone="warning"
          quiet
          title={say(lang, {
            en: say(lang, { en: "This browser cannot play the file", nl: "Deze browser kan het bestand niet spelen" }),
            nl: "Deze browser kan het bestand niet spelen",
          })}
        >
          {say(lang, {
            en: "The box plays it all the same. Another browser may know how the file is coded.",
            nl: "De box speelt het toch. Een andere browser kent misschien hoe het bestand gecodeerd is.",
          })}
        </Alert>
      )}
      {failed !== null ? (
        <Alert tone="error" quiet title={failed} />
      ) : levels === null ? (
        <p className="m-0 text-text-muted">
          {reading
            ? say(lang, { en: "Reading the sound of the file…", nl: "De klank van het bestand wordt gelezen…" })
            : say(lang, {
                en: "The waveform shows once Tinbox has measured the file again. It can be listened to already.",
                nl: "De golfvorm verschijnt zodra Tinbox het bestand opnieuw gemeten heeft. Je kan er al naar luisteren.",
              })}
        </p>
      ) : (
        <>
          <Waveform
            aria-label={say(lang, { en: `The sound of ${name}`, nl: `De klank van ${name}` })}
            scale
            {...common}
          />
          {chosen !== null && chosenAt !== null && (
            <div className="flex flex-col gap-1">
              <span className="text-label text-text-muted">
                {say(lang, {
                  en: `Close up: six seconds around “${cueName(chosen, lang).name}”`,
                  nl: `Van dichtbij: zes seconden rond “${cueName(chosen, lang).name}”`,
                })}
              </span>
              <Waveform
                aria-label={say(lang, {
                  en: `Close up of ${cueName(chosen, lang).name.toLowerCase()}`,
                  nl: `Van dichtbij: ${cueName(chosen, lang).name.toLowerCase()}`,
                })}
                size="small"
                scale
                {...detailAround(chosenAt, fileMs)}
                {...common}
                // The close look follows the flag; its own flag moves it too, more finely.
                marks={marks.filter((mark) => mark.key === chosen)}
              />
            </div>
          )}
        </>
      )}
      {player.element}
    </div>
  );
}

interface Player {
  element: ReactNode;
  playing: boolean;
  /** Whether it has been played since the page opened: only then does a head show. */
  started: boolean;
  atMs: number;
  failed: boolean;
  play: (fromMs?: number) => void;
  pause: () => void;
}

/**
 * The browser's own player, kept out of sight: it asks the API for the file in parts. While it
 * plays, its place is read at every frame; nothing runs while it stands still. A player taken
 * off the page stops, as the browser does with a media element that leaves the document.
 */
function usePlayer(src: string | null): Player {
  const audio = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [started, setStarted] = useState(false);
  const [atMs, setAtMs] = useState(0);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!playing) return undefined;
    let frame = 0;
    const read = (): void => {
      const element = audio.current;
      if (element !== null) setAtMs(Math.round(element.currentTime * 1000));
      frame = requestAnimationFrame(read);
    };
    frame = requestAnimationFrame(read);
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  // Another file is another player.
  const [heard, setHeard] = useState(src);
  if (heard !== src) {
    setHeard(src);
    setStarted(false);
    setAtMs(0);
    setFailed(false);
  }

  const play = (fromMs?: number): void => {
    const element = audio.current;
    if (element === null) return;
    if (fromMs !== undefined) {
      element.currentTime = fromMs / 1000;
      setAtMs(fromMs);
    }
    setStarted(true);
    element.play().catch((error: unknown) => {
      // A pause asked for before it began is no failure.
      if (!(error instanceof DOMException && error.name === "AbortError")) setFailed(true);
    });
  };

  return {
    element:
      src === null ? null : (
        // oxlint-disable-next-line jsx-a11y/media-has-caption
        <audio
          ref={audio}
          src={src}
          preload="none"
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => setPlaying(false)}
          onError={() => setFailed(true)}
          onSeeked={(event) => setAtMs(Math.round(event.currentTarget.currentTime * 1000))}
        />
      ),
    playing,
    started,
    atMs,
    failed,
    play,
    pause: () => audio.current?.pause(),
  };
}
