// Copyright 2026 SecretoftheUniverse.com LLC. SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { MAX_DAY_SLOTS, dayLayout, dayPlot, daySymbols, foldQuotes, readDayData, sameEntries, type DayQuote } from "../src/day/data";
import { nearestBars } from "../src/day/tileChart";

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

  it("spaces points by clock time: one slot a step from each open to its close, empty where nothing traded", () => {
    const at = (t: string) => Date.parse(`2026-12-04T${t}:00Z`);
    const plot = dayPlot(read({
      sessions: [{ opened: "2026-12-04T14:30:00Z", closed: "2026-12-04T21:00:00Z", previous_close: 100 }],
      points: [{ time: "2026-12-04T14:30:00Z", value: 101 }, { time: "2026-12-04T14:31:00Z", value: null }, { time: "2026-12-04T14:32:00Z", value: 102 },
        { time: "2026-12-04T15:30:00Z", value: 103 }, { time: "2026-12-04T15:31:00Z", value: 104 }],
    }), "price");
    expect(plot.slots).toHaveLength(390);
    expect(plot.slots[0]).toMatchObject({ timestamp: at("14:30"), session: 0, bar: { price: 101 } });
    expect(plot.slots[1].bar).toBeNull();
    expect(plot.slots[2].bar?.price).toBe(102);
    expect(plot.slots.slice(3, 60).every((slot) => slot.bar === null)).toBe(true);
    expect(plot.slots[60]).toMatchObject({ timestamp: at("15:30"), bar: { price: 103, time: "2026-12-04T15:30:00Z" } });
    expect(plot.bars.map((b) => b.price)).toEqual([101, 102, 103, 104]);
    expect(plot.references).toEqual([{ from: at("14:30"), to: at("20:59"), value: 100 }]);
  });

  it("closes up overnight: sessions end to end, a divider at each later open", () => {
    const plot = dayPlot(read({
      sessions: [
        { opened: "2026-12-03T14:30:00Z", closed: "2026-12-03T21:00:00Z", previous_close: 98 },
        { opened: "2026-12-04T14:30:00Z", closed: "2026-12-04T21:00:00Z", previous_close: 100 },
      ],
      points: [{ time: "2026-12-03T20:59:00Z", value: 99 }, { time: "2026-12-04T14:30:00Z", value: 101 }, { time: "2026-12-04T14:31:00Z", value: 102 }],
    }), "price");
    expect(plot.slots).toHaveLength(780);
    expect(plot.slots[389]).toMatchObject({ session: 0, bar: { price: 99 } });
    expect(plot.slots[390]).toMatchObject({ session: 1, bar: { price: 101 } });
    expect(plot.dividers).toEqual([Date.parse("2026-12-04T14:30:00Z")]);
    expect(plot.references.map((r) => [r.from, r.to])).toEqual([
      [Date.parse("2026-12-03T14:30:00Z"), Date.parse("2026-12-03T20:59:00Z")],
      [Date.parse("2026-12-04T14:30:00Z"), Date.parse("2026-12-04T20:59:00Z")],
    ]);
  });

  it("keeps a point outside the sessions at the nearest session edge, as the SVG strip did", () => {
    const plot = dayPlot(read({
      sessions: [{ opened: "2026-12-04T14:30:00Z", closed: "2026-12-04T14:35:00Z" }],
      points: [{ time: "2026-12-04T14:29:00Z", value: 1 }, { time: "2026-12-04T14:30:00Z", value: null }, { time: "2026-12-04T14:31:00Z", value: 2 },
        { time: "2026-12-04T14:40:00Z", value: 3 }],
    }), "price");
    expect(plot.slots.map((slot) => slot.bar?.price ?? null)).toEqual([1, 2, null, null, 3]);
  });

  it("follows the tile's cadence, and widens the step only past the slot cap", () => {
    const fiveMinute = dayPlot(read({
      sessions: [{ opened: "2026-12-04T14:30:00Z", closed: "2026-12-04T21:00:00Z" }],
      points: [{ time: "2026-12-04T14:30:00Z", value: 1 }, { time: "2026-12-04T14:35:00Z", value: 2 }, { time: "2026-12-04T14:40:00Z", value: 3 }],
    }), "price");
    expect(fiveMinute.slots).toHaveLength(78);
    const seconds = Array.from({ length: 3 }, (_, i) => ({ time: new Date(Date.parse("2026-12-01T00:00:00Z") + i * 1000).toISOString(), value: i }));
    const days = Array.from({ length: 5 }, (_, d) => ({ opened: `2026-12-0${d + 1}T00:00:00Z`, closed: `2026-12-0${d + 2}T00:00:00Z` }));
    const capped = dayPlot(read({ sessions: days, points: seconds }), "price");
    expect(capped.slots.length).toBeLessThanOrEqual(MAX_DAY_SLOTS);
    expect(capped.slots.length).toBeGreaterThan(MAX_DAY_SLOTS * 0.9);
  });

  it("runs from the first point to the last without sessions", () => {
    const plot = dayPlot(read(), "price");
    expect(plot.slots.map((slot) => slot.bar?.price ?? null)).toEqual([100.5, null, 102]);
  });

  it("snaps the tooltip to the nearest real point", () => {
    const plot = dayPlot(read({ points: [{ time: "2026-12-04T14:30:00Z", value: 1 }, { time: "2026-12-04T14:31:00Z", value: null },
      { time: "2026-12-04T14:32:00Z", value: null }, { time: "2026-12-04T14:33:00Z", value: null }, { time: "2026-12-04T14:34:00Z", value: 5 }] }), "price");
    expect(nearestBars(plot.slots).map((b) => b?.price)).toEqual([1, 1, 1, 5, 5]);
  });
});

it("sameEntries accepts a reorder and refuses a changed list", () => {
  expect(sameEntries(["B", "A", "A"], ["A", "A", "B"])).toBe(true);
  expect(sameEntries(["A", "B"], ["A", "C"])).toBe(false);
});
