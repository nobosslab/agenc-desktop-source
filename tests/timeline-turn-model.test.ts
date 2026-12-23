/**
 * Timeline phases 2 and 3: the turn model on real Core streams, recorded from
 * the built app with its own Core 0.19.18 on DeepSeek Flash
 * (scripts/timeline-e2e/drive2.mjs, AGENC_DESKTOP_TURN_RECORD). The "on"
 * stream ran with AGENC_DESKTOP_TIMELINE=1: a to-do list, reads, a picture
 * opened, commands, an edit, a refused command, then a second turn stopped
 * with the Stop button. The "off" stream is the same turn with the switch off.
 */

import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { IpcEvent, UsageInfo } from "../src/shared/types.js";
import { createRendererState, rendererReducer, type RendererState } from "../src/renderer/src/store.js";
import { materializeTranscript, type ToolItem, type TranscriptItem } from "../src/renderer/src/sessionProjection.js";
import {
  EMPTY_EXTRAS,
  STEP_OUTPUT_CAP,
  isTimelineOnlyEvent,
  reduceTurnExtras,
  type ExtrasState,
  type SessionExtras,
  type TurnExtra,
} from "../src/renderer/src/turnExtras.js";
import {
  buildChatTurns,
  changesOfTool,
  changesPart,
  createTurnModelCache,
  lineDiff,
  reportedExitCode,
  turnEndOf,
  turnUsageOf,
  type ChatTurn,
  type ReasoningPart,
  type StepPart,
} from "../src/renderer/src/turnModel.js";
import { stepLabel } from "../src/renderer/src/components/ActivityGroup.js";
import { ChangesCard } from "../src/renderer/src/components/timeline/ChangesCard.js";
import { changesForCall } from "../src/renderer/src/components/GitDiffPane.js";
import { Transcript } from "../src/renderer/src/components/Transcript.js";
import { stepTime } from "../src/renderer/src/components/TimelineWork.js";
import { inspectTurnNotification, toUiTurnEventFromNotification } from "../src/main/turn-notification.js";

interface Replay {
  readonly state: RendererState;
  readonly extras: ExtrasState;
  readonly sessionId: string;
  readonly items: readonly TranscriptItem[];
}

function replay(name: string, upTo = Number.POSITIVE_INFINITY): Replay {
  const lines = readFileSync(`tests/fixtures/timeline2/${name}.jsonl`, "utf8").trim().split("\n")
    .map((line) => JSON.parse(line) as { at: number; ipc?: IpcEvent });
  let state = createRendererState({});
  let extras: ExtrasState = {};
  let seen = 0;
  for (const line of lines) {
    if (line.ipc === undefined) continue;
    if (seen >= upTo) break;
    seen += 1;
    state = rendererReducer(state, { type: "ipc", event: line.ipc, receivedAt: line.at });
    extras = reduceTurnExtras(extras, line.ipc, line.at);
  }
  const sessionId = Object.keys(state.sessions)[0]!;
  return { state, extras, sessionId, items: materializeTranscript(state.sessions[sessionId]!) };
}

const CWD = "/work/math-project";
const build = (run: Replay, streaming = false, cache = createTurnModelCache()): readonly ChatTurn[] =>
  buildChatTurns(run.items, streaming, run.extras[run.sessionId] ?? EMPTY_EXTRAS, { title: stepLabel, cache, cwd: CWD });
const steps = (turn: ChatTurn): StepPart[] => turn.parts.filter((part): part is StepPart => part.type === "step");

