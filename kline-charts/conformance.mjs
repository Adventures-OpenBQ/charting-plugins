// Copyright 2026 SecretoftheUniverse.com LLC. SPDX-License-Identifier: AGPL-3.0-only
// FINOS Workspace conformance cases (../conformance/check.mjs): KLineChart in
// upstream's frame and shell, driven by FINOS traits and workspace events.
const theme = (mode, tokens = {}) => ({ mode, tokens, locale: "en-US", decimals: 2 });
const start = Date.parse("2026-12-04T14:30:00Z");
const bars = Array.from({ length: 60 }, (_, i) => {
  const open = 100 + Math.sin(i / 5) * 4 + i * 0.1;
  const close = open + Math.cos(i / 3) * 1.5;
  return { date: new Date(start + i * 60_000).toISOString(), open, high: Math.max(open, close) + 0.6, low: Math.min(open, close) - 0.6, close, volume: 1000 + (i % 7) * 150 };
});
const series = { symbol: "AAPL", interval: "1m", bars };
const host = (extra = {}) => ({ theme: theme("dark"), data: series, params: { symbol: "AAPL", interval: "1m" }, config: { showVolume: true }, ...extra });
const label = (h) => h.frame().evaluate(() => document.querySelector(".live-candle-plot")?.getAttribute("aria-label") ?? "");
const message = (h) => h.frame().evaluate(() => { const m = document.querySelector(".live-candle-message"); return m && !m.hidden ? m.textContent : ""; });
const background = (h) => h.frame().evaluate(() => document.querySelector(".live-candle-plot")?.style.backgroundColor);
const canvases = (h) => h.frame().locator("canvas").count();
const last = bars.at(-1);
const next = { time: Date.parse(last.date) / 1000 + 60, open: last.close, high: last.close + 2, low: last.close - 1, close: last.close + 1.25, volume: 777 };

export const cases = [
  {
    name: "candles-dark",
    host: host(),
    async steps(h) {
      await h.wait(400);
      h.expect((await canvases(h)) > 0, "KLineChart's canvases");
      h.expect((await label(h)).startsWith(`AAPL candle open ${last.open}`), `the newest bar in the label (got ${await label(h)})`);
      h.expect((await background(h)) === "rgb(30, 36, 46)", `bdobb's dark card without tokens (got ${await background(h)})`);
      h.expect(!(await message(h)), "no message");
    },
  },
  {
    name: "stream-update-and-append",
    host: host(),
    async steps(h) {
      await h.wait(300);
      await h.event({ kind: "workspace-event", name: "stream", messages: [{ op: "update", bars: [{ ...next, time: next.time - 60, close: 999 }] }] });
      await h.wait(100);
      h.expect((await label(h)).includes("close 999"), `the newest bar updated in place (got ${await label(h)})`);
      await h.event({ kind: "workspace-event", name: "stream", messages: [{ symbol: "AAPL", last: 1 }, { op: "update", bars: [next] }] });
      await h.wait(100);
      h.expect((await label(h)).includes(`close ${next.close}, volume 777`), `a later bar appended (got ${await label(h)})`);
      await h.shot("after");
    },
  },
  {
    name: "stream-replace-and-status",
    host: host(),
    async steps(h) {
      await h.wait(300);
      await h.event({ kind: "workspace-event", name: "stream", messages: [{ op: "replace", bars: bars.slice(0, 10).map((b) => ({ ...b, close: 50 })) }] });
      await h.wait(100);
      h.expect((await label(h)).includes("close 50"), `the series replaced (got ${await label(h)})`);
      await h.event({ kind: "workspace-event", name: "stream-status", state: "retrying", retryIn: 3 });
      h.expect(/paused/.test(await message(h)), `a paused-feed message (got ${await message(h)})`);
      await h.event({ kind: "workspace-event", name: "stream-status", state: "live" });
      h.expect(!(await message(h)), "the message gone once live");
    },
  },
  {
    name: "theme-tokens-and-switch",
    host: host({ theme: theme("dark", { card: "#101820", "card-foreground": "#eeeeee", border: "#334455" }) }),
    async steps(h) {
      await h.wait(300);
      h.expect((await background(h)) === "rgb(16, 24, 32)", `the host's card token (got ${await background(h)})`);
      await h.push({ theme: theme("light") });
      await h.scheme("light");
      await h.wait(200);
      h.expect((await background(h)) === "rgb(255, 255, 255)", `bdobb's light card after the switch (got ${await background(h)})`);
      await h.shot("light");
    },
  },
  {
    name: "settings-and-params-rebuild",
    host: host(),
    async steps(h) {
      await h.wait(300);
      const withVolume = await canvases(h);
      await h.push({ config: { showVolume: false } });
      await h.wait(300);
      const without = await canvases(h);
      h.expect(without < withVolume, `fewer canvases without the volume pane (${withVolume} then ${without})`);
      await h.push({ params: { symbol: "MSFT", interval: "5m" } });
      await h.wait(300);
      h.expect((await label(h)).startsWith("MSFT candle"), `the new symbol (got ${await label(h)})`);
    },
  },
  {
    name: "answer-not-bars",
    host: host({ data: { rows: [] } }),
    async steps(h) {
      await h.wait(300);
      h.expect(/did not answer bars/.test(await message(h)), `the refusal in the card (got ${await message(h)})`);
      await h.push({ data: series });
      await h.wait(200);
      h.expect(!(await message(h)), "the message gone once bars arrive");
    },
  },
];

