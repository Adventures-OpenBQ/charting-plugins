# charting-plugins — design

Date: 2026-12-06. Status: draft for the owner's review. Nothing is built,
pushed or created on GitHub. The repository is local at
`/home/user/charting-plugins` until the owner authorises remote delivery
(bdobb `CLAUDE.md`).

## Rulings (owner, 2026-12-06)

- One repository, `Adventures-OpenBQ/charting-plugins` when it goes remote,
  with one sub-directory per plugin: `kline-charts`, `maps` (MapLibre), `vega`.
- Every plugin installs and draws in **both** an unmodified FINOS Workspace and
  bdobb. bdobb-only extras may exist but must be optional.
- Install lines in bdobb: `maps` and `vega` from **v3**; `kline-charts` from
  **v10**.
- Vega becomes an installed plugin like Maps. The app stops bundling it; a
  Vega-Lite card in the native app shows an install message until the plugin is
  installed. The web edition keeps its Plotly conversion.
- KLineChart replaces Lightweight Charts for the native Live Chart. The engine
  setting and the bundled Live Charts package go. The web edition keeps
  Lightweight Charts.
- bdobb keeps no copies: `plugins/maps` and `plugins/vega` leave v3 (carried to
  v4–v10), `plugins/kline-charts` and `plugins/live-charts` leave v10.
- The Day Chart moves onto KLineChart afterwards, as a second widget of
  `kline-charts`.
- **D1** Licence AGPL-3.0-only. **D2** Ids stay `bdobb-maps`, `bdobb-vega`,
  `bdobb-kline-charts`. **D3** Maps reads backend map sources in FINOS through a
  plugin backend route. **D4** kline claims `live_chart` as well as
  `kline-live-chart`.

## What FINOS Workspace requires (upstream `finos-labs/finos-workspace` 688a52d)

Read from the source, not the docs alone:

- **Package:** `<id>/<version>/` with `plugin.json`, one ES module `entry.js`,
  optional `entry.styles`, `assets/`, `skills/`, `backend/` (never served),
  `licenses/`. At most 200 files and 64 MiB a version, names
  `[A-Za-z0-9._-]{1,128}`, no links (`discovery.py`, `config.py` 1164–1174).
  `checksum` is **required** (`manifest.py` 28); the manifest is closed
  (`extra="forbid"`), so an unknown key blocks the version. The example build
  (`docs/examples/plotly-charts/build.mjs`) writes `dist/<id>/<version>/` and
  puts `version` (from `package.json`) and `checksum` (`sha256-<base64url>` over
  the sorted `path\0sha256hex\n` listing) into the built `plugin.json`.
- **Install:** copy into the deployment's `WIDGET_PLUGINS_DIR`, check with
  `python -m scripts.plugin_check <dir> --digest`, a superuser approves the
  version, and a role grants it (`docs/examples/plotly-charts/README.md` 173–187).
- **Validator** (`backend-api/backend/api/widget_plugins/manifest.py`):
  - permissions must be one of a fixed set (line 32): `core:default`,
    `core:data:read`, `core:data:stream`, `core:data:query`, `core:params:write`,
    `core:state:write`, `core:config:write`, `core:copilot:context`,
    `core:export:provide`, `core:ui:*`, `core:clipboard:write`,
    `core:download:save`, `core:proxy:call`, `core:backend:call`, `core:presets`.
  - trait bindings (line 148): `data`, `params`, `definition`, `config`,
    `adminSettings`, `state`, `theme`, `capabilities`, `meta`, `param:<name>`,
    `config:<key>`, `adminSettings:<key>`.
  - built-in types a plugin cannot claim: `markdown`, `html`, `iframe`,
    `newsfeed`, `pdf`.
- **Traits exist only as declared:** with `model.traits` present, only those
  traits exist, so `theme` must be bound explicitly; `data` exists only with
  `core:data:read` (`authority.ts` 85–115).
- **Widget blocks are schema-checked:** a widget that sets `data.<type>` needs
  a closed, bounded JSON Schema in `handles[].definition`; without one the card
  shows "this plugin takes no configuration for the type"
  (`PluginWidget.tsx` 300–309, `schema_lint.py`).
