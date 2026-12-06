// Copyright 2026 SecretoftheUniverse.com LLC. SPDX-License-Identifier: AGPL-3.0-only
import { baselineOf, dayLayout, dayPlot, daySymbols, type DayBar, type DayLayout, type DayQuote, type DayTile } from "./data";
import { mountTileChart, type TileChart, type TileColors } from "./tileChart";

/**
 * The Day Chart strip in plain DOM: a scrolling grid of tiles, one symbol
 * each, with a KLineChart line only while the tile is near the viewport.
 * Ported from bdobb v10 (2f1eb35) plugins/day-charts/DayChartStrip.tsx and
 * src/lib/dragEdgeScroll.ts; the SVG line became tileChart.ts.
 */
export type StripColors = { up: string; down: string; neutral: string; text: string; grid: string; reference: string };
export type StripState = {
  symbol: unknown;
  selected: string;
  rows: unknown;
  columns: unknown;
  scale: "price" | "percent";
  tiles: Record<string, DayTile>;
  logos: Record<string, string>;
  quotes: Record<string, DayQuote>;
  quoteStatus: string;
  error: string;
  canSelect: boolean;
  canReorder: boolean;
  colors: StripColors;
};
export type StripCallbacks = {
  onViewport(symbols: string[]): void;
  onSelect(symbol: string): void;
  onReorder(symbols: string[]): void;
};
export type Strip = { update(next: Partial<StripState>): void; dispose(): void };

const NEAR = { x: 322, y: 260 };
const price = (value: number | null | undefined) => value === null || value === undefined ? "—" : value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const signed = (value: number | null | undefined) => value === null || value === undefined ? "—" : `${value > 0 ? "+" : ""}${price(value)}`;
const h = <K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

/** Scroll only the strip while a dragged tile is held near its edge. */
function startEdgeScroll(el: HTMLElement, axis: "horizontal" | "vertical", pointer: () => { x: number; y: number } | null, onScroll: () => void) {
  let stopped = false, frame = 0, last: number | null = null;
  const tick = (at: number) => {
    if (stopped) return;
    const p = pointer();
    if (!p) { stopped = true; return; }
    const r = el.getBoundingClientRect(), horizontal = axis === "horizontal";
    const position = horizontal ? p.x : p.y, lo = horizontal ? r.left : r.top, hi = horizontal ? r.right : r.bottom;
    const across = horizontal ? p.y : p.x, acrossLo = horizontal ? r.top : r.left, acrossHi = horizontal ? r.bottom : r.right;
    const edge = Math.min(48, (hi - lo) / 3);
    let speed = 0;
    if (edge > 0 && across >= acrossLo && across <= acrossHi && position >= lo && position <= hi) {
      if (position < lo + edge) speed = -600 * (lo + edge - position) / edge;
      else if (position > hi - edge) speed = 600 * (position - hi + edge) / edge;
    }
    const dt = last === null ? 0 : Math.min(32, Math.max(0, at - last));
    last = at;
    if (speed && dt) {
      const before = horizontal ? el.scrollLeft : el.scrollTop;
      const max = Math.max(0, horizontal ? el.scrollWidth - el.clientWidth : el.scrollHeight - el.clientHeight);
      const next = Math.max(0, Math.min(max, before + speed * dt / 1000));
      if (next !== before) { if (horizontal) el.scrollLeft = next; else el.scrollTop = next; onScroll(); }
    }
    frame = requestAnimationFrame(tick);
  };
  frame = requestAnimationFrame(tick);
  return () => { stopped = true; cancelAnimationFrame(frame); };
}

type TileView = {
  el: HTMLElement; symbol: string; index: number;
  chart?: TileChart; plot?: HTMLElement; drawn?: { tile: DayTile; scale: string; colors: string };
};

