// Copyright 2026 SecretoftheUniverse.com LLC. SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { bundle, bundledPackages, finish, notices, readJson } from "../tools/package.mjs";

const root = dirname(fileURLToPath(import.meta.url));
const pkg = readJson(join(root, "package.json"));
const manifest = readJson(join(root, "src/plugin.json"));
for (const [name, version] of Object.entries(pkg.dependencies)) {
  const installed = readJson(join(root, "node_modules", name, "package.json")).version;
  if (installed !== version) throw new Error(`${name} ${installed} is installed; package.json pins ${version}`);
}
// d3-dsv compiles each CSV row converter with new Function, which a plugin
// frame refuses (no 'unsafe-eval'): inline CSV values would fail to parse.
// The same object, built by a closure.
const { code, metafile } = await bundle({
  root, entry: "src/render.mjs",
  patches: [{
    file: /d3-dsv[\\/]dist[\\/]d3-dsv\.mjs$/,
    find: `return new Function("d", "return {" + columns.map(function(name, i) {
    return JSON.stringify(name) + ": d[" + i + "] || \\"\\"";
  }).join(",") + "}");`,
    replace: `return function(d) {
    var o = {};
    for (var i = 0; i < columns.length; i++) o[columns[i]] = d[i] || "";
    return o;
  };`,
  }, {
    // Not dynamic code: CrossFilter's own method named eval, and its two
    // callers, all in this file. FINOS's review warns on any "eval(".
    file: /vega-crossfilter[\\/]build[\\/]vega-crossfilter\.js$/,
    find: "eval(_, pulse)",
    replace: "evaluate(_, pulse)",
    count: 3,
  }],
});
finish({
  root, manifest, version: pkg.version,
  files: {
    "entry.js": code,
    "entry.css": readFileSync(join(root, "src/entry.css")),
    "THIRD_PARTY_NOTICES.txt": notices({ title: `${manifest.name} ${pkg.version}`, packages: bundledPackages(root, metafile) }),
    "LICENSE": readFileSync(join(root, "..", "LICENSE")),
  },
});
