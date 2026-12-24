// Copyright 2026 SecretoftheUniverse.com LLC. SPDX-License-Identifier: AGPL-3.0-only
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CandleChartHandle, UdfBar } from "../src/contract";

// The chart itself is tested in chart.test.ts; here a fake handle records what
// the entry asks of it, from FINOS traits and events.
const charts: (CandleChartHandle & { options: Record<string, unknown>; bars: UdfBar[]; updates: UdfBar[]; themes: unknown[]; disposed: boolean })[] = [];
vi.mock("../src/chart", async (original) => ({
  ...(await original<typeof import("../src/chart")>()),
  mountKlineCandleChart: vi.fn(async (_el: HTMLElement, options: Record<string, unknown>) => {
    const h = {
      options, bars: [] as UdfBar[], updates: [] as UdfBar[], themes: [] as unknown[], disposed: false,
      setBars(b: UdfBar[]) { h.bars = b.slice(); },
      updateBar(b: UdfBar) { h.updates.push(b); },
      applyTheme(t: unknown, p: unknown) { h.themes.push([t, p]); },
      latestPlottedBar: () => h.updates.at(-1) ?? h.bars.at(-1),
      dispose() { h.disposed = true; },
    };
    charts.push(h);
    return h;
  }),
}));
const hostFrame = vi.hoisted(() => vi.fn());
vi.mock("../src/hostFrames", () => ({ hostFrame }));
import { colorsOf, modeOf, paletteOf, render } from "../src/render";

function model(initial: Record<string, unknown>) {
  const state = { ...initial };
  const listeners = new Map<string, Set<(...a: unknown[]) => void>>();
  return {
    get: (k: string) => state[k],
    on: (e: string, fn: (...a: unknown[]) => void) => { if (!listeners.has(e)) listeners.set(e, new Set()); listeners.get(e)!.add(fn); },
    off: (e: string, fn: (...a: unknown[]) => void) => listeners.get(e)?.delete(fn),
    set(changes: Record<string, unknown>) { Object.assign(state, changes); for (const k of Object.keys(changes)) for (const fn of listeners.get(`change:${k}`) ?? []) fn(); },
    emit: (content: unknown) => { for (const fn of listeners.get("msg:custom") ?? []) fn(content, []); },
    count: () => [...listeners.values()].reduce((n, s) => n + s.size, 0),
  };
}
const series = { bars: [{ date: "2026-01-01T00:00:00Z", open: 1, high: 2, low: 0.5, close: 1.5, volume: 9 }] };
const flush = () => new Promise((r) => setTimeout(r, 0));
const mount = async (traits: Record<string, unknown>) => {
  const m = model({ theme: { mode: "dark" }, config: { showVolume: true }, symbol: "AAPL", interval: "1m", data: series, ...traits });
  const el = document.createElement("div");
  const dispose = await render({ model: m as never, el });
  return { m, el, dispose: dispose as () => void, chart: () => charts.at(-1)! };
};

beforeEach(() => { charts.length = 0; });

