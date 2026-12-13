import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import type { ContentType } from "../tokens.ts";

/** A file's level through time: one byte a point, `(b - 255) / 2` dBFS, as the analyser measures it. */
export interface WaveLevels {
  pointMs: number;
  peak: Uint8Array;
  rms: Uint8Array;
}

/** A place marked on the waveform: a cue point, an intro's end. */
export interface WaveMark {
  key: string;
  atMs: number;
  /** The short word on its flag: "In", "Segue". */
  label: string;
  /** What a screen reader says it is: "Cue in". */
  name: string;
}

export interface WaveformProps {
  levels: WaveLevels;
  /** The file's length. */
  durationMs: number;
  /** What part of the file shows; the whole file without it. */
  fromMs?: number | undefined;
  toMs?: number | undefined;
  /** The part that goes on air, from cue in to cue out: what lies outside it is grey. */
  aired?: { fromMs: number; toMs: number } | undefined;
  /** How far it has played: what lies before is in colour, what is to come is grey. */
  playedMs?: number | undefined;
  /** Where the player stands: a line across. */
  headMs?: number | undefined;
  /** A head that is on air now is drawn in the on-air red. */
  live?: boolean;
  /** Its colour: what it sounds like. Without one it is drawn in text colours. */
  type?: ContentType | null | undefined;
  marks?: readonly WaveMark[];
  /** The mark that is chosen: drawn in the link colour. */
  chosen?: string | null | undefined;
  /** Given: the marks can be dragged and moved with the arrow keys (10 ms, 100 ms with Shift, 1 s a page). */
  onMarkMove?: ((key: string, atMs: number) => void) | undefined;
  /** A mark was taken hold of: by the pointer, or by the keyboard's focus. */
  onMarkChoose?: ((key: string) => void) | undefined;
  /** Given: a press on the waveform asks to listen from there. */
  onSeek?: ((atMs: number) => void) | undefined;
  /** How a time is said on a mark's flag for a screen reader and on the scale. */
  timeWords?: (ms: number) => string;
  /** A scale of times under it. */
  scale?: boolean;
  size?: "large" | "small";
  "aria-label": string;
  className?: string;
  children?: ReactNode;
}

/** The base64 the API gives, as bytes. */
export function levelBytes(base64: string): Uint8Array {
  const text = atob(base64);
  const bytes = new Uint8Array(text.length);
  for (let index = 0; index < text.length; index += 1) bytes[index] = text.charCodeAt(index);
  return bytes;
}

/** How quiet a level may be and still show: anything under is flat. */
export const WAVE_FLOOR_DB = -48;

/**
 * How tall a level is drawn, from 0 to 1. Decibels from the floor up, squared, so that a song
 * at full level still shows its beats and a fade can be followed to its end.
 */
export function waveHeight(byte: number): number {
  const db = (byte - 255) / 2;
  const share = Math.min(1, Math.max(0, (db - WAVE_FLOOR_DB) / -WAVE_FLOOR_DB));
  return share * share;
}

/** A column of the drawing: the loudest peak and the mean of the levels of the points it covers. */
export interface WaveColumn {
  fromMs: number;
  toMs: number;
  peak: number;
  rms: number;
}

/** The levels between two times put into so many columns, each as tall as `waveHeight` says. */
export function waveColumns(levels: WaveLevels, fromMs: number, toMs: number, columns: number): WaveColumn[] {
  const out: WaveColumn[] = [];
  const span = toMs - fromMs;
  if (columns <= 0 || span <= 0 || levels.pointMs <= 0) return out;
  const points = Math.min(levels.peak.length, levels.rms.length);
  for (let column = 0; column < columns; column += 1) {
    const start = fromMs + (span * column) / columns;
    const end = fromMs + (span * (column + 1)) / columns;
    const first = Math.max(0, Math.floor(start / levels.pointMs));
    // A column narrower than a point still shows the point it lies in.
    const last = Math.min(points - 1, Math.max(first, Math.ceil(end / levels.pointMs) - 1));
    let peak = 0;
    let rms = 0;
    let counted = 0;
    for (let point = first; point <= last; point += 1) {
      peak = Math.max(peak, waveHeight(levels.peak[point] ?? 0));
      rms += waveHeight(levels.rms[point] ?? 0);
      counted += 1;
    }
    out.push({ fromMs: start, toMs: end, peak, rms: counted === 0 ? 0 : rms / counted });
  }
  return out;
}

/** Steps a scale of times goes by, in ms: it takes the first that gives at most `most` ticks. */
const SCALE_STEPS = [
  100, 250, 500, 1000, 2000, 5000, 10_000, 15_000, 30_000, 60_000, 120_000, 300_000, 600_000, 900_000,
];

/** The times a scale marks between two times, at a round step. */
/** How wide a flag is taken to be: its label in the label size, with its padding. */
const flagWidth = (label: string): number => label.length * 7 + 12;

