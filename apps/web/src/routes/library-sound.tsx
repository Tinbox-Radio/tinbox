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
  CUE_NAMES,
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
      <Button size="sm" aria-label="Change the cue points" onClick={onChange}>
        Change
      </Button>
    );
  if (form !== null) {
    return (
      <Panel title="Cue points" aria-label="Cue points" padded={false}>
        {form}
      </Panel>
    );
  }

  const fileMs = audio?.durationMs ?? null;
  const differs = cuesMoved(stored, moved);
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
        failed={wave.isError ? errorWords(wave.error) : null}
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
        <span className="min-w-0 flex-1 text-text-secondary">Moved: {movedWords(differs)}.</span>
        <Button size="sm" variant="primary" disabled={save.isPending} onClick={() => save.mutate(moved)}>
          {save.isPending ? "Saving…" : "Save the cue points"}
        </Button>
        <Button
          size="sm"
          disabled={save.isPending}
          onClick={() => {
            save.reset();
            setMoved(stored);
          }}
        >
          Put them back
        </Button>
      </output>
    );

  if (item.cues === null) {
    return (
      <Panel title="Cue points" aria-label="Cue points" actions={change} padded={false}>
        {sound}
        <EmptyState title="No cue points">
          {item.audio === null ? "They come with the audio." : "The file plays from its first second to its last."}
        </EmptyState>
      </Panel>
    );
  }
  const source = cueSourceWords(item.cues);
  const past = cuesPastFileWords(item);
  const rows = cueRows({ ...item.cues, ...moved });
  return (
    <Panel title="Cue points" aria-label="Cue points" actions={change} padded={false}>
      {past !== null && (
        <div className="border-b border-line p-4">
          <Alert tone="warning" quiet title="These do not fit the file">
            {past}
          </Alert>
        </div>
      )}
      {sound}
      {keep}
      {save.isError && (
        <div className="border-t border-line p-4">
          <Alert tone="error" title={errorWords(save.error)} />
        </div>
      )}
      <div className="overflow-x-auto border-t border-line">
        <Table aria-label="Cue points">
          <thead>
            <tr>
              <HeadCell>At</HeadCell>
              <HeadCell>Point</HeadCell>
              <HeadCell className="max-sm:hidden">What happens there</HeadCell>
              {sound !== null && (
                <HeadCell>
                  <span className="sr-only">Listen</span>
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
                    <Button size="sm" aria-label={listenWords(row.key)} onClick={() => listen(row.key)}>
                      Listen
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
          Places in the file, from its start. {source}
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
  const marks = cueMarks(cues);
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
          aria-label={player.playing ? "Pause" : `Listen to ${name}`}
        >
          <Icon name={player.playing ? "pause" : "play"} size={13} />
          {player.playing ? "Pause" : "Listen"}
        </Button>
        <Mono className="text-text-secondary">{playerWords(player.atMs, fileMs)}</Mono>
        {onMove !== null && levels !== null && (
          <span className="ml-auto text-label font-normal text-text-muted max-sm:hidden">
            Drag a flag to move a cue point; a press on the sound listens from there.
          </span>
        )}
      </div>
      {player.failed && (
        <Alert tone="warning" quiet title="This browser cannot play the file">
          The box plays it all the same. Another browser may know how the file is coded.
        </Alert>
      )}
      {failed !== null ? (
        <Alert tone="error" quiet title={failed} />
      ) : levels === null ? (
        <p className="m-0 text-text-muted">
          {reading
            ? "Reading the sound of the file…"
            : "The waveform shows once Tinbox has measured the file again. It can be listened to already."}
        </p>
      ) : (
        <>
          <Waveform aria-label={`The sound of ${name}`} scale {...common} />
          {chosen !== null && chosenAt !== null && (
            <div className="flex flex-col gap-1">
              <span className="text-label text-text-muted">
                Close up: six seconds around “{CUE_NAMES[chosen].name}”
              </span>
              <Waveform
                aria-label={`Close up of ${CUE_NAMES[chosen].name.toLowerCase()}`}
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