- **Plugin backends:** server code in `backend/`, run by the deployment as its
  own restricted process (`WIDGET_PLUGIN_BACKENDS`). A widget lists routes in
  `server.routes`, asks for `core:backend:call`, and calls
  `invoke("core:backend:call", { route, args })`. The backend reads the user's
  data through the broker: `POST <API>/internal/plugin-broker/data/<source>`
  with `{ path, method, query, body }`; the organisation maps each declared
  `dataSources` id to one of its backends and the API adds its credentials
  (`docs/reference/plugins/backends.mdx`). **The broker decodes any non-JSON
  answer as UTF-8 text** (`broker.py` 75–81), so binary files arrive damaged.
- **Frame:** classic workers from `blob:` only (a module worker does not start
  in an opaque origin); `fetch` of a `blob:` URL needs `connect-src blob:`;
  WebAssembly needs `'wasm-unsafe-eval'` (`frame-policy.mdx`).
- **Traits:** `theme` is `{ mode, tokens, locale, decimals }`
  (`docs/reference/plugins/plugin-theme.mdx`). `data` is the endpoint's answer
  (after `dataKey`). `definition` is `widget.data[<type>]`, the widget's own
  block in `widgets.json` (`PluginWidget.tsx`).
- **Live data:** a widget with `data.streamEndpoint` and the permission
  `core:data:stream` gets the host's WebSocket messages as
  `model.on("msg:custom", e)` with `e = { kind: "workspace-event", name:
  "stream", messages }`, plus `name: "stream-status"` and `name: "refresh"`
  (`PluginWidget.tsx` 266–297, `shell.js` 671–676, `ag-grid/src/livegrid.js`).

## What breaks today

| Plugin | In FINOS | Why |
|---|---|---|
| maps (bdobb 0.2.3) | **Refused at install** | permission `core:map:resource` and binding `widgetData` are not FINOS names |
| vega (bundled) | Not a package | no `plugin.json`, no build, no notices; lives in the app |
| kline-charts (v10 commit 284f186) | Installs; draws nothing useful | expects a theme string and a bdobb-only `paint` trait; no `core:data:read`; no checksum in its built manifest |

## Design

### Repository

```
charting-plugins/
  LICENSE                 AGPL-3.0-only (D1)
  README.md               what each plugin is, how to build and install in both hosts
  docs/design.md          this file
  docs/provenance.md      donor commits from Adventures-OpenBQ/bdobb, per plugin
  conformance/            FINOS checks shared by all three (below)
  kline-charts/  maps/  vega/
```

Each plugin keeps what Maps has today: its own `package.json`, pinned
lockfile, `build.mjs`, `tsconfig.json`, tests, `THIRD_PARTY_NOTICES.txt`
and `integrity.json`. The build writes the FINOS layout,
`dist/<id>/<version>/`, with `version` and `checksum` in the built
`plugin.json`. bdobb already verifies that checksum when present
(`finosChecksum`), so one built folder installs in both hosts.

Plugin ids stay as they are (`bdobb-maps`, `bdobb-vega`, `bdobb-kline-charts`),
so installed copies and saved dashboards keep working (D2). They fit FINOS's
id pattern. Bundled libraries' licences go into `licenses/<package>/`, as the
upstream ag-grid and sql-explorer examples do, and the build fails when one is
missing. Each build keeps under FINOS's 200-file cap (Maps' assets are
counted in its build).

No plugin imports bdobb source. Host contracts each one needs are restated in
the plugin, as `kline-charts/src/contract.ts` does now; bdobb keeps a check that
the restatements match its own types (below).

### One contract, both hosts

Every plugin reads only FINOS traits and messages:

