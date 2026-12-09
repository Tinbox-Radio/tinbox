import type { HTMLAttributes, ReactNode } from "react";

export interface FrameProps extends HTMLAttributes<HTMLDivElement> {
  /** What stands at the left of every screen: the brand, the station switcher, the navigation. */
  sidebar: ReactNode;
}

/** The frame around every screen of an app: a sidebar and, beside it, a top bar over a page. */
export function Frame({ sidebar, className, children, ...rest }: FrameProps) {
  return (
    <div className={className ? `tb-frame ${className}` : "tb-frame"} {...rest}>
      <aside className="tb-sidebar">{sidebar}</aside>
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
}

/** Where a screen is, such as "Radio Beach / On air". The last step is the page's `h1`. */
export function Trail({ steps }: TrailProps) {
  const last = steps.length - 1;
  return (
    <nav aria-label="You are here">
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
