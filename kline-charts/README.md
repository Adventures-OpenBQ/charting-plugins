# KLineChart Live Chart

Live candles and volume drawn with KLineChart 10.1.1, as a FINOS Workspace
widget plugin. The same built folder installs in FINOS Workspace and in bdobb
(from v10), where it draws the native Live Chart.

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
  stream status shows a paused-feed note.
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

## Build and check

```sh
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
