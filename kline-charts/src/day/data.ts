// Copyright 2026 SecretoftheUniverse.com LLC. SPDX-License-Identifier: AGPL-3.0-only
/**
 * What the Day Chart widget reads, from either host: the `day_charts` answer
 * as tiles, live-grid rows as quotes, and the card's layout params. Ported
 * from bdobb v10 (2f1eb35) src/lib/dayChart.ts and src/hooks/useDayQuotes.ts.
 * Nothing here touches the DOM or the chart.
 */

export type DayPoint = { time: string; value: number | null };
export type DaySession = { opened: string; closed: string; date?: string; previous_close?: number | null };
export type DayTile = {
  sessions?: DaySession[]; chart_previous_close?: number | null;
  symbol: string; name: string | null; logo_path: string | null;
  session: { date: string | null; timezone: string; label: string; status: "open" | "closed" | "unknown" };
  previous_close: number | null; price: number | null; change: number | null; change_percent: number | null;
  points: DayPoint[]; as_of: string | null; status: "ok" | "partial" | "empty" | "error";
  source: string; coverage: unknown; error_code?: string;
};
export type DayQuote = { price: number; change: number | null; change_percent: number | null; at: number };

export const MAX_SYMBOLS = 50;
const MAX_TILES = 50;
const MAX_POINTS = 10_000;
const MAX_LOGO = 512 * 1024;

const CURRENCIES = new Set("USD EUR GBP JPY CHF AUD NZD CAD SEK NOK DKK PLN CZK HUF TRY ZAR MXN SGD HKD CNH ILS THB KRW INR BRL".split(" "));
function normalizeDaySymbol(raw: string): string {
  const symbol = raw.trim().toUpperCase();
  const suffix = symbol.match(/\.(US|CC|FOREX)$/);
  if (!suffix) return symbol;
  const bare = symbol.slice(0, -suffix[0].length);
  const feed = bare.endsWith("=F") ? "futures" : bare.includes("-") ? "CC"
    : bare.length === 6 && CURRENCIES.has(bare.slice(0, 3)) && CURRENCIES.has(bare.slice(3)) ? "FOREX" : "US";
  return feed === suffix[1] && /^[A-Z0-9^_$-]{1,48}$/.test(bare) ? bare : symbol;
}

/** The watchlist as positions, not a set: a repeated symbol is two tiles. */
export function daySymbols(value: unknown): string[] {
  const text = Array.isArray(value) ? value.join(",") : typeof value === "string" ? value : "";
  const entries = text.split(",").map(normalizeDaySymbol).filter(Boolean);
  if (entries.length > MAX_SYMBOLS) throw new Error(`Day Chart supports at most ${MAX_SYMBOLS} symbol entries.`);
  return entries;
}

const record = (x: unknown): Record<string, unknown> | null => x !== null && typeof x === "object" && !Array.isArray(x) ? x as Record<string, unknown> : null;
const text = (x: unknown): string | null => typeof x === "string" ? x : null;
const number = (x: unknown): number | null => typeof x === "number" && Number.isFinite(x) ? x : null;

export function failedDayTile(symbol: string, error_code = "unavailable"): DayTile {
  return { symbol, name: null, logo_path: null, session: { date: null, timezone: "UTC", label: "Session unavailable", status: "unknown" }, previous_close: null, price: null, change: null, change_percent: null, points: [], as_of: null, status: "error", source: "unknown", coverage: null, error_code };
}

function readTile(tile: Record<string, unknown>, symbol: string): DayTile {
  const session = record(tile.session);
  if (!session || !Array.isArray(tile.points) || !["ok", "partial", "empty", "error"].includes(String(tile.status))) return failedDayTile(symbol, "invalid_response");
  const points: DayPoint[] = [];
  let last = -Infinity;
  for (const rawPoint of tile.points.slice(0, MAX_POINTS)) {
    const p = record(rawPoint);
    const time = text(p?.time);
    const at = time === null ? NaN : Date.parse(time);
    if (!time || !Number.isFinite(at) || at <= last) continue;
    points.push({ time, value: number(p?.value) });
    last = at;
  }
  let timezone = text(session.timezone) ?? "UTC";
  try { new Intl.DateTimeFormat("en", { timeZone: timezone }); } catch { timezone = "UTC"; }
  const sessions = Array.isArray(tile.sessions) ? tile.sessions.flatMap((s) => {
    const item = record(s);
    const opened = text(item?.opened), closed = text(item?.closed);
    return opened && closed && Number.isFinite(Date.parse(opened)) && Date.parse(closed) > Date.parse(opened)
      ? [{ opened, closed, date: text(item?.date) ?? undefined, previous_close: number(item?.previous_close) }] : [];
  }).slice(0, 5) : [];
  return {
    symbol, name: text(tile.name), logo_path: text(tile.logo_path),
    session: { date: text(session.date), timezone, label: text(session.label) ?? "Session", status: session.status === "open" || session.status === "closed" ? session.status : "unknown" },
    previous_close: number(tile.previous_close), price: number(tile.price), change: number(tile.change), change_percent: number(tile.change_percent),
    sessions,
    chart_previous_close: tile.chart_previous_close === undefined ? number(tile.previous_close) : number(tile.chart_previous_close),
    points, as_of: text(tile.as_of), status: tile.status as DayTile["status"], source: text(tile.source) ?? "unknown", coverage: tile.coverage,
    ...(typeof tile.error_code === "string" ? { error_code: tile.error_code } : {}),
  };
}

export type DayData = { tiles: Record<string, DayTile>; logos: Record<string, string> };
const NOT_DAY = "The endpoint did not answer Day Chart tiles: { schema_version: 1, tiles: [...] }.";

