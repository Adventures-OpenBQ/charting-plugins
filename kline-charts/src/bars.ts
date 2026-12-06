// Copyright 2026 SecretoftheUniverse.com LLC. SPDX-License-Identifier: AGPL-3.0-only
import type { UdfBar } from "./contract";

/**
 * What the widget reads, from either host: the endpoint's answer as bars, and
 * live changes as stream messages. Nothing here touches the chart.
 */
export const MAX_BARS = 50_000;
const NOT_SERIES = "The endpoint did not answer bars: an array, or { bars }, of { time, open, high, low, close, volume }.";
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const record = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
// Seconds since 1970 stay under 1e11 until the year 5138; milliseconds pass it in 1973.
const MS_FROM = 1e11;

/** A bar time as UTC seconds: seconds, milliseconds (by magnitude) or an ISO 8601 string. */
export function timeSeconds(value: unknown): number | undefined {
  if (typeof value === "string") {
    const text = value.trim();
    if (/^-?\d+(\.\d+)?$/.test(text)) return timeSeconds(Number(text));
    const parsed = Date.parse(text);
    return Number.isFinite(parsed) ? parsed / 1000 : undefined;
  }
  if (!finite(value)) return undefined;
  return Math.abs(value) >= MS_FROM ? value / 1000 : value;
}

/** One row as a bar, or undefined when its time or close does not read. */
export function readBar(row: unknown): UdfBar | undefined {
  if (!record(row)) return undefined;
  const time = timeSeconds(row.time ?? row.date ?? row.timestamp);
  if (time === undefined || !finite(row.close)) return undefined;
  const bar: UdfBar = { time, close: row.close, volume: finite(row.volume) ? row.volume : 0 };
  if (finite(row.open) && finite(row.high) && finite(row.low)) Object.assign(bar, { open: row.open, high: row.high, low: row.low });
  return bar;
}

/** Rows as ascending bars, a repeated time keeping its last row; rows that do not read are dropped. */
export function orderedBars(rows: unknown[]): UdfBar[] {
  const byTime = new Map<number, UdfBar>();
  for (const row of rows.slice(-MAX_BARS)) {
    const bar = readBar(row);
    if (bar) byTime.set(bar.time, bar);
  }
  return [...byTime.values()].sort((a, b) => a.time - b.time);
}

/** The endpoint's answer: an array of bars or { bars }. No answer yet is no bars; anything else throws. */
export function readSeries(data: unknown): UdfBar[] {
  if (data === undefined || data === null) return [];
  const rows = Array.isArray(data) ? data : record(data) && Array.isArray(data.bars) ? data.bars : null;
  if (rows === null) throw new Error(NOT_SERIES);
  return orderedBars(rows);
}

export type StreamChange = { op: "replace" | "update"; bars: UdfBar[] };

/** A stream message: { op: "replace" | "update", bars }. Anything else is ignored. */
export function readStreamMessage(message: unknown): StreamChange | undefined {
  if (!record(message) || (message.op !== "replace" && message.op !== "update") || !Array.isArray(message.bars)) return undefined;
  return { op: message.op, bars: orderedBars(message.bars) };
}

const UNIT_SECONDS: Record<string, number> = { s: 1, m: 60, h: 3600, d: 86400, w: 604800 };

/** An interval param such as 1s, 5m, 1h or 1d as seconds; anything else is null. */
export function intervalSeconds(interval: unknown): number | null {
  if (typeof interval !== "string") return null;
  const m = /^(\d+)\s*([smhdw])$/.exec(interval.trim());
  if (!m || Number(m[1]) === 0) return null;
  return Number(m[1]) * UNIT_SECONDS[m[2]];
}
