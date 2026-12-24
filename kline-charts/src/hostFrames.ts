// Copyright 2026 SecretoftheUniverse.com LLC. SPDX-License-Identifier: AGPL-3.0-only

/**
 * Animation frames begun by the host. The widget is in a frame of another
 * origin than the host's page, and WebKit gives such a frame well under half
 * of a fast display's animation frames until the user has touched it. bdobb
 * says when its own display refreshed (a `refresh` workspace event) while bars
 * stream; from the first of those on, requestAnimationFrame callbacks (the
 * chart library's repaints) run on that event. When the events stop, the
 * browser is asked again. A host that sends none (FINOS Workspace) changes
 * nothing.
 */

/** How long after the host's last refresh the browser is asked for a frame instead. */
const HOST_WAIT_MS = 50;
/** Ids of ours, out of the way of the browser's own, which may still be waiting to be called off. */
let nextId = 2 ** 30;
let waiting = new Map<number, FrameRequestCallback>();
let hostUntil = 0;
let quiet: ReturnType<typeof setTimeout> | undefined;
let own: number | undefined;
let browser: { request: typeof requestAnimationFrame; cancel: typeof cancelAnimationFrame } | undefined;

function run(time: number) {
  const due = waiting;
  waiting = new Map();
  for (const callback of due.values()) {
    try { callback(time); } catch (error) { console.error(error); }
  }
}

function askBrowser() {
  quiet = undefined;
  if (waiting.size > 0) own ??= browser!.request((time) => { own = undefined; run(time); });
}

function request(callback: FrameRequestCallback): number {
  const id = nextId++;
  waiting.set(id, callback);
  if (performance.now() >= hostUntil) askBrowser();
  else quiet ??= setTimeout(askBrowser, HOST_WAIT_MS);
  return id;
}

/** The host's display refreshed: run what is waiting now, and ask the browser for nothing meanwhile. */
export function hostFrame(): void {
  if (!browser) {
    browser = { request: window.requestAnimationFrame.bind(window), cancel: window.cancelAnimationFrame.bind(window) };
    window.requestAnimationFrame = request;
    window.cancelAnimationFrame = (id) => { if (!waiting.delete(id)) browser!.cancel(id); };
  }
  const now = performance.now();
  hostUntil = now + HOST_WAIT_MS;
  clearTimeout(quiet);
  quiet = undefined;
  if (own !== undefined) browser.cancel(own);
  own = undefined;
  run(now);
}
