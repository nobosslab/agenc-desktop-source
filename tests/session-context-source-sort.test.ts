/** Session context, Estimated sources: the sort choice, on the real panel in the small test DOM. All numbers are made up. */
import { act, createElement, type ComponentProps } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { installMiniDom, MiniEvent, type MiniElement } from "./helpers/mini-dom.js";
import type { UsageInfo } from "../src/shared/types.js";
import { inspectContext, orderContextSources, type EstimatedContextSource } from "../src/renderer/src/contextInspection.js";
import { TokenCorePanel } from "../src/renderer/src/components/SessionContextPanel.js";

type Breakdown = NonNullable<UsageInfo["contextBreakdown"]>;
type PanelProps = ComponentProps<typeof TokenCorePanel>;

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => { for (const close of cleanup.splice(0)) await close(); vi.unstubAllGlobals(); });

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null) { Object.values(value).forEach(deepFreeze); Object.freeze(value); }
  return value;
}

/** Tokens tie at 5,000 and at 2,000, counts tie at 3, MCP has a real zero, messages and instructions have no count. */
const usage = (changes: Partial<Breakdown> = {}): UsageInfo => deepFreeze({
  inputTokens: 100, outputTokens: 10, totalTokens: 110, costUsd: 0,
  contextModel: "model-a", contextProvider: "test-provider",
  contextBreakdown: {
    windowTokens: 65_536, messageTokens: 2000, systemPromptTokens: 5000, systemToolTokens: 2000, systemToolCount: 3,
    mcpToolTokens: 5000, mcpToolCount: 0, memoryFileTokens: 9000, memoryFileCount: 3,
    deferredToolTokens: 30_000, deferredToolCount: 25, ...changes,
  },
});

const ORIGINAL = ["Messages 2.0k ·", "System instructions 5.0k ·", "System tools 2.0k 3", "Loaded MCP tools 5.0k 0", "Memory files 9.0k 3"];
const BY_TOKENS = ["Memory files 9.0k 3", "System instructions 5.0k ·", "Loaded MCP tools 5.0k 0", "Messages 2.0k ·", "System tools 2.0k 3"];
const BY_COUNT = ["System tools 2.0k 3", "Memory files 9.0k 3", "Loaded MCP tools 5.0k 0", "Messages 2.0k ·", "System instructions 5.0k ·"];

async function openSources(first: UsageInfo, timeline = false) {
  const { window, document } = installMiniDom();
  const answer = vi.fn(async (): Promise<UsageInfo | null> => first);
  window.agenc = { usage: answer, timeline };
  const props: PanelProps = {
    sessionId: "session-test", connectionGeneration: 0, model: "model-a", provider: "test-provider", modelLabel: "Model A",
    providerLabel: "Test provider", reportedContextTokens: null, lastUsage: null, lastTurnModels: [], running: false, liveOutputTokens: 0,
    spend: { inputTokens: 900, outputTokens: 100, totalTokens: 1000, costUsd: 0, turns: 2, totalsKnown: true, turnsKnown: true, unattributedTokens: 0,
      modelUsage: [{ provider: "test-provider", model: "small", inputTokens: 90, outputTokens: 10, totalTokens: 100, turns: 1 },
        { provider: "test-provider", model: "large", inputTokens: 810, outputTokens: 90, totalTokens: 900, turns: 1 }] },
    pinned: true, onTogglePinned: () => {}, onOpenActivity: () => {}, onClose: () => {}, onUsageSnapshot: () => {},
  };
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.body.appendChild(document.createElement("div")) as unknown as Element);
  cleanup.push(() => act(async () => root.unmount()));
  await act(async () => root.render(createElement(TokenCorePanel, props)));
  const click = (node: MiniElement | null | undefined) => act(async () => { node!.dispatchEvent(new MiniEvent("click")); });
  await click(document.querySelector(".tcore-sources-toggle"));
  const group = () => document.querySelector('[role="group"]');
  const choices = () => group()!.querySelectorAll("button");
  const choice = (label: string) => choices().find(button => button.textContent === label)!;
  return {
    document, answer, group, choices, choice,
    chosen: () => choices().filter(button => button.getAttribute("aria-pressed") === "true").map(button => button.textContent),
    rows: () => document.querySelectorAll(".tcore-row").map(row => row.childNodes.map(cell => cell.textContent).join(" ")),
    pick: (label: string) => click(choice(label)),
    refresh: () => click(document.querySelector('[aria-label="Refresh session context"]')),
    /** Everything the choice must leave alone. */
    rest: () => [".tcore-capacity", ".tcore-available", ".tcore-source-total", ".tcore-deferred", ".tcore-metrics", ".tcore-model-usage"]
      .map(selector => document.querySelector(selector)!.textContent),
  };
}

