/**
 * Session context for an outside agent's chat with the timeline switch on:
 * the numbers its CLI reported, from recordings replayed through the engine
 * and the chat host, drawn by the real panel. Core chats keep their panel.
 */
import { readFileSync } from "node:fs";
import { createElement, type ComponentProps, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("react-dom", async original => ({
  ...await original<typeof import("react-dom")>(),
  createPortal: (node: ReactNode) => node,
}));

import { TokenCorePanel } from "../src/renderer/src/components/SessionContextPanel.js";
import { outsideUsageView } from "../src/renderer/src/outsideUsageView.js";
import { OutsideChatHost } from "../src/main/outsideAgents/chat/chatHost.js";
import { AcpEngine } from "../src/main/outsideAgents/chat/acpEngine.js";
import { ClaudeEngine } from "../src/main/outsideAgents/chat/claudeEngine.js";
import { CodexEngine } from "../src/main/outsideAgents/chat/codexEngine.js";
import { readFixture } from "../src/main/outsideAgents/chat/fakeProcess.js";
import { acpReplay, claudeReplay, codexReplay } from "../src/main/outsideAgents/chat/replay.js";
import type { OutsideAgentEngine } from "../src/main/outsideAgents/chat/engine.js";
import { codexAccountWindows } from "../src/main/outsideAgents/chat/planLimits.js";
import type { OutsideChatUsage, PlanWindow } from "../src/shared/chatUsage.js";
import { agentLabel, type OutsideAgentId } from "../src/shared/outsideAgents.js";
import type { IpcEvent } from "../src/shared/types.js";

type Line = Record<string, any>;
const fixture = (name: string): Line[] => readFixture(readFileSync(new URL(`../src/main/outsideAgents/chat/fixtures/${name}`, import.meta.url), "utf8"));

async function recorded(harness: OutsideAgentId, engine: () => OutsideAgentEngine, prompts: readonly string[]) {
  const events: IpcEvent[] = [];
  const host = new OutsideChatHost({ push: event => events.push(event), storePath: null, timeline: true, flushMs: 5, engine });
  const { sessionId } = host.create({ harness, cwd: "/work/project" });
  for (const [n, content] of prompts.entries()) {
    await host.prompt({ sessionId, content, operationId: `op-${n}`, clientMessageId: `cm-${n}` });
    for (let wait = 0; wait < 400 && events.filter(event => event.kind === "turn-result").length <= n; wait += 1) {
      await new Promise(resolve => setTimeout(resolve, 5));
    }
  }
  const state = host.state(sessionId)!;
  await host.dispose();
  return state;
}

const codex = await recorded("codex", () => new CodexEngine({ spawn: async () => codexReplay(fixture("codex-app-server.jsonl")),
  cwd: "/work/project", externallySandboxed: true, clientVersion: "0" }), ["first", "second"]);
const claude = await recorded("claude-code", () => new ClaudeEngine({ spawn: async () => claudeReplay(fixture("claude-stream-json.jsonl")) }), ["first", "second"]);
const opencode = await recorded("opencode", () => new AcpEngine({ timeline: true, harness: "opencode", label: "OpenCode", cwd: "/work/project", clientVersion: "0",
  spawn: async () => ({ process: acpReplay(fixture("acp-opencode-turn.jsonl")), mcpServers: [] }) }), ["steps"]);
// Codex's own account answer, as recorded (the picker's Usage row shows the same).
const codexWindows = codexAccountWindows(fixture("codex-usage.jsonl")[0]!.result);

const base: ComponentProps<typeof TokenCorePanel> = {
  sessionId: "oa-chat-test", connectionGeneration: 0, model: null, provider: null, modelLabel: "Unknown model", providerLabel: "Unknown provider",
  reportedContextTokens: null, lastUsage: null, lastTurnModels: [], spend: null, running: false, liveOutputTokens: 0, pinned: true,
  onTogglePinned: () => {}, onOpenActivity: () => {}, onClose: () => {}, onUsageSnapshot: () => {},
};

/** The panel as App.tsx gives it an outside agent's chat (outsideContextProps). */
function outsidePanel(harness: OutsideAgentId, state: { usage?: OutsideChatUsage; reportedModel: string | null; contextUsage?: unknown },
  windows: readonly PlanWindow[] = [], extra: Partial<ComponentProps<typeof TokenCorePanel>> = {}): string {
  return text(renderToStaticMarkup(createElement(TokenCorePanel, { ...base, provider: harness, model: state.reportedModel,
    providerLabel: agentLabel(harness), modelLabel: state.reportedModel ?? "Your own setting",
    chatContext: (state.contextUsage ?? null) as never, outsideUsage: state.usage ?? null, planWindows: windows, ...extra })));
}

/** Visible text, one space between elements, with attribute values kept apart for title checks. */
function text(markup: string): string {
  return markup.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
}
const count = (haystack: string, needle: string) => haystack.split(needle).length - 1;

beforeEach(() => {
  vi.stubGlobal("window", { agenc: { platform: "darwin", timeline: true } });
  vi.stubGlobal("document", { body: {} });
  vi.useFakeTimers({ now: new Date("2026-11-18T12:00:00Z"), toFake: ["Date"] });
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

const CORE_ONLY = ["Token activity", "Estimated sources", "Not available", "Not measured", "Model attribution", "lower bound", "observed"];

describe("a Codex chat", () => {
  const panel = () => outsidePanel("codex", codex, codexWindows);

  it("shows the model Codex reported, for the last turn and by model", () => {
    expect(panel()).toContain("Last completed turn gpt 6 astra");
    expect(panel()).toContain("Usage by model 1 model gpt 6 astra 2 turns 149.2k tokens");
  });

  it("shows the session totals and turn count from the chat's record, cached input and the cache hit rate", () => {
    expect(panel()).toContain("Session total 2 turns Input 149.1k Cached input 131.5k Output 151 Total tokens 149.2k");
    expect(panel()).toContain("Input 30.1k Cached input 30.0k Output 7 Total tokens 30.1k");
    // 131,456 of 149,091 prompt tokens came from Codex's cache.
    expect(panel()).toContain("Cache hit rate 88.2%");
  });

  it("says once that Codex reports no cost, and shows its account windows", () => {
    expect(count(panel(), "Estimated cost")).toBe(1);
    expect(panel()).toContain("Estimated cost Not reported");
    expect(count(panel(), "Not reported")).toBe(1);
    expect(panel()).toContain("Account usage 7 day 15% used Resets");
    // The chat look's footer: Done and no sentence (product decision, 2026-11-18: no helper sentences).
    expect(panel()).toMatch(/ Done$/);
    expect(panel()).not.toContain("Cumulative");
  });

  it("has none of Core's own controls or fillers", () => {
    for (const word of CORE_ONLY) expect(panel(), word).not.toContain(word);
  });

  it("drops an account window whose reset has passed, as the picker does", () => {
    vi.setSystemTime(new Date(codexWindows[0]!.resetsAt! + 1000));
    expect(panel()).not.toContain("Account usage 7 day");
    expect(panel()).toContain("Account usage Not reported");
  });

  it("keeps every account window when one has a reset time no Date can hold", () => {
    const later = Date.UTC(2026, 10, 25, 8);
    for (const resetsAt of [Infinity, 8.64e15 + 1]) {
      const shown = outsidePanel("codex", codex, [
        { id: "bad", label: "5 hour", usedPercent: 40, resetsAt }, { id: "good", label: "30 day", usedPercent: 20, resetsAt: later }]);
      expect(shown, String(resetsAt)).toContain("Account usage 5 hour 40% used Reset not reported 30 day 20% used Resets Nov");
    }
  });
});

describe("a Claude Code chat", () => {
  const panel = () => outsidePanel("claude-code", claude);

  it("shows Claude Code's own cost for the last turn and the session, as its estimate", () => {
    expect(panel()).toContain("Last completed turn opus 5.5 Input 33.0k Cached input 32.9k Output 34 Total tokens 33.0k Estimated cost $0.0082");
    expect(panel()).toContain("Session total 2 turns Input 129.0k Cached input 107.4k Output 358 Total tokens 129.4k Estimated cost $0.2016");
    expect(count(panel(), "Estimated cost")).toBe(2);
    const markup = renderToStaticMarkup(createElement(TokenCorePanel, { ...base, provider: "claude-code", model: claude.reportedModel,
      providerLabel: "Claude Code", modelLabel: "opus 5.5", chatContext: null, outsideUsage: claude.usage ?? null, planWindows: [] }));
    expect(markup).toContain('title="Claude Code&#x27;s own estimate"');
  });

  it("shows its model's tokens and cost, the cache hit rate, and says once it gave no account windows", () => {
    expect(panel()).toContain("Usage by model 1 model opus 5.5 2 turns 129.4k tokens · $0.2016");
    expect(panel()).toContain("Cache hit rate 83.2%");
    expect(panel()).toContain("Account usage Not reported");
    expect(count(panel(), "Not reported")).toBe(1);
    for (const word of CORE_ONLY) expect(panel(), word).not.toContain(word);
  });

  it("leaves every cost out when the person hides costs", () => {
    const hidden = outsidePanel("claude-code", claude, [], { showCost: false });
    expect(hidden).not.toContain("Estimated cost");
    expect(hidden).not.toContain("$");
    expect(hidden).toContain("Total tokens 129.4k");
  });
});

describe("an ACP chat (OpenCode)", () => {
  it("shows what OpenCode counted, the cache it kept apart included, its own cost, and says once it gave no account windows", () => {
    const panel = outsidePanel("opencode", opencode);
    expect(panel).toContain("Last completed turn opencode/big pickle Input 8.7k Cached input 8.2k Output 14 Total tokens 8.7k Estimated cost $0.0000");
    expect(panel).toContain("Session total 1 turn");
    expect(panel).toContain("Cache hit rate 93.8%");
    expect(panel).toContain("Account usage Not reported");
    expect(count(panel, "Not reported")).toBe(1);
  });
});

describe("what the view says when the CLI reports little", () => {
  const view = (usage: OutsideChatUsage | null, options: Partial<Parameters<typeof outsideUsageView>[1]> = {}) =>
    outsideUsageView(usage, { running: false, showCost: true, windows: [], ...options });

  it("before the first turn ends: nothing claimed, nothing not reported", () => {
    const panel = outsidePanel("codex", { reportedModel: null, usage: { turns: 0, counted: 0, total: {}, models: [] } });
    expect(panel).toContain("No turn has ended yet.");
    expect(panel).not.toContain("Not reported");
    expect(panel).not.toContain("Last completed turn");
  });

  it("an agent that never counts tokens: the turn count, and one line saying so", () => {
    const panel = outsidePanel("grok", { reportedModel: "grok-4.6", usage: { turns: 3, counted: 0, total: {}, models: [], last: { total: {}, models: [] } } });
    expect(panel).toContain("Session total 3 turns Tokens Not reported");
    expect(count(panel, "Not reported")).toBe(1);
    expect(panel).not.toContain("Last completed turn");
    expect(panel).not.toContain("Usage by model");
  });

  it("partial sums read as lower bounds; turns without a report are said", () => {
    const result = view({ turns: 3, counted: 2, total: { input: 900, output: 30, cached: 400, costUsd: 0.01 }, cacheInput: 500,
      cachePartial: true, costPartial: true, costSource: "Pi's own estimate", models: [{ model: "glm-5", turns: 2, input: 900, output: 30 }],
      last: { total: {}, models: [] }, uncounted: true });
    expect(result.session?.caption).toBe("3 turns · 2 reported · lower bound");
    expect(result.session?.rows).toEqual([
      { label: "Input", value: "≥ 900" }, { label: "Cached input", value: "≥ 400" }, { label: "Output", value: "≥ 30" },
      { label: "Total tokens", value: "≥ 930" }, { label: "Estimated cost", value: "≥ $0.0100", title: "Pi's own estimate" },
    ]);
    expect(result.last).toEqual({ caption: "Model not reported", title: "", rows: [{ label: "Tokens", value: "Not reported" }] });
    // The hit rate is over the prompt tokens that came with a cache count.
    expect(result.facts[0]).toMatchObject({ label: "Cache hit rate", value: "80.0%" });
  });

  it("a turn under way: what the CLI reported so far, or when it settles", () => {
    expect(view({ turns: 1, counted: 1, total: { input: 10, output: 1 }, models: [], live: { input: 1200, output: 30 } }, { running: true }).live)
      .toBe("Turn in progress · this turn so far: 1.2k input / 30 output tokens");
    expect(view({ turns: 0, counted: 0, total: {}, models: [] }, { running: true }).live)
      .toBe("Turn in progress");
  });

  it("never rounds a reported cost down to a zero", () => {
    const result = view({ turns: 1, counted: 1, total: { input: 40, output: 2, costUsd: 0.00004 }, models: [],
      last: { total: { input: 40, output: 2, costUsd: 0.00004 }, models: [] } });
    expect(result.session?.rows.at(-1)).toEqual({ label: "Estimated cost", value: "< $0.0001" });
    expect(view({ turns: 1, counted: 1, total: { input: 0, output: 0, costUsd: 0 }, models: [] }).session?.rows.at(-1))
      .toEqual({ label: "Estimated cost", value: "$0.0000" });
  });

  it("names tokens no model was given for", () => {
    const result = view({ turns: 2, counted: 2, total: { input: 300, output: 10 }, models: [
      { model: "gpt-6-luna", turns: 1, input: 200, output: 5 }, { turns: 0, input: 100, output: 5 }] });
    expect(result.models.map(row => `${row.label} (${row.detail}): ${row.value}`)).toEqual(["gpt 6 luna (1 turn): 205 tokens", "Model not reported (): 105 tokens"]);
    expect(result.modelSummary).toBe("1 model");
    expect(view({ turns: 1, counted: 1, total: { input: 9, output: 1 }, models: [{ turns: 1, input: 9, output: 1 }] }).modelSummary).toBe("Not reported");
  });
});

describe("Core chats and the switch off", () => {
  const corePanel = (extra: Partial<ComponentProps<typeof TokenCorePanel>> = {}) => renderToStaticMarkup(createElement(TokenCorePanel, {
    ...base, model: "gpt-6", provider: "openai", lastUsage: { inputTokens: 1200, outputTokens: 50, totalTokens: 1250, costUsd: 0, costKnown: false },
    spend: { inputTokens: 1200, outputTokens: 50, totalTokens: 1250, costUsd: 0, costKnown: false, turns: 1, turnsKnown: false, totalsKnown: false,
      modelUsage: [], unattributedTokens: 1250 } as never, ...extra }));
  const HELPERS = ["Current context and usage across this session.", "Last model call, input + output", "Waiting for this model's measurement",
    "Inventory estimates", "Model attribution not available", "All models · completed usage", "Available history · lower bound",
    "Switching models does not reset session totals.", "Usage is cumulative. Context belongs to the selected model.", "refreshed every 5 s",
    "Final usage settles when the turn ends."];

  it("keep Core's panel: its rows, Token activity and Done, with no helper sentences in the chat look", () => {
    const core = text(corePanel());
    expect(core).toContain("Token activity");
    expect(core).toContain("Estimated sources");
    expect(core).toMatch(/Token activity Done$/);
    for (const helper of HELPERS) expect(core, helper).not.toContain(helper);
    const live = text(corePanel({ running: true }));
    expect(live).toMatch(/Turn in progress · ~0 output tokens streamed (?!\.)/);
    for (const helper of HELPERS) expect(live, helper).not.toContain(helper);
    expect(core).not.toContain("Cumulative, as");
    expect(core).not.toContain("Account usage");
  });

  it("draw Usage by model with the look's chevron after its count, not the system triangle", () => {
    const markup = corePanel();
    expect(markup).toMatch(/<details class="tcore-model-usage tcore-look-disclosure"><summary><span class="tcore-look-disclosure-label">Usage by model<\/span><span>0 identified<\/span><svg [^>]*class="ag-chevron /);
    const css = readFileSync(new URL("../src/renderer/src/look/lead.css", import.meta.url), "utf8");
    expect(css).toMatch(/:root\.tl-look \.tcore \.tcore-look-disclosure > summary::-webkit-details-marker \{ display: none; \}/);
  });

  it("keep every sentence and the plain disclosure with the switch off", () => {
    vi.stubGlobal("window", { agenc: { platform: "darwin", timeline: false } });
    const markup = corePanel();
    const core = text(markup);
    for (const helper of ["Current context and usage across this session.", "Model attribution not available",
      "Available history · lower bound", "Switching models does not reset session totals.", "Usage is cumulative. Context belongs to the selected model."]) {
      expect(core, helper).toContain(helper);
    }
    expect(markup).toContain('<details class="tcore-model-usage"><summary>Usage by model <span>0 identified</span></summary>');
    expect(markup).not.toContain("ag-chevron");
  });

  it("App gives the chat host's record only to an outside agent's chat with the switch on", () => {
    const app = readFileSync(new URL("../src/renderer/src/App.tsx", import.meta.url), "utf8");
    expect(app).toContain("outsideUsage: chat?.usage ?? null, planWindows: chat?.planWindows ?? []");
    expect(app).toContain("timelineEnabled() && activeSession.outsideAgent !== undefined ? outsideContextProps(");
  });
});
