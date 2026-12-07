# Maps

MapLibre maps as a FINOS Workspace widget plugin, with a small backend for
FINOS Workspace. The same built folder installs in FINOS Workspace and in bdobb
(from v3).

- **Handles** `map`, `imf-shipping-map` and `imf-portwatch-map`. The endpoint
  answers rows, regions, flows, GeoJSON, or a KML, GPX, KMZ or shapefile; the
  widget's `data.map` block (the `definition` trait) maps fields and declares
  sources. Its closed schema is in `src/plugin.json`.
- **Offline geography:** countries, US states and places ship in
  `assets/geography.json` (Natural Earth, us-atlas); nothing is geocoded online.
- **Declared sources** (`data.map.sources`) are read through the `map-resource`
  backend route, never from the frame. The two hosts answer it differently; see
  [Declared sources in each host](#declared-sources-in-each-host).
- **Theme:** follows the host's `theme.mode`.
- **Permissions:** `core:data:read`, `core:backend:call`, `core:params:write`,
  `core:state:write`. No network, no policy additions, no dynamic code. See
  `WORKER.md` for the two reviewed MapLibre build patches.

## Declared sources in each host

The widget sends the same request to both: the source's `id`, `endpoint` and
`kind`, and tile coordinates for tiles. What happens next is the host's.

| | bdobb | FINOS Workspace |
|---|---|---|
| Who answers | The host itself, in process | The packaged backend, a separate process the deployer runs, reached through the API |
| What it trusts | The card's own `data.map.sources`, looked up by `id`; the frame's `endpoint` is ignored | Only the frame's `endpoint`: the API gives a backend no widget data |
| What a request can reach | Exactly the sources the card declares, on the card's own backend | GeoJSON files under the deployment's source paths (default `/maps/`) on the backend the organisation maps to `map-backend` |
| Kinds | GeoJSON, images, raster tiles, terrain | GeoJSON only: the broker carries JSON and text, not bytes |
| Endpoints | Paths with queries; tile templates | Plain file paths: no query, no escapes, `.geojson` or `.json` |
| Hops for one read | Frame → host → backend | Frame → web app → API → plugin backend → API broker → backend |
| Credentials | Added by the host after the scope check | Added by the API's broker; the plugin never holds them |

bdobb can bound each read to the card's declarations because the host that
draws the card also holds its definition. FINOS Workspace separates the two, so
its plugin backend can only be narrowed by rule.

## Build and check

```sh
(cd ../tools && pnpm install --frozen-lockfile)   # once: the shared build tools (esbuild)
pnpm install --frozen-lockfile --ignore-scripts
node build.mjs                          # dist/bdobb-maps/<version>/
pnpm test                               # unit tests
python3 -m venv .venv-backend && .venv-backend/bin/pip install -r backend/requirements-test.txt
.venv-backend/bin/python -m pytest -q tests   # the backend
node ../conformance/check.mjs .         # FINOS validator and frame, with the packaged backend
```

The conformance run starts the packaged backend with uvicorn, plays the API's
part of a route call, and answers broker reads with a stand-in.

## Install

- **FINOS Workspace:** copy `dist/bdobb-maps/<version>/` into the deployment's
  `WIDGET_PLUGINS_DIR` as `bdobb-maps/<version>/`, check it with
  `python -m scripts.plugin_check`, rescan, approve, enable for the
  organisation and grant the widget type to a role. Then run the backend from
  that same folder, as upstream's *Run a plugin backend* describes:

  ```sh
  cd bdobb-maps/<version>/backend
  pip install -r requirements.txt
  PYTHONDONTWRITEBYTECODE=1 WORKSPACE_API_URL=http://api:8000 WORKSPACE_ORIGIN=https://workspace.example.org \
    MAPS_SOURCE_PREFIXES=/maps/ uvicorn server:main --factory --host 0.0.0.0 --port 8080
  ```

  List it in `WIDGET_PLUGIN_BACKENDS` (`{"bdobb-maps": "http://<gateway>:<port>"}`)
  and map the `map-backend` data source to the backend that serves the map
  files. `MAPS_SOURCE_PREFIXES` (comma-separated, each starting and ending with
  `/`) names the paths the map files sit under; the backend reads nothing else. The backend reports the package's version digest as its identity, so
  it must run the approved files unchanged; Python's `__pycache__` is left out
  of that digest.
- **bdobb:** Settings → Plugins → Install, and pick the same folder. bdobb does
  not run `backend/`.

Licence AGPL-3.0-only; bundled libraries are listed with their licences in
`THIRD_PARTY_NOTICES.txt`.