export function mountStrip(root: HTMLElement, initial: StripState, callbacks: StripCallbacks): Strip {
  let state = initial;
  const container = h("div", "day-chart");
  const notice = h("p", "empty-state");
  const strip = h("div", "day-chart-strip");
  strip.setAttribute("role", "listbox");
  strip.setAttribute("aria-label", "Day charts");
  const footer = h("div", "day-chart-footer");
  const status = h("span");
  status.setAttribute("role", "status");
  const nav = h("div", "day-chart-nav");
  nav.setAttribute("role", "group");
  nav.setAttribute("aria-label", "Scroll day charts");
  footer.append(status, nav);
  container.append(notice, strip, footer);
  root.append(container);

  let symbols: string[] = [];
  let layout: DayLayout = { rows: 1, columns: null, axis: "horizontal" };
  let views: TileView[] = [];
  let members = "";
  let membership = "";
  let near = new Set<number>([0, 1, 2]);
  let reported = "";
  let observer: IntersectionObserver | null = null;
  let dropTarget: number | null = null;
  let pendingFocus: { membership: string; index: number } | null = null;
  type Drag = { index: number; membership: string; pointerId: number; x: number; y: number; currentX: number; currentY: number; active: boolean };
  let drag: Drag | null = null;
  let suppressClick = false;
  let stopEdge: (() => void) | null = null;

  for (const [where, label, glyph] of [["first", "Beginning", "|◂"], ["back", "Page back", "◂◂"], ["forward", "Page forward", "▸▸"], ["last", "End", "▸|"]] as const) {
    const button = h("button", undefined, glyph);
    button.type = "button";
    button.setAttribute("aria-label", label);
    button.title = label;
    button.addEventListener("click", () => page(where));
    nav.append(button);
  }

  function page(where: "first" | "back" | "forward" | "last") {
    const horizontal = layout.axis === "horizontal";
    const position = horizontal ? strip.scrollLeft : strip.scrollTop;
    const extent = horizontal ? strip.scrollWidth : strip.scrollHeight;
    const size = horizontal ? strip.clientWidth : strip.clientHeight;
    const next = where === "first" ? 0 : where === "last" ? extent : position + (where === "back" ? -1 : 1) * size;
    if (horizontal) strip.scrollLeft = next; else strip.scrollTop = next;
    measure();
  }

  function colorsFor(tone: "up" | "down" | "neutral"): TileColors {
    const c = state.colors;
    return { line: c[tone], text: c.text, grid: c.grid, reference: c.reference };
  }
  const currentOf = (symbol: string) => {
    const tile = state.tiles[symbol];
    const quote = state.quotes[symbol];
    return quote && (!tile?.as_of || quote.at >= Date.parse(tile.as_of)) ? quote : tile;
  };
  const toneOf = (symbol: string): "up" | "down" | "neutral" => {
    const change = currentOf(symbol)?.change;
    return change === null || change === undefined || change === 0 ? "neutral" : change > 0 ? "up" : "down";
  };

  function heading(view: TileView) {
    const { symbol } = view;
    const tile = state.tiles[symbol];
    const top = h("div", "day-chart-top");
    const head = h("div", "day-chart-heading");
    const logo = h("span", "day-chart-logo");
    logo.setAttribute("aria-hidden", "true");
    const url = state.logos[symbol];
    if (url) {
      const img = h("img");
      img.alt = "";
      img.src = url;
      img.addEventListener("error", () => { img.remove(); logo.textContent = symbol.slice(0, 2); });
      logo.append(img);
    } else logo.textContent = symbol.slice(0, 2);
    const names = h("div");
    names.append(h("strong", undefined, symbol), h("span", "day-chart-name", tile?.name ?? symbol));
    head.append(logo, names);
    top.append(head);
    if (tile) {
      const current = currentOf(symbol);
      const quote = h("div", "day-chart-quote");
      quote.append(h("div", "day-chart-price", price(current?.price)),
        h("div", `day-chart-change day-chart-${toneOf(symbol)}`, `${signed(current?.change)} (${signed(current?.change_percent)}%)`));
      top.append(quote);
    }
    return top;
  }

  function tooltip(view: TileView, tile: DayTile, bar: DayBar | null) {
    view.plot?.querySelector(".day-chart-tooltip")?.remove();
    if (!bar || !view.plot) return;
    const baseline = baselineOf(tile);
    const change = baseline ? (bar.price - baseline) / baseline * 100 : null;
    const tip = h("div", "day-chart-tooltip");
    tip.setAttribute("role", "tooltip");
    const when = new Intl.DateTimeFormat(undefined, { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: tile.session.timezone, timeZoneName: "short" }).format(new Date(bar.time));
    tip.append(h("strong", undefined, view.symbol), h("div", undefined, when), h("div", undefined, `Price ${price(bar.price)} · Change ${change === null ? "—" : `${signed(change)}%`}`));
    view.plot.append(tip);
  }

  /** The tile's body: a chart while near the viewport, otherwise a line of text. */
  function body(view: TileView) {
    const { symbol, index } = view;
    const tile = state.tiles[symbol];
    const nearby = near.has(index);
    const plot = tile && nearby ? dayPlot(tile, state.scale) : null;
    const message = !tile ? (nearby ? "Loading session…" : "Scroll to load")
      : !nearby ? "Scroll to view"
      : plot && !plot.available ? "Previous close unavailable for % scale"
      : tile.status === "error" || tile.status === "empty" || !plot?.bars.length ? `No day data${tile.error_code ? ` · ${tile.error_code}` : ""}`
      : "";
    if (message) {
      view.chart?.dispose();
      view.chart = undefined;
      view.drawn = undefined;
      view.plot?.remove();
      view.plot = undefined;
      let empty = view.el.querySelector<HTMLElement>(".day-chart-empty");
      if (!empty) { empty = h("p", "day-chart-empty"); view.el.append(empty); }
      empty.textContent = message;
      return;
    }
    view.el.querySelector(".day-chart-empty")?.remove();
    const colorKey = JSON.stringify([state.colors, toneOf(symbol)]);
    if (view.drawn && view.drawn.tile === tile && view.drawn.scale === state.scale && view.drawn.colors === colorKey) return;
    if (!view.plot || (view.drawn && view.drawn.scale !== state.scale)) {
      view.chart?.dispose();
      view.plot?.remove();
      view.plot = h("div", "day-chart-plot");
      view.plot.setAttribute("role", "img");
      view.plot.setAttribute("aria-label", `${symbol} intraday prices`);
      view.el.append(view.plot);
      view.chart = mountTileChart(view.plot, {
        colors: colorsFor(toneOf(symbol)), percent: state.scale === "percent", timezone: tile!.session.timezone,
        onHover: (bar) => { const current = state.tiles[symbol]; if (current) tooltip(view, current, bar); },
      });
    }
    view.chart!.draw(plot!, colorsFor(toneOf(symbol)));
    view.drawn = { tile: tile!, scale: state.scale, colors: colorKey };
  }

  function paintTile(view: TileView) {
    const { el, symbol } = view;
    const interactive = state.canSelect || state.canReorder;
    el.className = `day-chart-tile${state.canReorder ? " day-chart-reorderable" : ""}${dropTarget === view.index ? " day-chart-drop-target" : ""}${state.selected === symbol ? " day-chart-selected" : ""}`;
    el.setAttribute("aria-selected", String(state.selected === symbol));
    if (interactive) el.tabIndex = 0; else el.removeAttribute("tabindex");
    el.title = state.canSelect ? `Select ${symbol} for detailed chart` : "";
    el.querySelector(".day-chart-top")?.remove();
    el.prepend(heading(view));
    body(view);
  }

  function move(from: number, to: number, keyboard = false) {
    if (!state.canReorder || from === to || from < 0 || to < 0 || from >= symbols.length || to >= symbols.length) return;
    const next = [...symbols];
    next.splice(to, 0, next.splice(from, 1)[0]);
    if (keyboard) pendingFocus = { membership: JSON.stringify(next), index: to };
    callbacks.onReorder(next);
  }
  const tileAt = (x: number, y: number) => {
    const hit = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-day-index]");
    return hit && strip.contains(hit) ? Number(hit.dataset.dayIndex) : null;
  };
  const setDrop = (index: number | null) => {
    if (dropTarget === index) return;
    const before = dropTarget;
    dropTarget = index;
    for (const i of [before, index]) if (i !== null && views[i]) views[i].el.classList.toggle("day-chart-drop-target", dropTarget === i);
  };
  const endDrag = () => { stopEdge?.(); stopEdge = null; drag = null; setDrop(null); };

  function wire(view: TileView) {
    const { el, index } = view;
    el.addEventListener("pointerdown", (event) => {
      if (!state.canReorder || drag || event.isPrimary === false || event.button !== 0) return;
      if (event.pointerType === "touch" && !(event.target as HTMLElement).closest(".day-chart-top")) return;
      event.preventDefault();
      event.stopPropagation();
      el.focus({ preventScroll: true });
      drag = { index, membership, pointerId: event.pointerId, x: event.clientX, y: event.clientY, currentX: event.clientX, currentY: event.clientY, active: false };
      suppressClick = false;
      el.setPointerCapture?.(event.pointerId);
    });
    el.addEventListener("pointermove", (event) => {
      const d = drag;
      if (!d || d.pointerId !== event.pointerId || d.membership !== membership) return;
      if (!d.active && Math.hypot(event.clientX - d.x, event.clientY - d.y) < 8) return;
      d.active = true;
      d.currentX = event.clientX;
      d.currentY = event.clientY;
      suppressClick = true;
      event.preventDefault();
      stopEdge ??= startEdgeScroll(strip, layout.axis,
        () => drag?.active && drag.membership === membership ? { x: drag.currentX, y: drag.currentY } : null,
        () => { if (drag) setDrop(tileAt(drag.currentX, drag.currentY)); measure(); });
      setDrop(tileAt(event.clientX, event.clientY));
    });
    el.addEventListener("pointerup", (event) => {
      const d = drag;
      if (!d || d.pointerId !== event.pointerId) return;
      endDrag();
      if (d.active && d.membership === membership) {
        event.preventDefault();
        event.stopPropagation();
        const target = tileAt(event.clientX, event.clientY);
        if (target !== null) move(d.index, target);
      }
      setTimeout(() => { suppressClick = false; }, 0);
    });
    el.addEventListener("pointercancel", (event) => { if (drag?.pointerId === event.pointerId) { endDrag(); suppressClick = false; } });
    el.addEventListener("lostpointercapture", (event) => { if (drag?.pointerId === event.pointerId) endDrag(); });
    el.addEventListener("dragstart", (event) => event.preventDefault());
    el.addEventListener("click", () => { if (!suppressClick && state.canSelect) callbacks.onSelect(view.symbol); });
    el.addEventListener("keydown", (event) => {
      if (event.target !== el) return;
      if (event.altKey && ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) {
        event.preventDefault();
        event.stopPropagation();
        move(index, index + (["ArrowLeft", "ArrowUp"].includes(event.key) ? -1 : 1), true);
      } else if ((event.key === "Enter" || event.key === " ") && state.canSelect) {
        event.preventDefault();
        callbacks.onSelect(view.symbol);
      }
    });
  }

  function report() {
    const visible = [...near].sort((a, b) => a - b).flatMap((i) => symbols[i] ? [symbols[i]] : []);
    const key = JSON.stringify([membership, visible]);
    if (key === reported) return;
    reported = key;
    callbacks.onViewport(visible);
  }
  function setNear(next: Set<number>) {
    const changed = [...views].filter((v) => near.has(v.index) !== next.has(v.index));
    near = next;
    for (const view of changed) body(view);
    report();
  }
  /** Without IntersectionObserver (older webviews): measure the tiles against the scroll position. */
  function measure() {
    if (typeof IntersectionObserver !== "undefined") return;
    const next = new Set<number>();
    for (const { el, index } of views) {
      if (el.offsetLeft + el.offsetWidth >= strip.scrollLeft - NEAR.x && el.offsetLeft <= strip.scrollLeft + strip.clientWidth + NEAR.x
        && el.offsetTop + el.offsetHeight >= strip.scrollTop - NEAR.y && el.offsetTop <= strip.scrollTop + strip.clientHeight + NEAR.y) next.add(index);
    }
    setNear(next);
  }

  function gridStyle() {
    const height = strip.clientHeight || 260;
    const rowSize = (rows: number) => `${Math.max(180, (height - 20 - 12 * (rows - 1)) / rows)}px`;
    const horizontal = layout.axis === "horizontal";
    strip.className = `day-chart-strip day-chart-${layout.axis}`;
    strip.style.gridAutoFlow = horizontal ? "column" : "row";
    strip.style.gridTemplateColumns = layout.columns ? `repeat(${layout.columns}, minmax(180px, 1fr))` : "";
    strip.style.gridTemplateRows = horizontal ? `repeat(${layout.rows ?? 1}, ${rowSize(layout.rows ?? 1)})` : "";
    strip.style.gridAutoColumns = horizontal ? "310px" : "";
    strip.style.gridAutoRows = horizontal ? "" : layout.rows ? rowSize(layout.rows) : "220px";
  }

  /** Rebuilds the tiles when the watchlist or the layout changes. */
  function rebuild() {
    let problem = state.error;
    try { symbols = daySymbols(state.symbol); } catch (error) { symbols = []; problem ||= (error as Error).message; }
    try { layout = dayLayout(state.rows, state.columns); } catch (error) { problem ||= (error as Error).message; }
    if (!problem && !symbols.length) problem = "Choose symbols to chart.";
    for (const view of views) view.chart?.dispose();
    observer?.disconnect();
    observer = null;
    strip.replaceChildren();
    views = [];
    notice.hidden = !problem;
    notice.textContent = problem;
    strip.hidden = !!problem;
    endDrag();
    membership = JSON.stringify(symbols);
    const sorted = JSON.stringify([...symbols].sort());
    if (sorted !== members) { strip.scrollLeft = 0; strip.scrollTop = 0; }
    members = sorted;
    near = new Set([0, 1, 2]);
    if (problem) { report(); return; }
    gridStyle();
    views = symbols.map((symbol, index) => {
      const el = h("div");
      el.setAttribute("role", "option");
      el.dataset.dayIndex = String(index);
      el.draggable = false;
      const view: TileView = { el, symbol, index };
      wire(view);
      strip.append(el);
      return view;
    });
    for (const view of views) paintTile(view);
    if (pendingFocus?.membership === membership) {
      views[pendingFocus.index]?.el.focus({ preventScroll: true });
      pendingFocus = null;
    }
    if (typeof IntersectionObserver !== "undefined") {
      const active = new Set<number>();
      observer = new IntersectionObserver((entries) => {
        for (const entry of entries) {
          const index = Number((entry.target as HTMLElement).dataset.dayIndex);
          if (entry.isIntersecting) active.add(index); else active.delete(index);
        }
        setNear(new Set(active));
      }, { root: strip, rootMargin: `${NEAR.y}px ${NEAR.x}px`, threshold: 0 });
      for (const view of views) observer.observe(view.el);
    }
    measure();
    report();
  }

  function footerText() {
    const loaded = Object.values(state.tiles);
    const latest = Math.max(0, ...Object.values(state.quotes).map((q) => q.at));
    const dates = [...new Set(loaded.flatMap((t) => t.sessions?.length ? t.sessions.map((s) => s.date).filter(Boolean) : [t.session.date]).filter(Boolean))].sort() as string[];
    const sessions = [...new Set(loaded.filter((t) => t.status !== "error").map((t) => `${t.session.label}: ${t.session.status}`))].join(" · ");
    const range = dates.length > 1 ? `${dates[0]} – ${dates.at(-1)}` : dates[0] ?? "";
    const sources = [...new Set(loaded.map((t) => t.source).filter((s) => s && s !== "unknown"))].join(" + ");
    const partial = loaded.filter((t) => t.status === "error" || t.status === "partial").length;
    const history = loaded.length ? [range, sessions, sources, `${partial} partial/error`].filter(Boolean).join(" · ") : "Loading sessions…";
    const quotes = `Quotes: ${state.quoteStatus === "live" ? "connected" : state.quoteStatus}${latest ? ` · Last price ${new Date(latest).toLocaleTimeString()}` : " · awaiting trade"}`;
    status.textContent = `${history} · ${quotes}${state.scale === "percent" ? " · % from close before first session" : ""}`;
  }

  const onWheel = (event: WheelEvent) => {
    if (layout.axis === "horizontal" && Math.abs(event.deltaY) > Math.abs(event.deltaX)) {
      strip.scrollLeft += event.deltaY;
      event.preventDefault();
      measure();
    }
  };
  strip.addEventListener("wheel", onWheel, { passive: false });
  const onScroll = () => measure();
  strip.addEventListener("scroll", onScroll, { passive: true });
  const resize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => { if (views.length) gridStyle(); measure(); });
  resize?.observe(strip);

  rebuild();
  footerText();

  return {
    update(next) {
      const prior = state;
      state = { ...state, ...next };
      if (prior.symbol !== state.symbol || prior.rows !== state.rows || prior.columns !== state.columns || prior.error !== state.error) rebuild();
      else for (const view of views) paintTile(view);
      footerText();
    },
    dispose() {
      endDrag();
      observer?.disconnect();
      resize?.disconnect();
      strip.removeEventListener("wheel", onWheel);
      strip.removeEventListener("scroll", onScroll);
      for (const view of views) view.chart?.dispose();
      container.remove();
    },
  };
}
