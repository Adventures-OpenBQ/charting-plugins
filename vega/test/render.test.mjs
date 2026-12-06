// Copyright 2026 SecretoftheUniverse.com LLC. SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, vi } from "vitest";
import { render, themeConfig } from "../src/render.mjs";

globalThis.ResizeObserver ??= class { observe() {} disconnect() {} };

function model(traits) {
  const listeners = {};
  return {
    get: (k) => traits[k],
    on: (e, f) => ((listeners[e] ??= []).push(f)),
    off: (e, f) => { listeners[e] = (listeners[e] ?? []).filter((g) => g !== f); },
    set(k, v) { traits[k] = v; (listeners[`change:${k}`] ?? []).forEach((f) => f()); },
    listeners,
  };
}
const until = async (cond) => { for (let i = 0; i < 100 && !cond(); i++) await new Promise((r) => setTimeout(r, 10)); };
const bars = { data: { values: [{ a: "A", b: 1 }, { a: "B", b: 2 }] }, mark: "bar", encoding: { x: { field: "a", type: "nominal" }, y: { field: "b", type: "quantitative" } } };

describe("themeConfig", () => {
  it("uses the host's tokens", () => {
    const c = themeConfig({ mode: "dark", tokens: { card: "#000001", "card-foreground": "#eeeeee", border: "#222222", "font-family": "Inter" } });
    expect(c).toMatchObject({ background: "#000001", font: "Inter", axis: { labelColor: "#eeeeee", gridColor: "#222222" } });
  });
  it("falls back to bdobb's card colours, and to light for an unknown mode", () => {
    expect(themeConfig({ mode: "dark" }).background).toBe("#1e242e");
    expect(themeConfig(undefined).background).toBe("#ffffff");
    expect(themeConfig({ mode: "sepia" }).axis.labelColor).toBe("#1a1f28");
  });
});

describe("render", () => {
  it("draws a Vega-Lite spec and redraws on new data and theme", async () => {
    const el = document.createElement("div");
    const m = model({ data: bars, theme: { mode: "light" } });
    const dispose = render({ model: m, el });
    await until(() => el.querySelectorAll(".mark-rect path").length === 2);
    expect(el.querySelectorAll(".mark-rect path")).toHaveLength(2);
    m.set("data", { ...bars, data: { values: [...bars.data.values, { a: "C", b: 3 }] } });
    await until(() => el.querySelectorAll(".mark-rect path").length === 3);
    expect(el.querySelectorAll(".mark-rect path")).toHaveLength(3);
    m.set("theme", { mode: "dark" });
    expect(el.firstElementChild.style.backgroundColor).toBe("rgb(30, 36, 46)");
    dispose();
    expect(m.listeners["change:data"]).toHaveLength(0);
  });

  it("says why when a data URL is refused, instead of drawing empty axes", async () => {
    const el = document.createElement("div");
    render({ model: model({ data: { ...bars, data: { url: "https://example.org/x.json" } }, theme: { mode: "light" } }), el });
    await until(() => /Loading failed/.test(el.textContent));
    expect(el.textContent).toMatch(/Loading failed: .*inline resources/);
  });

  it("shows a specification error as text", () => {
    const el = document.createElement("div");
    render({ model: model({ data: { mark: "no-such-mark" }, theme: { mode: "light" } }), el });
    expect(el.textContent).toMatch(/Error/);
  });

  it("stops listening when the host aborts", () => {
    const controller = new AbortController();
    const m = model({ data: bars, theme: { mode: "light" } });
    render({ model: m, el: document.createElement("div"), signal: controller.signal });
    controller.abort();
    expect(m.listeners["change:theme"]).toHaveLength(0);
  });
});
