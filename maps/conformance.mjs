// Copyright 2026 SecretoftheUniverse.com LLC. SPDX-License-Identifier: AGPL-3.0-only
// FINOS Workspace conformance cases (../conformance/check.mjs).
//
// The map-resource route is answered end to end: this file plays the API's
// part (calls.py: check the route's declared args, POST the backend's route
// with a call token) against the packaged backend, run with uvicorn from
// dist/, which reads through a stand-in for the API's plugin broker.
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const version = JSON.parse(readFileSync(join(here, "package.json"), "utf8")).version;
const pkg = join(here, "dist", "bdobb-maps", version);
const manifest = JSON.parse(readFileSync(join(pkg, "plugin.json"), "utf8"));
const ORIGIN = "http://localhost:3000", TOKEN = "ws1.conformance";
const DISTRICTS = {
  type: "FeatureCollection",
  features: [{ type: "Feature", properties: { name: "North", quota_musd: 40 },
    geometry: { type: "Polygon", coordinates: [[[-100, 40], [-95, 40], [-95, 43], [-100, 43], [-100, 40]]] } }],
};

// The stand-in broker: it checks what the real one checks first, then serves one file.
export const brokerCalls = [];
const broker = createServer((req, res) => {
  let body = "";
  req.on("data", (c) => { body += c; });
  req.on("end", () => {
    const answer = (status, value) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(value)); };
    if (req.method !== "POST" || req.url !== "/internal/plugin-broker/data/map-backend") return answer(404, { detail: "not found" });
    if (req.headers["x-workspace-call"] !== TOKEN || req.headers.origin !== ORIGIN) return answer(403, { detail: { code: "forbidden", message: "bad token or origin" } });
    const request = JSON.parse(body);
    brokerCalls.push(request);
    if (request.path === "/maps/sources/districts.geojson") return answer(200, { status: 200, content_type: "application/geo+json", body: JSON.stringify(DISTRICTS) });
    return answer(200, { status: 404, content_type: "text/plain", body: "missing" });
  });
});
await new Promise((resolve) => broker.listen(0, "127.0.0.1", resolve));
broker.unref();

const port = 20000 + Math.floor(Math.random() * 20000);
const python = join(here, ".venv-backend", "bin", "python");
const backend = spawn(python, ["-m", "uvicorn", "server:main", "--factory", "--host", "127.0.0.1", "--port", String(port), "--log-level", "warning"], {
  cwd: join(pkg, "backend"),
  env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1", MAPS_PACKAGE: pkg, WORKSPACE_API_URL: `http://127.0.0.1:${broker.address().port}`, WORKSPACE_ORIGIN: ORIGIN },
  stdio: ["ignore", "inherit", "inherit"],
});
process.on("exit", () => backend.kill());
const base = `http://127.0.0.1:${port}`;
let about;
for (let i = 0; i < 100 && !about; i++) {
  try { about = await (await fetch(`${base}/.workspace/identity`)).json(); } catch { await new Promise((r) => setTimeout(r, 100)); }
}
if (about?.plugin !== manifest.id || about.version !== manifest.version || about.protocol !== 1) throw Error(`backend identity: ${JSON.stringify(about)}`);
export const identity = about;

// proxy.py check_args, against the manifest's declared route.
function checkArgs(specs, args) {
  const unknown = Object.keys(args).filter((k) => !(k in specs));
  if (unknown.length) throw Error(`invalid_args: unknown arguments: ${unknown.join(", ")}`);
  const checked = {};
  for (const [name, spec] of Object.entries(specs)) {
    const value = args[name];
    if (value === undefined || value === null) { if (spec.required) throw Error(`invalid_args: ${name} is required`); continue; }
    if (spec.type === "string" && (typeof value !== "string" || value.length > (spec.maxLength ?? 256))) throw Error(`invalid_args: ${name}`);
    if (spec.type === "number" && (typeof value !== "number" || (spec.minimum ?? -Infinity) > value || value > (spec.maximum ?? Infinity))) throw Error(`invalid_args: ${name}`);
    if (spec.type === "enum" && !spec.values.includes(value)) throw Error(`invalid_args: ${name}`);
    checked[name] = value;
  }
  return checked;
}
const route = manifest.server.backend.routes.find((r) => r.id === "map-resource");
export const routeCalls = [];
async function mapResource(args) {
  const checked = checkArgs(route.args, args ?? {});
  routeCalls.push(checked);
  const response = await fetch(`${base}/.workspace/routes/map-resource`, {
    method: "POST",
    headers: { "content-type": "application/json", "X-Workspace-Call": TOKEN },
    body: JSON.stringify({ args: checked, widget: { id: "map", instanceId: "conformance-1" }, caller: {} }),
  });
  if (response.status !== 200 || response.headers.get("content-type") !== "application/json") throw Error(`backend answered ${response.status}`);
  return response.json();
}

const theme = (mode) => ({ mode, tokens: { background: mode === "dark" ? "#151518" : "#ffffff" }, locale: "en-US", decimals: 2 });
const rows = [
  { city: "Denver", lat: 39.74, lon: -104.99, revenue: 12 },
  { city: "Chicago", lat: 41.88, lon: -87.63, revenue: 30 },
  { city: "Dallas", lat: 32.78, lon: -96.8, revenue: 21 },
];
const points = { lat: "lat", lon: "lon", label: "city", value: "revenue", valueLabel: "Revenue" };
const districts = { id: "districts", name: "Districts", kind: "geojson", endpoint: "maps/sources/districts.geojson", attribution: "Synthetic districts" };
const radar = { id: "radar", name: "Radar", kind: "raster-tiles", endpoint: "maps/tiles/radar/{z}/{x}/{y}.png", minzoom: 0, maxzoom: 6 };
const status = (h) => h.frame().evaluate(() => document.querySelector("[role=status], .bdobb-maps-status")?.textContent ?? "");
const toggle = (h, id) => h.frame().locator(`input[data-resource-id="${id}"]`).click();
const ready = async (h) => {
  for (let i = 0; i < 40; i++) {
    if (await h.frame().evaluate(() => document.querySelector("[aria-busy]")?.getAttribute("aria-busy") === "false")) return true;
    await h.wait(250);
  }
  return false;
};

