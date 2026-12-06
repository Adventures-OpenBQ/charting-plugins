// Copyright 2026 SecretoftheUniverse.com LLC. SPDX-License-Identifier: AGPL-3.0-only
/**
 * The chart's own types and bdobb's card colours, which the chart falls back to
 * when the host's theme names none. The hosts drive the widget through FINOS
 * traits and stream events (render.ts), not through these types.
 */

/** One bar, `time` in UTC seconds. */
export type UdfBar = { time: number; open?: number; high?: number; low?: number; close: number; volume: number };

/** The card colours the chart draws with. */
export type Palette = { background: string; text: string; grid: string };

/** What render.ts drives. */
export type CandleChartHandle = {
  setBars(bars: UdfBar[]): void;
  updateBar(bar: UdfBar): void;
  applyTheme(theme: "dark" | "light", palette?: Palette): void;
  latestPlottedBar?(): UdfBar | undefined;
  dispose(): void;
};

/** The candle colours a widget may name. */
export type CandleColors = Partial<Record<
  "upColor" | "downColor" | "borderUpColor" | "borderDownColor" | "wickUpColor" | "wickDownColor" | "volumeUpColor" | "volumeDownColor",
  string
>>;

/** bdobb's card colours (its chartShapes CARD_BG, TEXT, GRID). */
export const CARD_BG = { dark: "#1e242e", light: "#ffffff" };
export const TEXT = { dark: "#dfe4ec", light: "#1a1f28" };
export const GRID = { dark: "#2b323d", light: "#d7dce3" };
