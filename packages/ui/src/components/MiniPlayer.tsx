import type { HTMLAttributes, ReactNode } from "react";
import { Icon } from "./Icon.tsx";

/** Where a player stands: not playing, waiting for the sound, playing it, or unable to. */
export type MiniPlayerState = "idle" | "starting" | "playing" | "trouble";

export interface MiniPlayerProps extends Omit<HTMLAttributes<HTMLElement>, "title"> {
  /** Whose sound it is: the station. */
  station: ReactNode;
  /** What plays, or what the player has to say; nothing leaves the line out. */
  title?: ReactNode;
  /** The line under it: the artist, where the sound comes from, or why it does not. */
  detail?: ReactNode;
  state: MiniPlayerState;
  /** What is heard is the station on air (the red dot): not for a stand-in such as a public stream. */
  live?: boolean;
  /** What the button does, in words: "Listen to Radio Beach live", "Stop listening". */
  toggleLabel: string;
  onToggle: () => void;
}

/**
 * A small player that stays in sight on every screen: one button that starts and stops it, the
 * station, and what plays. It plays nothing itself; the app holds the sound and tells it how it
 * stands. While it plays, three bars move beside the station (still for who asks for less
 * motion), and a red dot says that what is heard is on air now.
 */
export function MiniPlayer({
  station,
  title,
  detail,
  state,
  live = false,
  toggleLabel,
  onToggle,
  className,
  ...rest
}: MiniPlayerProps) {
  const going = state === "starting" || state === "playing";
  return (
    <section className={className ? `tb-mini-player ${className}` : "tb-mini-player"} data-state={state} {...rest}>
      <button type="button" className="tb-mini-player-toggle" aria-label={toggleLabel} onClick={onToggle}>
        <Icon name={going ? "pause" : "play"} size={14} />
      </button>
      <div className="tb-mini-player-text">
        <div className="tb-mini-player-station">
          {live && state === "playing" && <span className="tb-mini-player-dot" aria-hidden="true" />}
          <span className="tb-mini-player-name">{station}</span>
          {state === "playing" && (
            <span className="tb-mini-player-bars" aria-hidden="true">
              <span />
              <span />
              <span />
            </span>
          )}
        </div>
        {title !== undefined && title !== null && <div className="tb-mini-player-title">{title}</div>}
        {detail !== undefined && detail !== null && <div className="tb-mini-player-detail">{detail}</div>}
      </div>
    </section>
  );
}
