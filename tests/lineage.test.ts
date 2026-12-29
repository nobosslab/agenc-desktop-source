/**
 * pw-lineage: an agent's own sub-agents drawn in the chat (cards, the child
 * view), Core's spawned agents as children, and the lineage tree. Recorded
 * Claude Code and Codex streams (src/main/outsideAgents/chat/fixtures/
 * subagent-*.jsonl) replayed through the engines and the chat host, received
 * by the renderer's outside-turn store and drawn by the same Transcript.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { IpcEvent } from "../src/shared/types.js";
import type { WireChatTurn, WireChildPart } from "../src/shared/chatTurn.js";
import { readFixture } from "../src/main/outsideAgents/chat/fakeProcess.js";
import { codexReplay, hostRun } from "../src/main/outsideAgents/chat/replay.js";
import { FakeProcess } from "../src/main/outsideAgents/chat/fakeProcess.js";
import { outsideTurnView, reduceOutsideTurns, wireTurnsOf, type OutsideTurnsState } from "../src/renderer/src/outsideTurns.js";
import { Transcript } from "../src/renderer/src/components/Transcript.js";
import { StepList, timelineStepTitle } from "../src/renderer/src/components/TimelineWork.js";
import { ChildRow, childStateLabel, usageLine } from "../src/renderer/src/components/timeline/ChildCard.js";
import { timelinePlan, type TimelineStep } from "../src/renderer/src/timeline.js";
import { ChildView, childBlocks, childTurnOf } from "../src/renderer/src/components/timeline/ChildView.js";
import { LineagePanel, shortUsage } from "../src/renderer/src/components/LineagePanel.js";
import { childSessionAction, closeChild, findChild, openChild, openChildNow, registerChildSessionOpener, resetOpenChildForTest } from "../src/renderer/src/childView.js";
import { buildLineage, chatUsage, chatNodeId, lineageJobs, registerLineageJobs, type LineageChat, type LineageNode } from "../src/renderer/src/lineage.js";
import { coreChildOf, coreChildState, type ChatTurn, type ChildPart } from "../src/renderer/src/turnModel.js";
import type { ToolItem } from "../src/renderer/src/sessionProjection.js";

const FIXTURES = join(import.meta.dirname, "..", "src", "main", "outsideAgents", "chat", "fixtures");
const lines = (name: string) => readFixture(readFileSync(join(FIXTURES, name), "utf8"));
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

function paced(recorded: Record<string, unknown>[], ms: number) {
  return new FakeProcess((message, fake) => {
    if (message.type !== "user") return;
    void (async () => { for (const line of recorded) { fake.emit(line); await wait(ms); } })();
  });
}

function received(events: readonly IpcEvent[], sessionId: string): readonly WireChatTurn[] {
  let state: OutsideTurnsState = {};
  for (const event of events) state = reduceOutsideTurns(state, event);
  return wireTurnsOf(state[sessionId]);
}

function draw(turns: readonly WireChatTurn[], streaming = false): string {
  const view = outsideTurnView(turns, streaming, timelineStepTitle);
  return renderToStaticMarkup(createElement(Transcript, {
    items: view.items, streaming, sessionKey: "oa-test", cwd: "/work/project", turnStartedAt: 0, timeline: true,
    timelineTurns: view.turns,
  }));
}

const childOf = (turn: WireChatTurn) => turn.parts.find((part): part is WireChildPart => part.type === "child")!;

/** The rows of every work line of these turns (folds and groups, and the folds made for asks and sub-agents). */
function workSteps(turns: readonly WireChatTurn[], streaming = false): readonly TimelineStep[] {
  const view = outsideTurnView(turns, streaming, timelineStepTitle);
  const plan = timelinePlan(view.items, streaming, { keep: () => false, absorbed: new Set(), turns: view.turns, title: timelineStepTitle });
  return [...plan.blockAt.values(), ...plan.askFoldsBefore.values(), ...plan.foldsAfter.values()].flatMap(block => block.steps);
}

afterEach(() => resetOpenChildForTest());

