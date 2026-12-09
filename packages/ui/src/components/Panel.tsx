import type { HTMLAttributes, ReactNode } from "react";

export interface PanelProps extends Omit<HTMLAttributes<HTMLElement>, "title"> {
  title?: ReactNode;
  /** Controls shown at the right of the header. */
  actions?: ReactNode;
  /** Pad the body. Turn off for a table that runs edge to edge. Default true. */
  padded?: boolean;
}

/** A surface with a hairline border and 6 px corners. Never a shadow. */
export function Panel({ title, actions, padded = true, className, children, ...rest }: PanelProps) {
  const hasHeader = title !== undefined || actions !== undefined;
  return (
    <section className={className ? `tb-panel ${className}` : "tb-panel"} {...rest}>
      {hasHeader && (
        <header className="tb-panel-header">
          {title !== undefined && <h2 className="tb-panel-title">{title}</h2>}
          {actions !== undefined && <div>{actions}</div>}
        </header>
      )}
      {padded ? <div className="tb-panel-body">{children}</div> : children}
    </section>
  );
}
