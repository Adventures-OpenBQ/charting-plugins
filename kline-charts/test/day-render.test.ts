// Copyright 2026 SecretoftheUniverse.com LLC. SPDX-License-Identifier: AGPL-3.0-only
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DayPlot } from "../src/day/data";

// The KLineChart tile is checked in a browser; here a fake records what the strip asks of it.
const charts: { symbolEl: HTMLElement; plots: DayPlot[]; colors: unknown[]; percent: boolean; disposed: boolean; hover(bar: unknown): void }[] = [];
vi.mock("../src/day/tileChart", () => ({
  mountTileChart: vi.fn((el: HTMLElement, options: { percent: boolean; colors: unknown; onHover(bar: unknown): void }) => {
    const c = { symbolEl: el, plots: [] as DayPlot[], colors: [] as unknown[], percent: options.percent, disposed: false, hover: options.onHover };
    charts.push(c);
    return { draw(plot: DayPlot, colors: unknown) { c.plots.push(plot); c.colors.push(colors); }, dispose() { c.disposed = true; } };
  }),
}));
vi.mock("../src/chart", async (original) => ({ ...(await original<typeof import("../src/chart")>()), mountKlineCandleChart: vi.fn(async () => ({ setBars() {}, updateBar() {}, applyTheme() {}, dispose() {} })) }));
import { render } from "../src/render";

const points = [{ time: "2026-12-04T14:30:00Z", value: 100.5 }, { time: "2026-12-04T14:31:00Z", value: 102 }];
const tile = (symbol: string, change = 2) => ({
  symbol, name: `${symbol} Inc`, session: { date: "2026-12-04", timezone: "America/New_York", label: "Regular", status: "closed" },
  previous_close: 100, price: 100 + change, change, change_percent: change, status: "ok", source: "eodhd", points, as_of: "2026-12-04T21:00:00Z",
});
const answer = (...symbols: string[]) => ({ schema_version: 1, tiles: symbols.map((s) => tile(s)) });

function model(initial: Record<string, unknown>) {
  const state: Record<string, unknown> = { ...initial };
  const listeners = new Map<string, Set<(...a: unknown[]) => void>>();
  const writes: [string, unknown][] = [];
  return {
    writes, state,
    get: (k: string) => state[k],
    set: (k: string, v: unknown) => { state[k] = v; writes.push([k, v]); },
    save_changes() {},
    on: (e: string, fn: (...a: unknown[]) => void) => { if (!listeners.has(e)) listeners.set(e, new Set()); listeners.get(e)!.add(fn); },
    off: (e: string, fn: (...a: unknown[]) => void) => listeners.get(e)?.delete(fn),
    change(changes: Record<string, unknown>) { Object.assign(state, changes); for (const k of Object.keys(changes)) for (const fn of listeners.get(`change:${k}`) ?? []) fn(); },
    emit: (content: unknown) => { for (const fn of listeners.get("msg:custom") ?? []) fn(content, []); },
    count: () => [...listeners.values()].reduce((n, s) => n + s.size, 0),
  };
}
const day = (traits: Record<string, unknown> = {}) => model({
  meta: { widgetId: "day_chart_kline" }, data: answer("AAPL", "MSFT", "NVDA", "TSLA"), theme: { mode: "dark" }, config: {},
  capabilities: ["core:data:read", "core:params:write", "core:state:write"], symbol: "AAPL,MSFT,NVDA,TSLA", selected: "MSFT", rows: "", columns: "", scale: "price",
  ...traits,
});
async function mount(m: ReturnType<typeof model>) {
  const el = document.createElement("div");
  document.body.append(el);
  const dispose = await render({ model: m as never, el });
  return { el, dispose: dispose as () => void };
}
const tiles = (el: HTMLElement) => [...el.querySelectorAll<HTMLElement>(".day-chart-tile")];

// The strip's real path: an IntersectionObserver that the test drives.
const observers: { callback: IntersectionObserverCallback; targets: Element[] }[] = [];
class FakeObserver {
  targets: Element[] = [];
  constructor(public callback: IntersectionObserverCallback) { observers.push(this); }
  observe(target: Element) { this.targets.push(target); }
  disconnect() { this.targets = []; }
}
const scrollTo = (visible: number[]) => {
  const o = observers.at(-1)!;
  o.callback(o.targets.map((target, i) => ({ target, isIntersecting: visible.includes(i) }) as unknown as IntersectionObserverEntry), o as never);
};

beforeEach(() => {
  charts.length = 0;
  observers.length = 0;
  document.body.replaceChildren();
  vi.stubGlobal("IntersectionObserver", FakeObserver);
});

