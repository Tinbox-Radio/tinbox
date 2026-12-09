import type { HTMLAttributes, ReactNode } from "react";

export interface AlertProps extends Omit<HTMLAttributes<HTMLDivElement>, "title"> {
  tone: "ok" | "warning" | "error";
  title: ReactNode;
  /**
   * One of a list the page is about, such as a station's open alerts: it is content to read,
   * not news to be read out the moment it shows. Without it an error interrupts a screen reader
   * (`role="alert"`) and anything else is announced when there is time (`role="status"`).
   */
  quiet?: boolean;
}

export function Alert({ tone, title, quiet = false, children, className, ...rest }: AlertProps) {
  return (
    <div
      role={quiet ? undefined : tone === "error" ? "alert" : "status"}
      className={className ? `tb-alert ${className}` : "tb-alert"}
      data-tone={tone}
      {...rest}
    >
      <div className="tb-alert-title">{title}</div>
      {children !== undefined && <div className="tb-alert-body">{children}</div>}
    </div>
  );
}