export const cases = [
  {
    name: "points-dark",
    host: { theme: theme("dark"), data: rows, definition: points, params: {} },
    routes: { "map-resource": mapResource },
    async steps(h) {
      h.expect(await ready(h), "the map to finish loading");
      const info = await h.frame().evaluate(() => ({ canvas: !!document.querySelector("canvas.maplibregl-canvas"), layers: document.querySelector(".bdobb-maps-layers")?.textContent }));
      h.expect(info.canvas, "a MapLibre canvas");
      h.expect(/Revenue/.test(info.layers ?? ""), `the points layer in the layer list (got ${info.layers})`);
      h.expect(!/error|could not|invalid/i.test(await status(h)), `no error in the card (got ${await status(h)})`);
    },
  },
  {
    name: "geojson-source-through-backend",
    host: { theme: theme("dark"), data: rows, definition: { ...points, sources: [districts] }, params: {} },
    routes: { "map-resource": mapResource },
    async steps(h) {
      h.expect(await ready(h), "the map to finish loading");
      const before = brokerCalls.length;
      await toggle(h, "districts");
      await h.wait(1500);
      const read = brokerCalls.slice(before);
      h.expect(read.length === 1 && read[0].path === "/maps/sources/districts.geojson" && read[0].method === "GET", `one broker read of the declared file (got ${JSON.stringify(read)})`);
      h.expect(routeCalls.at(-1)?.id === "districts" && routeCalls.at(-1)?.kind === "geojson", "the route called with the source's id and kind");
      const rep = await h.report();
      h.expect(rep.invokes.includes("core:backend:call"), "core:backend:call invoked");
      h.expect(rep.writes.some((w) => JSON.stringify(w).includes("source:districts")), `the layer choice saved to state (got ${JSON.stringify(rep.writes)})`);
      const drawn = await h.frame().evaluate(() => document.querySelector(".maplibregl-ctrl-attrib")?.textContent ?? "");
      h.expect(/Synthetic districts/.test(drawn), `the source's attribution shown (got ${drawn})`);
      h.expect(!/error|could not|invalid/i.test(await status(h)), `no error in the card (got ${await status(h)})`);
    },
  },
  {
    name: "raster-source-refused-with-message",
    host: { theme: theme("dark"), data: rows, definition: { ...points, sources: [radar] }, params: {} },
    routes: { "map-resource": mapResource },
    allowConsole: [/binary/i, /Failed to load resource/i],
    async steps(h) {
      h.expect(await ready(h), "the map to finish loading");
      const before = brokerCalls.length;
      await toggle(h, "radar");
      await h.wait(1500);
      h.expect(brokerCalls.length === before, "no broker read for a binary source");
      const text = await status(h);
      h.expect(/^Radar: /.test(text) && /binary/i.test(text) && /bdobb/.test(text), `the source named with the backend's message (got ${text})`);
      // Up to four reads are in flight before the first refusal returns; none after it.
      const calls = routeCalls.filter((c) => c.id === "radar").length;
      h.expect(calls >= 1 && calls <= 4, `at most the four concurrent reads for the refused source, not one per tile (got ${calls})`);
    },
  },
  {
    name: "finos-reach-narrowed",
    host: { theme: theme("dark"), data: rows, definition: { ...points, sources: [{ ...districts, id: "positions", name: "Positions", endpoint: "api/positions.json" }] }, params: {} },
    routes: { "map-resource": mapResource },
    allowConsole: [/Failed to load resource/i],
    async steps(h) {
      h.expect(await ready(h), "the map to finish loading");
      const before = brokerCalls.length;
      await toggle(h, "positions");
      await h.wait(1500);
      h.expect(brokerCalls.length === before, "no broker read for a path outside the source prefix");
      const text = await status(h);
      h.expect(/^Positions: /.test(text) && /under \/maps\//.test(text), `the source named with the narrowing (got ${text})`);
    },
  },
  {
    name: "theme-switch",
    host: { theme: theme("dark"), data: rows, definition: points, params: {} },
    routes: { "map-resource": mapResource },
    async steps(h) {
      h.expect(await ready(h), "the map to finish loading");
      const dark = await h.frame().evaluate(() => getComputedStyle(document.querySelector(".bdobb-maps")).backgroundColor);
      await h.push({ theme: theme("light") });
      await h.scheme("light");
      h.expect(await ready(h), "the map to reload");
      const light = await h.frame().evaluate(() => getComputedStyle(document.querySelector(".bdobb-maps")).backgroundColor);
      h.expect(dark !== light, `the card colour to follow the theme (dark ${dark}, light ${light})`);
    },
  },
  {
    name: "inline-geojson-file",
    host: { theme: theme("light"), data: DISTRICTS, definition: {}, params: {} },
    async steps(h) {
      h.expect(await ready(h), "the map to finish loading");
      h.expect(!/error|could not|invalid/i.test(await status(h)), `no error in the card (got ${await status(h)})`);
      h.expect((await h.report()).invokes.every((n) => n === "core:asset:read"), "nothing but package files read");
    },
  },
];
