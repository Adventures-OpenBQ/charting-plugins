// Copyright 2026 SecretoftheUniverse.com LLC. SPDX-License-Identifier: AGPL-3.0-only
/**
 * A stub FINOS Workspace host for conformance checks. The frame document, the
 * policy and the shell are upstream's own (frame.ts, csp.ts, shell.js at the
 * pinned commit, unchanged); this file plays PluginFrame.tsx's part of the
 * protocol: hand over the port, check the canary, load the module with its
 * bound traits, answer invokes, accept writes, push traits and send events.
 */
import { compose } from "../.upstream/frontend/src/plugins/csp";
import { buildSrcdoc, FRAME_SANDBOX } from "../.upstream/frontend/src/plugins/frame";
import { AFM_VERSION, GuestMessageSchema, RUNTIME_VERSION, SHELL_PORT, SHELL_READY } from "../.upstream/frontend/src/plugins/protocol";

type Binding = { bind: string; access?: "read" | "readwrite" };
type Widget = { id: string; permissions?: string[]; model?: { traits?: Record<string, Binding> }; server?: { routes?: string[]; proxies?: string[] } };
type HostState = {
  data?: unknown; params?: Record<string, unknown>; definition?: unknown; config?: Record<string, unknown>;
  state?: unknown; adminSettings?: Record<string, unknown>; theme: unknown; meta?: unknown;
};
type Route = (args: unknown) => unknown;
export type MountSpec = {
  entry: ArrayBuffer; styles: string[]; widget: Widget; csp?: Record<string, string[]>;
  host: HostState; assets: Record<string, ArrayBuffer>; routes?: Record<string, Route>; scheme: "dark" | "light";
};

const DEFAULT_TRAITS = ["data", "params", "definition", "config", "adminSettings", "state", "theme", "capabilities", "meta"];
const WRITE_PERMISSION: Record<string, string> = { params: "core:params:write", state: "core:state:write", config: "core:config:write" };

export const report = {
  hello: null as unknown, loaded: null as string[] | null, errors: [] as string[], logs: [] as string[],
  csp: [] as string[], writes: [] as Record<string, unknown>[], invokes: [] as string[], sandboxFailed: [] as string[],
};

let port: MessagePort | null = null;
let spec: MountSpec;
let bindings: [string, Binding][] = [];

function capabilities(widget: Widget) {
  return [...new Set(["core:default", ...(widget.permissions ?? [])])].sort();
}

function valueOf(bind: string, h: HostState, widget: Widget): unknown {
  if (bind.startsWith("param:")) return h.params?.[bind.slice(6)] ?? null;
  if (bind.startsWith("config:")) return h.config?.[bind.slice(7)];
  if (bind.startsWith("adminSettings:")) return h.adminSettings?.[bind.slice(14)];
  if (bind === "capabilities") return capabilities(widget);
  if (bind === "definition") return h.definition ?? {};
  if (bind === "state") return h.state ?? null;
  if (bind === "meta") return h.meta ?? { pluginId: "conformance", version: "0.0.0", widgetId: widget.id, instanceId: "conformance-1" };
  return (h as Record<string, unknown>)[bind];
}

// authority.ts: declared traits only; else every default trait, data only with core:data:read.
function bindingsOf(widget: Widget): [string, Binding][] {
  const declared = widget.model?.traits;
  if (declared && Object.keys(declared).length) return Object.entries(declared);
  const perms = widget.permissions ?? [];
  return DEFAULT_TRAITS.filter((t) => t !== "data" || perms.includes("core:data:read")).map((t) => [t, { bind: t, access: "read" }]);
}

function writable(widget: Widget) {
  const perms = widget.permissions ?? [];
  return bindings.filter(([, b]) => {
    if (b.access !== "readwrite") return false;
    const base = b.bind.startsWith("param") ? "params" : b.bind.split(":")[0];
    return WRITE_PERMISSION[base] !== undefined && perms.includes(WRITE_PERMISSION[base]);
  }).map(([name]) => name);
}

function traits(h: HostState) {
  if (h.data !== undefined && !(spec.widget.permissions ?? []).includes("core:data:read")) report.errors.push("host: data given to a widget without core:data:read");
  return Object.fromEntries(bindings.map(([name, b]) => [name, valueOf(b.bind, h, spec.widget)]));
}

function post(message: unknown, transfer: Transferable[] = []) { port?.postMessage(message, transfer); }