describe("turn model on a recorded Core stream (switch on)", () => {
  const run = replay("core-0.19.18-on");
  const turns = build(run);
  const [first, second] = turns;

  it("splits the chat into its two turns and says how each ended", () => {
    expect(turns).toHaveLength(2);
    expect(first!.end).toEqual({ state: "done" });
    expect(second!.end).toEqual({ state: "stopped", by: "user" });
    expect(first!.running).toBe(false);
    expect(first!.parts[0]).toMatchObject({ type: "message", role: "user" });
    const answer = first!.parts.filter((part) => part.type === "message" && part.role === "agent").at(-1);
    expect(answer).toMatchObject({ final: true });
    expect(answer?.type === "message" && answer.text).toMatch(/subtract/i);
  });

  it("makes one step per tool call, with its kind and Core's wall time", () => {
    const list = steps(first!);
    expect(list.map((step) => step.tool)).toEqual([
      "system.searchTools", "system.searchTools", "TodoWrite", "exec_command", "FileRead", "FileRead", "FileRead",
      "exec_command", "TodoWrite", "apply_patch", "exec_command", "exec_command", "TodoWrite",
    ]);
    expect(list.filter((step) => step.kind === "command")).toHaveLength(4);
    expect(list.filter((step) => step.kind === "read").map((step) => step.target)).toEqual(["README.md", "src/math.js", "assets/logo.png"]);
    expect(list.find((step) => step.tool === "apply_patch")?.kind).toBe("edit");
    // Every completion of this Core carried durationMs.
    expect(list.every((step) => typeof step.durationMs === "number")).toBe(true);
    // The refused shell write failed; its result is the refusal, shown as words.
    const refused = list.find((step) => step.target?.startsWith("mkdir -p .agenc"));
    expect(refused?.state).toBe("failed");
    expect(refused?.output).toMatch(/protected paths/);
  });

  it("keeps Core's thinking as parts in order, without the repeated whole block", () => {
    const reasoning = first!.parts.filter((part): part is ReasoningPart => part.type === "reasoning");
    expect(reasoning.length).toBeGreaterThan(1);
    const texts = reasoning.map((part) => part.text);
    expect(new Set(texts).size).toBe(texts.length);
    const order = reasoning.map((part) => part.afterTools);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    for (const part of reasoning) expect(part.preview.length).toBeLessThanOrEqual(140);
  });

  it("draws the to-do list as the turn's plan", () => {
    const plans = first!.parts.filter((part) => part.type === "plan");
    expect(plans).toHaveLength(1);
    const plan = plans[0]!;
    expect(plan.type === "plan" && plan.origin).toBe("todo");
    expect(plan.type === "plan" && plan.steps.length).toBeGreaterThanOrEqual(3);
  });

  it("lists the files the tools changed, with line counts and a diff, from tool calls", () => {
    const changes = first!.parts.find((part) => part.type === "changes");
    expect(changes).toMatchObject({ from: "tools", files: [{ path: "src/math.js", op: "update", added: 1, removed: 1 }] });
    expect(changes?.type === "changes" && changes.diff).toContain("-  return a - b;");
    expect(changes?.type === "changes" && changes.diff).toContain("+  return a + b;");
  });

  it("puts the picture a tool opened on the turn's strip, as a path from the project", () => {
    const opened = first!.parts.filter((part) => part.type === "media");
    expect(opened).toEqual([{ type: "media", id: `media-opened-${first!.id}`, paths: [`${CWD}/assets/logo.png`], origin: "opened" }]);
  });

  it("marks usage reported from the provider's own counts, with no cost it did not report", () => {
    expect(first!.usage.mark).toBe("reported");
    expect(first!.usage.input).toBeGreaterThan(0);
    expect(first!.usage.output).toBeGreaterThan(0);
    expect(first!.usage.costUsd).toBeUndefined();
    expect(second!.usage.mark).toBe("reported");
  });

  it("shows what the stopped command printed, and the exit status Core reported", () => {
    const [command] = steps(second!);
    expect(command?.kind).toBe("command");
    // Core's note already carries what was printed, so it is shown once.
    expect(command?.output).toMatch(/^Command started\. Cancellation was requested/);
    expect(command?.output).toContain("tick 1\ntick 2");
    expect(command?.output?.match(/tick 1/g)).toHaveLength(1);
    expect(command?.exitCode).toBe(143);
  });

  it("builds a closed turn once and reuses it", () => {
    const cache = createTurnModelCache();
    const once = build(run, false, cache);
    const twice = build(run, false, cache);
    expect(twice[0]).toBe(once[0]);
    expect(twice[1]).toBe(once[1]);
    // New extras for the second turn leave the first one alone.
    const session = run.extras[run.sessionId]!;
    const key = session.alias[second!.result!.turnId!]!;
    const changed: SessionExtras = { ...session, turns: { ...session.turns, [key]: { ...session.turns[key]!, endedAt: 1 } } };
    const third = buildChatTurns(run.items, false, changed, { title: stepLabel, cache, cwd: CWD });
    expect(third[0]).toBe(once[0]);
    expect(third[1]).not.toBe(once[1]);
  });

  it("while the turn runs: no end, no usage, the running step and the live group", () => {
    // Up to just after the stopped turn's command started.
    const lines = readFileSync("tests/fixtures/timeline2/core-0.19.18-on.jsonl", "utf8").trim().split("\n").map((l) => JSON.parse(l));
    const ipc = lines.filter((line) => line.ipc !== undefined);
    const cut = ipc.findIndex((line) => line.ipc.kind === "turn-event" && line.ipc.event.type === "tool_output" &&
      String(line.ipc.event.chunk).startsWith("tick 1"));
    const partial = replay("core-0.19.18-on", cut + 1);
    const live = build(partial, true);
    const last = live.at(-1)!;
    expect(last.running).toBe(true);
    expect(last.end).toBeUndefined();
    expect(last.usage).toEqual({ mark: "missing" });
    const [running] = steps(last);
    expect(running?.state).toBe("running");
    expect(running?.output).toBe("tick 1\n");
  });
});

