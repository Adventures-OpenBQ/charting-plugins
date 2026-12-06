# MapLibre build patches

MapLibre GL JS is pinned to 6.20.0. `build.mjs` applies two reviewed patches and
stops if the pinned version or either patched span changes.

## Worker factory

MapLibre's default opaque-origin worker factory fetches the worker source and
creates a data URL. Both frame policies (bdobb's and FINOS Workspace's) permit
blob workers and refuse all network connections and data workers, so the
unmodified factory fails, even with a local blob.

The build checks the upstream factory's SHA-256, then replaces only that factory
with direct construction of a classic blob worker. The worker is bundled into
one IIFE without external imports (`assets/worker.cjs`), and its bytes reach the
frame through the host's integrity-checked `core:asset:read`. The replacement
refuses non-blob worker URLs. No host policy or iframe sandbox permission is
changed.

## Worker script loader

The worker's `loadScript` runs external worker plugins (the RTL text plugin and
the like). For a classic script it calls `globalThis.eval`. Maps loads no worker
plugins, and neither frame policy allows `eval`, so the build replaces that one
call with an error. FINOS Workspace's validator warns on `eval(` and
`new Function(` in a package; the build fails if either appears in `entry.js` or
`assets/worker.cjs`.

Retain MapLibre's BSD notice (`assets/MapLibre-LICENSE.txt`) with the modified
distribution.
