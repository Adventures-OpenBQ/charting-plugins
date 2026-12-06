// Copyright 2026 SecretoftheUniverse.com LLC. SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { dayLayout, dayPlot, daySymbols, foldQuotes, readDayData, sameEntries, type DayQuote } from "../src/day/data";

const tile = (symbol: string, extra: Record<string, unknown> = {}) => ({
  symbol, name: `${symbol} Inc`, session: { date: "2026-12-04", timezone: "America/New_York", label: "Regular", status: "closed" },
  previous_close: 100, price: 102, change: 2, change_percent: 2, status: "ok", source: "eodhd",
  points: [{ time: "2026-12-04T14:30:00Z", value: 100.5 }, { time: "2026-12-04T14:31:00Z", value: null }, { time: "2026-12-04T14:32:00Z", value: 102 }],
  ...extra,
});

describe("daySymbols", () => {
  it("keeps positions, normalises feed suffixes and caps the list", () => {
    expect(daySymbols(" aapl, msft.us ,AAPL,eurusd.forex,btc-usd.cc")).toEqual(["AAPL", "MSFT", "AAPL", "EURUSD", "BTC-USD"]);
    expect(daySymbols(["nvda", "tsla"])).toEqual(["NVDA", "TSLA"]);
    expect(daySymbols(undefined)).toEqual([]);
    expect(() => daySymbols(Array.from({ length: 51 }, (_, i) => `S${i}`).join(","))).toThrow("at most 50");
  });
});

describe("readDayData", () => {
  it("reads the day_charts answer and bdobb's data: URL logos", () => {
    const { tiles, logos } = readDayData({ schema_version: 1, tiles: [tile("aapl")], logos: { aapl: "data:image/png;base64,AAAA", msft: "https://example.com/x.png" } });
    expect(Object.keys(tiles)).toEqual(["AAPL"]);
    expect(tiles.AAPL.points.map((p) => p.value)).toEqual([100.5, null, 102]);
    expect(tiles.AAPL.chart_previous_close).toBe(100);
    expect(logos).toEqual({ AAPL: "data:image/png;base64,AAAA" });
  });

  it("treats no answer as no tiles, refuses another shape, and marks a broken tile", () => {
    expect(readDayData(undefined)).toEqual({ tiles: {}, logos: {} });
    expect(() => readDayData({ tiles: [] })).toThrow("did not answer Day Chart tiles");
    expect(readDayData({ schema_version: 1, tiles: [{ symbol: "X", status: "ok" }] }).tiles.X).toMatchObject({ status: "error", error_code: "invalid_response" });
  });

  it("drops out-of-order points and falls back to UTC for an unknown timezone", () => {
    const { tiles } = readDayData({ schema_version: 1, tiles: [tile("A", {
      session: { timezone: "Mars/Olympus", status: "open" },
      points: [{ time: "2026-12-04T14:31:00Z", value: 1 }, { time: "2026-12-04T14:30:00Z", value: 2 }],
    })] });
    expect(tiles.A.points).toHaveLength(1);
    expect(tiles.A.session.timezone).toBe("UTC");
  });
});

describe("foldQuotes", () => {
  it("takes live-grid rows, percent from a fraction, newest wins", () => {
    const quotes: Record<string, DayQuote> = {};
    const changed = foldQuotes(quotes, [[{ symbol: "aapl", price: 101, change: 1, change_percent: 0.01, updated_ts: "2026-12-04T15:00:00Z" }], { symbol: "MSFT", price: "x" }]);
    expect(changed).toEqual({ AAPL: { price: 101, change: 1, change_percent: 1, at: Date.parse("2026-12-04T15:00:00Z") } });
    expect(foldQuotes(quotes, [{ symbol: "AAPL", price: 99, updated_ts: "2026-12-04T14:00:00Z" }])).toEqual({});
    expect(foldQuotes(quotes, [{ symbol: "AAPL", price: 101, change: 1, change_percent: 0.01, updated_ts: "2026-12-04T15:00:00Z" }])).toEqual({});
    expect(quotes.AAPL.price).toBe(101);
  });
});

describe("dayLayout", () => {
  it("is one horizontal row by default, vertical with columns, and refuses other values", () => {
    expect(dayLayout("", "")).toEqual({ rows: 1, columns: null, axis: "horizontal" });
    expect(dayLayout("2", "")).toEqual({ rows: 2, columns: null, axis: "horizontal" });
    expect(dayLayout("", 3)).toEqual({ rows: null, columns: 3, axis: "vertical" });
    expect(() => dayLayout("11", "")).toThrow("1 to 10");
  });
});

describe("dayPlot", () => {
  const read = (extra: Record<string, unknown> = {}) => readDayData({ schema_version: 1, tiles: [tile("A", extra)] }).tiles.A;

  it("leaves null values out, nothing synthesised, with the previous close across the day", () => {
    const plot = dayPlot(read(), "price");
    expect(plot.bars.map((b) => b.value)).toEqual([100.5, 102]);
    expect(plot.references).toEqual([{ from: Date.parse("2026-12-04T14:30:00Z"), to: Date.parse("2026-12-04T14:32:00Z"), value: 100 }]);
    expect(plot.dividers).toEqual([]);
  });

  it("plots percent from the baseline, and says when there is none", () => {
    expect(dayPlot(read(), "percent").bars.map((b) => b.value)).toEqual([0.5, 2]);
    expect(dayPlot(read(), "percent").references[0].value).toBe(0);
    expect(dayPlot(read({ previous_close: null }), "percent")).toMatchObject({ available: false, bars: [] });
  });

  it("marks later sessions and gives each its own previous close", () => {
    const plot = dayPlot(read({
      sessions: [
        { opened: "2026-12-03T14:30:00Z", closed: "2026-12-03T21:00:00Z", date: "2026-12-03", previous_close: 98 },
        { opened: "2026-12-04T14:30:00Z", closed: "2026-12-04T21:00:00Z", date: "2026-12-04", previous_close: 100 },
      ],
      points: [{ time: "2026-12-03T15:00:00Z", value: 99 }, { time: "2026-12-04T14:30:00Z", value: 101 }, { time: "2026-12-04T15:00:00Z", value: 102 }],
    }), "price");
    expect(plot.bars.map((b) => b.session)).toEqual([0, 1, 1]);
    expect(plot.dividers).toEqual([Date.parse("2026-12-04T14:30:00Z")]);
    expect(plot.references.map((r) => r.value)).toEqual([98, 100]);
  });
});

it("sameEntries accepts a reorder and refuses a changed list", () => {
  expect(sameEntries(["B", "A", "A"], ["A", "A", "B"])).toBe(true);
  expect(sameEntries(["A", "B"], ["A", "C"])).toBe(false);
});
