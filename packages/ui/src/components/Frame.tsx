import { useId, useState, type HTMLAttributes, type MouseEvent, type ReactNode } from "react";
import { Button } from "./Button.tsx";
import { Icon } from "./Icon.tsx";

export interface FrameProps extends HTMLAttributes<HTMLDivElement> {
  /**
   * What names the app at the top of the sidebar, such as the `Brand`. On a narrow screen it is
   * all of the sidebar that stays in sight, beside the button that opens the rest.
   */
  head: ReactNode;
  /** The rest of the sidebar: the station switcher, the navigation, who is signed in. */
  sidebar: ReactNode;
  /** The address of the screen that is open: a menu opened on a narrow screen folds away when it changes. */
  at?: string;
  /**
   * What stays in sight on every screen, such as a `MiniPlayer`: above the foot of the sidebar
   * beside the page. On a narrow screen it lies under the head and is folded with the menu,
   * except while something in it is busy (`data-state` starting or playing).
   */
  dock?: ReactNode;
  /** The word on the button that opens the sidebar on a narrow screen, in the app's language. */
  menuLabel?: string;
}

/**
 * The frame around every screen of an app: a sidebar and, beside it, a top bar over a page.
 * On a narrow screen the sidebar lies on top and is folded to its head: "Menu" opens the rest,
 * and following a link folds it again.
 */
export function Frame({ head, sidebar, at = "", dock, menuLabel = "Menu", className, children, ...rest }: FrameProps) {
  const body = useId();
  // The menu is open for the address it was opened at. On another screen it is folded again,
  // with no effect to run and nothing to dispose.
  const [openAt, setOpenAt] = useState<string | null>(null);
  const open = openAt === at;
  // The link to the screen that is open changes no address, so a link that is followed says so itself.
  const followed = (event: MouseEvent<HTMLDivElement>) => {
    if (event.target instanceof Element && event.target.closest("a") !== null) setOpenAt(null);
  };

  return (
    <div className={className ? `tb-frame ${className}` : "tb-frame"} {...rest}>
      <aside className="tb-sidebar">
        <div className="tb-sidebar-head">
          {head}
          <Button
            className="tb-sidebar-toggle"
            aria-expanded={open}
            aria-controls={body}
            onClick={() => setOpenAt(open ? null : at)}
          >
            {menuLabel}
            <Icon name="chevronDown" />
          </Button>
        </div>
        {dock !== undefined && dock !== null && (
          <div className="tb-sidebar-dock" data-open={open ? "" : undefined}>
            {dock}
          </div>
        )}
        {/* The links are what a person works, by hand or by key; the body only hears that one was followed. */}
        {/* oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions */}
        <div id={body} className="tb-sidebar-body" data-open={open ? "" : undefined} onClick={followed}>
          {sidebar}
        </div>
      </aside>
      <div className="tb-frame-main">{children}</div>
    </div>
  );
}

/** The last block of the sidebar, kept at its foot: who is signed in. */
export function SidebarFoot({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return <div className={className ? `tb-sidebar-foot ${className}` : "tb-sidebar-foot"} {...rest} />;
}

export interface TopBarProps extends Omit<HTMLAttributes<HTMLElement>, "title"> {
  /** Where the screen is: a `Trail`. */
  trail: ReactNode;
  /** The screen's own controls, at the right. */
  actions?: ReactNode;
}

export function TopBar({ trail, actions, className, ...rest }: TopBarProps) {
  return (
    <header className={className ? `tb-topbar ${className}` : "tb-topbar"} {...rest}>
      {trail}
      {actions !== undefined && <div className="tb-topbar-actions">{actions}</div>}
    </header>
  );
}

export interface TrailProps {
  /** From the widest to the screen itself; the last one is the screen's heading. */
  steps: readonly ReactNode[];
  /** What the trail is to a screen reader, in the app's language. */
  label?: string;
}

/** Where a screen is, such as "Radio Beach / On air". The last step is the page's `h1`. */
export function Trail({ steps, label = "You are here" }: TrailProps) {
  const last = steps.length - 1;
  return (
    <nav aria-label={label}>
      <ol className="tb-trail">
        {steps.map((step, index) => (
          // The steps of a trail never change places, so their position names them.
          // oxlint-disable-next-line react/no-array-index-key
          <li key={index} aria-current={index === last ? "page" : undefined}>
            {index === last ? <h1>{step}</h1> : step}
          </li>
        ))}
      </ol>
    </nav>
  );
}

/** The body of a screen, under the top bar. */
export function Page({ className, ...rest }: HTMLAttributes<HTMLElement>) {
  return <main className={className ? `tb-page ${className}` : "tb-page"} {...rest} />;
}

/** The Tinbox mark: a tin seen from above. */
export function Logo({ size = 24 }: { size?: number }) {
  return (
    <svg className="tb-logo" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <rect className="tb-logo-ground" width="24" height="24" rx="5" />
      <circle className="tb-logo-ring" cx="12" cy="12" r="6" fill="none" />
      <circle className="tb-logo-dot" cx="12" cy="12" r="1.8" />
    </svg>
  );
}

/** The mark with the product's name beside it. */
export function Brand({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={className ? `tb-brand ${className}` : "tb-brand"} {...rest}>
      <Logo />
      <span>Tinbox</span>
    </div>
  );
}

export interface StageProps extends Omit<HTMLAttributes<HTMLElement>, "title"> {
  title: ReactNode;
  /** One or two sentences under the title. */
  lead?: ReactNode;
}

/** A screen that stands alone, outside the frame: signing in, an invitation, a password to choose. */
export function Stage({ title, lead, className, children, ...rest }: StageProps) {
  return (
    <main className={className ? `tb-stage ${className}` : "tb-stage"} {...rest}>
      <div className="tb-stage-box">
        <Brand />
        <div className="tb-stage-head">
          <h1>{title}</h1>
          {lead !== undefined && <p>{lead}</p>}
        </div>
        {children}
      </div>
    </main>
  );
}
