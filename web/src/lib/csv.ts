type Cell = string | number | null | undefined;

const cell = (v: Cell): string => {
  if (typeof v === "number") return String(v);
  let s = v ?? "";
  // A name starting with = + - @ would run as a formula in Excel.
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
};

/** Rows → CSV text; the BOM makes Excel read Persian correctly. */
export const toCsv = (rows: Cell[][]): string =>
  `\uFEFF${rows.map((r) => r.map(cell).join(",")).join("\r\n")}\r\n`;

export function downloadCsv(filename: string, rows: Cell[][]): void {
  const url = URL.createObjectURL(new Blob([toCsv(rows)], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
