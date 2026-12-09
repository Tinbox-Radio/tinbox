import type { HTMLAttributes, ReactNode } from "react";

export interface AlertProps extends Omit<HTMLAttributes<HTMLDivElement>, "title"> {
  tone: "ok" | "warning" | "error";
  title: ReactNode;
}

export function Alert({ tone, title, children, className, ...rest }: AlertProps) {
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={className ? `tb-alert ${className}` : "tb-alert"}
      data-tone={tone}
      {...rest}
    >
      <div className="tb-alert-title">{title}</div>
      {children !== undefined && <div className="tb-alert-body">{children}</div>}
    </div>
  );
}