describe("Claude Code's sub-agent in the main chat", async () => {
  const run = await hostRun("claude-code", paced(lines("subagent-claude-code.jsonl"), 6), "spawn");
  const live = received(run.events, run.sessionId);
  const html = draw(live);

  it("the renderer holds the turn the host kept, child and its timeline included", () => {
    expect(live).toEqual(run.turns);
    expect(childOf(live[0]!).turn?.parts.length).toBeGreaterThan(1);
  });

  it("puts the child in the turn's work, not a card: one row in place of its call, task once, state, Open", () => {
    // Owner 2026-11-18: no card under the turn, no repeated title, no usage noise.
    expect(html).not.toContain('data-timeline="child"');
    expect(html).not.toContain("tl-children");
    expect(html).not.toContain("not reported");
    expect(html).toContain("Ran 1 agent");
    const steps = workSteps(live);
    expect(steps.map(step => step.kind)).toEqual(["child"]);
    const row = renderToStaticMarkup(createElement(StepList, { steps, onOpenChild: () => {} }));
    expect(row.split('data-timeline="child"').length - 1).toBe(1);
    expect(row.split(">Read notes.txt first line<").length - 1).toBe(1);
    expect(row).toContain('data-child-state="done"');
    expect(row).toContain(">done<");
    expect(row).toContain(">Open<");
    expect(row).not.toMatch(/tokens|reported|tool use|kestrel|tl-agent-mark|general-purpose/);
  });

  it("opens the child's whole timeline with the same rows: its prompt, its Read, its result", () => {
    const part = childOf(live[0]!) as ChildPart;
    const view = renderToStaticMarkup(createElement(ChildView, { part, onClose: () => {} }));
    expect(view).toContain('data-timeline="child-view"');
    expect(view).toContain("Read notes.txt and reply with its first line only.");
    expect(view).toContain("ag-step");
    expect(view).toContain("notes.txt");
    expect(view).toContain("kestrel over the harbour");
    // One usage line: the child's, not a second "not reported" row from its turn.
    expect(view.split("tl-usage-mark").length - 1).toBe(1);
    const blocks = childBlocks(part, childTurnOf(part));
    expect(blocks.map(block => block.kind)).toEqual(["prompt", "steps"]);
  });

  it("finds the child to open by id, and the store follows open and close", () => {
    const view = outsideTurnView(live, false, timelineStepTitle);
    const part = childOf(live[0]!);
    expect(findChild(view.turns, part.id)?.task).toBe("Read notes.txt first line");
    expect(findChild(view.turns, "claude:nobody")).toBeNull();
    openChild("oa-test", part.id);
    expect(openChildNow()).toEqual({ sessionId: "oa-test", childId: part.id });
    closeChild();
    expect(openChildNow()).toBeNull();
  });

  it("while it runs, the row says so and its view shows the live step line", async () => {
    const running = run.events.flatMap(event => event.kind === "outside-turn" ? event.parts : [])
      .find((part): part is WireChildPart => part.type === "child" && part.state === "running" && part.step !== undefined)!;
    const row = renderToStaticMarkup(createElement(ChildRow, { part: running, onOpen: () => {} }));
    expect(row).toContain('data-child-state="running"');
    expect(row).toContain(">running<");
    expect(row).not.toContain("Reading notes.txt");
    expect(renderToStaticMarkup(createElement(ChildView, { part: running, onClose: () => {} }))).toContain("Reading notes.txt");
  });
});

describe("Codex's sub-agent in the main chat", async () => {
  const run = await hostRun("codex", codexReplay(lines("subagent-codex.jsonl")), "spawn");
  const html = draw(received(run.events, run.sessionId));

  it("folds the child that came without a call of the parent's before the answer, and the answer once", () => {
    expect(html).toContain("Ran 1 agent");
    expect(html).not.toContain('data-timeline="child"');
    expect(html.split("The first line is").length - 1).toBe(1);
    // The child's command is not one of the parent's steps.
    expect(html).not.toContain("head -n 1 notes.txt");
    const steps = workSteps(received(run.events, run.sessionId));
    expect(steps).toHaveLength(1);
    expect(steps[0]).toMatchObject({ kind: "child", part: { task: "read first line", state: "done" } });
    expect(steps[0]).not.toHaveProperty("item");
  });
});

