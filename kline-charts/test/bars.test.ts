// Copyright 2026 SecretoftheUniverse.com LLC. SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { intervalSeconds, MAX_BARS, readBar, readSeries, readStreamMessage, timeSeconds } from "../src/bars";

describe("timeSeconds", () => {
  it("reads seconds, milliseconds by magnitude, numeric strings and ISO 8601", () => {
    expect(timeSeconds(1_767_225_600)).toBe(1_767_225_600);
    expect(timeSeconds(1_767_225_600_000)).toBe(1_767_225_600);
    expect(timeSeconds("1767225600")).toBe(1_767_225_600);
    expect(timeSeconds("2026-01-01T00:00:00Z")).toBe(1_767_225_600);
    expect(timeSeconds("2026-01-01")).toBe(1_767_225_600);
    expect(timeSeconds(60)).toBe(60);
  });
  it("refuses what is not a time", () => {
    for (const v of ["soon", "", null, undefined, Number.NaN, Infinity, {}, true]) expect(timeSeconds(v)).toBeUndefined();
  });
});

describe("readSeries", () => {
  const row = (date: string, close: number, extra = {}) => ({ date, open: close - 1, high: close + 1, low: close - 2, close, volume: 10, ...extra });
  it("reads live-grid's /series answer: { bars } with ISO dates", () => {
    const bars = readSeries({ symbol: "AAPL", interval: "1m", bars: [row("2026-01-01T00:01:00Z", 5), row("2026-01-01T00:00:00Z", 4)] });
    expect(bars).toEqual([
      { time: 1_767_225_600, open: 3, high: 5, low: 2, close: 4, volume: 10 },
      { time: 1_767_225_660, open: 4, high: 6, low: 3, close: 5, volume: 10 },
    ]);
  });
  it("reads a bare array keyed by time or timestamp, a repeated time keeping its last row", () => {
    expect(readSeries([{ time: 1_767_225_600, close: 1 }, { timestamp: 1_767_225_660_000, close: 2, volume: 5 }, { time: 1_767_225_600, close: 3 }])).toEqual([
      { time: 1_767_225_600, close: 3, volume: 0 },
      { time: 1_767_225_660, close: 2, volume: 5 },
    ]);
  });
  it("keeps a bar without full OHLC as a close, and drops rows without a time or a close", () => {
    expect(readSeries([{ time: 60, close: 1, open: 2 }, { time: 120 }, { close: 3 }, "x", null])).toEqual([{ time: 60, close: 1, volume: 0 }]);
  });
  it("is empty before the first answer and throws on anything that is not bars", () => {
    expect(readSeries(undefined)).toEqual([]);
    expect(readSeries(null)).toEqual([]);
    expect(() => readSeries({ rows: [] })).toThrow(/did not answer bars/);
    expect(() => readSeries("bars")).toThrow(/did not answer bars/);
  });
  it("keeps the newest bars when an answer is over the limit", () => {
    const rows = Array.from({ length: MAX_BARS + 5 }, (_, i) => ({ time: i * 60, close: i }));
    const bars = readSeries(rows);
    expect(bars).toHaveLength(MAX_BARS);
    expect(bars[0].time).toBe(5 * 60);
  });
  it("readBar is the row rule", () => {
    expect(readBar({ date: "2026-01-01T00:00:00Z", close: 1, volume: "9" })).toEqual({ time: 1_767_225_600, close: 1, volume: 0 });
  });
});

describe("readStreamMessage", () => {
  it("reads replace and update, ordering the bars", () => {
    expect(readStreamMessage({ op: "update", bars: [{ time: 120, close: 2 }, { time: 60, close: 1 }] })).toEqual({
      op: "update", bars: [{ time: 60, close: 1, volume: 0 }, { time: 120, close: 2, volume: 0 }],
    });
    expect(readStreamMessage({ op: "replace", bars: [] })).toEqual({ op: "replace", bars: [] });
  });
  it("ignores other messages, such as live-grid's quote rows", () => {
    for (const m of [{ symbol: "AAPL", last: 1 }, { op: "delete", bars: [] }, { op: "update" }, "x", null]) expect(readStreamMessage(m)).toBeUndefined();
  });
});

describe("intervalSeconds", () => {
  it("reads live-grid's intervals and refuses the rest", () => {
    expect(["1s", "1m", "5m", "15m", "30m", "1h", "1d", "1w"].map(intervalSeconds)).toEqual([1, 60, 300, 900, 1800, 3600, 86400, 604800]);
    for (const v of ["0m", "1y", "m", "", null, 60]) expect(intervalSeconds(v)).toBeNull();
  });
});
