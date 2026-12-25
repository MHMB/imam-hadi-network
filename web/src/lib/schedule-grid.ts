import jalaali from "jalaali-js";

/**
 * The installment table of a loan.  State is per lender (that is how it is
 * stored); the screen shows it per installment, so `groupByDate` is only a
 * view and every row in it points back at its lender and position.
 */
export type GridInstallment = {
  id?: number | null;
  year: number;
  month: number;
  day: number;
  amount: string;
  /** Already paid on this installment (schedule edit): amount can't go below it. */
  paid?: string;
  /** A payment touched it once (even if voided): it can be edited, not deleted. */
  locked?: boolean;
};
export type GridLender = {
  key: string;
  name: string;
  amount: string;
  installments: GridInstallment[];
};
export type GridRef = { li: number; ii: number };
export type GridGroup = { year: number; month: number; day: number; rows: GridRef[] };

/** Exact sum of decimal strings in thousandths (avoids float drift on money). */
export const sumMilli = (xs: string[]) =>
  xs.reduce((acc, x) => acc + Math.round(Number(x || 0) * 1000), 0);

const ymd = (i: { year: number; month: number; day: number }) =>
  i.year * 10000 + i.month * 100 + i.day;

/** One group per due date, oldest first; rows keep the lender order. */
export function groupByDate(lenders: GridLender[]): GridGroup[] {
  const groups = new Map<number, GridGroup>();
  lenders.forEach((l, li) =>
    l.installments.forEach((i, ii) => {
      const g = groups.get(ymd(i)) ?? { year: i.year, month: i.month, day: i.day, rows: [] };
      g.rows.push({ li, ii });
      groups.set(ymd(i), g);
    }),
  );
  return [...groups.values()].sort((a, b) => ymd(a) - ymd(b));
}

const mapRows = (
  lenders: GridLender[],
  rows: GridRef[],
  fn: (i: GridInstallment) => GridInstallment | null,
): GridLender[] => {
  const hit = new Set(rows.map((r) => `${r.li}.${r.ii}`));
  return lenders.map((l, li) => ({
    ...l,
    installments: l.installments.flatMap((i, ii) => {
      const next = hit.has(`${li}.${ii}`) ? fn(i) : i;
      return next ? [next] : [];
    }),
  }));
};

export const patchRows = (
  lenders: GridLender[],
  rows: GridRef[],
  patch: Partial<GridInstallment>,
): GridLender[] => mapRows(lenders, rows, (i) => ({ ...i, ...patch }));

export const removeRows = (lenders: GridLender[], rows: GridRef[]): GridLender[] =>
  mapRows(lenders, rows, () => null);

export const addRow = (lenders: GridLender[], li: number, row: GridInstallment): GridLender[] =>
  lenders.map((l, j) => (j === li ? { ...l, installments: [...l.installments, row] } : l));

/** Give a row to another lender: a new installment there (its id belongs to the old one). */
export function moveRow(lenders: GridLender[], from: GridRef, toLender: number): GridLender[] {
  const row = lenders[from.li].installments[from.ii];
  return addRow(removeRows(lenders, [from]), toLender, { ...row, id: null });
}

/** The same day one month later, clamped to the month's length. */
export function nextMonth(g: { year: number; month: number; day: number }) {
  const year = g.month === 12 ? g.year + 1 : g.year;
  const month = g.month === 12 ? 1 : g.month + 1;
  return { year, month, day: Math.min(g.day, jalaali.jalaaliMonthLength(year, month)) };
}

export const lenderDiff = (l: GridLender) =>
  sumMilli(l.installments.map((i) => i.amount)) - sumMilli([l.amount]);

/** Every row has an amount and every lender gets back exactly what they lent. */
export const gridOk = (lenders: GridLender[]) =>
  lenders.length > 0 &&
  lenders.every(
    (l) =>
      l.installments.length > 0 &&
      l.installments.every((i) => Number(i.amount) > 0) &&
      lenderDiff(l) === 0,
  );
