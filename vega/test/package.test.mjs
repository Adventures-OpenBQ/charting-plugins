// Copyright 2026 SecretoftheUniverse.com LLC. SPDX-License-Identifier: AGPL-3.0-only
// @vitest-environment node
// The built package (run `node build.mjs` first).
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { finosChecksum } from "../../tools/package.mjs";

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const out = new URL(`../dist/bdobb-vega/${pkg.version}/`, import.meta.url).pathname;

describe("built package", () => {
  const manifest = JSON.parse(readFileSync(join(out, "plugin.json"), "utf8"));
  it("is FINOS's layout with version and checksum", () => {
    expect(manifest).toMatchObject({ id: "bdobb-vega", version: pkg.version });
    expect(manifest.checksum).toBe(finosChecksum(out));
    expect(readdirSync(out).sort()).toEqual(["LICENSE", "THIRD_PARTY_NOTICES.txt", "entry.css", "entry.js", "plugin.json"]);
  });
  it("names every bundled Vega library with its licence", () => {
    const notices = readFileSync(join(out, "THIRD_PARTY_NOTICES.txt"), "utf8");
    for (const name of Object.keys(pkg.dependencies)) expect(notices).toContain(`${name}@${pkg.dependencies[name]}`);
    expect(notices).toContain("d3-dsv@");
    expect(notices).toMatch(/University of Washington Interactive Data Lab/);
  });
  it("carries no dynamic code and no remote import", () => {
    const entry = readFileSync(join(out, "entry.js"), "utf8");
    expect(entry).not.toMatch(/\beval\s*\(|\bnew\s+Function\s*\(/);
    expect(entry).not.toMatch(/import\s*\(\s*["']https?:/);
  });
});
