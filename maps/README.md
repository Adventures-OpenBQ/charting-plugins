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
  backend route, never from the frame:
  - in **bdobb** the host answers the route itself, from the card's own
    declarations and backend, with every kind: GeoJSON, images, raster tiles
    and terrain;
  - in **FINOS Workspace** the packaged backend (`backend/`) reads GeoJSON
    through the API's plugin broker, from the backend that the organisation
    maps to the `map-backend` data source, with the user's own access. The
    broker carries JSON and text only, so raster tiles, terrain and images are
    refused, and the card names the source and says why.
- **Theme:** follows the host's `theme.mode`.
- **Permissions:** `core:data:read`, `core:backend:call`, `core:params:write`,
  `core:state:write`. No network, no policy additions, no dynamic code. See
  `WORKER.md` for the two reviewed MapLibre build patches.

## Build and check

```sh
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
    uvicorn server:main --factory --host 0.0.0.0 --port 8080
  ```

  List it in `WIDGET_PLUGIN_BACKENDS` (`{"bdobb-maps": "http://<gateway>:<port>"}`)
  and map the `map-backend` data source to the backend that serves the map
  files. The backend reports the package's version digest as its identity, so
  it must run the approved files unchanged; Python's `__pycache__` is left out
  of that digest.
- **bdobb:** Settings → Plugins → Install, and pick the same folder. bdobb does
  not run `backend/`.

Licence AGPL-3.0-only; bundled libraries are listed with their licences in
`THIRD_PARTY_NOTICES.txt`.
