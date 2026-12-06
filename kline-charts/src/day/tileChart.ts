// Copyright 2026 SecretoftheUniverse.com LLC. SPDX-License-Identifier: AGPL-3.0-only
import { dispose as disposeChart, init, type Chart, type DeepPartial, type KLineData, type Styles } from "klinecharts";
import type { DayBar, DayPlot } from "./data";

/**
 * One Day Chart tile's line on KLineChart (pinned 10.1.1): an area chart of the
 * plotted values, every bar fitted to the tile, zoom and scroll off so the
 * tile's own click (select) and drag (reorder) keep working. Previous closes
 * are horizontal segments; later sessions open at vertical lines.
 */
export type TileColors = { line: string; text: string; grid: string; reference: string };
export type TileChartOptions = { colors: TileColors; percent: boolean; timezone: string; onHover(bar: DayBar | null): void };
export type TileChart = { draw(plot: DayPlot, colors: TileColors): void; dispose(): void };

const OVERLAY_GROUP = "day-chart";

function alpha(color: string, a: number): string {
  const hex = /^#([0-9a-f]{6})$/i.exec(color.trim());
  if (!hex) return color;
  const n = parseInt(hex[1], 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

function styles({ line, text, grid }: TileColors, percent: boolean): DeepPartial<Styles> {
  const axis = { axisLine: { show: false }, tickLine: { show: false }, tickText: { color: text, size: 9 } };
  return {
    grid: { horizontal: { color: alpha(grid, 0.5) }, vertical: { show: false } },
    candle: {
      type: "area",
      area: {
        lineSize: 1.8, lineColor: line, value: "close", smooth: false,
        backgroundColor: [{ offset: 0, color: alpha(line, 0.02) }, { offset: 1, color: alpha(line, 0.22) }],
        // The newest point, in the line's colour, as the SVG strip's end dot.
        point: { show: true, color: line, radius: 2.5, rippleColor: alpha(line, 0.3), rippleRadius: 5, animation: false },
      },
      priceMark: { show: false },
      tooltip: { showRule: "none" },
    },
    xAxis: { ...axis, size: 18 },
    yAxis: { ...axis, size: percent ? 44 : 40 },
    crosshair: {
      horizontal: { line: { color: text, dashedValue: [3, 3] }, text: { show: false } },
      vertical: { line: { color: text, dashedValue: [3, 3] }, text: { show: false } },
    },
    separator: { color: grid },
  };
}

export function mountTileChart(el: HTMLElement, options: TileChartOptions): TileChart {
  const host = document.createElement("div");
  host.className = "day-chart-canvas";
  el.append(host);
  // A fraction of a pixel a bar: a whole day (or five) fits the tile, every bar kept.
  const chart: Chart | null = init(host, { timezone: options.timezone, layout: { barSpaceLimit: { min: 0.01 } } });
  if (!chart) throw new Error("KLineChart could not start");
  // The strip scrolls, not the chart: the library's container must not keep the wheel.
  for (const child of host.children) if (child instanceof HTMLElement && child.style.overscrollBehavior === "none") child.style.overscrollBehavior = "auto";
  chart.setZoomEnabled(false);
  chart.setScrollEnabled(false);
  chart.setOffsetRightDistance(2);
  chart.setLeftMinVisibleBarCount(1);
  chart.setRightMinVisibleBarCount(1);
  chart.setStyles(styles(options.colors, options.percent));
  chart.setSymbol({ ticker: "", pricePrecision: 2, volumePrecision: 0 });
  chart.setPeriod({ type: "minute", span: 1 });

  let bars: DayBar[] = [];
  let references: number[] = [];
  // As the SVG strip: the previous closes are always in view, not only the prices.
  chart.overrideYAxis({
    createRange: ({ defaultRange }) => {
      if (!references.length || !bars.length) return defaultRange;
      const from = Math.min(defaultRange.from, ...references), to = Math.max(defaultRange.to, ...references);
      const range = to - from;
      return { from, to, range, realFrom: from, realTo: to, realRange: range, displayFrom: from, displayTo: to, displayRange: range };
    },
    ...(options.percent ? { createTicks: ({ defaultTicks }) => defaultTicks.map((t) => ({ ...t, text: `${t.text}%` })) } : {}),
  });
  // A time label that would run past the tile's right edge is left out.
  chart.overrideXAxis({ createTicks: ({ defaultTicks, bounding }) => defaultTicks.filter((t) => t.coord <= bounding.width - 16) });
  let data: KLineData[] = [];
  chart.setDataLoader({ getBars: ({ type, callback }) => callback(type === "init" ? data : [], false) });

  const fit = () => {
    const width = (chart.getSize("candle_pane", "main")?.width ?? host.clientWidth) - 4;
    if (data.length && width > 0) chart.setBarSpace(Math.max(0.01, width / data.length));
    chart.scrollToRealTime();
  };
  const resize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => { chart.resize(); fit(); });
  resize?.observe(host);

  // The bar under the pointer, from the candle pane's x axis (KLineChart draws the crosshair itself).
  const hover = (event: PointerEvent) => {
    const pane = chart.getDom("candle_pane", "main") ?? host;
    const x = event.clientX - pane.getBoundingClientRect().left;
    if (!bars.length) return;
    const converted = chart.convertFromPixel([{ x }], { paneId: "candle_pane" });
    const point = (Array.isArray(converted) ? converted[0] : converted) as { dataIndex?: number } | undefined;
    const index = typeof point?.dataIndex === "number" ? Math.max(0, Math.min(bars.length - 1, point.dataIndex)) : -1;
    options.onHover(bars[index] ?? null);
  };
  const leave = () => options.onHover(null);
  host.addEventListener("pointermove", hover);
  host.addEventListener("pointerleave", leave);

  return {
    draw(plot, colors) {
      bars = plot.bars;
      references = plot.references.map((r) => r.value);
      data = bars.map((b) => ({ timestamp: b.timestamp, open: b.value, high: b.value, low: b.value, close: b.value, volume: 0 }));
      chart.setStyles(styles(colors, options.percent));
      chart.removeOverlay({ groupId: OVERLAY_GROUP });
      chart.resetData();
      fit();
      const line = { color: colors.reference, style: "dashed" as const, dashedValue: [3, 3], size: 1 };
      for (const r of plot.references) {
        chart.createOverlay({
          name: "horizontalSegment", groupId: OVERLAY_GROUP, lock: true, mode: "normal",
          points: [{ timestamp: r.from, value: r.value }, { timestamp: r.to, value: r.value }],
          styles: { line }, visible: true,
        });
      }
      for (const timestamp of plot.dividers) {
        chart.createOverlay({
          name: "verticalStraightLine", groupId: OVERLAY_GROUP, lock: true, mode: "normal",
          points: [{ timestamp }], styles: { line: { ...line, style: "solid" } }, visible: true,
        });
      }
    },
    dispose() {
      resize?.disconnect();
      host.removeEventListener("pointerleave", leave);
      host.removeEventListener("pointermove", hover);
      disposeChart(host);
      host.remove();
    },
  };
}