describe("render", () => {
  it("mounts from FINOS traits: bars from data, symbol, interval, settings and theme", async () => {
    const { chart, el } = await mount({ config: { showVolume: false, upColor: "#00ff00" } });
    expect(chart().options).toMatchObject({ theme: "dark", symbol: "AAPL", barSeconds: 60, showVolume: false, colors: { upColor: "#00ff00" } });
    expect(chart().bars).toEqual([{ time: 1_767_225_600, open: 1, high: 2, low: 0.5, close: 1.5, volume: 9 }]);
    expect(el.querySelector(".live-candle-plot")?.getAttribute("aria-label")).toBe("AAPL candle open 1, high 2, low 0.5, close 1.5, volume 9");
  });

  it("replaces the series on new data and applies stream replace and update messages", async () => {
    const { m, chart } = await mount({});
    m.set({ data: [{ time: 60, close: 1 }, { time: 120, close: 2 }] });
    expect(chart().bars.map((b) => b.time)).toEqual([60, 120]);
    m.emit({ kind: "workspace-event", name: "stream", messages: [
      { op: "update", bars: [{ time: 120, close: 3 }] },
      { symbol: "AAPL", last: 9 },
      { op: "update", bars: [{ time: 180, close: 4 }] },
    ] });
    expect(chart().updates.map((b) => [b.time, b.close])).toEqual([[120, 3], [180, 4]]);
    m.emit({ kind: "workspace-event", name: "stream", messages: [{ op: "replace", bars: [{ time: 300, close: 5 }] }] });
    expect(chart().bars).toEqual([{ time: 300, close: 5, volume: 0 }]);
  });

  it("begins a frame on the host's refresh event", async () => {
    const { m } = await mount({});
    m.emit({ kind: "workspace-event", name: "stream", messages: [] });
    expect(hostFrame).not.toHaveBeenCalled();
    m.emit({ kind: "workspace-event", name: "refresh" });
    expect(hostFrame).toHaveBeenCalledTimes(1);
  });

  it("keeps the streamed bars across a rebuild for new settings, symbol or interval", async () => {
    const { m, chart } = await mount({ data: [{ time: 60, close: 1 }] });
    m.emit({ kind: "workspace-event", name: "stream", messages: [{ op: "update", bars: [{ time: 120, close: 2 }] }] });
    const first = chart();
    m.set({ interval: "5m" });
    await flush();
    expect(first.disposed).toBe(true);
    expect(chart().options.barSeconds).toBe(300);
    expect(chart().bars.map((b) => b.time)).toEqual([60, 120]);
    m.set({ symbol: "MSFT" });
    await flush();
    expect(chart().options.symbol).toBe("MSFT");
  });

  it("shows a refusal for an answer that is not bars, and a paused feed", async () => {
    const { m, el } = await mount({ data: { rows: [] } });
    const message = el.querySelector<HTMLElement>(".live-candle-message")!;
    expect(message.hidden).toBe(false);
    expect(message.textContent).toMatch(/did not answer bars/);
    m.set({ data: series });
    expect(message.hidden).toBe(true);
    m.emit({ kind: "workspace-event", name: "stream-status", state: "retrying", retryIn: 4 });
    expect(message.textContent).toMatch(/paused/);
    m.emit({ kind: "workspace-event", name: "stream-status", state: "live" });
    expect(message.hidden).toBe(true);
  });

  it("re-themes in place with the host's tokens", async () => {
    const { m, chart } = await mount({});
    m.set({ theme: { mode: "light", tokens: { card: "#fafafa", foreground: "#111111", border: "#cccccc" } } });
    expect(chart().themes.at(-1)).toEqual(["light", { background: "#fafafa", text: "#111111", grid: "#cccccc" }]);
  });

  it("stops listening and disposes the chart", async () => {
    const { m, el, dispose, chart } = await mount({});
    expect(m.count()).toBe(6);
    dispose();
    expect(m.count()).toBe(0);
    expect(chart().disposed).toBe(true);
    expect(el.childElementCount).toBe(0);
  });
});

describe("trait readers", () => {
  it("reads FINOS's { mode } and, for one transition release, a bare mode", () => {
    expect(modeOf({ mode: "light" })).toBe("light");
    expect(modeOf("light")).toBe("light");
    expect(modeOf({ mode: "dark" })).toBe("dark");
    expect(modeOf(undefined)).toBe("dark");
  });
  it("takes card, foreground and border tokens, else bdobb's card colours", () => {
    expect(paletteOf({ mode: "dark", tokens: { card: "#000000", "card-foreground": "#ffffff", border: "#222222" } })).toEqual({ background: "#000000", text: "#ffffff", grid: "#222222" });
    expect(paletteOf("light")).toEqual({ background: "#ffffff", text: "#1a1f28", grid: "#d7dce3" });
  });
  it("reads only the colour settings it knows, bounded", () => {
    expect(colorsOf({ upColor: " #123456 ", downColor: "x".repeat(40), other: "#fff", wickUpColor: 3 })).toEqual({ upColor: "#123456" });
    expect(colorsOf(null)).toEqual({});
  });
});
