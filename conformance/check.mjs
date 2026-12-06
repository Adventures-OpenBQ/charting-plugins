// Copyright 2026 SecretoftheUniverse.com LLC. SPDX-License-Identifier: AGPL-3.0-only
// FINOS Workspace conformance for one built plugin:
//   node check.mjs <plugin dir>     e.g. node check.mjs ../vega
// 1. upstream's validator (scripts.plugin_check) on dist/<id>/<version>;
// 2. upstream's frame and shell in Chromium, driven by host/finos-host.ts,
//    through the cases in <plugin dir>/conformance.mjs.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const here = dirname(fileURLToPath(import.meta.url));
const pluginDir = resolve(process.argv[2] ?? ".");
const { cases, widgets: widgetIds } = await import(pathToFileURL(join(pluginDir, "conformance.mjs")).href);
const dists = readdirSync(join(pluginDir, "dist"));
if (dists.length !== 1) throw new Error(`expected one plugin id under ${pluginDir}/dist`);
const versions = readdirSync(join(pluginDir, "dist", dists[0]));
if (versions.length !== 1) throw new Error("expected one built version");
const out = join(pluginDir, "dist", dists[0], versions[0]);
const manifest = JSON.parse(readFileSync(join(out, "plugin.json"), "utf8"));
const results = { plugin: `${manifest.id}@${manifest.version}`, validator: "", cases: [] };
let failed = false;

// 1. Upstream's validator, unchanged.
const upstreamBackend = join(here, ".upstream", "backend-api", "backend");
try {
  results.validator = execFileSync(join(here, ".venv-finos", "bin", "python"), ["-m", "scripts.plugin_check", out], { cwd: upstreamBackend, encoding: "utf8" });
} catch (error) {
  results.validator = `${error.stdout ?? ""}${error.stderr ?? ""}`;
  failed = true;
}
console.log(results.validator.trim());

// 2. Upstream's frame and shell.
const host = await build({
  entryPoints: [join(here, "host", "finos-host.ts")], bundle: true, format: "esm", write: false, target: "es2022",
  globalName: "harness",
  plugins: [{ name: "raw", setup(b) {
    b.onResolve({ filter: /\?raw$/ }, (a) => ({ path: resolve(a.resolveDir, a.path.slice(0, -4)), namespace: "raw" }));
    b.onLoad({ filter: /.*/, namespace: "raw" }, (a) => ({ contents: readFileSync(a.path, "utf8"), loader: "text" }));
  } }],
  nodePaths: [join(here, "node_modules")],
});
const hostJs = host.outputFiles[0].text;
const page = `<!doctype html><html><body style="margin:0;background:#888"><div id="card" style="width:800px;height:450px"></div>
<script type="module">import * as h from "/host.js"; window.harness = h; window.ready = true;</script></body></html>`;
const server = createServer((req, res) => {
  if (req.url === "/") { res.writeHead(200, { "content-type": "text/html" }); res.end(page); return; }
  if (req.url === "/host.js") { res.writeHead(200, { "content-type": "text/javascript" }); res.end(hostJs); return; }
  res.writeHead(404); res.end();
});
await new Promise((r) => server.listen(0, r));
const { chromium } = createRequire(import.meta.url)("playwright");
const browser = await chromium.launch();
const shots = join(here, "out", manifest.id);
mkdirSync(shots, { recursive: true });

const files = (dir) => readdirSync(dir).flatMap((n) => statSync(join(dir, n)).isDirectory() ? files(join(dir, n)) : [join(dir, n)]);
const assets = files(out).map((f) => relative(out, f).split("\\").join("/")).filter((p) => p.startsWith("assets/"));
const b64 = (path) => readFileSync(join(out, path)).toString("base64");