- `theme`: accept `{ mode }` (FINOS and bdobb's plugin host) and, for one
  transition release, a bare `"dark" | "light"`.
- `data`: the endpoint's answer.
- `definition`: the widget's own block (`data.map` for Maps).
- live updates: `msg:custom` workspace events named `stream`.

Where bdobb has something FINOS does not, the plugin asks through
`capabilities` and degrades when it is missing.

### kline-charts (bdobb v10)

- Handles `live_chart` (live-grid's widget type, so the same backend draws in
  FINOS; D4) and `kline-live-chart`. bdobb's validator refuses `live_chart`
  today because it is a native type: see "bdobb host changes". If live-grid's
  `widgets.json` sets `data.live_chart`, the handle carries a definition schema
  for it; to be checked against live-grid's interface before building.
- Permissions `core:data:read`, `core:data:stream`. Traits `data`, `theme`,
  `config` (show volume, colours), `param:symbol`, `param:interval`.
- `data`: an array of bars, or `{ bars }`. A bar is `{ time | date | timestamp,
  open?, high?, low?, close, volume? }`; time in seconds, milliseconds or ISO,
  told apart by magnitude and type. `handles[].response.description` states it.
- Live: stream messages `{ op: "replace", bars }` and `{ op: "update", bars }`
  (newest bar replaced on an equal time, appended when later). A FINOS backend
  that declares `data.streamEndpoint` and sends those ticks live; without one the
  chart refreshes when the endpoint is asked again.
- bdobb: `mountLiveChart` stops sending the `paint` trait. It sends the seed bars
  as `data` and each batched tick as a `stream` event, so bdobb drives exactly
  the FINOS path. This needs the host to send events (below).

### maps (bdobb v3)

- Manifest changes for FINOS: drop `core:map:resource`; bind `definition`
  instead of `widgetData` (it is the same `data.map` block), and give each
  handle (`map`, `imf-shipping-map`, `imf-portwatch-map`) a closed definition
  schema of `data.map`. Keep `data`, `params`, `theme`, `state`; permissions
  `core:data:read`, `core:params:write`, `core:state:write`,
  `core:backend:call`.
- **Backend map sources (D3)** go through one route, `map-resource`, in both
  hosts:
  - FINOS: `maps/backend/`, a small Python server like the upstream examples'.
    The route takes `{ source, request }`, checks it against the widget's own
    declared sources the same way bdobb's `resolveMapResource` does, and reads
    the file through the broker from a declared data source `map-backend`,
    which the organisation maps to the backend that serves the map. The
    deployment builds and runs it and lists it in `WIDGET_PLUGIN_BACKENDS`.
  - bdobb: the host answers `core:backend:call` route `map-resource` itself,
    with the existing `resolveMapResource` code; there is no separate process.
  - **Limit:** through FINOS's broker only JSON and text sources survive
    (GeoJSON, TopoJSON, KML, GPX, CSV). Binary sources (zipped shapefiles,
    vector or raster tiles, images) would be damaged, so in FINOS the card
    names them as unavailable rather than drawing garbage. In bdobb they keep
    working. Lifting this needs an upstream change to the broker (base64 for
    binary bodies), which I can draft as a proposal but not make.
  - Without the backend running, inline data, local geography and the empty
    local style still draw.
- One package for v3 and v10. It must not depend on host features newer than
  v3; anything the v10 host adds is used through `capabilities` only.

### vega (bdobb v3)

- Today's `plugins/vega/render.mjs` (it already reads `theme.mode` and inline
  data only) becomes a package: `plugin.json`, build, notices for `vega`,
  `vega-lite` and `vega-interpreter` (BSD-3-Clause), checksum.
- Handles `chart-vegalite` and `vega-lite`. Permissions `core:data:read`.
- bdobb drops the `virtual:bdobb-vega` module, `bundledVega.ts` and the three
  Vega dependencies from the app's `package.json`.

### bdobb host changes

On v3, carried forward to v4–v10:

1. **Delegated native types.** bdobb's validator refuses a plugin that handles
   a type bdobb renders itself. Add a short list of native types an installed
   plugin may take over: `chart-vegalite` (v3), `live_chart` (v10). The card
   asks the registry for the installed handler; none means the install message.
2. **`definition` trait**, as FINOS defines it, beside `widgetData`; handle
   `definition` schemas are read and checked.
3. **Manifest fields** FINOS defines and bdobb refuses today: `dataSources`,
   `identity` (top level), `server.backend`, widget `server.routes`.
