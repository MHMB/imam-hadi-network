import jalaali from "jalaali-js";

export type RangePick = { year: number; season: number | null; month: number | null };

const day = (y: number, m: number, d: number) =>
  `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

/** A whole year, one season (0 = spring) or one month as inclusive Jalali dates. */
export function rangeOf({ year, season, month }: RangePick): { from: string; to: string } {
  const first = month ?? (season !== null ? season * 3 + 1 : 1);
  const last = month ?? (season !== null ? season * 3 + 3 : 12);
  return { from: day(year, first, 1), to: day(year, last, jalaali.jalaaliMonthLength(year, last)) };
}

/** Which year / season / month a range is exactly, so the selects follow the calendar. */
export function pickOf(from: string, to: string): RangePick | null {
  const year = Number(from.slice(0, 4));
  if (!year) return null;
  const picks: RangePick[] = [
    { year, season: null, month: null },
    ...[0, 1, 2, 3].map((season) => ({ year, season, month: null })),
    ...Array.from({ length: 12 }, (_, i) => ({
      year,
      season: Math.floor(i / 3),
      month: i + 1,
    })),
  ];
  return (
    picks.find((p) => {
      const r = rangeOf(p);
      return r.from === from && r.to === to;
    }) ?? null
  );
}