for (const c of cases) {
  const widget = manifest.contributes.widgets.find((w) => w.id === (c.widget ?? widgetIds?.[0] ?? manifest.contributes.widgets[0].id));
  const tab = await browser.newPage({ viewport: { width: 800, height: 450 } });
  const console_ = [];
  tab.on("console", (m) => m.type() === "error" && console_.push(m.text()));
  tab.on("pageerror", (e) => console_.push(String(e)));
  await tab.exposeFunction("conformanceRoute", async (route, args) => c.routes?.[route]?.(args));
  await tab.goto(`http://localhost:${server.address().port}/`);
  await tab.waitForFunction(() => window.ready);
  const result = { name: c.name, ok: true, notes: [] };
  try {
    await tab.evaluate(async ({ entry, styles, widget, csp, hostState, assets, routes, scheme }) => {
      const bytes = (s) => Uint8Array.from(atob(s), (ch) => ch.charCodeAt(0)).buffer;
      const routeFns = Object.fromEntries(routes.map((r) => [r, (args) => window.conformanceRoute(r, args)]));
      await window.harness.mount({ entry: bytes(entry), styles, widget, csp, host: hostState,
        assets: Object.fromEntries(Object.entries(assets).map(([k, v]) => [k, bytes(v)])), routes: routeFns, scheme }, document.getElementById("card"));
    }, {
      entry: b64(manifest.entry.module), styles: (manifest.entry.styles ?? []).map((s) => readFileSync(join(out, s), "utf8")),
      widget, csp: manifest.csp ?? {}, hostState: c.host, assets: Object.fromEntries(assets.map((a) => [a, b64(a)])),
      routes: Object.keys(c.routes ?? {}), scheme: c.host?.theme?.mode ?? "dark",
    });
    const frame = () => tab.frames().find((f) => f !== tab.mainFrame());
    const h = {
      tab, frame, shot: (name) => tab.screenshot({ path: join(shots, `${c.name}${name ? "-" + name : ""}.png`) }),
      push: (changes) => tab.evaluate((x) => window.harness.push(x), changes),
      event: (content) => tab.evaluate((x) => window.harness.event(x), content),
      scheme: (mode) => tab.evaluate((x) => window.harness.scheme(x), mode),
      report: () => tab.evaluate(() => window.harness.report),
      wait: (ms) => tab.waitForTimeout(ms),
      expect(cond, what) { if (!cond) { result.ok = false; result.notes.push(`expected ${what}`); } },
    };
    await h.wait(400);
    await c.steps?.(h);
    const rep = await h.report();
    result.report = rep;
    if (!rep.loaded) { result.ok = false; result.notes.push("module never reported loaded"); }
    if (rep.errors.length) { result.ok = false; result.notes.push(...rep.errors); }
    if (rep.csp.length && !c.allowCsp) { result.ok = false; result.notes.push(...rep.csp.map((x) => `policy blocked ${x}`)); }
  } catch (error) {
    result.ok = false;
    result.notes.push(String(error));
    try { result.report = await tab.evaluate(() => window.harness.report); } catch {}
  }
  // The shell's canary probes are refused on purpose (frame.ts canaryProbes).
  const CANARY = [/ws-canary\.invalid/, /Executing inline script violates/, /Evaluating a string as JavaScript violates/];
  const unexpected = console_.filter((t) => ![...CANARY, ...(c.allowConsole ?? [])].some((re) => re.test(t)));
  if (unexpected.length) { result.ok = false; result.notes.push(...unexpected.map((t) => `console: ${t}`)); }
  await tab.screenshot({ path: join(shots, `${c.name}.png`) });
  await tab.close();
  results.cases.push(result);
  console.log(`${result.ok ? "ok  " : "FAIL"} ${c.name}${result.notes.length ? "\n     " + result.notes.join("\n     ") : ""}`);
  if (!result.ok) failed = true;
}
await browser.close();
server.close();
writeFileSync(join(shots, "report.json"), JSON.stringify(results, null, 2));
console.log(failed ? "conformance: FAILED" : "conformance: passed");
process.exit(failed ? 1 : 0);