4. **`core:backend:call` route `map-resource`**, answered by the host with
   `resolveMapResource` for a widget that lists the route. (v10's host already
   answers `core:backend:call` for chart reads; v3's does not.)
5. **Vega unbundled**, install message on native Vega-Lite cards.
6. **Plugin copies removed**; a conformance check runs the built
   charting-plugins packages through bdobb's validator and installer when a
   checkout is present (`CHARTING_PLUGINS_DIR`), and is skipped otherwise.

On v10:

7. **Host events**: `PluginHostHandle.sendEvent(content)`, posting the shell's
   existing `event` message (`msg:custom`), as FINOS does.
8. **Live Chart on kline only** in the native app: remove the engine setting
   (and its bundle key), `plugins/live-charts`, the `virtual:bdobb-live-charts`
   module; the web edition keeps `lwChart.ts`. Help and credits follow.

### FINOS conformance (`conformance/`)

For every built plugin:

1. Upstream's own validator: `plugin_check <dir> --digest` from a pinned
   upstream checkout (688a52d), run with its Python environment.
   For Maps, the same check of its `backend/` identity answer and route.
2. The upstream shell, unchanged (`frontend/src/plugins/shell/shell.js`), in
   Chromium with a stub host that follows `PluginFrame.tsx`: handshake, traits
   with a FINOS-shaped `theme`, a stream event for kline; screenshot and
   console check.
3. Optional, when Docker is available: the full upstream stack
   (`local/LOCAL_SETUP.md`, "Widget plugins") with the plugin approved and a
   test backend. Not possible in this cloud container; recorded as not run.

### Verification in bdobb

Per line, v3 then v4 … then v10, as `CLAUDE.md` orders: typecheck, lint, the
affected unit suites, production build, the conformance check against the built
packages, and a browser check of each card. Native (Tauri) installs on macOS are
the owner's to run; recorded as not run until then.

## As built (2026-12-06)

What the build settled, and where it differs from the design above.

- **Maps route arguments.** The design had the FINOS backend check each request
  against the widget's declared sources. It cannot: the API sends a backend
  `{ args, widget: { id, instanceId }, caller }` and no widget data
  (`calls.py`). The route therefore takes `{ id, endpoint, kind, z?, x?, y? }`,
  and the frame sends the declared source's endpoint and kind.
  - FINOS (narrowed, owner ruling 2026-12-06): the backend accepts only a
    plain file path (no query, no percent-escapes, no traversal, none of
    bdobb's sensitive names), ending `.geojson` or `.json`, under one of the
    deployment's source prefixes (`MAPS_SOURCE_PREFIXES`, default `/maps/`).
    It then reads through the broker: the backend the organisation mapped to
    `map-backend`, with the user's own access. Anything else is refused
    without a read. It is still not bounded to the widget's declarations,
    which only bdobb can enforce; the Maps README compares the two hosts. Raster tiles, terrain and
    images are answered `{ error: { code: "binary_source" } }` without a read;
    the frame stops asking for that source and names it in the card.
  - bdobb (host change 4): the host resolves the source by `id` from the
    card's own `data.map.sources`, as `resolveMapResource` does now, and
    ignores `endpoint` and `kind`; it accepts those keys in the request.
- **Maps handles.** Only `map` carries a definition schema. The IMF types
  carry no `data.<type>` block, which FINOS accepts without a schema.
- **Backend identity.** Python writes `__pycache__` beside the code once it
  runs. The backend leaves it out of its version digest, so a running backend
  still matches the approved package; deployers should also set
  `PYTHONDONTWRITEBYTECODE=1` or run from a read-only copy.
- **Licences** go into one `THIRD_PARTY_NOTICES.txt` per package, not
  `licenses/<package>/`; the build fails when a bundled package has no licence
  file. `integrity.json` is gone: FINOS's `checksum` replaces it.
- **Dynamic code.** Vega (d3-dsv `new Function`, CrossFilter's method named
  `eval`) and Maps (MapLibre's worker-plugin `globalThis.eval`) are patched at
  build time; every build fails on upstream's own pattern.
- **kline-charts** reads only FINOS traits. bdobb host change 8 therefore sends:
  `data` = the seed bars (`{ bars }` or an array); `config` = `{ showVolume,
  upColor, … }` flat, as FINOS widget settings are; params `symbol` and
  `interval`; each batched tick as a `stream` event with messages
  `{ op: "update", bars }` and a re-seed as `{ op: "replace", bars }`. The
  restated host contract and its bdobb-side drift check are no longer needed for
  kline-charts.
- **Conformance** covers, per package: upstream `plugin_check` (ok for all
  three), then frame cases in upstream's shell (vega 7, maps 5, kline-charts 6,
  all passing; Maps now 6). Maps' cases run the packaged backend with uvicorn behind a
  stand-in broker, and the stub host refuses routes a widget does not declare.
  The full upstream Docker stack was not run.

## Open points to check while building

- Whether live-grid's `live_chart` entry sets `data.live_chart` (needs a
  definition schema) and what its endpoint returns (bar fields and time unit).
- Maps' built file count against FINOS's 200-file cap.
- That bdobb's v3 host can take changes 1–6 without touching qualified v3
  behaviour beyond them; each is recorded in provenance.

## Order of work

1. charting-plugins: repository, conformance harness, vega, maps (with its
   backend), kline-charts.
2. bdobb v3 host changes 1–5, verified; carried to v4, v5 … v10, each verified.
3. bdobb v10 changes 6–7, verified.
4. Day Chart on KLineChart (separate design).

## Not in this change

Pushing or creating the remote repository; publishing packages anywhere;
iPad/web plugin hosting; the Day Chart rewrite.
