import type { HTMLAttributes, ReactNode } from "react";

export interface EmptyStateProps extends Omit<HTMLAttributes<HTMLDivElement>, "title"> {
  /** What is not there, in a few words. */
  title: ReactNode;
  /** What to do about it, such as a button. */
  action?: ReactNode;
}

/** Where a list or a screen has nothing to show: say so, and say what to do next. */
export function EmptyState({ title, action, className, children, ...rest }: EmptyStateProps) {
  return (
    <div className={className ? `tb-empty ${className}` : "tb-empty"} {...rest}>
      <div className="tb-empty-title">{title}</div>
      {children !== undefined && <div>{children}</div>}
      {action !== undefined && <div className="tb-empty-action">{action}</div>}
    </div>
  );
}
