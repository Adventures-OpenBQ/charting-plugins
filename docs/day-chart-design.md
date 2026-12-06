# Day Chart on KLineChart — design

Date: 2026-12-06. Repositories: `charting-plugins` (the add-in) and bdobb v10
(the host), both local; nothing is pushed.

## Rulings (user, 2026-12-06)

- Day Chart moves to KLineChart after the Live Chart move ("Day Chart on KLC").
- It is a **second widget in `bdobb-kline-charts`** (0.3.0): one KLineChart copy,
  one install for Live Chart and Day Chart.
- It is **FINOS-compatible**, like Maps, Vega and Live Chart.
- In the native app **without the add-in**, a Day Chart card shows an install
  message and fetches nothing, as Live Chart does. The web edition keeps
  today's SVG strip (it has no plugin host).

Day Chart exists only in v10, so this is a v10 change.

## Today (v10 `2f1eb35`)

- `plugins/day-charts`: a bundled anywidget (`virtual:bdobb-day-charts`) that
  renders `DayChartStrip` — a scrolling grid of tiles, each an SVG line of one
  symbol's intraday prices with a previous-close reference, session dividers,
  a crosshair tooltip, logo, price and change.
- Traits: `data` (params, quote status, colours, flags), `tiles`, `quotes`,
  `logos` (all bound to `data`), and a readwrite `intent` (bound to `state`)
  through which the strip reports `viewport`, `select` and `reorder`.
- The host (`DayChartRenderer`) does the fetching: `useDayCharts` polls
  `day_charts` every 15 s for the **nearby** symbols only (the viewport),
  `useDayQuotes` streams live-grid rows for them, `useDayLogos` fetches logos
  as data URLs. Select writes the card's `selected_symbol` param (the linked
  group); reorder writes its `symbol` param.

## The widget

`bdobb-kline-charts` gains a widget `day_chart_kline` handling `day_chart`.

Manifest:

- `handles`: `[{ type: "day_chart", response: { description } }]`. `day_chart`
  becomes a delegated native type in bdobb, as `live_chart` did.
- `permissions`: `core:data:read`, `core:data:stream`, `core:params:write`,
  `core:state:write`.
- `model.traits`:

  | Trait | Bind | Access | What |
  |---|---|---|---|
  | `meta` | `meta` | read | `widgetId`: the package's one entry module tells the Live Chart and the Day Chart apart by it |
  | `data` | `data` | read | The `day_charts` answer: `{ schema_version: 1, tiles: [...] }`, plus an optional `logos: { SYMBOL: "data:image/..." }` |
  | `theme` | `theme` | read | `{ mode, tokens }` |
  | `config` | `config` | read | Widget settings (below) |
  | `capabilities` | `capabilities` | read | Effective permissions: whether select and reorder may write |
  | `symbol` | `param:symbol` | readwrite | The watchlist, in order; reorder writes it |
  | `selected` | `param:selected_symbol` | readwrite | Select writes it |
  | `rows`, `columns`, `scale` | `param:<name>` | read | Layout, price/percent scale |
  | `view` | `state` | readwrite | `{ visible: [symbols] }`, written when the visible set changes |

  `days` (how many sessions a tile spans) is not bound: it shapes the backend
  query only, and every tile's sessions arrive in `data`.

- `settings.schema`: `upColor`, `downColor` (line colours by day change),
  `select` and `reorder` (booleans, default true).

Live quotes arrive as FINOS stream events (`msg:custom`, `name: "stream"`) whose
messages are **live-grid rows** — `{ symbol, price, change, change_percent,
updated_ts }`, `change_percent` a fraction — so a FINOS widget whose
`streamEndpoint` is the backend's `live_grid_ws` works unchanged.
`stream-status` drives the footer's quote status.

