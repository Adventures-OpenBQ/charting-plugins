// Copyright 2026 SecretoftheUniverse.com LLC. SPDX-License-Identifier: AGPL-3.0-only
/* global document, ResizeObserver */
import {parse, View} from "vega";
import {compile} from "vega-lite";
import {expressionInterpreter} from "vega-interpreter";

// The card supplies inline data. Neither spec URLs nor navigation targets have host permissions.
const rejectUrl = async () => { throw new Error("Vega requires inline resources."); };
const loader = {load: rejectUrl, sanitize: rejectUrl};

// bdobb's card colours, used where the host's theme names no token.
const CARD = {dark: {card: "#1e242e", text: "#dfe4ec", grid: "#2b323d"}, light: {card: "#ffffff", text: "#1a1f28", grid: "#d7dce3"}};

/** A Vega config from the FINOS theme trait ({mode, tokens}). */
export function themeConfig(theme) {
  const mode = theme?.mode === "dark" ? "dark" : "light";
  const tokens = theme?.tokens ?? {};
  const background = tokens.card ?? CARD[mode].card;
  const text = tokens["card-foreground"] ?? tokens.foreground ?? CARD[mode].text;
  const grid = tokens.border ?? CARD[mode].grid;
  const font = tokens["font-family"];
  return {
    background,
    ...(font ? {font} : {}),
    title: {color: text, subtitleColor: text},
    axis: {domainColor: grid, gridColor: grid, tickColor: grid, labelColor: text, titleColor: text},
    legend: {labelColor: text, titleColor: text},
    header: {labelColor: text, titleColor: text},
    view: {stroke: grid},
    style: {"guide-label": {fill: text}, "guide-title": {fill: text}, "group-title": {fill: text}},
  };
}

function cardLogger(onError) {
  let level = 0;
  const quiet = function () { return this; };
  return {
    level(next) { if (arguments.length) { level = next; return this; } return level; },
    error(...args) { onError(args.find(a => a instanceof Error) ?? args.join(" ")); return this; },
    // A failed load is only a warning to Vega (vega-dataflow load()).
    warn(...args) { if (args[0] === "Loading failed") onError(`Loading failed: ${args.slice(1).map(a => a?.message ?? a).join(": ")}`); return this; },
    info: quiet, debug: quiet,
  };
}

export function render({model, el, signal}) {
  const chart = document.createElement("div");
  chart.style.cssText = "width:100%;height:100%;overflow:auto";
  el.replaceChildren(chart);
  let view;
  function update() {
    view?.finalize();
    view = undefined;
    chart.replaceChildren();
    const config = themeConfig(model.get("theme"));
    chart.style.backgroundColor = config.background;
    try {
      const input = model.get("data");
      // The theme fills only what the specification leaves open: its own config wins.
      const spec = Array.isArray(input?.marks) ? input : compile(input, {config}).spec;
      const runtime = parse(spec, Array.isArray(input?.marks) ? config : null, {ast:true});
      let current;
      const fail = error => { if (current === view) chart.textContent = String(error); };
      // Vega logs a failed data load instead of throwing it (a URL refused by
      // the loader, say), and would draw empty axes: the card says why.
      view = new View(runtime, {renderer:"svg", expr:expressionInterpreter, loader, logger:cardLogger(fail)}).initialize(chart);
      current = view;
      current.runAsync().catch(fail);
    } catch (error) {
      chart.textContent = String(error);
    }
  }
  const observer = new ResizeObserver(() => { view?.resize().runAsync().catch(() => {}); });
  observer.observe(el);
  model.on("change:data", update);
  model.on("change:theme", update);
  update();
  function dispose() {
    observer.disconnect();
    model.off("change:data", update);
    model.off("change:theme", update);
    view?.finalize();
    view = undefined;
    signal?.removeEventListener("abort", dispose);
  }
  signal?.addEventListener("abort", dispose, {once:true});
  return dispose;
}

export default {render};