async function invoke(id: number, name: string, msg: unknown) {
  report.invokes.push(name);
  const fail = (n: string, m: string) => post({ t: "result", id, ok: false, error: { name: n, message: m } });
  const perms = capabilities(spec.widget);
  if (name === "core:asset:read") {
    const path = (msg as { path?: unknown })?.path;
    if (typeof path !== "string" || !/^assets\/[A-Za-z0-9._-]{1,128}(\/[A-Za-z0-9._-]{1,128})*$/.test(path)) return fail("invalid_args", "bad path");
    const bytes = spec.assets[path];
    if (!bytes) return fail("out_of_scope", `${path} is not in the version`);
    const copy = bytes.slice(0);
    return post({ t: "result", id, ok: true, value: { path, size: copy.byteLength }, buffers: [copy] }, [copy]);
  }
  if (name === "core:backend:call") {
    if (!perms.includes("core:backend:call")) return fail("not_granted", name);
    const { route, args } = (msg ?? {}) as { route?: string; args?: unknown };
    // authority.ts serverCallRequest: only routes the widget declares, args an object.
    if (typeof route !== "string" || !(spec.widget.server?.routes ?? []).includes(route)) return fail("out_of_scope", `${route} is not one this widget declares`);
    if (args !== undefined && (typeof args !== "object" || args === null || Array.isArray(args))) return fail("invalid_args", "args is an object");
    const answer = spec.routes?.[route];
    if (!answer) return fail("unavailable", `route ${route} has no backend here`);
    try { return post({ t: "result", id, ok: true, value: await answer(args) }); }
    catch (error) { return fail("unavailable", String(error)); }
  }
  return fail("unavailable", `${name} is not offered by this host`);
}

export async function mount(next: MountSpec, frameHost: HTMLElement) {
  spec = next;
  bindings = bindingsOf(spec.widget);
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", FRAME_SANDBOX);
  frame.setAttribute("referrerpolicy", "no-referrer");
  frame.style.cssText = "border:0;width:100%;height:100%";
  frame.srcdoc = await buildSrcdoc(compose(spec.csp ?? {}), spec.scheme);
  const loaded = new Promise<void>((resolve, reject) => {
    const onReady = (event: MessageEvent) => {
      if (event.source !== frame.contentWindow || event.data?.type !== SHELL_READY) return;
      window.removeEventListener("message", onReady);
      const channel = new MessageChannel();
      port = channel.port1;
      port.onmessage = (portEvent) => {
        const parsed = GuestMessageSchema.safeParse(portEvent.data);
        if (!parsed.success) { report.errors.push("protocol: message not understood"); return; }
        const m = parsed.data as Record<string, unknown> & { t: string };
        switch (m.t) {
          case "hello": {
            report.hello = m;
            const failed = (m.canary as { name: string; ok: boolean }[]).filter((c) => !c.ok).map((c) => c.name);
            if (m.runtime !== RUNTIME_VERSION || m.afm !== AFM_VERSION) failed.push("runtime-version");
            if (failed.length) { report.sandboxFailed = failed; reject(new Error(`sandbox failed: ${failed}`)); return; }
            const entry = spec.entry.slice(0);
            post({ t: "load", entry, styles: spec.styles, state: traits(spec.host), writable: writable(spec.widget),
              permissions: capabilities(spec.widget), timeouts: { initialize: 15000, render: 15000 } }, [entry]);
            break;
          }
          case "loaded": report.loaded = m.exports as string[]; resolve(); break;
          case "error": report.errors.push(`${m.phase}: ${m.message}`); if (m.phase !== "runtime") reject(new Error(String(m.message))); break;
          case "write": {
            const w = m.traits as Record<string, unknown>;
            report.writes.push(w);
            const ok = writable(spec.widget);
            post({ t: "echo", traits: Object.fromEntries(Object.entries(w).filter(([k]) => ok.includes(k))) });
            break;
          }
          case "invoke": void invoke(m.id as number, m.name as string, m.msg); break;
          case "log": report.logs.push(`${m.level}: ${m.text}`); break;
          case "csp": report.csp.push(`${m.directive} ${m.origin}`); break;
        }
      };
      frame.contentWindow!.postMessage({ type: SHELL_PORT }, "*", [channel.port2]);
      post({ t: "scheme", mode: spec.scheme });
    };
    window.addEventListener("message", onReady);
  });
  frameHost.replaceChildren(frame);
  await loaded;
  resetSent();
}

/** The host's push: only traits whose JSON changed, as PluginFrame.tsx does. */
let sent: Record<string, string> = {};
export function push(changes: Partial<HostState>) {
  spec.host = { ...spec.host, ...changes };
  const next = traits(spec.host);
  const changed = Object.fromEntries(Object.entries(next).filter(([k, v]) => JSON.stringify(v ?? null) !== sent[k]));
  for (const [k, v] of Object.entries(changed)) sent[k] = JSON.stringify(v ?? null);
  if (Object.keys(changed).length) post({ t: "push", traits: changed });
}
export function event(content: unknown) { post({ t: "event", content }); }
export function scheme(mode: "dark" | "light") { post({ t: "scheme", mode }); }
export function resetSent() { sent = Object.fromEntries(Object.entries(traits(spec.host)).map(([k, v]) => [k, JSON.stringify(v ?? null)])); }
