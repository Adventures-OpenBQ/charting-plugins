// Copyright 2026 SecretoftheUniverse.com LLC. SPDX-License-Identifier: AGPL-3.0-only
/**
 * What every plugin build here shares:
 *  - bundle(): esbuild, one ES module, every import inlined (a plugin frame
 *    loads one module and has no network);
 *  - notices(): the licence and notice files of every package that reached the
 *    bundle, found from esbuild's metafile, in one THIRD_PARTY_NOTICES.txt.
 *    A bundled package without a licence file fails the build;
 *  - finish(): the FINOS layout dist/<id>/<version>/ and its plugin.json with
 *    `version` and `checksum` (upstream manifest.py / plotly-charts build.mjs:
 *    sha256-<base64url> over the sorted `path\0sha256hex\n` of every file but
 *    plugin.json). bdobb's installer checks the same checksum.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { build } from "esbuild";

export const FINOS_MAX_FILES = 200;
export const FINOS_MAX_BYTES = 64 * 1024 * 1024;

/**
 * `patches`: exact source replacements in bundled files ({ file: RegExp, find,
 * replace, count = 1 }); `find` must occur exactly `count` times, as upstream's
 * plotly-charts build checks for plotly.js. Used only to take dynamic code, or
 * what FINOS review reads as dynamic code, out of a bundle.
 */
export async function bundle({ root, entry, define, external = [], target = "es2022", patches = [], plugins = [] }) {
  const applied = new Map(patches.map((p) => [p, 0]));
  const patching = patches.length ? [{ name: "patches", setup(b) {
    b.onLoad({ filter: new RegExp(patches.map((p) => p.file.source).join("|")) }, (args) => {
      let source = readFileSync(args.path, "utf8");
      for (const p of patches) {
        if (!p.file.test(args.path)) continue;
        const found = source.split(p.find).length - 1;
        if (found !== (p.count ?? 1)) throw new Error(`patch for ${args.path}: found ${found} times, expected ${p.count ?? 1}`);
        source = source.split(p.find).join(p.replace);
        applied.set(p, applied.get(p) + 1);
      }
      return { contents: source, loader: "js" };
    });
  } }] : [];
  const result = await build({
    entryPoints: [join(root, entry)], bundle: true, format: "esm", platform: "browser", target,
    minify: true, legalComments: "eof", metafile: true, write: false, define, external,
    logLevel: "warning", plugins: [...patching, ...plugins],
  });
  for (const [p, n] of applied) if (n !== 1) throw new Error(`patch for ${p.file} applied ${n} times`);
  const code = result.outputFiles[0].contents;
  // Upstream's own pattern (discovery.py _DYNAMIC_CODE): what it flags, the
  // reviewing admin sees as a warning, so the build refuses it too.
  const dynamic = new TextDecoder().decode(code).match(/\beval\s*\(|\bnew\s+Function\s*\(/);
  if (dynamic) throw new Error(`the bundle has what FINOS review reads as dynamic code (${dynamic[0]})`);
  return { code, metafile: result.metafile };
}

/** node_modules package directories whose files reached the bundle. */
export function bundledPackages(root, metafile) {
  const dirs = new Set();
  for (const input of Object.keys(metafile.inputs)) {
    const parts = input.split(/[\\/]/);
    const at = parts.lastIndexOf("node_modules");
    if (at < 0) continue;
    const name = parts[at + 1].startsWith("@") ? `${parts[at + 1]}/${parts[at + 2]}` : parts[at + 1];
    dirs.add(join(root, ...parts.slice(0, at + 1), ...name.split("/")));
  }
  return [...dirs].sort();
}

const LICENCE = /^(licen[cs]e|copying|notice)(\.|-|$)/i;

export function notices({ title, packages, extra = [] }) {
  const sections = [];
  const seen = new Set();
  for (const dir of packages) {
    const meta = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
    const key = `${meta.name}@${meta.version}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const files = readdirSync(dir).filter((f) => LICENCE.test(f) && statSync(join(dir, f)).isFile()).sort();
    if (!files.length) throw new Error(`${key} reached the bundle without a licence file`);
    const body = files.map((f) => `--- ${f} ---\n${readFileSync(join(dir, f), "utf8").trim()}`).join("\n\n");
    sections.push(`${key} (${typeof meta.license === "string" ? meta.license : "see licence"})\n\n${body}\n`);
  }
  for (const { name, text } of extra) sections.push(`${name}\n\n${text.trim()}\n`);
  return `${title}\n\nThis package bundles the software below, under its own licence.\n\n${"=".repeat(78)}\n\n${sections.join(`\n${"=".repeat(78)}\n\n`)}`;
}

function filesOf(dir) {
  return readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? filesOf(join(dir, n)) : [join(dir, n)]));
}

export function finosChecksum(out) {
  const lines = filesOf(out)
    .map((f) => relative(out, f).split(sep).join("/"))
    .filter((p) => p !== "plugin.json")
    .sort()
    .map((p) => `${p}\0${createHash("sha256").update(readFileSync(join(out, p))).digest("hex")}\n`)
    .join("");
  return `sha256-${createHash("sha256").update(lines).digest("base64url")}`;
}

/**
 * Writes `files` ({ path: string | Uint8Array }) to dist/<id>/<version>/ and
 * the manifest last, with version and checksum. Returns the folder.
 */
export function finish({ root, manifest, version, files }) {
  const out = join(root, "dist", manifest.id, version);
  rmSync(join(root, "dist"), { recursive: true, force: true });
  for (const [path, contents] of Object.entries(files)) {
    if (path === "plugin.json") throw new Error("plugin.json is written by finish()");
    mkdirSync(dirname(join(out, path)), { recursive: true });
    writeFileSync(join(out, path), contents);
  }
  const all = filesOf(out);
  if (all.length + 1 > FINOS_MAX_FILES) throw new Error(`${all.length + 1} files: over FINOS's ${FINOS_MAX_FILES}`);
  const bytes = all.reduce((n, f) => n + statSync(f).size, 0);
  if (bytes > FINOS_MAX_BYTES) throw new Error(`${bytes} bytes: over FINOS's ${FINOS_MAX_BYTES}`);
  const checksum = finosChecksum(out);
  writeFileSync(join(out, "plugin.json"), `${JSON.stringify({ ...manifest, version, checksum }, null, 2)}\n`);
  console.log(`built ${relative(root, out)} (${all.length + 1} files, ${bytes} bytes)\nchecksum ${checksum}`);
  return out;
}

export function readJson(path) {
  if (!existsSync(path)) throw new Error(`${path} is missing`);
  return JSON.parse(readFileSync(path, "utf8"));
}