describe("the same turn with the switch off", () => {
  const run = replay("core-0.19.18-off");

  it("sends no timeline events and no step times", () => {
    const lines = readFileSync("tests/fixtures/timeline2/core-0.19.18-off.jsonl", "utf8").trim().split("\n").map((l) => JSON.parse(l));
    const events = lines.flatMap((line) => (line.ipc?.kind === "turn-event" ? [line.ipc.event] : []));
    expect(events.filter(isTimelineOnlyEvent)).toEqual([]);
    expect(events.some((event) => "durationMs" in event)).toBe(false);
  });

  it("renders no timeline markup", () => {
    const html = renderToStaticMarkup(createElement(Transcript, { items: run.items, streaming: false, sessionKey: "s1", cwd: CWD, turnStartedAt: 0 }));
    expect(html).not.toContain("data-timeline");
    expect(html).not.toContain("tl-part");
  });
});

describe("wiring into the transcript", () => {
  const run = replay("core-0.19.18-on");
  const html = renderToStaticMarkup(createElement(Transcript, {
    items: run.items, streaming: false, sessionKey: "s1", cwd: CWD, turnStartedAt: 0, timeline: true,
    timelineExtras: run.extras[run.sessionId]!,
  }));

  it("draws each turn's cards below its answer", () => {
    expect(html.match(/data-timeline="turn-cards"/g)).toHaveLength(2);
    expect(html).toContain("from tool calls");
    expect(html).toContain("src/math.js");
    expect(html).toContain('aria-label="Plan"');
    expect(html).toContain("opened this turn");
    expect(html).toContain(encodeURIComponent(`${CWD}/assets/logo.png`));
    expect(html).toContain("Turn stopped");
    // Owner 2026-11-18: under an answer only copy; a turn's usage lives in Session context.
    expect(html).not.toContain('aria-label="Turn usage"');
  });

  it("folds the finished turn and keeps thinking inside the fold", () => {
    expect(html.match(/data-timeline="fold"/g)).toHaveLength(1);
    // The fold is closed: no thinking row is drawn outside it.
    expect(html.indexOf("tl-reasoning-rows")).toBe(-1);
    // The cards come after the answer and before the time row.
    const answer = html.indexOf("subtract");
    const cards = html.indexOf('data-timeline="turn-cards"');
    expect(answer).toBeGreaterThan(0);
    expect(cards).toBeGreaterThan(answer);
  });

  it("without extras (a reopened chat) shows usage as not reported and still the changes", () => {
    const plain = renderToStaticMarkup(createElement(Transcript, {
      items: run.items, streaming: false, sessionKey: "s1", cwd: CWD, turnStartedAt: 0, timeline: true,
    }));
    expect(plain).toContain("from tool calls");
    expect(plain).not.toContain("tl-reasoning");
  });

  it("a turn with thinking and no tool call shows no thinking row (product decision, 2026-11-18)", () => {
    const items: TranscriptItem[] = [
      { kind: "user", id: "u1", text: "hi", operationId: "op-9" },
      { kind: "assistant", id: "a1", text: "Hello.", turnId: "t9" },
      { kind: "turn-result", id: "r1", ok: true, text: "turn complete", turnId: "t9", operationId: "op-9", stopReason: "completed" },
    ];
    let extras: ExtrasState = {};
    extras = reduceTurnExtras(extras, { kind: "turn-event", sessionId: "s", operationId: "op-9", turnId: "t9", event: { type: "reasoning", delta: "The user says hi." } }, 1);
    const out = renderToStaticMarkup(createElement(Transcript, {
      items, streaming: false, sessionKey: "s", turnStartedAt: 0, timeline: true, timelineExtras: extras.s!,
    }));
    expect(out).toContain("Hello.");
    expect(out).not.toContain("tl-reasoning-rows");
    expect(out).not.toContain("Thinking");
    expect(out).not.toContain("The user says hi.");
  });

  it("puts thinking no step took inside the turn's work, first", () => {
    const items: TranscriptItem[] = [
      { kind: "user", id: "u1", text: "check", operationId: "op-8" },
      { kind: "assistant", id: "a1", text: "Looking.", turnId: "t8" },
      { kind: "tool", id: "t1", requestId: "call-t1", toolName: "system.bash", input: { command: "ls" }, state: "done", settled: true, acceptedAnswer: true, turnId: "t8", output: "a" },
      { kind: "assistant", id: "a2", text: "Done.", turnId: "t8" },
      { kind: "turn-result", id: "r1", ok: true, text: "turn complete", turnId: "t8", operationId: "op-8", stopReason: "completed" },
    ];
    let extras: ExtrasState = {};
    extras = reduceTurnExtras(extras, { kind: "turn-event", sessionId: "s", operationId: "op-8", turnId: "t8", event: { type: "reasoning", delta: "Plan the check." } }, 1);
    const out = renderToStaticMarkup(createElement(Transcript, {
      items, streaming: false, sessionKey: "s", turnStartedAt: 0, timeline: true, timelineExtras: extras.s!,
    }));
    expect(out).not.toContain("tl-reasoning-rows");
    expect(out.match(/data-timeline="fold"/g)).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------

const usage = (input: number, output: number, extra: Partial<UsageInfo> = {}): UsageInfo => ({
  inputTokens: input, outputTokens: output, totalTokens: input + output, costUsd: 0, ...extra,
});
const turn = (extra: Partial<TurnExtra>): TurnExtra => ({ key: "k", toolCalls: 0, reasoning: [], plans: [], ...extra });

describe("usage marking", () => {
  it("uses the reported discounted amount for native DeepSeek turns only", () => {
    const calls = { count: 1, input: 20, output: 5, cached: 0, reasoning: 0, provider: "deepseek" };
    const coreUsage = { input: 20, output: 5, costUsd: 0.02, billedEstimateUsd: 0.01 };
    expect(turnUsageOf(turn({ calls, coreUsage }), undefined)).toMatchObject({ costUsd: 0.01, costMark: "estimated" });
    expect(turnUsageOf(turn({ calls }), undefined, coreUsage).costUsd).toBe(0.01);
    expect(turnUsageOf(turn({ calls: { ...calls, provider: "agenc" }, coreUsage }), undefined).costUsd).toBe(0.02);
    expect(turnUsageOf(turn({ calls, coreUsage: { ...coreUsage, planCalls: 1 } }), undefined).costUsd).toBeUndefined();
  });

  it("keeps the native estimate when a timeline row falls back to snapshots", () => {
    const calls = { count: 1, input: 20, output: 5, cached: 0, reasoning: 0, provider: "deepseek" };
    const previous = usage(20, 5, { costUsd: 0.02, costKnown: true, deepSeekBilledEstimateUsd: 0.02 });
    const cumulative = usage(40, 10, { costUsd: 0.04, costKnown: true, deepSeekBilledEstimateUsd: 0.03 });
    expect(turnUsageOf(turn({ calls, previous, cumulative }), undefined).costUsd).toBeCloseTo(0.01);
    expect(turnUsageOf(turn({ calls: { ...calls, provider: "openrouter" }, previous, cumulative }), undefined).costUsd).toBe(0.02);
    const result = { kind: "turn-result" as const, id: "r", ok: true, text: "",
      usage: { ...previous, deepSeekBilledEstimateUsd: 0.01 } };
    expect(turnUsageOf(turn({ calls }), result)).toMatchObject({ costUsd: 0.01, costMark: "estimated" });
    expect(turnUsageOf(turn({ calls: { ...calls, provider: "openrouter" } }), result).costUsd).toBe(0.02);
  });

  it("reported: the provider counted the turn's calls", () => {
    const marked = turnUsageOf(turn({ calls: { count: 2, input: 900, output: 80, cached: 512, reasoning: 0 } }), undefined);
    expect(marked).toEqual({ input: 900, output: 80, cached: 512, mark: "reported" });
  });

  it("estimated: the difference of two cumulative snapshots, with a known cost", () => {
    const marked = turnUsageOf(turn({
      previous: usage(1000, 100, { costUsd: 0.01, costKnown: true }),
      cumulative: usage(1600, 160, { costUsd: 0.025, costKnown: true }),
    }), undefined);
    expect(marked.mark).toBe("estimated");
    expect(marked).toMatchObject({ input: 600, output: 60, costMark: "estimated" });
    expect(marked.costUsd).toBeCloseTo(0.015);
  });

  it("not reported: nothing known gives no numbers, never a zero", () => {
    const marked = turnUsageOf(turn({}), undefined);
    expect(marked).toEqual({ mark: "missing" });
    // A first turn has a cumulative snapshot but nothing to subtract it from.
    expect(turnUsageOf(turn({ cumulative: usage(500, 50) }), undefined)).toEqual({ mark: "missing" });
    // A reset (the counter went down) is not a negative turn.
    expect(turnUsageOf(turn({ previous: usage(900, 90), cumulative: usage(100, 10) }), undefined)).toEqual({ mark: "missing" });
  });

  it("a plan sign-in is a plan, not dollars", () => {
    const marked = turnUsageOf(turn({
      previous: usage(1000, 100, { planCalls: 3, costKnown: true }),
      cumulative: usage(1500, 140, { planCalls: 5, costKnown: true }),
    }), undefined);
    expect(marked).toMatchObject({ planCall: true, mark: "estimated" });
    expect(marked.costUsd).toBeUndefined();
  });

  it("the row never shows a worked-out cost under a reported mark", () => {
    const marked = turnUsageOf(turn({
      calls: { count: 1, input: 600, output: 60, cached: 0, reasoning: 0 },
      previous: usage(1000, 100, { costUsd: 0.01, costKnown: true }),
      cumulative: usage(1600, 160, { costUsd: 0.02, costKnown: true }),
    }), undefined);
    expect(marked.mark).toBe("reported");
    expect(marked.costMark).toBe("estimated");
  });

  it("a turn this app did not see live keeps the kept row as an estimate", () => {
    const result = { kind: "turn-result" as const, id: "r", ok: true, text: "", usage: usage(300, 30, { costUsd: 0.002, costKnown: true }) };
    expect(turnUsageOf(undefined, result)).toMatchObject({ input: 300, output: 30, costUsd: 0.002, mark: "estimated" });
    expect(turnUsageOf(undefined, { ...result, usage: usage(0, 0) })).toEqual({ mark: "missing" });
  });
});

describe("turn end", () => {
  const result = (extra: Partial<Extract<TranscriptItem, { kind: "turn-result" }>>) =>
    ({ kind: "turn-result" as const, id: "r", ok: false, text: "", ...extra });

  it("daemon stop, process kill and a lost connection are interruptions", () => {
    const error = (extra: object): TranscriptItem => ({ kind: "error", id: "e", text: "stopped", ...extra });
    expect(turnEndOf([error({ abortReason: "daemon_shutdown" })], undefined, undefined))
      .toEqual({ state: "interrupted", cause: "daemon_restart", resumable: true, noticeId: "e" });
    expect(turnEndOf([error({ abortReason: "process_killed", continued: true })], undefined, undefined))
      .toEqual({ state: "interrupted", cause: "process_exit", resumable: false, noticeId: "e" });
    expect(turnEndOf([error({ transportInterrupted: true })], undefined, undefined))
      .toEqual({ state: "interrupted", cause: "connection", resumable: true, noticeId: "e" });
  });

  it("the part of a turn Core took up again after a daemon restart and finished is done", () => {
    // Desktop review 2026-11-18, Core 0.19.37: a restart during `sleep 25`; Core resumed the same
    // turn id on its own and finished it. The disconnect stays in that turn id's extras.
    const disconnected = turn({ error: { code: "DAEMON_DISCONNECTED", retryable: true, message: "The daemon stopped during this turn." } });
    expect(turnEndOf([], result({ ok: true, stopReason: "completed" }), disconnected)).toEqual({ state: "done" });
    // The part before the restart still says it was interrupted, and one that never finished does too.
    const stoppedHere: TranscriptItem = { kind: "error", id: "e", text: "The daemon stopped during this turn.", abortReason: "daemon_shutdown", continued: true };
    expect(turnEndOf([stoppedHere], undefined, disconnected)).toMatchObject({ state: "interrupted", cause: "daemon_restart" });
    expect(turnEndOf([], undefined, disconnected)).toMatchObject({ state: "interrupted" });
    expect(turnEndOf([], result({ stopReason: "errored" }), disconnected)).toMatchObject({ state: "interrupted" });
    // Reopened, the whole turn is one span ending on Core's last result: it finished.
    expect(turnEndOf([stoppedHere], result({ ok: true, stopReason: "completed" }), undefined)).toEqual({ state: "done" });
  });

  it("failures say when a retry can help", () => {
    const failed = turnEndOf([], result({ stopReason: "errored", text: "Provider rate limit reached" }), undefined);
    expect(failed).toMatchObject({ state: "failed", retry: "later", chatUsable: true });
    const never = turnEndOf([], result({ stopReason: "errored" }), turn({ error: { code: "BAD_INPUT", retryable: false, message: "Bad input" } }));
    expect(never).toEqual({ state: "failed", message: "Bad input", code: "BAD_INPUT", retry: "never", chatUsable: true });
    const now = turnEndOf([], result({ stopReason: "errored" }), turn({ error: { code: "X", retryable: true, message: "Stream broke" } }));
    expect(now).toMatchObject({ retry: "now" });
  });

  it("a running turn and an old turn without its end row have no end", () => {
    expect(turnEndOf([], undefined, undefined)).toBeUndefined();
  });
});

describe("pictures", () => {
  it("made (Imagine output), opened (a read of an image) and attached (in the person's message)", () => {
    const items: TranscriptItem[] = [
      { kind: "user", id: "u", text: "Make it like /home/me/ref.png please", operationId: "op" },
      { kind: "tool", id: "t1", requestId: "c1", toolName: "FileRead", input: { file_path: "shots/a.webp" }, state: "done", settled: true, turnId: "t" },
      { kind: "tool", id: "t2", requestId: "c2", toolName: "FileRead", input: { file_path: "gone.png" }, state: "done", settled: true, isError: true, turnId: "t" },
      { kind: "media", id: "m", paths: ["/w/.agenc/imagine/x.png"] },
      { kind: "assistant", id: "a", text: "Done.", turnId: "t" },
      { kind: "turn-result", id: "r", ok: true, text: "", turnId: "t", operationId: "op", stopReason: "completed" },
    ];
    const [built] = buildChatTurns(items, false, EMPTY_EXTRAS, { title: stepLabel, cwd: "/w" });
    expect(built!.parts.filter((part) => part.type === "media").map((part) => part.type === "media" && [part.origin, part.paths])).toEqual([
      ["made", ["/w/.agenc/imagine/x.png"]],
      ["opened", ["/w/shots/a.webp"]],
      ["attached", ["/home/me/ref.png"]],
    ]);
  });
});

describe("changes from tool calls", () => {
  const tool = (toolName: string, input: unknown, extra: Partial<ToolItem> = {}): ToolItem =>
    ({ kind: "tool", id: toolName, requestId: toolName, toolName, input, state: "done", settled: true, ...extra });

  it("an edit counts the lines it changed", () => {
    const [change] = changesOfTool(tool("FileEdit", { file_path: "a.ts", old_string: "one\ntwo\nthree", new_string: "one\n2\nthree\nfour" }));
    expect(change).toMatchObject({ path: "a.ts", op: "update", added: 2, removed: 1 });
    expect(change?.section).toContain("*** Update File: a.ts");
    expect(lineDiff("a\nb", "a\nb")).toMatchObject({ added: 0, removed: 0 });
  });

  it("a write Core says made the file counts its lines; a patch reads its sections", () => {
    const made = changesOfTool(tool("FileWrite", { file_path: "n.md", content: "x\ny\n" }, { output: "File created successfully at: n.md" }))[0];
    expect(made).toMatchObject({ op: "add", added: 2, removed: 0 });
    expect(made?.section).toBe("*** Add File: n.md\n+x\n+y");
    const patch = "*** Begin Patch\n*** Add File: b.txt\n+hi\n*** Delete File: c.txt\n*** End Patch";
    expect(changesOfTool(tool("apply_patch", { input: patch })).map((c) => [c.path, c.op, c.added])).toEqual([["b.txt", "add", 1], ["c.txt", "delete", 0]]);
  });

  it("a write over a file Desktop never saw claims no line counts", () => {
    // Desktop review 2026-11-18, Core 0.19.37 (no turn.changes.v1): this write over src/math.js read +4 −0.
    const over = tool("Write", { file_path: "src/math.js", content: "export function add(a, b) {\n  return a + b;\n}\nexport const VERSION = 4;\n" },
      { output: "The file src/math.js has been updated successfully." });
    expect(changesOfTool(over)).toEqual([{ path: "src/math.js", op: "write", added: 0, removed: 0, linesUnknown: true }]);
    // A result that does not say (a reopened chat keeps none) is not known either.
    expect(changesOfTool(tool("Write", { file_path: "a.md", content: "a\n" }))[0]).toMatchObject({ linesUnknown: true });
    // Nor is a file whose later edit is known: the edit's lines are not the file's whole change.
    const [built] = buildChatTurns([
      { ...over, id: "t1", requestId: "c1" },
      tool("FileEdit", { file_path: "src/math.js", old_string: "VERSION = 4", new_string: "VERSION = 5" }, { id: "t2", requestId: "c2" }),
      tool("FileEdit", { file_path: "src/other.js", old_string: "a", new_string: "b" }, { id: "t3", requestId: "c3" }),
    ], false, EMPTY_EXTRAS, { title: stepLabel });
    const turn = built!.parts.find(part => part.type === "changes");
    expect(turn?.files).toEqual([
      { path: "src/math.js", op: "write", added: 0, removed: 0, linesUnknown: true, stepIds: ["t1", "t2"] },
      { path: "src/other.js", op: "update", added: 1, removed: 1, stepIds: ["t3"] },
    ]);
    expect(turn?.diff).not.toContain("src/math.js");
    expect(turn?.diff).toContain("*** Update File: src/other.js");
    expect(turn?.sectionSteps).toEqual(["t3"]);
    const [write, edit] = steps(built!);
    const byWrite = changesForCall("core", write!, turn);
    expect(byWrite?.files).toMatchObject([{ path: "src/math.js", linesUnknown: true, stepIds: ["t1"] }]);
    expect(byWrite?.diff).not.toContain("src/math.js");
    const byEdit = changesForCall("core", edit!, turn);
    expect(byEdit?.files).toMatchObject([{ path: "src/math.js", added: 1, removed: 1, stepIds: ["t2"] }]);
    expect(byEdit?.diff).toContain("+VERSION = 5");
    const card = renderToStaticMarkup(createElement(ChangesCard, { part: turn! }));
    expect(card).toContain('aria-label="1 line added"');
    expect(card.match(/class="tl-added"/g)).toHaveLength(1);
    expect(card).not.toContain("+4");
  });

  it("the plan a planning agent writes is not one of the turn's changes", () => {
    // Desktop review 2026-11-18, Core 0.19.37: the Changes card listed Core's plan file by its absolute path.
    const tools = [
      tool("EnterPlanMode", {}),
      tool("Write", { file_path: "/home/person/.agenc/plans/harbor-drift-69bca7ac.md", content: "# Plan\n" }),
      tool("ExitPlanMode", {}),
      tool("apply_patch", { input: "*** Begin Patch\n*** Update File: src/math.js\n@@\n-a\n+b\n*** End Patch" }),
    ].map((item, index) => ({ ...item, id: `t${index}`, requestId: `c${index}` }));
    expect(changesPart("turn", tools)?.files.map((file) => file.path)).toEqual(["src/math.js"]);
    expect(changesPart("turn", tools.slice(0, 3))).toBeNull();
  });

  it("a failed, denied or unanswered call changed nothing", () => {
    const edit = { file_path: "a.ts", old_string: "a", new_string: "b" };
    expect(changesOfTool(tool("FileEdit", edit, { isError: true }))).toEqual([]);
    expect(changesOfTool(tool("FileEdit", edit, { approvalDenied: true }))).toEqual([]);
    expect(changesOfTool(tool("FileEdit", edit, { settled: false }))).toEqual([]);
  });
});

describe("turn extras", () => {
  const event = (inner: object, operationId = "op"): IpcEvent =>
    ({ kind: "turn-event", sessionId: "s", operationId, turnId: "t", event: inner } as IpcEvent);

  it("a whole thinking block after the call's tool calls closes the streamed one", () => {
    let state: ExtrasState = {};
    state = reduceTurnExtras(state, event({ type: "reasoning", delta: "Check the" }), 1);
    state = reduceTurnExtras(state, event({ type: "reasoning", delta: " files." }), 2);
    state = reduceTurnExtras(state, event({ type: "tool_call", requestId: "c1", toolName: "exec_command" }), 3);
    state = reduceTurnExtras(state, event({ type: "reasoning", text: "Check the files." }), 4);
    const record = Object.values(state.s!.turns)[0]!;
    expect(record.reasoning).toEqual([{ text: "Check the files.", redacted: false, afterTools: 0 }]);
  });

  it("caps a step's live output and says earlier output was dropped", () => {
    let state: ExtrasState = {};
    const chunk = "x".repeat(10_000);
    for (let index = 0; index < 8; index += 1) {
      state = reduceTurnExtras(state, event({ type: "tool_output", requestId: "c1", chunk }), index);
    }
    expect(state.s!.tools.c1!.output).toHaveLength(STEP_OUTPUT_CAP);
    expect(state.s!.tools.c1!.outputDropped).toBe(true);
  });

  it("plan items gather their text until completed", () => {
    let state: ExtrasState = {};
    state = reduceTurnExtras(state, event({ type: "plan_update", planItemId: "p", title: "Fix add", done: false }), 1);
    state = reduceTurnExtras(state, event({ type: "plan_update", planItemId: "p", delta: "- [x] read\n", done: false }), 2);
    state = reduceTurnExtras(state, event({ type: "plan_update", planItemId: "p", finalText: "- [x] read\n- [ ] fix\n", done: true }), 3);
    const items: TranscriptItem[] = [
      { kind: "user", id: "u", text: "plan it", operationId: "op" },
      { kind: "assistant", id: "a", text: "Here is the plan.", turnId: "t" },
      { kind: "turn-result", id: "r", ok: true, text: "", turnId: "t", operationId: "op", stopReason: "completed" },
    ];
    const [built] = buildChatTurns(items, false, state.s!, { title: stepLabel });
    expect(built!.parts.find((part) => part.type === "plan")).toEqual({
      type: "plan", id: "plan-p", title: "Fix add", origin: "plan",
      steps: [{ text: "read", state: "done" }, { text: "fix", state: "pending" }],
    });
  });

  it("the store leaves timeline-only events out of the projection", () => {
    const base = replay("core-0.19.18-off").state;
    const next = rendererReducer(base, { type: "ipc", event: event({ type: "reasoning", delta: "x" }), receivedAt: 1 });
    expect(next).toBe(base);
  });
});

describe("main process mapping", () => {
  const raw = (type: string, payload: object) => inspectTurnNotification({
    jsonrpc: "2.0", method: "event.session_event", params: { event: { type, payload } },
  } as never);

  it("thinking, plan items and live output only with the switch on", () => {
    for (const [type, payload] of [
      ["assistant_thinking_delta", { delta: "hm", index: 0 }],
      ["agent_thinking", { text: "whole" }],
      ["plan_started", { planItemId: "p", title: "T", turnId: "t", timestamp: 1 }],
      ["tool_progress", { callId: "c", toolName: "exec_command", chunk: "out\n", stream: "stdout" }],
    ] as const) {
      expect(toUiTurnEventFromNotification(raw(type, payload), null, { timeline: false }), type).toBeNull();
      expect(toUiTurnEventFromNotification(raw(type, payload), null, { timeline: true }), type).not.toBeNull();
    }
    expect(toUiTurnEventFromNotification(raw("tool_progress", { callId: "c", toolName: "x", chunk: "a" }), null, { timeline: true }))
      .toMatchObject({ type: "tool_output", requestId: "c", chunk: "a" });
  });

  it("Core's tool time rides on the result only with the switch on", () => {
    const completed = { type: "session_event", event: { type: "tool_call_completed", payload: { callId: "c", result: "ok", isError: false, durationMs: 12.6 } } };
    const r = raw("tool_call_completed", completed.event.payload);
    expect(toUiTurnEventFromNotification(r, completed as never, { timeline: true })).toMatchObject({ type: "tool_result", durationMs: 13 });
    expect(toUiTurnEventFromNotification(r, completed as never, { timeline: false })).not.toHaveProperty("durationMs");
  });
});

describe("small helpers", () => {
  it("step times read in tenths under a second and are hidden for 0", () => {
    const format = (ms: number) => `${Math.round(ms / 1000)}s`;
    expect(stepTime(45, format)).toBe("0.1s");
    expect(stepTime(585, format)).toBe("0.6s");
    expect(stepTime(4825, format)).toBe("5s");
    expect(stepTime(0, format)).toBeUndefined();
  });

  it("an exit code is read only where Core wrote it", () => {
    expect(reportedExitCode("observed exit status 143. Partial")).toBe(143);
    expect(reportedExitCode('{"exitCode": 2}')).toBe(2);
    expect(reportedExitCode("5")).toBeUndefined();
  });
});
