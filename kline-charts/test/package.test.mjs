// Copyright 2026 SecretoftheUniverse.com LLC. SPDX-License-Identifier: AGPL-3.0-only
// @vitest-environment node
// The built package (run `node build.mjs` first).
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { finosChecksum } from "../../tools/package.mjs";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const out = new URL(`../dist/bdobb-kline-charts/${pkg.version}/`, import.meta.url).pathname;

describe("built package", () => {
  const manifest = JSON.parse(readFileSync(join(out, "plugin.json"), "utf8"));
  it("is FINOS's layout with version and checksum", () => {
    expect(manifest).toMatchObject({ id: "bdobb-kline-charts", version: pkg.version });
    expect(manifest.checksum).toBe(finosChecksum(out));
    expect(readdirSync(out).sort()).toEqual(["LICENSE", "THIRD_PARTY_NOTICES.txt", "entry.css", "entry.js", "plugin.json"]);
  });
  it("takes live_chart and kline-live-chart, reads data and a stream, and asks for nothing else", () => {
    const [widget] = manifest.contributes.widgets;
    expect(widget.handles.map((h) => h.type)).toEqual(["live_chart", "kline-live-chart"]);
    expect(widget.permissions).toEqual(["core:data:read", "core:data:stream"]);
    expect(manifest.csp).toBeUndefined();
    expect(manifest.server).toBeUndefined();
  });
  it("carries KLineChart's licence and NOTICE, and the Lightweight Charts licence it names", () => {
    const notices = readFileSync(join(out, "THIRD_PARTY_NOTICES.txt"), "utf8");
    expect(notices).toContain(`klinecharts@${pkg.dependencies.klinecharts}`);
    expect(notices).toMatch(/--- NOTICE ---/);
    expect(notices).toMatch(/TradingView/);
  });
  it("carries no dynamic code and no remote import", () => {
    const entry = readFileSync(join(out, "entry.js"), "utf8");
    expect(entry).not.toMatch(/\beval\s*\(|\bnew\s+Function\s*\(/);
    expect(entry).not.toMatch(/import\s*\(\s*["']https?:/);
  });
});
