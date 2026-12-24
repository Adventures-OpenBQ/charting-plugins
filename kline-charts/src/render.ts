// Copyright 2026 SecretoftheUniverse.com LLC. SPDX-License-Identifier: AGPL-3.0-only
import { intervalSeconds, readSeries, readStreamMessage } from "./bars";
import { defaultPalette, mountKlineCandleChart } from "./chart";
import type { CandleChartHandle, CandleColors, Palette, UdfBar } from "./contract";
import { hostFrame } from "./hostFrames";
import { renderDayChart, type DayModel } from "./day/render";

/**
 * The anywidget entry, on FINOS Workspace traits and events only, so FINOS
 * Workspace and bdobb drive it the same way:
 *
 * - `data`: the endpoint's bars (bars.ts); a new answer replaces the series.
 * - `msg:custom` workspace events named `stream`: messages `{op, bars}`, a
 *   replace or newest-bar updates. `stream-status` shows when the feed drops.
 *   bdobb's own `refresh` event begins a frame (hostFrames.ts).
 * - `theme`: `{mode, tokens}`; for one transition release a bare mode too.
 * - `config`: the widget's settings (volume pane, candle colours).
 * - `symbol`, `interval`: the card's params; the title and the bar width.
 */
type Theme = { mode?: unknown; tokens?: Record<string, unknown> } | "dark" | "light" | null | undefined;
type Traits = { data: unknown; theme: Theme; config: Record<string, unknown> | null; symbol: unknown; interval: unknown };
type Model = {
  get<K extends keyof Traits>(name: K): Traits[K];
  on(event: string, fn: (...args: unknown[]) => void): void;
  off(event: string, fn: (...args: unknown[]) => void): void;
};

const COLOR_KEYS = ["upColor", "downColor", "borderUpColor", "borderDownColor", "wickUpColor", "wickDownColor", "volumeUpColor", "volumeDownColor"] as const;
const record = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const token = (tokens: Record<string, unknown> | undefined, ...names: string[]) => {
  for (const name of names) {
    const value = tokens?.[name];
    if (typeof value === "string" && value.length <= 64 && value.trim()) return value;
  }
  return undefined;
};

export function modeOf(theme: Theme): "dark" | "light" {
  const mode = typeof theme === "string" ? theme : record(theme) ? theme.mode : undefined;
  return mode === "light" ? "light" : "dark";
}

/** The host's card colours from FINOS theme tokens, else bdobb's for the mode. */
export function paletteOf(theme: Theme): Palette {
  const base = defaultPalette(modeOf(theme));
  const tokens = record(theme) && record(theme.tokens) ? theme.tokens : undefined;
  return {
    background: token(tokens, "card", "background") ?? base.background,
    text: token(tokens, "card-foreground", "foreground") ?? base.text,
    grid: token(tokens, "border") ?? base.grid,
  };
}

export function colorsOf(config: unknown): CandleColors {
  const colors: CandleColors = {};
  if (!record(config)) return colors;
  for (const key of COLOR_KEYS) {
    const value = config[key];
    if (typeof value === "string" && value.trim() && value.length <= 32) colors[key] = value.trim();
  }
  return colors;
}

const text = (v: unknown) => (typeof v === "string" ? v.slice(0, 64) : "");

/** The Day Chart widget binds `meta`; the Live Chart (which never did) is the default. */
export const DAY_CHART_WIDGET = "day_chart_kline";
const widgetOf = (model: Model) => {
  const meta = (model as unknown as { get(name: string): unknown }).get("meta");
  return record(meta) && typeof meta.widgetId === "string" ? meta.widgetId : undefined;
};

export async function render({ model, el, signal }: { model: Model; el: HTMLElement; signal?: AbortSignal }) {
  if (widgetOf(model) === DAY_CHART_WIDGET) return renderDayChart({ model: model as unknown as DayModel, el });
  const root = document.createElement("div");
  root.className = "live-candle";
  const plot = document.createElement("div");
  plot.className = "live-candle-plot";
  plot.setAttribute("role", "img");
  const message = document.createElement("p");
  message.className = "live-candle-message";
  message.hidden = true;
  root.append(plot, message);
  el.append(root);

  let chart: CandleChartHandle | undefined;
  let bars: UdfBar[] = [];
  let generation = 0;
  let dead = false;
  const symbol = () => text(model.get("symbol"));

  const say = (words: string) => { message.textContent = words; message.hidden = !words; };
  const label = () => {
    const b = chart?.latestPlottedBar?.();
    const name = symbol() || "Live";
    plot.setAttribute("aria-label", b
      ? `${name} candle open ${b.open}, high ${b.high}, low ${b.low}, close ${b.close}, volume ${b.volume}`
      : name + " candle chart");
  };
  function remember(bar: UdfBar) {
    const last = bars.at(-1);
    if (last && last.time === bar.time) bars[bars.length - 1] = bar;
    else if (!last || bar.time > last.time) bars.push(bar);
  }

  /** (Re)build the chart for the current settings, symbol and interval, with the bars so far. */
  async function mount() {
    const current = ++generation;
    chart?.dispose();
    chart = undefined;
    const config = model.get("config");
    const theme = model.get("theme");
    const next = await mountKlineCandleChart(plot, {
      theme: modeOf(theme), palette: paletteOf(theme), colors: colorsOf(config),
      showVolume: !record(config) || config.showVolume !== false,
      barSeconds: intervalSeconds(model.get("interval")), symbol: symbol(),
    });
    if (dead || current !== generation) { next.dispose(); return; }
    chart = next;
    chart.setBars(bars);
    label();
  }
  function data() {
    try {
      bars = readSeries(model.get("data"));
      say("");
    } catch (error) {
      bars = [];
      say(error instanceof Error ? error.message : String(error));
    }
    chart?.setBars(bars);
    label();
  }
  function onEvent(...args: unknown[]) {
    const event = args[0];
    if (!record(event) || event.kind !== "workspace-event") return;
    if (event.name === "refresh") hostFrame();
    else if (event.name === "stream" && Array.isArray(event.messages)) {
      for (const raw of event.messages) {
        const change = readStreamMessage(raw);
        if (!change) continue;
        if (change.op === "replace") { bars = change.bars; chart?.setBars(bars); }
        else for (const bar of change.bars) { remember(bar); chart?.updateBar(bar); }
      }
      label();
    } else if (event.name === "stream-status") {
      plot.dataset.stream = text(event.state);
      // FINOS stream states: connecting, live, retrying (with retryIn seconds), closed.
      say(event.state === "retrying" ? "Live updates paused; reconnecting…" : "");
    }
  }
  const theme = () => { const t = model.get("theme"); chart?.applyTheme(modeOf(t), paletteOf(t)); };
  const rebuild = () => { void mount().catch((error) => say(error instanceof Error ? error.message : String(error))); };

  data();
  await mount();
  if (signal?.aborted || dead) { chart?.dispose(); root.remove(); return; }
  const events: [string, (...args: unknown[]) => void][] = [
    ["change:data", data], ["change:theme", theme], ["change:config", rebuild],
    ["change:symbol", rebuild], ["change:interval", rebuild], ["msg:custom", onEvent],
  ];
  for (const [name, fn] of events) model.on(name, fn);
  return () => {
    dead = true;
    for (const [name, fn] of events) model.off(name, fn);
    chart?.dispose();
    root.remove();
  };
}

export default { render };
