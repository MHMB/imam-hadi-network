import { describe, expect, it } from "vitest";

import {
  type GridLender,
  addRow,
  gridOk,
  groupByDate,
  moveRow,
  nextMonth,
  patchRows,
  removeRows,
} from "./schedule-grid";

const inst = (month: number, amount: string, id?: number) => ({
  id,
  year: 1405,
  month,
  day: 1,
  amount,
});
const grid: GridLender[] = [
  { key: "1", name: "الف", amount: "3", installments: [inst(8, "1", 11), inst(7, "2", 12)] },
  { key: "2", name: "ب", amount: "0.3", installments: [inst(7, "0.1", 21), inst(7, "0.2", 22)] },
];

describe("schedule grid", () => {
  it("groups by date, oldest first, keeping two rows of one person apart", () => {
    const g = groupByDate(grid);
    expect(g.map((x) => x.month)).toEqual([7, 8]);
    expect(g[0].rows).toEqual([
      { li: 0, ii: 1 },
      { li: 1, ii: 0 },
      { li: 1, ii: 1 },
    ]);
    expect(gridOk(grid)).toBe(true); // 0.1 + 0.2 is exactly 0.3 here
  });

  it("moving a date onto another merges the groups without losing rows", () => {
    const g = groupByDate(grid);
    const moved = patchRows(grid, g[0].rows, { month: 8 });
    expect(groupByDate(moved)).toHaveLength(1);
    expect(groupByDate(moved)[0].rows).toHaveLength(4);
    expect(gridOk(moved)).toBe(true);
  });

  it("removes exactly the rows asked for", () => {
    const next = removeRows(grid, [{ li: 1, ii: 0 }]);
    expect(next[1].installments.map((i) => i.id)).toEqual([22]);
    expect(gridOk(next)).toBe(false);
  });

  it("a row given to someone else is a new installment there", () => {
    const next = moveRow(grid, { li: 0, ii: 0 }, 1);
    expect(next[0].installments.map((i) => i.id)).toEqual([12]);
    expect(next[1].installments.at(-1)).toMatchObject({ id: null, month: 8, amount: "1" });
    expect(gridOk(next)).toBe(false);
  });

  it("an empty row is not ok even when the sums match", () => {
    expect(gridOk(addRow(grid, 0, inst(9, "")))).toBe(false);
  });

  it("next month clamps the day and rolls the year", () => {
    expect(nextMonth({ year: 1405, month: 6, day: 31 })).toEqual({ year: 1405, month: 7, day: 30 });
    expect(nextMonth({ year: 1405, month: 12, day: 29 })).toEqual({
      year: 1406,
      month: 1,
      day: 29,
    });
  });
});
