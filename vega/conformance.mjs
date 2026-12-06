// Copyright 2026 SecretoftheUniverse.com LLC. SPDX-License-Identifier: AGPL-3.0-only
// FINOS Workspace conformance cases (../conformance/check.mjs).
const theme = (mode) => ({ mode, tokens: { background: mode === "dark" ? "#151518" : "#ffffff" }, locale: "en-US", decimals: 2 });
const bars = {
  $schema: "https://vega.github.io/schema/vega-lite/v6.json",
  width: "container", height: 300,
  data: { values: [{ a: "A", b: 28 }, { a: "B", b: 55 }, { a: "C", b: 43 }] },
  mark: "bar", encoding: { x: { field: "a", type: "nominal" }, y: { field: "b", type: "quantitative" } },
};
const marks = async (h) => h.frame().locator("svg .mark-rect path, svg .mark-rect rect").count();

export const cases = [
  {
    name: "vega-lite-dark",
    host: { theme: theme("dark"), data: bars },
    async steps(h) {
      await h.wait(500);
      h.expect((await marks(h)) >= 3, "three bars");
      const fills = await h.frame().evaluate(() => ({
        bg: document.querySelector("svg")?.style.backgroundColor,
        label: document.querySelector("svg .role-axis-label text")?.getAttribute("fill"),
      }));
      h.expect(fills.bg === "rgb(30, 36, 46)", `the dark card behind the chart (got ${fills.bg})`);
      h.expect(fills.label === "#dfe4ec", `light axis labels on dark (got ${fills.label})`);
    },
  },
  {
    name: "spec-config-wins",
    host: { theme: { mode: "dark", tokens: { card: "#101820", "card-foreground": "#eeeeee", border: "#334455" }, locale: "en-US", decimals: 2 },
            data: { ...bars, config: { axis: { labelColor: "#ff0000" } } } },
    async steps(h) {
      await h.wait(500);
      const label = await h.frame().evaluate(() => document.querySelector("svg .role-axis-label text")?.getAttribute("fill"));
      h.expect(label === "#ff0000", `the specification's own axis colour to win (got ${label})`);
      const bg = await h.frame().evaluate(() => document.querySelector("svg")?.style.backgroundColor);
      h.expect(bg === "rgb(16, 24, 32)", `the host's card token as background (got ${bg})`);
    },
  },
  {
    name: "theme-switch",
    host: { theme: theme("dark"), data: bars },
    async steps(h) {
      await h.push({ theme: theme("light") });
      await h.scheme("light");
      await h.wait(500);
      const bg = await h.frame().evaluate(() => getComputedStyle(document.querySelector("#root > div")).backgroundColor);
      h.expect(bg === "rgb(255, 255, 255)", `a light background after the switch (got ${bg})`);
      h.expect((await marks(h)) >= 3, "the bars redrawn");
    },
  },
  {
    name: "data-update",
    host: { theme: theme("light"), data: bars },
    async steps(h) {
      await h.push({ data: { ...bars, data: { values: [...bars.data.values, { a: "D", b: 91 }] } } });
      await h.wait(500);
      h.expect((await marks(h)) >= 4, "four bars after new data");
    },
  },
  {
    name: "inline-csv",
    host: { theme: theme("light"), data: { ...bars, data: { values: "a,b\nA,28\nB,55\nC,43", format: { type: "csv" } } } },
    async steps(h) {
      await h.wait(500);
      const text = await h.frame().locator("#root").innerText();
      h.expect(!/Error|EvalError|unsafe-eval/i.test(text), `no error drawing inline CSV (got "${text.slice(0, 120)}")`);
      h.expect((await marks(h)) >= 3, "three bars from CSV");
    },
  },
  {
    name: "url-refused",
    host: { theme: theme("light"), data: { ...bars, data: { url: "https://example.org/data.json" } } },
    async steps(h) {
      await h.wait(800);
      const text = await h.frame().locator("#root").innerText();
      h.expect(/inline resources/.test(text), `the card to say Vega requires inline resources (got "${text.slice(0, 120)}")`);
    },
  },
  {
    name: "vega-spec",
    host: { theme: theme("dark"), data: {
      $schema: "https://vega.github.io/schema/vega/v6.json", width: 300, height: 200,
      data: [{ name: "t", values: [{ x: 1, y: 2 }, { x: 2, y: 5 }, { x: 3, y: 3 }] }],
      scales: [{ name: "x", type: "linear", domain: { data: "t", field: "x" }, range: "width" },
               { name: "y", type: "linear", domain: { data: "t", field: "y" }, range: "height" }],
      marks: [{ type: "symbol", from: { data: "t" }, encode: { enter: { x: { scale: "x", field: "x" }, y: { scale: "y", field: "y" } } } }],
    } },
    async steps(h) {
      await h.wait(500);
      h.expect((await h.frame().locator("svg .mark-symbol path").count()) === 3, "three symbols from a raw Vega spec");
    },
  },
];