describe("Day Chart widget", () => {
  it("draws a tile per watchlist entry, charts the first three until the observer reports, and says which are visible", async () => {
    const m = day();
    const { el } = await mount(m);
    expect(tiles(el).map((t) => t.querySelector("strong")?.textContent)).toEqual(["AAPL", "MSFT", "NVDA", "TSLA"]);
    expect(charts).toHaveLength(3);
    expect(charts[0].plots[0].bars.map((b) => b.value)).toEqual([100.5, 102]);
    expect(tiles(el)[3].querySelector(".day-chart-empty")?.textContent).toBe("Scroll to view");
    expect(m.writes).toEqual([["view", { visible: ["AAPL", "MSFT", "NVDA"] }]]);
    expect(tiles(el)[1].classList.contains("day-chart-selected")).toBe(true);
    expect(el.querySelector(".day-chart-price")?.textContent).toBe("102.00");
  });

  it("charts only the tiles near the viewport as the strip scrolls", async () => {
    const m = day();
    const { el } = await mount(m);
    scrollTo([2, 3]);
    expect(charts.slice(0, 2).every((c) => c.disposed)).toBe(true);
    expect(charts).toHaveLength(4);
    expect(tiles(el)[0].querySelector(".day-chart-empty")?.textContent).toBe("Scroll to view");
    expect(m.writes.at(-1)).toEqual(["view", { visible: ["NVDA", "TSLA"] }]);
  });

  it("writes the selected symbol on click and Enter, and the new order on Alt+Arrow", async () => {
    const m = day();
    const { el } = await mount(m);
    tiles(el)[2].click();
    tiles(el)[0].dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    tiles(el)[0].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", altKey: true, bubbles: true }));
    expect(m.writes.slice(1)).toEqual([["selected", "NVDA"], ["selected", "AAPL"], ["symbol", "MSFT,AAPL,NVDA,TSLA"]]);
  });

  it("offers no selection or reorder without core:params:write, or with the settings off", async () => {
    for (const traits of [{ capabilities: ["core:data:read"] }, { config: { select: false, reorder: false } }]) {
      const m = day(traits);
      const { el } = await mount(m);
      tiles(el)[2].click();
      tiles(el)[0].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", altKey: true, bubbles: true }));
      expect(m.writes.filter(([k]) => k !== "view")).toEqual([]);
      expect(tiles(el)[0].hasAttribute("tabindex")).toBe(false);
      expect(tiles(el)[0].classList.contains("day-chart-reorderable")).toBe(false);
    }
  });

  it("takes live-grid rows from stream events: the price, the tone and the footer's quote state", async () => {
    const m = day();
    const { el } = await mount(m);
    m.emit({ kind: "workspace-event", name: "stream-status", state: "live" });
    m.emit({ kind: "workspace-event", name: "stream", messages: [{ symbol: "AAPL", price: 97.5, change: -2.5, change_percent: -0.025, updated_ts: "2026-12-04T21:30:00Z" }] });
    expect(tiles(el)[0].querySelector(".day-chart-price")?.textContent).toBe("97.50");
    expect(tiles(el)[0].querySelector(".day-chart-change")?.className).toContain("day-chart-down");
    expect((charts[0].colors.at(-1) as { line: string }).line).toBe("#e36170");
    expect(el.querySelector("[role=status]")?.textContent).toContain("Quotes: connected");
  });

  it("redraws on new data, rebuilds on a new watchlist, and switches to percent", async () => {
    const m = day();
    const { el } = await mount(m);
    m.change({ data: { schema_version: 1, tiles: [tile("AAPL", -1), tile("MSFT")] } });
    expect(charts[0].plots).toHaveLength(2);
    expect(tiles(el)[2].querySelector(".day-chart-empty")?.textContent).toBe("Loading session…");
    m.change({ symbol: "MSFT,AAPL" });
    expect(tiles(el).map((t) => t.querySelector("strong")?.textContent)).toEqual(["MSFT", "AAPL"]);
    m.change({ scale: "percent" });
    expect(charts.at(-1)!.percent).toBe(true);
    expect(charts.at(-1)!.plots.at(-1)!.bars.map((b) => b.value)).toEqual([0.5, 2]);
  });

  it("shows the problem instead of tiles: a bad layout, an empty watchlist, an answer it cannot read", async () => {
    for (const [traits, words] of [[{ rows: "12" }, "1 to 10"], [{ symbol: "" }, "Choose symbols"], [{ data: { tiles: [] } }, "did not answer Day Chart tiles"]] as const) {
      const { el } = await mount(day(traits));
      expect(el.querySelector(".empty-state")?.textContent).toContain(words);
      expect(el.querySelector<HTMLElement>(".day-chart-strip")!.hidden).toBe(true);
    }
  });

  it("puts a hovered bar in a tooltip, in the session's timezone", async () => {
    const { el } = await mount(day());
    charts[0].hover({ timestamp: 0, time: "2026-12-04T14:31:00Z", price: 102, value: 102, session: -1 });
    expect(tiles(el)[0].querySelector(".day-chart-tooltip")?.textContent).toMatch(/^AAPL.*EST.*Price 102\.00 · Change \+2\.00%$/);
    charts[0].hover(null);
    expect(tiles(el)[0].querySelector(".day-chart-tooltip")).toBeNull();
  });

  it("follows the theme's tokens and the colour settings", async () => {
    const m = day({ theme: { mode: "light", tokens: { card: "#fafafa", "card-foreground": "#111111", border: "#cccccc", accent: "#ff8800" } }, config: { upColor: "#00aa00" } });
    const { el } = await mount(m);
    expect(el.style.getPropertyValue("--bg-card")).toBe("#fafafa");
    expect(el.style.getPropertyValue("--accent")).toBe("#ff8800");
    expect((charts[0].colors[0] as { line: string; grid: string })).toMatchObject({ line: "#00aa00", grid: "#cccccc" });
  });

  it("lets go of everything on dispose", async () => {
    const m = day();
    const { el, dispose } = await mount(m);
    dispose();
    expect(m.count()).toBe(0);
    expect(charts.every((c) => c.disposed)).toBe(true);
    expect(el.childElementCount).toBe(0);
  });

  it("leaves the Live Chart as the default widget", async () => {
    const m = model({ theme: { mode: "dark" }, config: {}, symbol: "AAPL", interval: "1m", data: { bars: [] } });
    const { el } = await mount(m);
    expect(el.querySelector(".live-candle")).not.toBeNull();
    expect(el.querySelector(".day-chart")).toBeNull();
  });
});