/**
 * Where each mark's flag goes, so that no two cover each other: on the first row, else on the
 * second; hanging to the left of its line where it would run past the right edge.
 */
export function flagPlaces(
  marks: readonly Pick<WaveMark, "key" | "atMs" | "label">[],
  fromMs: number,
  toMs: number,
  width: number,
): Map<string, { row: 0 | 1; left: boolean }> {
  const places = new Map<string, { row: 0 | 1; left: boolean }>();
  const ends: [number, number] = [-Infinity, -Infinity];
  const span = Math.max(1, toMs - fromMs);
  for (const mark of marks.toSorted((a, b) => a.atMs - b.atMs)) {
    const x = ((mark.atMs - fromMs) / span) * width;
    const wide = flagWidth(mark.label);
    const left = x + wide > width;
    const start = left ? x - wide : x;
    const row: 0 | 1 = start >= ends[0] + 2 ? 0 : start >= ends[1] + 2 ? 1 : ends[0] <= ends[1] ? 0 : 1;
    ends[row] = start + wide;
    places.set(mark.key, { row, left });
  }
  return places;
}

export function scaleTicks(fromMs: number, toMs: number, most: number): number[] {
  const span = toMs - fromMs;
  if (span <= 0 || most <= 0) return [];
  const step = SCALE_STEPS.find((candidate) => span / candidate <= most) ?? 1_800_000;
  const ticks: number[] = [];
  for (let at = Math.ceil(fromMs / step) * step; at <= toMs; at += step) ticks.push(at);
  return ticks;
}

const NO_MARKS: readonly WaveMark[] = [];
const BAR_PX = 2;
const GAP_PX = 1;
const STEP_KEYS: Record<string, number> = { ArrowLeft: -10, ArrowRight: 10, PageDown: -1000, PageUp: 1000 };

