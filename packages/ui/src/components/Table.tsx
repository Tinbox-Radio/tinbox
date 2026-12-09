import type { HTMLAttributes, TableHTMLAttributes, TdHTMLAttributes, ThHTMLAttributes } from "react";

export function Table({ className, ...rest }: TableHTMLAttributes<HTMLTableElement>) {
  return <table className={className ? `tb-table ${className}` : "tb-table"} {...rest} />;
}

export type RowState = "past" | "live" | "selected";

export interface RowProps extends HTMLAttributes<HTMLTableRowElement> {
  state?: RowState | undefined;
}

export function Row({ state, ...rest }: RowProps) {
  return <tr data-state={state} {...rest} />;
}

export interface CellProps extends TdHTMLAttributes<HTMLTableCellElement> {
  align?: "left" | "right";
}

export function Cell({ align, ...rest }: CellProps) {
  return <td data-align={align === "right" ? "right" : undefined} {...rest} />;
}

export interface HeadCellProps extends ThHTMLAttributes<HTMLTableCellElement> {
  align?: "left" | "right";
}

export function HeadCell({ align, ...rest }: HeadCellProps) {
  return <th data-align={align === "right" ? "right" : undefined} {...rest} />;
}
