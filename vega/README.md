# Vega

Vega-Lite and Vega charts as a FINOS Workspace widget plugin. The same built
folder installs in FINOS Workspace and in bdobb (from v3).

- **Handles** `chart-vegalite` and `vega-lite`. The endpoint answers a Vega-Lite
  or Vega specification as JSON, with its data inline; URLs are refused, and the
  card says so.
- **Theme:** follows the host's `theme` trait (`mode` and `tokens`) for what the
  specification leaves open; the specification's own `config` wins.
- **Permissions:** `core:data:read` only. No network, no policy additions, no
  dynamic code: the build replaces d3-dsv's `new Function` CSV converter with a
  closure and fails on anything FINOS review would read as dynamic code.

## Build and check

```sh
(cd ../tools && pnpm install --frozen-lockfile)   # once: the shared build tools (esbuild)
pnpm install --frozen-lockfile
node build.mjs                          # dist/bdobb-vega/<version>/
pnpm test                               # unit and package tests
node ../conformance/check.mjs .         # FINOS validator and frame (run ../conformance/upstream.sh once)
```

## Install

- **FINOS Workspace:** copy `dist/bdobb-vega/<version>/` into the deployment's
  `WIDGET_PLUGINS_DIR` as `bdobb-vega/<version>/`, check it with
  `python -m scripts.plugin_check`, rescan, approve, enable for the
  organisation and grant the widget type to a role.
- **bdobb:** Settings → Plugins → Install, and pick the same folder.

Licence AGPL-3.0-only; bundled libraries are BSD-3-Clause and others, listed
with their licences in `THIRD_PARTY_NOTICES.txt`.
