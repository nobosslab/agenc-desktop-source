import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { Sidebar } from "../src/renderer/src/components/Sidebar.js";

beforeEach(() => {
  const localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
  vi.stubGlobal("localStorage", localStorage);
  vi.stubGlobal("window", { agenc: { platform: "linux" }, localStorage });
});
afterEach(() => { vi.unstubAllGlobals(); });

const ids = (prefix: string, count: number) => Array.from({ length: count }, (_, i) => `${prefix}-${i}`);

/** What the Activity button says for these chats, and what its badge shows. */
function activity(waiting: readonly string[], running: readonly string[] = [], gone: readonly string[] = []) {
  const html = renderToStaticMarkup(createElement(Sidebar, {
    status: "connected", activeSessionId: null, avatarImage: "data:image/svg+xml,%3Csvg%2F%3E",
    sessionMeta: {}, knownWorkspaces: [],
    sessions: [...new Set(["quiet", ...waiting, ...running])].map(sessionId => ({ sessionId })),
    runningSessions: Object.fromEntries(running.map(id => [id, true])),
    attentionSessions: Object.fromEntries([...waiting, ...gone].map((id, i) => [id, i % 2 === 0 ? "input" : "done"])),
  } as never));
  const button = /<button[^>]*activity-button[^>]*>.*?<\/button>/s.exec(html)?.[0] ?? "";
  return {
    title: / title="([^"]*)"/.exec(button)?.[1],
    name: / aria-label="([^"]*)"/.exec(button)?.[1],
    badge: /class="attention-count"[^>]*>([^<]*)</.exec(button)?.[1],
  };
}

it.each([
  [0, "no new updates", undefined],
  [1, "1 session needs attention", "1"],
  [2, "2 sessions need attention", "2"],
  [9, "9 sessions need attention", "9"],
  [10, "10 sessions need attention", "9+"],
])("names %i waiting sessions in the tooltip and accessible name", (count, text, badge) => {
  expect(activity(ids("waiting", count))).toEqual({ title: `Activity: ${text}`, name: `Activity, ${text}`, badge });
});

it("puts waiting sessions before running ones", () => {
  const one = { title: "Activity: 1 session needs attention", name: "Activity, 1 session needs attention", badge: "1" };
  expect(activity(["waiting"], ["running-a", "running-b"])).toEqual(one);
  // One chat can be both at once.
  expect(activity(["both"], ["both"])).toEqual(one);
  expect(activity(ids("waiting", 10), ["running"])).toEqual({
    title: "Activity: 10 sessions need attention", name: "Activity, 10 sessions need attention", badge: "9+",
  });
});

it("keeps the running messages when nothing waits", () => {
  expect(activity([], ["running"])).toEqual({
    title: "Activity: 1 session running", name: "Activity, 1 session running", badge: undefined,
  });
  expect(activity([], ids("running", 2))).toEqual({
    title: "Activity: 2 sessions running", name: "Activity, 2 sessions running", badge: undefined,
  });
});

it("does not count a waiting session that is no longer listed", () => {
  expect(activity(["waiting"], [], ["gone"])).toEqual({
    title: "Activity: 1 session needs attention", name: "Activity, 1 session needs attention", badge: "1",
  });
});