describe("Core's spawned agents", () => {
  const tool = (agent: ToolItem["agent"], extra: Partial<ToolItem> = {}): ToolItem => ({
    kind: "tool", id: "t1", requestId: "call_9", toolName: "spawn_agent", input: { task_name: "check_tests", message: "Run the tests." },
    state: "done", settled: true, ...(agent !== undefined ? { agent } : {}), ...extra,
  } as ToolItem);

  it("becomes a child only once Core reported on it", () => {
    expect(coreChildOf(tool(undefined), false)).toBeNull();
    expect(coreChildOf({ ...tool({ status: "running" }), toolName: "exec_command" }, false)).toBeNull();
    expect(coreChildOf(tool({ status: "errored", consentOutcome: "consent_denied" }), false)).toBeNull();
    const child = coreChildOf(tool({ status: "completed", tokens: 1200, toolUses: 3, nickname: "Juanita", result: "All green.", model: "flash" }), false)!;
    expect(child).toMatchObject({ id: "core:call_9", task: "check tests", state: "done", result: "All green.", toolUses: 3,
      usage: { total: 1200, mark: "reported" }, agent: { kind: "agenc", name: "Juanita", model: "flash" } });
  });

  it("reads a finished child the way Core 0.19 reports it: idle, with its terminal reason", () => {
    // Recorded from Core 0.19.37 (Desktop review 2026-11-18): the last status of a child that answered.
    const finished = coreChildOf(tool({ status: "idle", toolUses: 1, tokens: 13973, nickname: "Wintermute",
      terminalReason: "completed", result: "The first line of README.md, verbatim: `# math lib`" }), false)!;
    expect(finished.state).toBe("done");
    expect(finished.stale).toBeUndefined();
    expect(childStateLabel(finished)).toBe("done");
    expect(coreChildOf(tool({ status: "idle", terminalReason: "step_limit" }), false)!.state).toBe("stopped");
    expect(coreChildOf(tool({ status: "idle", terminalReason: "parent_cancelled" }), false)!.state).toBe("stopped");
    expect(coreChildOf(tool({ status: "idle", terminalReason: "insufficient_funds" }), false)!.state).toBe("failed");
    expect(coreChildOf(tool({ status: "idle" }), false)!.state).toBe("done");
    expect(coreChildOf(tool({ status: "running", terminalReason: "" }), true)!.state).toBe("running");
  });

  it("is a row of its turn's work in place of its spawn call, while the turn runs and once it is done", () => {
    const user = { kind: "user", id: "u1", text: "Check the tests", delivery: "committed" } as const;
    const options = { keep: () => false, absorbed: new Set<string>() };
    const running = timelinePlan([user, tool({ status: "running" }, { state: "running", settled: false, turnId: "turn-1" })], true, options);
    expect([...running.blockAt.values()].flatMap(block => block.steps)).toMatchObject([{ kind: "child", id: "core:call_9", part: { state: "running" }, item: { requestId: "call_9" } }]);
    const done = [user, tool({ status: "completed", result: "All green." }, { turnId: "turn-1" }),
      { kind: "assistant", id: "a1", text: "The tests pass.", turnId: "turn-1" } as const,
      { kind: "turn-result", id: "r1", ok: true, text: "", turnId: "turn-1", stopReason: "completed", durationMs: 9000 } as const];
    const plan = timelinePlan(done, false, options);
    const fold = plan.blockAt.get("t1")!;
    expect(fold.steps.map(step => step.kind)).toEqual(["child"]);
    expect([...plan.cardsBefore.values()].flatMap(turn => turn.parts.filter(part => part.type === "child"))).toHaveLength(1);
    const html = renderToStaticMarkup(createElement(Transcript, { items: done, timeline: true, streaming: false, sessionKey: "s" }));
    expect(html).toContain("Ran 1 agent");
    expect(html).not.toContain('data-timeline="child"');
  });

  it("keeps a running swarm's work line in the chat while the ticker says the agents are working", () => {
    // The look's one-row live work rides on the ticker, which says "1 agent working" here and has no room for it.
    vi.stubGlobal("window", { agenc: { timeline: true }, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });
    try {
      const user = { kind: "user", id: "u1", text: "Check the changelog", delivery: "committed" } as const;
      const read = { kind: "tool", id: "t0", requestId: "call_0", toolName: "FileRead", input: { file_path: "/w/CHANGELOG.md" },
        state: "done", settled: true, turnId: "turn-1", output: "ok" } as ToolItem;
      const spawn = tool({ status: "running" }, { state: "running", settled: false, turnId: "turn-1" });
      const html = renderToStaticMarkup(createElement(Transcript, { items: [user, read, spawn], timeline: true, streaming: true, sessionKey: "s", turnStartedAt: Date.now() }));
      expect(html).toContain("1 agent working");
      expect(html).toContain('data-timeline="group"');
      expect(html).toContain("Read 1 file");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("keeps a running turn's child with no call under the turn's newest item, never above the person's message", () => {
    const child: ChildPart = { type: "child", id: "codex:x", callId: "nowhere", agent: { kind: "codex" }, task: "read first line", state: "running", usage: { mark: "missing" } };
    const user = { kind: "user", id: "u1", text: "Spawn one", delivery: "committed" } as const;
    const turn: ChatTurn = { id: "turn-x", source: "outside", parts: [child], span: [], user, running: true, lastItemId: "u1", usage: { mark: "missing" } } as unknown as ChatTurn;
    const plan = timelinePlan([user], true, { keep: () => false, absorbed: new Set(), turns: [turn] });
    expect(plan.askFoldsBefore.size).toBe(0);
    expect(plan.foldsAfter.get("u1")?.steps).toEqual([{ kind: "child", id: "codex:x", part: child }]);
  });

  it("says no more updates for a child still running when its turn ended", () => {
    const stale = coreChildOf(tool({ status: "running" }), false)!;
    expect(stale.stale).toBe(true);
    expect(childStateLabel(stale)).toBe("no updates");
    expect(coreChildOf(tool({ status: "running" }), true)!.stale).toBeUndefined();
    expect(["pendingInit", "completed", "errored", "shutdown", "waiting", "?"].map(word => coreChildState(word)))
      .toEqual(["running", "done", "failed", "stopped", "waiting", null]);
  });

  it("opens a Core child's own chat from its child view, only when the app lists that session", () => {
    const child = coreChildOf(tool({ status: "completed", threadId: "agent-7" }), false)!;
    expect(child.sessionId).toBe("agent-7");
    const opened: string[] = [];
    registerChildSessionOpener(id => id === "agent-7" ? () => { opened.push(id); } : null);
    try {
      const html = renderToStaticMarkup(createElement(ChildView, { part: child, onClose: () => {} }));
      expect(html).toContain(">Open chat<");
      expect(html).toContain("Run the tests.");
      childSessionAction("agent-7")?.();
      expect(opened).toEqual(["agent-7"]);
      expect(childSessionAction("agent-8")).toBeNull();
      const other = renderToStaticMarkup(createElement(ChildView, { part: { ...child, sessionId: "agent-8" }, onClose: () => {} }));
      expect(other).not.toContain("Open chat");
    } finally {
      registerChildSessionOpener(null);
    }
  });

  it("marks missing usage as not reported, never zero", () => {
    expect(usageLine({ mark: "missing" })).toEqual({ text: "Tokens not reported", mark: "not reported" });
    expect(usageLine({ total: 0, mark: "reported" }).text).toBe("0 tokens");
  });
});

describe("the lineage tree", () => {
  const chats: LineageChat[] = [
    { sessionId: "root", title: "Root chat", agentKind: "agenc", running: false, startedAt: 1 },
    { sessionId: "fork", title: "A fork", agentKind: "agenc", running: false, startedAt: 2 },
    { sessionId: "moved", title: "Moved to Codex", agentKind: "codex", running: true, startedAt: 3 },
    { sessionId: "other", title: "Unrelated", agentKind: "agenc", running: false },
  ];
  const edges = { fork: { parent: "root", relation: "fork" as const }, moved: { parent: "fork", relation: "transfer" as const } };
  const child: WireChildPart = {
    type: "child", id: "claude:t1", callId: "t1", agent: { kind: "claude-code" }, task: "Look", state: "done",
    usage: { total: 900, mark: "reported" },
    turn: { id: "claude:t1", source: "outside", agent: { kind: "claude-code" }, startedAt: 0, usage: { mark: "missing" }, parts: [
      { type: "child", id: "claude:t2", callId: "t2", agent: { kind: "claude-code" }, task: "Deeper", state: "running", usage: { mark: "missing" } },
    ] },
  };
  const turn = { id: "turn1", source: "outside", parts: [child], span: [], running: false, lastItemId: "x", end: { state: "done" },
    usage: { input: 100, output: 20, mark: "reported" } } as unknown as ChatTurn;

  it("walks up to the root and down to forks, transfers, children and grandchildren, from any chat in it", () => {
    for (const focus of ["root", "fork", "moved"]) {
      const rows = buildLineage({ focus, chats, edges, turns: { fork: [turn] } });
      expect(rows.map(row => `${row.depth}:${row.node.kind}:${row.node.title}`)).toEqual([
        "0:chat:Root chat", "1:fork:A fork", "2:child:Look", "3:child:Deeper", "2:transfer:Moved to Codex",
      ]);
    }
    expect(buildLineage({ focus: "other", chats, edges, turns: {} }).map(row => row.node.title)).toEqual(["Unrelated"]);
    expect(buildLineage({ focus: "gone", chats, edges, turns: {} })).toEqual([]);
  });

  it("gives each node its id, parent, open target, state and marked usage", () => {
    const rows = buildLineage({ focus: "fork", chats, edges, turns: { fork: [turn] } });
    const byTitle = Object.fromEntries(rows.map(row => [row.node.title, row.node]));
    expect(byTitle["A fork"]).toMatchObject({ id: "chat:fork", parentId: "chat:root", rootId: "chat:root", open: { kind: "chat", sessionId: "fork" },
      usage: { input: 100, output: 20, mark: "reported" } });
    expect(byTitle["Look"]).toMatchObject({ id: "claude:t1", parentId: "chat:fork", open: { kind: "child", sessionId: "fork", childId: "claude:t1" },
      usage: { total: 900, mark: "reported" } });
    expect(byTitle["Deeper"]).toMatchObject({ parentId: "claude:t1", state: "running", usage: { mark: "missing" } });
    expect(byTitle["Moved to Codex"]).toMatchObject({ state: "running", usage: { mark: "missing" } });
    expect(byTitle["Root chat"]!.parentId).toBeNull();
  });

  it("never loops on a bad edge", () => {
    const rows = buildLineage({ focus: "root", chats, edges: { root: { parent: "fork", relation: "fork" }, fork: { parent: "root", relation: "fork" } }, turns: {} });
    expect(rows.length).toBeGreaterThan(0);
    expect(new Set(rows.map(row => row.node.id)).size).toBe(rows.length);
  });

  it("puts pw-delegate's jobs under the node that hired them, or the root", () => {
    const job = (id: string, parentId: string): LineageNode => ({ id, kind: "job", parentId, rootId: "", title: id, agent: { kind: "market" },
      state: "running", usage: { costUsd: 0.2, mark: "missing", costMark: "reported" }, open: { kind: "job", jobId: id } });
    registerLineageJobs(ids => ids.includes("fork") ? [job("job:a", "claude:t1"), job("job:b", "chat:nowhere")] : []);
    const jobs = lineageJobs(["root", "fork"]);
    registerLineageJobs(null);
    const rows = buildLineage({ focus: "root", chats, edges, turns: { fork: [turn] }, jobs });
    const a = rows.find(row => row.node.id === "job:a")!;
    const b = rows.find(row => row.node.id === "job:b")!;
    expect(a.node.parentId).toBe("claude:t1");
    expect(a.depth).toBe(3);
    expect(b.node.parentId).toBe(chatNodeId("root"));
    expect(lineageJobs(["fork"])).toEqual([]);
  });

  it("sums a chat's usage as reported only when every counted turn was", () => {
    expect(chatUsage(undefined)).toEqual({ mark: "missing" });
    const estimated = { ...turn, usage: { input: 5, output: 5, mark: "estimated" } } as unknown as ChatTurn;
    expect(chatUsage([turn, estimated])).toMatchObject({ input: 105, output: 25, mark: "estimated" });
  });

  it.each([
    [999_900, "999.9k"],
    [999_949, "999.9k"],
    [999_950, "1.0M"],
    [999_999, "1.0M"],
    [1_000_000, "1.0M"],
  ] as const)("uses the rounded unit for %i lineage tokens", (total, label) => {
    expect(shortUsage({ usage: { total, mark: "reported" } })).toBe(`${label} tokens · reported`);
  });

  it("keeps the marks and cost on a rounded sum and leaves missing usage alone", () => {
    expect(shortUsage({ usage: { input: 999_900, output: 99, mark: "estimated", costUsd: 1.25, costMark: "reported" } }))
      .toBe("1.0M tokens · estimated · $1.25 reported");
    expect(shortUsage({ usage: { mark: "missing" } })).toBe("not reported");
  });

  it("draws the panel: one row per node, indented, current marked, usage with its mark", () => {
    const rows = buildLineage({ focus: "fork", chats, edges, turns: { fork: [turn] } });
    const html = renderToStaticMarkup(createElement(LineagePanel, { rows, focusId: "fork", onOpen: () => {}, onClose: () => {} }));
    expect(html.split('class="lineage-row"').length - 1).toBe(5);
    expect(html).toMatch(/aria-current="true"[^>]*title="A fork"/);
    expect(html).toContain(">fork<");
    expect(html).toContain(">moved<");
    expect(html).toContain(">sub-agent<");
    expect(html).toContain("900 tokens · reported");
    expect(html).toContain("120 tokens · reported");
    expect(html).toContain("not reported");
    expect(html).toContain("width:32px");
    expect(shortUsage({ usage: { input: 1500, output: 500, mark: "estimated" } })).toBe("2.0k tokens · estimated");
    expect(shortUsage({ usage: { input: 68000, output: 400, costUsd: 0.0087, costMark: "estimated", mark: "reported" } }))
      .toBe("68.4k tokens · reported · $0.0087 estimated");
  });
});
