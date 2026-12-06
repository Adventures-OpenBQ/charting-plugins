// Copyright 2026 SecretoftheUniverse.com LLC. SPDX-License-Identifier: AGPL-3.0-only
// Builds dist/bdobb-kline-charts/<version>/, which FINOS Workspace and bdobb both install.
import { readFileSync, readdirSync } from "node:fs";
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
// Safari 16.4 is the oldest WebKit bdobb's macOS app runs on.
const { code, metafile } = await bundle({ root, entry: "src/render.ts", target: "safari16.4" });
// KLineChart's LICENSE and NOTICE come with its package entry; Apache-2.0 §4(d)
// has the NOTICE travel. It also carries the licence of the Lightweight Charts
// code it contains (its NOTICE names TradingView for that reason).
const lib = join(root, "node_modules", "klinecharts");
const extra = readdirSync(join(lib, "licenses")).sort()
  .map((name) => ({ name: `klinecharts licenses/${name}`, text: readFileSync(join(lib, "licenses", name), "utf8") }));
finish({
  root, manifest, version: pkg.version,
  files: {
    "entry.js": code,
    // One stylesheet for both widgets: the Live Chart's, then the Day Chart strip's.
    "entry.css": Buffer.concat([readFileSync(join(root, "src/style.css")), readFileSync(join(root, "src/day/style.css"))]),
    "THIRD_PARTY_NOTICES.txt": notices({ title: `${manifest.name} ${pkg.version}`, packages: bundledPackages(root, metafile), extra }),
    "LICENSE": readFileSync(join(root, "..", "LICENSE")),
  },
});
