// Copyright 2026 SecretoftheUniverse.com LLC. SPDX-License-Identifier: AGPL-3.0-only
import { dispose as disposeChart, init, registerIndicator, type Chart, type DeepPartial, type KLineData, type Styles } from "klinecharts";
import type { DayBar, DayPlot, DaySlot } from "./data";

/**
 * One Day Chart tile's line on KLineChart (pinned 10.1.1). The chart gets one
 * bar per clock-time slot (`dayPlot`), so points sit at their time; a slot
 * with no point is a bar with no value, which KLineChart leaves out of the
 * range. Its own area line would join across those, so it is hidden and the
 * `bdobb_day_line` indicator draws the line and its fill in segments that
 * break at empty slots and at session boundaries, as the SVG strip did. Every
 * slot is fitted to the tile; zoom and scroll are off so the tile's own click
 * (select) and drag (reorder) keep working. Previous closes are horizontal
 * segments; later sessions open at vertical lines.
 */
export type TileColors = { line: string; text: string; grid: string; reference: string };
export type TileChartOptions = { colors: TileColors; percent: boolean; timezone: string; onHover(bar: DayBar | null): void };
export type TileChart = { draw(plot: DayPlot, colors: TileColors): void; dispose(): void };

const OVERLAY_GROUP = "day-chart";
const LINE = "bdobb_day_line";
const CLEAR = "rgba(0, 0, 0, 0)";
type LineData = { color: string };
let registered = false;

function alpha(color: string, a: number): string {
  const hex = /^#([0-9a-f]{6})$/i.exec(color.trim());
  if (!hex) return color;
  const n = parseInt(hex[1], 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

/** The tile's line: one polyline (and its fill) per run of filled slots in one session; a lone point is a dot. */
function registerLine() {
  if (registered) return;
  registered = true;
  registerIndicator<unknown, unknown, LineData>({
    name: LINE, shortName: "", figures: [], calc: (list) => list.map(() => ({})),
    draw: ({ ctx, chart, indicator, bounding, xAxis, yAxis }) => {
      const color = indicator.extendData?.color ?? "#888";
      const segments: { x: number; y: number }[][] = [];
      let run: { x: number; y: number }[] | null = null;
      let session: unknown;
      chart.getDataList().forEach((d, i) => {
        if (!Number.isFinite(d.close)) { run = null; return; }
        if (run && d.session !== session) run = null;
        if (!run) { run = []; segments.push(run); }
        session = d.session;
        run.push({ x: xAxis.convertToPixel(i), y: yAxis.convertToPixel(d.close) });
      });
      if (!segments.length) return true;
      const top = Math.min(...segments.flat().map((p) => p.y));
      const fill = ctx.createLinearGradient(0, bounding.height, 0, top);
      fill.addColorStop(0, alpha(color, 0.02));
      fill.addColorStop(1, alpha(color, 0.22));
      ctx.save();
      for (const points of segments) {
        if (points.length < 2) continue;
        ctx.beginPath();
        ctx.moveTo(points[0].x, bounding.height);
        for (const p of points) ctx.lineTo(p.x, p.y);
        ctx.lineTo(points.at(-1)!.x, bounding.height);
        ctx.closePath();
        ctx.fillStyle = fill;
        ctx.fill();
      }
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineWidth = 1.8;
      ctx.lineJoin = "round";
      for (const points of segments) {
        if (points.length < 2) { ctx.beginPath(); ctx.arc(points[0].x, points[0].y, 1.8, 0, Math.PI * 2); ctx.fill(); continue; }
        ctx.beginPath();
        points.forEach((p, k) => (k ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
        ctx.stroke();
      }
      // The newest point, as the SVG strip's end dot.
      const last = segments.at(-1)!.at(-1)!;
      ctx.beginPath();
      ctx.arc(last.x, last.y, 2.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      return true;
    },
  });
}

function styles({ line, text, grid }: TileColors, percent: boolean): DeepPartial<Styles> {
  const axis = { axisLine: { show: false }, tickLine: { show: false }, tickText: { color: text, size: 9 } };
  return {
    grid: { horizontal: { color: alpha(grid, 0.5) }, vertical: { show: false } },
    candle: {
      type: "area",
      // Only for the range: bdobb_day_line draws the line.
      area: { lineSize: 0, lineColor: CLEAR, value: "close", smooth: false, backgroundColor: CLEAR, point: { show: false } },
      priceMark: { show: false },
      tooltip: { showRule: "none" },
    },
    indicator: { tooltip: { showRule: "none" }, lastValueMark: { show: false } },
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
  registerLine();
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
  chart.createIndicator({ name: LINE, paneId: "candle_pane", extendData: { color: options.colors.line } }, true);

  let bars: DayBar[] = [];
  /** For each slot, the real point nearest it: the tooltip snaps to a point, as the SVG strip's did. */
  let nearest: (DayBar | null)[] = [];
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
    const index = typeof point?.dataIndex === "number" ? Math.max(0, Math.min(nearest.length - 1, point.dataIndex)) : -1;
    options.onHover(nearest[index] ?? null);
  };
  const leave = () => options.onHover(null);
  host.addEventListener("pointermove", hover);
  host.addEventListener("pointerleave", leave);

  return {
    draw(plot, colors) {
      bars = plot.bars;
      references = plot.references.map((r) => r.value);
      nearest = nearestBars(plot.slots);
      data = plot.slots.map((slot) => {
        const v = slot.bar ? slot.bar.value : NaN;
        return { timestamp: slot.timestamp, open: v, high: v, low: v, close: v, volume: 0, session: slot.session };
      });
      chart.setStyles(styles(colors, options.percent));
      chart.overrideIndicator({ name: LINE, paneId: "candle_pane", extendData: { color: colors.line } });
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

/** The filled slot nearest each slot (the earlier on a tie). */
export function nearestBars(slots: DaySlot[]): (DayBar | null)[] {
  const before: number[] = [], after: number[] = [];
  let seen = -1;
  slots.forEach((s, i) => { if (s.bar) seen = i; before[i] = seen; });
  seen = -1;
  for (let i = slots.length - 1; i >= 0; i--) { if (slots[i].bar) seen = i; after[i] = seen; }
  return slots.map((_, i) => {
    const b = before[i], a = after[i];
    const pick = b < 0 ? a : a < 0 ? b : i - b <= a - i ? b : a;
    return pick < 0 ? null : slots[pick].bar;
  });
}