In FINOS, `widgets.json` points the widget's `endpoint` at `day_charts` with
`symbol` and `days` params and its `streamEndpoint` at `live_grid_ws`. One
answer carries at most 20 tiles (the backend's cap): beyond that the tiles say
"Not loaded". bdobb keeps its own, better path (below).

## The add-in

- **Strip**: `DayChartStrip`'s layout, scrolling, page buttons, keyboard and
  pointer reorder, selection and footer move into the add-in, rewritten
  without React (the add-in is plain DOM, as the Live Chart is). The tile
  heading (logo or initials, name, price, change, tone) stays DOM.
- **Tile chart**: one KLineChart per tile **only while it is near the
  viewport** (the strip's IntersectionObserver, as today); a tile that scrolls
  away disposes its chart, so at most about a dozen charts exist at once.
  - Time spacing (0.3.1): `dayPlot` cuts each session into steps of the
    tile's cadence (the most common gap between its points, normally a
    minute) from its open to its close, sessions end to end, and puts each
    point in the step that holds its time; without sessions the steps run
    from the first point to the last. The chart gets one bar a step, so a
    point sits at its clock time; an empty step is a bar with no value,
    which KLineChart leaves out of the range. A tile has at most 20,000 steps
    (five 24-hour days at a minute is 7,200); past that the step widens.
  - The line: KLineChart's own area line would join across empty steps, so
    it is hidden (candle type `area` stays for the range) and the
    `bdobb_day_line` indicator draws the line and its fill in segments that
    break at empty steps and at session boundaries, a lone point as a dot,
    the newest point as the end dot; the colour follows the day's tone
    (up/down/neutral, settings override).
  - Zoom and scroll off (`setZoomEnabled(false)`, `setScrollEnabled(false)`),
    so the tile's click-to-select and drag-to-reorder keep working; all bars
    fitted to the tile width.
  - Previous close: a `horizontalSegment` overlay per session reference,
    from the session's first step to its last.
    Session boundaries: `verticalStraightLine` overlays.
  - Percent scale: values converted to percent from the baseline before
    they reach the chart (as `dayScale` does), axis labels with `%`.
  - Crosshair tooltip: KLineChart's own crosshair and a custom tooltip with
    the time in the session's timezone, price and change, as today.
- **Selection and reorder** write `selected` and `symbol` when `capabilities`
  holds `core:params:write` and the setting allows it; otherwise no affordance
  is shown (no grab cursor, no selection outline on click).
- **Viewport**: the add-in writes `view` = `{ visible }` when the set of nearby
  symbols changes. FINOS persists it as card state (harmless, at tile
  boundaries only); bdobb uses it to fetch only those tiles.
- **Theme**: `theme.tokens` (`card`, `card-foreground`, `border`, `accent`,
  `alert-success`, `alert-error`, …) mapped onto the strip's CSS variables, with
  bdobb's palette for the mode where a token is missing.

### What looks different

- **Time axis**: as the SVG strip, points sit at their clock time within
  each session and overnight closes up (0.3.1; 0.3.0 spaced bars by index).
  Nothing is synthesised (as today: "No quote synthesis"): a step with no
  trade stays empty and the line breaks there. The tooltip snaps to the
  nearest point.
- The footer drops bdobb's own timings ("250ms flush", "History: 15s"), which a
  FINOS host would not know.
- Memory: a few canvases per visible tile instead of one SVG path.

## bdobb host (v10)

- `DELEGATED_TYPES` gains `day_chart`.
- `DayChartRenderer`, native: resolves the add-in that handles `day_chart`; if
  missing, shows "Install the KLineChart add-in (bdobb-kline-charts, from
  charting-plugins) in Settings → Plugins to draw this chart." and fetches
  nothing. Otherwise a dedicated mount (as `mountLiveChart`) starts the host
  with the add-in's verified bundle and:
  - keeps today's fetching: `useDayCharts` for the visible tiles,
    `useDayQuotes`, `useDayLogos`;
  - sends `data` = `{ schema_version: 1, tiles, logos }` from those (a new
    trait value only when tiles or logos change);
  - sends each quote batch as a `stream` event of live-grid rows, at most once
    per animation frame, and the socket state as `stream-status`;
  - sends params, `theme` (`{ mode, tokens }` from bdobb's CSS variables under
    the FINOS token names), `config` (the card's add-in settings, with
    `select`/`reorder` forced off for a read-only card) and `capabilities`;
  - takes writes: `view.visible` → the fetch viewport; `selected` →
    `selected_symbol` (the linked group, as today, refused while the input and
    output groups clash — that message shows above the frame); `symbol` →
    reorder, checked by `validDayOrder`.
- Web edition: `DayChartStrip` (SVG) stays, moved from `plugins/day-charts` to
  `src/components/renderers/`.
- Removed: `plugins/day-charts` (manifest, entry, frame CSS),
  `BundledDayChartFrame`, the `virtual:bdobb-day-charts` module and with it
  the last `bundledChart` in `vite.config.ts`, `src/day-charts.d.ts`.
- Help, credits and provenance follow.

## Verification

- charting-plugins: unit tests for the data and stream readers, the strip's
  layout, reorder and selection writes, viewport writes; the FINOS conformance
  run (manifest, permissions, trait bindings against upstream's validator);
  a browser run of the widget in FINOS's frame shell with a FINOS-shaped
  `data`, stream and theme. Done for 0.3.0: three conformance cases
  (`day-strip`, `day-select-and-reorder-write-params`,
  `day-stream-quotes-and-percent`) beside the six Live Chart cases.
- bdobb: unit tests for the native path (install message, traits sent, writes
  taken, read-only card), the web strip unchanged; conformance (`day_chart` →
  `bdobb-kline-charts`); typecheck, lint, knip, full suite, build, notices,
  secret gate; a Chromium run of v10's host driving the 0.3.0 add-in in bdobb's
  frame shell (tiles, a quote tick, select and reorder writes, viewport).
- Not verifiable here: the native Tauri app and the FINOS Docker stack.
