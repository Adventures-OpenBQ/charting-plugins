# KLineChart charts

Two widgets drawn with KLineChart 10.1.1, as one FINOS Workspace plugin: the
**Live Chart** (candles and volume) and the **Day Chart** (a strip of intraday
lines, one tile per symbol). The same built folder installs in FINOS Workspace
and in bdobb (from v10), where it draws the native Live Chart and Day Chart.
The one entry module picks the widget by `meta.widgetId`.

## Live Chart (`live_chart_kline`)

- **Handles** `live_chart` (live-grid's widget type) and `kline-live-chart`.
- **Data:** the endpoint answers bars, as an array or as `{ bars }` (live-grid's
  `/series` answer). A bar is `{ time | date | timestamp, open, high, low,
  close, volume }`; the time is seconds, milliseconds (told apart by magnitude)
  or ISO 8601. A bar without full OHLC is drawn flat at its close. A new answer
  replaces the series.
- **Live:** with `data.streamEndpoint` and `core:data:stream`, FINOS Workspace
  passes the socket's messages as `stream` workspace events. The widget reads
  `{ op: "replace", bars }` and `{ op: "update", bars }`: an update replaces the
  newest bar at an equal time and appends a later one. Other messages (such as
  raw quote rows) are ignored; turning ticks into bars is the feed's job, or the
  host's (bdobb folds live-grid's quotes and sends updates). A `retrying`
  stream status shows a paused-feed note. bdobb also sends a `refresh` event at
  each refresh of its display while bars stream, and the chart draws on it
  (WebKit slows a cross-origin frame's own animation frames); a host that sends
  none leaves the chart on its own frames.
- **Params:** `symbol` titles the chart; `interval` (`1s`, `1m`, `5m`, `1h`,
  `1d`, …) sets the bar width and the clock: intraday in the reader's zone,
  daily and longer in UTC.
- **Settings** (`config`): the volume pane and the candle, border, wick and
  volume colours.
- **Theme:** `{ mode, tokens }`: the `card`, `foreground` and `border` tokens
  when the host sends them, else bdobb's card colours; a bare `"dark"` or
  `"light"` is read for one transition release.
- **Permissions:** `core:data:read`, `core:data:stream`. No network, no policy
  additions, no dynamic code. The wheel scrolls the dashboard, not the chart;
  dragging pans.

## Day Chart (`day_chart_kline`)

- **Handles** `day_chart` (bdobb's widget type).
- **Data:** the backend's `day_charts` answer, `{ schema_version: 1, tiles }`
  (at most 50 tiles), with an optional `logos: { SYMBOL: "data:image/...;base64,..." }`.
  A tile has its symbol, name, sessions (open, close, previous close, time
  zone) and points `{ time, value }`; a null value is left out, nothing is
  synthesised. A tile with an error shows it in place of the line.
- **Live:** `stream` events whose messages are live-grid rows (`{ symbol,
  price, change, change_percent, updated_ts }`, `change_percent` a fraction)
  update each tile's heading (price, change, line tone); `stream-status` shows in the
  footer.
- **Params:** `symbol` (the watchlist, in order), `selected_symbol`, `rows`,
  `columns`, and `scale` (`price` or `percent` from the previous close).
- **Writes:** with `core:params:write`, a click or Enter writes
  `selected_symbol`, and dragging a tile or Alt+Arrow writes the reordered
  `symbol`; the `select` and `reorder` settings turn either off. The set of
  tiles near the viewport is written to card state as `{ visible }`
  (`core:state:write`), which bdobb uses to fetch only those tiles.
- **Drawing:** a KLineChart line per tile, only while the tile is near the
  viewport. Points sit at their clock time: each session is cut into steps
  (the tile's own cadence, normally a minute) from its open to its close, one
  bar a step, sessions end to end, so overnight closes up and a divider marks
  each later session. A step with no trade stays empty and the line breaks
  there; nothing is synthesised. Previous-close lines span each session.
  Zoom and scroll are off so click and drag reach the strip.
- **Settings** (`config`): `upColor`, `downColor`, `select`, `reorder`.
- **Theme:** `{ mode, tokens }` mapped onto the strip's colours, with bdobb's
  palette for the mode where a token is missing.
- **Permissions:** `core:data:read`, `core:data:stream`, `core:params:write`,
  `core:state:write`.

## Build and check

```sh
(cd ../tools && pnpm install --frozen-lockfile)   # once: the shared build tools (esbuild)
pnpm install --frozen-lockfile --ignore-scripts
node build.mjs                          # dist/bdobb-kline-charts/<version>/
pnpm test                               # unit and package tests
node ../conformance/check.mjs .         # FINOS validator and frame (run ../conformance/upstream.sh once)
```

## Install

- **FINOS Workspace:** copy `dist/bdobb-kline-charts/<version>/` into the
  deployment's `WIDGET_PLUGINS_DIR` as `bdobb-kline-charts/<version>/`, check it
  with `python -m scripts.plugin_check`, rescan, approve, enable for the
  organisation and grant the widget type to a role.
- **bdobb:** Settings → Plugins → Install, and pick the same folder.

Licence AGPL-3.0-only. KLineChart is Apache-2.0; its LICENSE and NOTICE, and the
licence of the Lightweight Charts code it contains (which is why its NOTICE
names TradingView), ship in `THIRD_PARTY_NOTICES.txt`.