/**
 * The `day_charts` answer: `{ schema_version: 1, tiles }`, and from bdobb an
 * optional `logos` map of data: URLs (the frame loads no network images). No
 * answer yet is no tiles; any other shape throws.
 */
export function readDayData(value: unknown): DayData {
  if (value === undefined || value === null) return { tiles: {}, logos: {} };
  const root = record(value);
  if (root?.schema_version !== 1 || !Array.isArray(root.tiles)) throw new Error(NOT_DAY);
  const tiles: Record<string, DayTile> = Object.create(null) as Record<string, DayTile>;
  for (const raw of root.tiles.slice(0, MAX_TILES)) {
    const tile = record(raw);
    const symbol = text(tile?.symbol)?.trim().toUpperCase();
    if (tile && symbol) tiles[symbol] = readTile(tile, symbol);
  }
  const logos: Record<string, string> = Object.create(null) as Record<string, string>;
  for (const [symbol, url] of Object.entries(record(root.logos) ?? {})) {
    if (typeof url === "string" && url.length <= MAX_LOGO && /^data:image\/(png|jpeg|gif|webp|svg\+xml);base64,/.test(url)) logos[symbol.toUpperCase()] = url;
  }
  return { tiles, logos };
}

/**
 * Stream messages: live-grid rows `{ symbol, price, change, change_percent,
 * updated_ts }` (`change_percent` a fraction), an array of them, or both
 * nested. A row older than the quote kept for its symbol is ignored. Returns
 * the quotes that changed.
 */
export function foldQuotes(quotes: Record<string, DayQuote>, messages: unknown[]): Record<string, DayQuote> {
  const changed: Record<string, DayQuote> = {};
  const rows = messages.flatMap((m) => Array.isArray(m) ? m : [m]);
  for (const raw of rows) {
    const row = record(raw);
    if (!row || typeof row.symbol !== "string" || number(row.price) === null) continue;
    const symbol = row.symbol.trim().toUpperCase();
    const at = typeof row.updated_ts === "string" ? Date.parse(row.updated_ts) : NaN;
    if (!Number.isFinite(at) || (quotes[symbol]?.at ?? 0) > at) continue;
    const percent = number(row.change_percent);
    const next = { price: row.price as number, change: number(row.change), change_percent: percent === null ? null : percent * 100, at };
    const prior = quotes[symbol];
    if (prior && prior.at === at && prior.price === next.price && prior.change === next.change && prior.change_percent === next.change_percent) continue;
    quotes[symbol] = next;
    changed[symbol] = next;
  }
  return changed;
}

export type DayLayout = { rows: number | null; columns: number | null; axis: "horizontal" | "vertical" };
export function dayLayout(rowsInput: unknown, columnsInput: unknown): DayLayout {
  const dimension = (value: unknown): number | null => {
    const raw = typeof value === "number" ? String(value) : typeof value === "string" ? value.trim() : "";
    if (!raw) return null;
    if (!/^(?:[1-9]|10)$/.test(raw)) throw new Error("Rows and columns must be blank or a whole number from 1 to 10.");
    return Number(raw);
  };
  let rows = dimension(rowsInput);
  const columns = dimension(columnsInput);
  if (rows === null && columns === null) rows = 1;
  return { rows, columns, axis: columns === null ? "horizontal" : "vertical" };
}

export const baselineOf = (tile: DayTile) => tile.chart_previous_close === undefined ? tile.previous_close : tile.chart_previous_close;

/** One plotted bar: a point with a value, its session, its plotted value (price, or percent from the baseline). */
export type DayBar = { timestamp: number; time: string; price: number; value: number; session: number };
export type DayPlot = {
  bars: DayBar[];
  /** Previous closes, one per session (or one across the day), as plotted values. */
  references: { from: number; to: number; value: number }[];
  /** Timestamps where a later session opens. */
  dividers: number[];
  /** False when the percent scale has no baseline to measure from. */
  available: boolean;
};

/**
 * A tile's points as chart bars. Null values are left out (nothing is
 * synthesised); the chart spaces bars by index, so gaps close up and the
 * session dividers mark the days.
 */
export function dayPlot(tile: DayTile, scale: "price" | "percent"): DayPlot {
  const baseline = baselineOf(tile);
  if (scale === "percent" && (baseline === null || baseline === 0)) return { bars: [], references: [], dividers: [], available: false };
  const plotted = (v: number) => scale === "percent" ? (v - baseline!) / baseline! * 100 : v;
  const sessions = tile.sessions ?? [];
  const sessionOf = (at: number) => sessions.findIndex((s) => at >= Date.parse(s.opened) && at < Date.parse(s.closed));
  const bars: DayBar[] = [];
  for (const p of tile.points) {
    if (p.value === null) continue;
    const timestamp = Date.parse(p.time);
    bars.push({ timestamp, time: p.time, price: p.value, value: plotted(p.value), session: sessionOf(timestamp) });
  }
  const references: DayPlot["references"] = [];
  const dividers: number[] = [];
  if (bars.length) {
    if (sessions.length) {
      for (const [i, s] of sessions.entries()) {
        const inSession = bars.filter((b) => b.session === i);
        if (!inSession.length) continue;
        if (i > 0) dividers.push(inSession[0].timestamp);
        if (typeof s.previous_close === "number") references.push({ from: inSession[0].timestamp, to: inSession.at(-1)!.timestamp, value: plotted(s.previous_close) });
      }
    } else if (baseline !== null) {
      references.push({ from: bars[0].timestamp, to: bars.at(-1)!.timestamp, value: plotted(baseline) });
    }
  }
  return { bars, references, dividers, available: true };
}

/** Whether a reorder keeps the same entries. */
export function sameEntries(next: string[], current: string[]): boolean {
  return next.length === current.length && JSON.stringify([...next].sort()) === JSON.stringify([...current].sort());
}
