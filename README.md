# charting-plugins

Three chart widgets as FINOS Workspace plugins. Each builds one folder,
`dist/<id>/<version>/`, that installs unchanged in
[FINOS Workspace](https://github.com/finos-labs/finos-workspace) and in [BDOBB-Better Desktop for OpenBB](https://github.com/Adventures-OpenBQ/bdobb)
(Adventures-OpenBQ/bdobb).

| Plugin | Id | Draws | In bdobb from |
|---|---|---|---|
| [vega](vega/README.md) | `bdobb-vega` | Vega-Lite and Vega specifications (`chart-vegalite`, `vega-lite`) | v3 |
| [maps](maps/README.md) | `bdobb-maps` | MapLibre maps of rows, regions, GeoJSON and map files (`map`, IMF maps), with a backend route for declared sources | v3 |
| [kline-charts](kline-charts/README.md) | `bdobb-kline-charts` | KLineChart live candles and volume (`live_chart`, `kline-live-chart`), and the Day Chart strip of intraday lines (`day_chart`) | v10 |

Every plugin reads only FINOS traits and messages (`data`, `definition`,
`theme`, `config`, params, `stream` events), asks for no network and carries
no dynamic code.

## Layout

```
LICENSE              AGPL-3.0-only
docs/design.md       the design, its rulings and what the build settled
docs/day-chart-design.md   the Day Chart widget in kline-charts
docs/provenance.md   donor commits from bdobb, and the upstream reference
tools/               shared packaging: bundle, notices, FINOS checksum, layout
conformance/         FINOS checks: upstream's validator and frame, a stub host
vega/  maps/  kline-charts/
```

## Install without building

Built ZIPs of each plugin, with `plugin.json` at the root, are attached to the
[releases](https://github.com/Adventures-OpenBQ/charting-plugins/releases).
In bdobb, install a ZIP from the Plugins settings.

## Check against FINOS Workspace

```sh
conformance/upstream.sh                 # once: upstream at the pinned commit, its Python env
cd tools && pnpm install --frozen-lockfile && cd ..        # once: the shared build tools (esbuild); every build needs them
cd conformance && pnpm install --frozen-lockfile && cd ..
cd <plugin> && pnpm install --frozen-lockfile --ignore-scripts && node build.mjs
node ../conformance/check.mjs .         # plugin_check, then each case in conformance.mjs
```

`check.mjs` runs upstream's `scripts.plugin_check` on the built folder, then
mounts the package in Chromium inside upstream's own frame document, policy and
shell, driven by a stub host that follows upstream's `PluginFrame.tsx` and
`PluginWidget.tsx`. Screenshots and a report land in `conformance/out/<id>/`.

## Licence

AGPL-3.0-only, SecretoftheUniverse.com LLC. Each package lists its bundled
libraries and their licences in `THIRD_PARTY_NOTICES.txt`.
