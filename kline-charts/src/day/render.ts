// Copyright 2026 SecretoftheUniverse.com LLC. SPDX-License-Identifier: AGPL-3.0-only
import { daySymbols, foldQuotes, readDayData, sameEntries, type DayData, type DayQuote } from "./data";
import { mountStrip, type StripColors, type StripState } from "./strip";

/**
 * The Day Chart widget (`day_chart_kline`), on FINOS Workspace traits and
 * events only:
 *
 * - `data`: the `day_charts` answer, `{ schema_version: 1, tiles }`, with an
 *   optional `logos` map of data: URLs.
 * - `msg:custom` `stream` events: live-grid rows as quotes; `stream-status`
 *   names the quote feed's state.
 * - `symbol`, `selected`, `rows`, `columns`, `scale`: the card's params. Select
 *   writes `selected`, reorder writes `symbol` -- only with `core:params:write`
 *   in `capabilities` and the setting on.
 * - `view` (card state): `{ visible }`, written when the tiles near the
 *   viewport change, so a host can fetch only those.
 * - `theme`: `{ mode, tokens }`; `config`: the widget's settings.
 */
type Traits = {
  data: unknown; theme: unknown; config: unknown; capabilities: unknown;
  symbol: unknown; selected: unknown; rows: unknown; columns: unknown; scale: unknown; view: unknown;
};
export type DayModel = {
  get<K extends keyof Traits>(name: K): Traits[K];
  set(name: string, value: unknown): void;
  save_changes(): void;
  on(event: string, fn: (...args: unknown[]) => void): void;
  off(event: string, fn: (...args: unknown[]) => void): void;
};

const record = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const color = (v: unknown) => typeof v === "string" && v.trim() && v.length <= 64 ? v.trim() : undefined;

/** bdobb's day-chart colours (its --positive, --negative, --text-muted, --border) for each mode. */
const DEFAULTS = {
  dark: { up: "#21a67a", down: "#e36170", neutral: "#8b95a5", text: "#dfe4ec", muted: "#8b95a5", grid: "#2b323d", card: "#1e242e", elevated: "#262d38", accent: "#4b9eff" },
  light: { up: "#1a8a64", down: "#c8414f", neutral: "#6b7480", text: "#1a1f28", muted: "#6b7480", grid: "#d7dce3", card: "#ffffff", elevated: "#f4f6f9", accent: "#2f6fd6" },
};

export function modeOf(theme: unknown): "dark" | "light" {
  const mode = typeof theme === "string" ? theme : record(theme) ? theme.mode : undefined;
  return mode === "light" ? "light" : "dark";
}

/** FINOS theme tokens onto the strip's CSS variables, bdobb's colours where a token is missing; settings choose the line colours. */
export function paletteOf(theme: unknown, config: unknown) {
  const base = DEFAULTS[modeOf(theme)];
  const tokens = record(theme) && record(theme.tokens) ? theme.tokens : {};
  const settings = record(config) ? config : {};
  const pick = (...names: string[]) => { for (const n of names) { const c = color(tokens[n]); if (c) return c; } return undefined; };
  const card = pick("card", "background") ?? base.card;
  const text = pick("card-foreground", "foreground") ?? base.text;
  const grid = pick("border") ?? base.grid;
  const up = color(settings.upColor) ?? pick("alert-success") ?? base.up;
  const down = color(settings.downColor) ?? pick("alert-error") ?? base.down;
  const strip: StripColors = { up, down, neutral: base.neutral, text: base.muted, grid, reference: base.muted };
  const css: Record<string, string> = {
    "--bg-card": card, "--bg": pick("background") ?? card, "--bg-elevated": base.elevated, "--text": text, "--text-muted": base.muted,
    "--border": grid, "--accent": pick("accent", "brand-main") ?? base.accent, "--positive": up, "--negative": down,
  };
  const font = typeof tokens["font-family"] === "string" && tokens["font-family"].length <= 200 ? tokens["font-family"] : undefined;
  return { strip, css, font };
}

const canWrite = (capabilities: unknown) => Array.isArray(capabilities) ? capabilities.includes("core:params:write")
  : record(capabilities) && Array.isArray(capabilities.permissions) ? capabilities.permissions.includes("core:params:write") : false;
const setting = (config: unknown, key: string) => !record(config) || config[key] !== false;
const text = (v: unknown) => typeof v === "string" ? v : typeof v === "number" ? String(v) : "";

export function renderDayChart({ model, el }: { model: DayModel; el: HTMLElement }) {
  const quotes: Record<string, DayQuote> = {};
  let quoteStatus = "connecting";
  let data: DayData = { tiles: {}, logos: {} };
  let error = "";

  const readData = () => {
    try { data = readDayData(model.get("data")); error = ""; }
    catch (e) { data = { tiles: {}, logos: {} }; error = e instanceof Error ? e.message : String(e); }
  };
  const paint = () => {
    const { css, font } = paletteOf(model.get("theme"), model.get("config"));
    for (const [name, value] of Object.entries(css)) el.style.setProperty(name, value);
    el.style.colorScheme = modeOf(model.get("theme"));
    if (font) el.style.fontFamily = font;
  };
  const traitsState = (): StripState => {
    const config = model.get("config");
    const writes = canWrite(model.get("capabilities"));
    return {
      symbol: model.get("symbol"), selected: text(model.get("selected")).trim().toUpperCase(),
      rows: model.get("rows"), columns: model.get("columns"), scale: model.get("scale") === "percent" ? "percent" : "price",
      tiles: data.tiles, logos: data.logos, quotes: { ...quotes }, quoteStatus, error,
      canSelect: writes && setting(config, "select"), canReorder: writes && setting(config, "reorder"),
      colors: paletteOf(model.get("theme"), config).strip,
    };
  };

  readData();
  paint();
  el.classList.add("day-chart-root");
  const write = (name: string, value: unknown) => { model.set(name, value); model.save_changes(); };
  const strip = mountStrip(el, traitsState(), {
    onViewport: (visible) => write("view", { visible }),
    onSelect: (symbol) => write("selected", symbol),
    onReorder: (symbols) => {
      let current: string[];
      try { current = daySymbols(model.get("symbol")); } catch { return; }
      if (sameEntries(symbols, current)) write("symbol", symbols.join(","));
    },
  });

  const onEvent = (...args: unknown[]) => {
    const event = args[0];
    if (!record(event) || event.kind !== "workspace-event") return;
    if (event.name === "stream" && Array.isArray(event.messages)) {
      const changed = foldQuotes(quotes, event.messages);
      if (Object.keys(changed).length) strip.update({ quotes: { ...quotes } });
    } else if (event.name === "stream-status" && typeof event.state === "string") {
      quoteStatus = event.state.slice(0, 32);
      strip.update({ quoteStatus });
    }
  };
  const all = () => { paint(); strip.update(traitsState()); };
  const onData = () => { readData(); strip.update({ tiles: data.tiles, logos: data.logos, error }); };
  const events: [string, (...args: unknown[]) => void][] = [
    ["change:data", onData], ["change:theme", all], ["change:config", all], ["change:capabilities", all],
    ["change:symbol", all], ["change:selected", all], ["change:rows", all], ["change:columns", all], ["change:scale", all],
    ["msg:custom", onEvent],
  ];
  for (const [name, fn] of events) model.on(name, fn);
  return () => {
    for (const [name, fn] of events) model.off(name, fn);
    strip.dispose();
    el.classList.remove("day-chart-root");
  };
}
