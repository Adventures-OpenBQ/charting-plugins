// Copyright 2026 SecretoftheUniverse.com LLC. SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, expect, it, vi } from "vitest";

// The browser's own frames, run by hand.
let asked: Map<number, FrameRequestCallback>;
let next = 1;
const browserFrame = () => { const due = [...asked.values()]; asked.clear(); for (const f of due) f(performance.now()); };
const real = { request: window.requestAnimationFrame, cancel: window.cancelAnimationFrame };
let hostFrame: () => void;

beforeEach(async () => {
  vi.useFakeTimers();
  asked = new Map();
  window.requestAnimationFrame = (f) => { asked.set(next, f); return next++; };
  window.cancelAnimationFrame = (id) => { asked.delete(id); };
  vi.resetModules();
  ({ hostFrame } = await import("../src/hostFrames"));
});
afterEach(() => { vi.useRealTimers(); window.requestAnimationFrame = real.request; window.cancelAnimationFrame = real.cancel; });

it("leaves the browser's frames alone under a host that sends no refresh", () => {
  const before = window.requestAnimationFrame;
  const draw = vi.fn();
  window.requestAnimationFrame(draw);
  expect(window.requestAnimationFrame).toBe(before);
  browserFrame();
  expect(draw).toHaveBeenCalledTimes(1);
});

it("draws on the host's refresh, asking the browser for no frame meanwhile", () => {
  hostFrame();
  const draw = vi.fn();
  window.requestAnimationFrame(draw);
  expect(asked.size).toBe(0);
  hostFrame();
  expect(draw).toHaveBeenCalledTimes(1);
  // Asked for inside a frame: the next frame's.
  const again = vi.fn();
  window.requestAnimationFrame(() => window.requestAnimationFrame(again));
  hostFrame();
  expect(again).not.toHaveBeenCalled();
  hostFrame();
  expect(again).toHaveBeenCalledTimes(1);
  expect(draw).toHaveBeenCalledTimes(1);
});

it("falls back to the browser when the host goes quiet, and never draws twice", () => {
  hostFrame();
  const draw = vi.fn();
  window.requestAnimationFrame(draw);
  vi.advanceTimersByTime(60);
  expect(asked.size).toBe(1);
  // The host is back first: the browser's frame is called off.
  hostFrame();
  expect(asked.size).toBe(0);
  expect(draw).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(60);
  window.requestAnimationFrame(draw);
  expect(asked.size).toBe(1);
  browserFrame();
  expect(draw).toHaveBeenCalledTimes(2);
});

it("calls off a frame, whether asked for before the first refresh or after", () => {
  const early = vi.fn(), late = vi.fn();
  const id = window.requestAnimationFrame(early);
  hostFrame();
  window.cancelAnimationFrame(id);
  window.cancelAnimationFrame(window.requestAnimationFrame(late));
  hostFrame();
  browserFrame();
  expect(early).not.toHaveBeenCalled();
  expect(late).not.toHaveBeenCalled();
});

it("one failing callback does not take the others' frame", () => {
  const error = vi.spyOn(console, "error").mockImplementation(() => {});
  hostFrame();
  const draw = vi.fn();
  window.requestAnimationFrame(() => { throw new Error("no"); });
  window.requestAnimationFrame(draw);
  hostFrame();
  expect(draw).toHaveBeenCalledTimes(1);
  expect(error).toHaveBeenCalledTimes(1);
  error.mockRestore();
});
