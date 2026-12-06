// Copyright 2026 SecretoftheUniverse.com LLC. SPDX-License-Identifier: AGPL-3.0-only
// The built package folder (run `node build.mjs` first): dist/<id>/<version>/.
// Vitest runs from the package root; jsdom's import.meta.url is not a file URL.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
const version = JSON.parse(readFileSync(resolve("package.json"), "utf8")).version;
export const DIST = resolve("dist/bdobb-maps", version);
