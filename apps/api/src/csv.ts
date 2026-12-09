/**
 * A report as a CSV file for a spreadsheet: a line of column names, every text in quotes, CRLF
 * line ends, and a byte order mark, without which Excel reads UTF-8 as Latin-1.
 */

export type Cell = string | number | null;

/** A spreadsheet runs a cell that starts like this as a formula, also from a file. */
const FORMULA = /^[=+\-@\t\r]/;

const cell = (value: Cell): string => {
  if (value === null) return "";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  // A name somebody typed must stay text: a leading apostrophe is how a spreadsheet is told so.
  const text = FORMULA.test(value) ? `'${value}` : value;
  return `"${text.replaceAll('"', '""')}"`;
};

export function csvOf(header: readonly string[], rows: readonly (readonly Cell[])[]): string {
  const lines = [header, ...rows].map((row) => row.map(cell).join(","));
  return `﻿${lines.join("\r\n")}\r\n`;
}