// Day Chart (day_chart_kline): the strip in upstream's frame, from a day_charts answer, params and stream rows.
const dayTile = (symbol, prev, drift) => {
  const points = Array.from({ length: 390 }, (_, i) => ({ time: new Date(start + i * 60_000).toISOString(), value: +(prev + Math.sin(i / 30) * 2 + drift * i / 390).toFixed(2) }));
  const price = points.at(-1).value;
  return { symbol, name: `${symbol} Inc`, logo_path: null, session: { date: "2026-12-04", timezone: "America/New_York", label: "Regular", status: "closed" },
    previous_close: prev, price, change: +(price - prev).toFixed(2), change_percent: +((price - prev) / prev * 100).toFixed(2), points, sessions: [],
    as_of: points.at(-1).time, status: "ok", source: "eodhd", coverage: null };
};
const dayAnswer = { schema_version: 1, tiles: [dayTile("AAPL", 190, 3), dayTile("MSFT", 410, -4), dayTile("NVDA", 140, 2), dayTile("TSLA", 250, -1)] };
const dayParams = { symbol: "AAPL,MSFT,NVDA,TSLA", selected_symbol: "MSFT", rows: "", columns: "", scale: "price" };
const dayHost = (extra = {}) => ({ theme: theme("dark"), data: dayAnswer, params: dayParams, config: {}, ...extra });
const tileText = (h, i, selector) => h.frame().evaluate(([i, s]) => document.querySelectorAll(".day-chart-tile")[i]?.querySelector(s)?.textContent ?? "", [i, selector]);
const writes = async (h) => (await h.report()).writes;

cases.push(
  {
    name: "day-strip",
    widget: "day_chart_kline",
    host: dayHost(),
    async steps(h) {
      await h.wait(600);
      h.expect((await h.frame().locator(".day-chart-tile").count()) === 4, "a tile per watchlist entry");
      h.expect((await h.frame().locator(".day-chart-canvas canvas").count()) > 0, "KLineChart's canvases in the tiles");
      h.expect((await tileText(h, 0, ".day-chart-price")) === dayAnswer.tiles[0].price.toFixed(2), "the tile's price");
      h.expect((await h.frame().locator(".day-chart-selected").count()) === 1, "the selected tile marked");
      const views = (await writes(h)).filter((w) => "view" in w);
      h.expect(views.length > 0 && Array.isArray(views.at(-1).view.visible), `the visible tiles written as card state (got ${JSON.stringify(views)})`);
    },
  },
  {
    name: "day-select-and-reorder-write-params",
    widget: "day_chart_kline",
    host: dayHost(),
    async steps(h) {
      await h.wait(600);
      await h.frame().locator(".day-chart-tile").nth(2).click();
      await h.frame().locator(".day-chart-tile").first().focus();
      await h.frame().locator(".day-chart-tile").first().press("Alt+ArrowRight");
      await h.wait(200);
      const w = await writes(h);
      h.expect(w.some((x) => x.selected === "NVDA"), `selected_symbol written (got ${JSON.stringify(w)})`);
      h.expect(w.some((x) => x.symbol === "MSFT,AAPL,NVDA,TSLA"), `the reordered watchlist written (got ${JSON.stringify(w)})`);
    },
  },
  {
    name: "day-stream-quotes-and-percent",
    widget: "day_chart_kline",
    host: dayHost(),
    async steps(h) {
      await h.wait(600);
      await h.event({ kind: "workspace-event", name: "stream-status", state: "live" });
      await h.event({ kind: "workspace-event", name: "stream", messages: [{ symbol: "AAPL", price: 201.5, change: 11.5, change_percent: 0.0605, updated_ts: "2026-12-04T21:30:00Z" }] });
      await h.wait(150);
      h.expect((await tileText(h, 0, ".day-chart-price")) === "201.50", "a live-grid row updates the tile's price");
      h.expect((await h.frame().evaluate(() => document.querySelector("[role=status]")?.textContent ?? "")).includes("Quotes: connected"), "the stream status in the footer");
      await h.push({ params: { ...dayParams, scale: "percent" } });
      await h.wait(400);
      h.expect((await h.frame().evaluate(() => document.querySelector("[role=status]")?.textContent ?? "")).includes("% from close"), "the percent scale");
      await h.shot("percent");
    },
  },
);
