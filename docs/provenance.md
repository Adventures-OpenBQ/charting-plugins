# Provenance

Every plugin here starts from Adventures-OpenBQ/bdobb (AGPL-3.0-only,
SecretoftheUniverse.com LLC). Donor commits, copied as files without their Git
objects:

| Plugin | Donor | Commit |
|---|---|---|
| maps | `plugins/maps` on `release/v10` (v10.0.0) | 88731bb |
| maps (v3 baseline) | `plugins/maps` on `release/v3` | eb5f03b |
| vega | `plugins/vega/render.mjs` on `release/v3`, from "Bundle sandboxed Vega rendering for existing native chart cards" | 68cc6e6 |
| kline-charts | `plugins/kline-charts`, local branch `claude/friendly-meitner-7s7rlv` (not pushed) | 284f186 |

Each donor lands in its own commit, unchanged, before the commit that adapts it
(maps: 760c556 then f8852c9; kline-charts: f7a6c5b then 6e4caba). vega was adapted in the commit that imported it (5defd9e).

Upstream reference for compatibility: finos-labs/finos-workspace 688a52d
(Apache-2.0), read only. Nothing is copied into this repository.
`conformance/upstream.sh` clones it at that commit into the ignored
`conformance/.upstream/`, and the conformance host imports its frame, policy,
protocol and shell from there unchanged. Maps' backend follows the shape of
upstream's example backends (Starlette, `/.workspace/identity`, the version
digest) but is written here.
