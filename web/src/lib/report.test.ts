import { describe, expect, it } from "vitest";

import { toCsv } from "./csv";
import { pickOf, rangeOf } from "./report-range";

describe("report range", () => {
  it("covers whole years, seasons and months, leap-aware", () => {
    expect(rangeOf({ year: 1405, season: null, month: null })).toEqual({
      from: "1405-01-01",
      to: "1405-12-29",
    });
    expect(rangeOf({ year: 1403, season: 3, month: null }).to).toBe("1403-12-30"); // leap
    expect(rangeOf({ year: 1405, season: 1, month: 5 })).toEqual({
      from: "1405-05-01",
      to: "1405-05-31",
    });
  });

  it("recognises a range picked on the calendar", () => {
    expect(pickOf("1405-07-01", "1405-09-30")).toEqual({ year: 1405, season: 2, month: null });
    expect(pickOf("1405-07-01", "1405-07-30")).toEqual({ year: 1405, season: 2, month: 7 });
    expect(pickOf("1405-07-02", "1405-09-30")).toBeNull();
    expect(pickOf("", "")).toBeNull();
  });
});

describe("toCsv", () => {
  it("quotes, neutralises formulas and keeps numbers", () => {
    expect(
      toCsv([
        ["نام", 'الف "ب", ج'],
        ["=1+1", -5],
      ]),
    ).toBe('\uFEFFنام,"الف ""ب"", ج"\r\n\'=1+1,-5\r\n');
  });
});
