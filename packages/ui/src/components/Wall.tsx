import { useId, type HTMLAttributes, type ReactNode } from "react";

export interface WallProps extends Omit<HTMLAttributes<HTMLElement>, "title"> {
  /** What the wall is of: the station. The screen's one `h1`. */
  title: ReactNode;
  /** Under the title: how things stand, as a few badges. */
  lights?: ReactNode;
  /** At the right of the head: the clock. */
  clock?: ReactNode;
  /** Under everything, small: the way off the wall, for whoever stands at the screen. */
  foot?: ReactNode;
}

/**
 * A screen that hangs on a wall and is read from across a room. It fills the window and has no
 * sidebar, and what stands on it is sized by the screen it hangs on: the `wall` scale of the
 * tokens (`text-wall-*`, `gap-wall-gap`), never the sizes of the other screens. A `Badge`, the
 * `LiveBadge`, `Mono`, a `ContentMark`, `Progress`, an `HourBar` and a `Meter` grow with it.
 */
export function Wall({ title, lights, clock, foot, className, children, ...rest }: WallProps) {
  return (
    <main className={className ? `tb-wall ${className}` : "tb-wall"} {...rest}>
      <header className="tb-wall-head">
        <div className="tb-wall-name">
          <h1>{title}</h1>
          {lights !== undefined && <div className="tb-wall-lights">{lights}</div>}
        </div>
        {clock !== undefined && <div className="tb-wall-clock">{clock}</div>}
      </header>
      {children}
      {foot !== undefined && <footer className="tb-wall-foot">{foot}</footer>}
    </main>
  );
}

export interface WallPartProps extends Omit<HTMLAttributes<HTMLElement>, "title"> {
  /** What the part holds, in a word or two above it. It names the part to a screen reader. */
  title?: ReactNode;
  /** At the right of the title. */
  aside?: ReactNode;
}

/**
 * One part of a wall: a surface with a hairline border, and small above it what it holds. The
 * title is no heading: a wall has two, the station and the item on air.
 */
export function WallPart({ title, aside, className, children, ...rest }: WallPartProps) {
  const id = useId();
  const hasHead = title !== undefined || aside !== undefined;
  return (
    <section
      className={className ? `tb-wall-part ${className}` : "tb-wall-part"}
      aria-labelledby={title === undefined ? undefined : id}
      {...rest}
    >
      {hasHead && (
        <div className="tb-wall-part-head">
          {title !== undefined && (
            <span id={id} className="tb-wall-part-title">
              {title}
            </span>
          )}
          {aside}
        </div>
      )}
      {children}
    </section>
  );
}

export interface WallListProps extends HTMLAttributes<HTMLElement> {
  /** The order says something: what comes first, comes first. */
  ordered?: boolean;
}

/** A list on a wall: one line for each `li`, a hairline between two. */
export function WallList({ ordered = false, className, ...rest }: WallListProps) {
  const List = ordered ? "ol" : "ul";
  return <List className={className ? `tb-wall-list ${className}` : "tb-wall-list"} {...rest} />;
}