describe("sorting the estimated sources", () => {
  it.each([false, true])("offers three named orders and starts with the original one (timeline %s)", async timeline => {
    const panel = await openSources(usage(), timeline);
    expect(panel.group()!.getAttribute("aria-label")).toBe("Sort estimated sources");
    expect(panel.choices().map(button => [button.textContent, button.getAttribute("aria-pressed")]))
      .toEqual([["Original order", "true"], ["Largest token estimate", "false"], ["Highest count", "false"]]);
    expect(panel.rows()).toEqual(ORIGINAL);
  });

  it("puts the largest token estimate first and keeps ties in their original order", async () => {
    const panel = await openSources(usage());
    await panel.pick("Largest token estimate");
    expect(panel.chosen()).toEqual(["Largest token estimate"]);
    expect(panel.rows()).toEqual(BY_TOKENS);
  });

  it("puts the highest count first, a zero after it and missing counts last", async () => {
    const panel = await openSources(usage());
    await panel.pick("Highest count");
    expect(panel.rows()).toEqual(BY_COUNT);
  });

  it("returns to the original order after both sorts", async () => {
    const panel = await openSources(usage());
    await panel.pick("Largest token estimate");
    await panel.pick("Highest count");
    await panel.pick("Original order");
    expect(panel.chosen()).toEqual(["Original order"]);
    expect(panel.rows()).toEqual(ORIGINAL);
  });

  it("applies the active sort to a new snapshot and keeps the choice and its focus during the refresh", async () => {
    const panel = await openSources(usage());
    await panel.pick("Highest count");
    const button = panel.choice("Highest count");
    button.focus();
    let arrive = (_: UsageInfo): void => {};
    panel.answer.mockImplementationOnce(() => new Promise(resolve => { arrive = resolve; }));
    await panel.refresh();
    expect(panel.rows()).toEqual([]);
    expect(panel.choice("Highest count")).toBe(button);
    expect(panel.document.activeElement).toBe(button);
    await act(async () => arrive(usage({ systemToolCount: 0, mcpToolCount: 7, memoryFileTokens: 0, memoryFileCount: 0 })));
    expect(panel.chosen()).toEqual(["Highest count"]);
    expect(panel.rows()).toEqual(["Loaded MCP tools 5.0k 7", "System tools 2.0k 0", "Messages 2.0k ·", "System instructions 5.0k ·"]);
    await panel.pick("Original order");
    expect(panel.rows()).toEqual(["Messages 2.0k ·", "System instructions 5.0k ·", "System tools 2.0k 0", "Loaded MCP tools 5.0k 7"]);
  });

  it("keeps the choice and its focus when a refresh fails, and sorts the next snapshot", async () => {
    const panel = await openSources(usage());
    await panel.pick("Highest count");
    const button = panel.choice("Highest count");
    button.focus();
    panel.answer.mockRejectedValueOnce(new Error("offline"));
    await panel.refresh();
    expect(panel.document.querySelector(".tcore-status")!.textContent).toContain("Snapshot unavailable");
    expect(panel.rows()).toEqual([]);
    expect(panel.choice("Highest count")).toBe(button);
    expect(panel.document.activeElement).toBe(button);
    await panel.refresh();
    expect(panel.chosen()).toEqual(["Highest count"]);
    expect(panel.rows()).toEqual(BY_COUNT);
  });

  it("leaves totals, deferred tools, the model usage list and the frozen snapshot alone", async () => {
    const panel = await openSources(usage());
    const before = panel.rest();
    expect(before[2]).toBe("Estimated loaded total23.0k");
    expect(before[3]).toBe("25 tools available on demand~30.0k tokens, not loaded");
    expect(before[5]).toMatch(/small.*100 tokens.*large.*900 tokens/);
    for (const order of ["Largest token estimate", "Highest count", "Original order"]) {
      await panel.pick(order);
      expect(panel.rest(), order).toEqual(before);
    }
    // Sorting is local: only the first load asked for usage.
    expect(panel.answer).toHaveBeenCalledTimes(1);
  });

  it("shows no sort choice when the snapshot has no estimate", async () => {
    const panel = await openSources({ inputTokens: 1, outputTokens: 1, totalTokens: 2, costUsd: 0 });
    expect(panel.document.querySelector(".tcore-sources")!.textContent).toContain("No model-matched source estimate is available yet.");
    expect(panel.group()).toBeNull();
  });
});

describe("orderContextSources", () => {
  const ids = (sources: readonly EstimatedContextSource[]) => sources.map(source => source.id);

  it("sorts a copy and leaves the given list as it was", () => {
    const { sources } = inspectContext({ model: "model-a", provider: "test-provider", snapshot: usage(), reportedTokens: null });
    const before = ids(sources);
    expect(ids(orderContextSources(sources, "tokens"))).toEqual(["memory", "instructions", "mcp", "messages", "tools"]);
    expect(ids(orderContextSources(sources, "count"))).toEqual(["tools", "memory", "mcp", "messages", "instructions"]);
    expect(ids(orderContextSources(sources, "original"))).toEqual(before);
    expect(ids(sources)).toEqual(before);
  });

  it("orders by the exact estimate even where the shown numbers round to the same text", () => {
    const { sources } = inspectContext({ model: "model-a", provider: "test-provider", reportedTokens: null,
      snapshot: usage({ messageTokens: 5010, systemPromptTokens: 5020, mcpToolTokens: 5030 }) });
    expect(ids(orderContextSources(sources, "tokens")).slice(1, 4)).toEqual(["mcp", "instructions", "messages"]);
  });
});