const defaultTime = (ms: number): string => {
  const tenths = Math.round(ms / 100);
  const seconds = Math.floor(tenths / 10);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}.${tenths % 10}`;
};

/** A rectangle for each column, as one path: mirrored around the middle of the height. */
function barsPath(columns: readonly { index: number; level: number }[], height: number): string {
  const middle = height / 2;
  let path = "";
  for (const { index, level } of columns) {
    // Even silence keeps a hairline, so the drawing reads as one line through time.
    const half = Math.max(0.5, (level * height) / 2);
    const x = index * (BAR_PX + GAP_PX);
    path += `M${x} ${(middle - half).toFixed(1)}h${BAR_PX}v${(half * 2).toFixed(1)}h-${BAR_PX}z`;
  }
  return path;
}

type Shade = "colour" | "grey";

/**
 * A file drawn as its sound: a bar for every few pixels, as tall as the loudest moment in it,
 * with its body (the mean level) drawn darker inside. Marks stand on it as flagged lines; given
 * `onMarkMove`, each is a slider that the pointer drags and the arrow keys move. The drawing is
 * decorative: say beside it what the marks are, in words and times.
 */
export function Waveform({
  levels,
  durationMs,
  fromMs = 0,
  toMs = durationMs,
  aired,
  playedMs,
  headMs,
  live = false,
  type,
  marks = NO_MARKS,
  chosen,
  onMarkMove,
  onMarkChoose,
  onSeek,
  timeWords = defaultTime,
  scale = false,
  size = "large",
  "aria-label": label,
  className,
  children,
}: WaveformProps) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [dragging, setDragging] = useState<string | null>(null);

  useEffect(() => {
    const element = box.current;
    if (element === null) return undefined;
    setWidth(element.clientWidth);
    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(([entry]) => {
      if (entry !== undefined) setWidth(Math.round(entry.contentRect.width));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const span = Math.max(1, toMs - fromMs);
  const share = (ms: number): number => Math.min(1, Math.max(0, (ms - fromMs) / span));
  const percent = (ms: number): string => `${(share(ms) * 100).toFixed(3)}%`;
  const msAt = (clientX: number): number => {
    const rect = box.current?.getBoundingClientRect();
    if (rect === undefined || rect.width <= 0) return fromMs;
    const at = fromMs + ((clientX - rect.left) / rect.width) * span;
    return Math.round(Math.min(durationMs, Math.max(0, at)));
  };

  const height = size === "large" ? 96 : 48;
  const columns = waveColumns(levels, fromMs, toMs, Math.floor(width / (BAR_PX + GAP_PX)));
  const shadeOf = (column: WaveColumn): Shade => {
    const middle = (column.fromMs + column.toMs) / 2;
    if (aired !== undefined && (middle < aired.fromMs || middle > aired.toMs)) return "grey";
    if (playedMs !== undefined && middle > playedMs) return "grey";
    return "colour";
  };
  const paths = (shade: Shade) => {
    const these = columns.flatMap((column, index) => (shadeOf(column) === shade ? [{ index, column }] : []));
    if (these.length === 0) return null;
    return (
      <g data-shade={shade}>
        <path
          className="tb-waveform-peak"
          d={barsPath(
            these.map(({ index, column }) => ({ index, level: column.peak })),
            height,
          )}
        />
        <path
          className="tb-waveform-rms"
          d={barsPath(
            these.map(({ index, column }) => ({ index, level: column.rms })),
            height,
          )}
        />
      </g>
    );
  };

  const moves = onMarkMove !== undefined;
  const markKey = (mark: WaveMark) => (event: KeyboardEvent<HTMLDivElement>) => {
    const step = STEP_KEYS[event.key];
    if (step === undefined || onMarkMove === undefined) return;
    event.preventDefault();
    const by = event.shiftKey && Math.abs(step) < 1000 ? step * 10 : step;
    onMarkMove(mark.key, Math.min(durationMs, Math.max(0, mark.atMs + by)));
  };
  const markDown = (mark: WaveMark) => (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    event.currentTarget.focus();
    setDragging(mark.key);
    onMarkChoose?.(mark.key);
  };
  const markMove = (mark: WaveMark) => (event: ReactPointerEvent<HTMLDivElement>) => {
    if (dragging !== mark.key || onMarkMove === undefined) return;
    onMarkMove(mark.key, msAt(event.clientX));
  };
  const markUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId);
    setDragging(null);
  };

  // A time at either end is kept inside the drawing rather than centred on its place.
  const edgeOf = (tick: number): "start" | "end" | undefined => {
    const part = (tick - fromMs) / Math.max(1, toMs - fromMs);
    return part < 0.04 ? "start" : part > 0.96 ? "end" : undefined;
  };
  const ticks = scale ? scaleTicks(fromMs, toMs, Math.max(2, Math.floor(width / 90))) : [];
  const shown = marks.filter((mark) => mark.atMs >= fromMs && mark.atMs <= toMs);
  const places = flagPlaces(shown, fromMs, toMs, width);
  const rows = [...places.values()].some((place) => place.row === 1) ? "2" : "1";

  return (
    <div
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
      role="group"
      aria-label={label}
      className={className ? `tb-waveform ${className}` : "tb-waveform"}
      data-type={type ?? undefined}
      data-size={size}
    >
      {/* A press here asks to listen from there: the page has buttons that do the same, for keys. */}
      {/* oxlint-disable-next-line jsx-a11y/no-static-element-interactions */}
      <div
        ref={box}
        className="tb-waveform-track"
        data-seeks={onSeek === undefined ? undefined : ""}
        data-flags={marks.length > 0 ? rows : undefined}
        onPointerDown={
          onSeek === undefined
            ? undefined
            : (event) => {
                if (event.button !== 0) return;
                onSeek(msAt(event.clientX));
              }
        }
      >
        <svg
          className="tb-waveform-drawing"
          width={width}
          height={height}
          viewBox={`0 0 ${Math.max(1, width)} ${height}`}
          aria-hidden="true"
          focusable="false"
        >
          {paths("grey")}
          {paths("colour")}
        </svg>
        {headMs !== undefined && headMs >= fromMs && headMs <= toMs && (
          <span className="tb-waveform-head" data-live={live ? "" : undefined} style={{ left: percent(headMs) }} />
        )}
        {shown.map((mark) =>
          moves ? (
            <div
              key={mark.key}
              className="tb-waveform-mark"
              data-chosen={chosen === mark.key ? "" : undefined}
              data-moves=""
              style={{ left: percent(mark.atMs) }}
              // A flag on a drawing that is dragged along it: no input of the browser draws so.
              // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
              role="slider"
              tabIndex={0}
              aria-label={mark.name}
              aria-valuemin={0}
              aria-valuemax={durationMs}
              aria-valuenow={mark.atMs}
              aria-valuetext={timeWords(mark.atMs)}
              onKeyDown={markKey(mark)}
              onFocus={() => onMarkChoose?.(mark.key)}
              onPointerDown={markDown(mark)}
              onPointerMove={markMove(mark)}
              onPointerUp={markUp}
              onPointerCancel={markUp}
            >
              <Flag place={places.get(mark.key)}>{mark.label}</Flag>
            </div>
          ) : (
            <div
              key={mark.key}
              className="tb-waveform-mark"
              data-chosen={chosen === mark.key ? "" : undefined}
              style={{ left: percent(mark.atMs) }}
              aria-hidden="true"
            >
              <Flag place={places.get(mark.key)}>{mark.label}</Flag>
            </div>
          ),
        )}
        {children}
      </div>
      {scale && (
        <div className="tb-waveform-scale" aria-hidden="true">
          {ticks.map((tick) => (
            <span key={tick} style={{ left: percent(tick) }} data-edge={edgeOf(tick)}>
              {timeWords(tick)}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function Flag({ place, children }: { place: { row: 0 | 1; left: boolean } | undefined; children: ReactNode }) {
  return (
    <span
      className="tb-waveform-flag"
      data-row={place?.row === 1 ? "2" : undefined}
      data-side={place?.left ? "left" : undefined}
    >
      {children}
    </span>
  );
}
