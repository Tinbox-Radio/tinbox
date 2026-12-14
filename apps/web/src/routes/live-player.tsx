import { useQuery, useQueryClient } from "@tanstack/react-query";
import { MiniPlayer } from "@tinbox/ui";
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { livePartsAddress } from "../api/live.ts";
import { canFeed, feedLive } from "../app/live-feed.ts";
import { useApi } from "../app/context.tsx";
import { liveQuery, onAirQuery, streamsQuery } from "../app/queries.ts";
import {
  BOX_AGAIN_MOST,
  playerWords,
  sourceAfter,
  sourcesOf,
  type Listening,
  type LiveSource,
} from "../lib/live-words.ts";

/** A station as the player needs it. */
export interface LiveStation {
  orgId: string;
  id: string;
  name: string;
}

interface LivePlayer {
  /** The station the player is for once it was started; null before. */
  station: LiveStation | null;
  listening: Listening;
  start: (station: LiveStation) => void;
  stop: () => void;
}

const LiveContext = createContext<LivePlayer | null>(null);

function useLivePlayer(): LivePlayer {
  const player = useContext(LiveContext);
  if (player === null) throw new Error("useLivePlayer must be used inside <LivePlayerProvider>");
  return player;
}

/**
 * The live player of the organisation's screens: one `<audio>`, out of sight, that stays while
 * a person goes from screen to screen (also to the wall, which has no sidebar). It plays the
 * box on air while the box is heard, which sends its sound only while somebody listens, and
 * a public stream of the station where the box cannot be heard or its sound does not come.
 * The box's sound is fed to the element part by part (`feedLive`): short asks, so nothing
 * keeps the service busy while somebody listens. A feed that stops (the box went quiet, the
 * line broke) starts again at once, `BOX_AGAIN_MOST` times in a row before the next source is
 * tried.
 */
export function LivePlayerProvider({ children }: { children: ReactNode }) {
  const api = useApi();
  const queryClient = useQueryClient();
  const audio = useRef<HTMLAudioElement>(null);
  const [station, setStation] = useState<LiveStation | null>(null);
  const [listening, setListening] = useState<Listening>({ stage: "idle" });
  // What the events of the element are about: read where React's state would be a step behind.
  const now = useRef<{ station: LiveStation | null; source: LiveSource | null; sources: LiveSource[] }>({
    station: null,
    source: null,
    sources: [],
  });
  /** Counts every start and stop, so that an answer to an older one changes nothing. */
  const turn = useRef(0);
  const boxEnds = useRef(0);
  /** What stops the feed of the box's sound, while it is fed. */
  const feed = useRef<(() => void) | null>(null);

  const silence = (): void => {
    const element = audio.current;
    now.current.source = null;
    feed.current?.();
    feed.current = null;
    if (element === null) return;
    element.pause();
    element.removeAttribute("src");
    element.load();
  };

  const play = (source: LiveSource): void => {
    const element = audio.current;
    const playing = now.current.station;
    if (element === null || playing === null) return;
    feed.current?.();
    feed.current = null;
    now.current.source = source;
    if (source.kind === "box") {
      feed.current = feedLive({
        element,
        addressAfter: (after) => livePartsAddress(playing.orgId, playing.id, after),
        onTrouble: () => onTrouble(),
      });
    } else {
      element.disableRemotePlayback = false;
      element.src = source.url;
    }
    setListening({ stage: "starting", source });
    element.play().catch((error: unknown) => {
      // A stop asked for before the sound came is no failure; any other refusal is the
      // element's error, which goes on to the next source.
      if (error instanceof DOMException && error.name === "AbortError") return;
      onTrouble();
    });
  };

  /** The sound of the source that plays ended or never came. */
  const onTrouble = (): void => {
    const source = now.current.source;
    if (source === null) return;
    if (source.kind === "box" && boxEnds.current < BOX_AGAIN_MOST) {
      boxEnds.current += 1;
      play(source);
      return;
    }
    boxEnds.current = 0;
    const next = sourceAfter(now.current.sources, source);
    if (next !== null) {
      play(next);
      return;
    }
    silence();
    setListening({ stage: "trouble", why: "failed" });
  };

  const start = (chosen: LiveStation): void => {
    turn.current += 1;
    const mine = turn.current;
    silence();
    boxEnds.current = 0;
    now.current = { station: chosen, source: null, sources: [] };
    setStation(chosen);
    setListening({ stage: "asking" });
    const asked = async () => {
      const [live, streams] = await Promise.all([
        queryClient.fetchQuery(liveQuery(api, chosen.orgId, chosen.id)).catch(() => null),
        queryClient.fetchQuery(streamsQuery(api, chosen.orgId, chosen.id)).catch(() => []),
      ]);
      if (mine !== turn.current) return;
      const sources = sourcesOf(live, streams, canFeed());
      now.current.sources = sources;
      const first = sources[0];
      if (first === undefined) setListening({ stage: "trouble", why: "none" });
      else play(first);
    };
    void asked();
  };

  const stop = (): void => {
    turn.current += 1;
    silence();
    setListening({ stage: "idle" });
  };

  // A player taken off the page leaves nothing playing.
  useEffect(
    () => () => {
      feed.current?.();
      const element = audio.current;
      if (element === null) return;
      element.pause();
      element.removeAttribute("src");
    },
    [],
  );

  // What a press does is always this render's; the player handed down changes only with what it shows.
  const acts = useRef({ start, stop });
  useEffect(() => {
    acts.current = { start, stop };
  });
  const player = useMemo(
    () => ({
      station,
      listening,
      start: (chosen: LiveStation) => acts.current.start(chosen),
      stop: () => acts.current.stop(),
    }),
    [station, listening],
  );

  return (
    <LiveContext value={player}>
      {children}
      {/* A station's sound has no words to caption. */}
      {/* oxlint-disable-next-line jsx-a11y/media-has-caption */}
      <audio
        ref={audio}
        preload="none"
        onPlaying={() => {
          const source = now.current.source;
          if (source !== null) setListening({ stage: "playing", source });
        }}
        onEnded={onTrouble}
        onError={onTrouble}
      />
    </LiveContext>
  );
}

/**
 * The player as the sidebar shows it: for the station it plays, else the station that is
 * open; nothing on a screen of no station while it is still.
 */
export function LiveDock({ open }: { open: LiveStation | null }) {
  const api = useApi();
  const { station, listening, start, stop } = useLivePlayer();
  const shown = listening.stage !== "idle" && station !== null ? station : open;
  const onAir = useQuery({
    ...onAirQuery(api, shown?.orgId ?? "", shown?.id ?? ""),
    enabled: shown !== null && listening.stage === "playing",
  });
  if (shown === null) return null;
  const words = playerWords(listening, shown.name, onAir.data ?? null);
  const going = listening.stage === "asking" || listening.stage === "starting" || listening.stage === "playing";
  return (
    <MiniPlayer
      aria-label="Live player"
      station={shown.name}
      title={words.title}
      detail={words.detail}
      state={words.state}
      live={words.live}
      toggleLabel={words.toggle}
      onToggle={() => (going ? stop() : start(shown))}
    />
  );
}
