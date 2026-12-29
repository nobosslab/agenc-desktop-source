/**
 * A job room has no internet, so a job that asks for a pull request could not be finished in Desktop: only the room's
 * own result could be submitted (a contributor's report, 2026-12-18). From 0.1.37 the person writes the delivery
 * themselves under the held job. The wallet keeps it, and the submission card that opens asks for their yes.
 */
import { createHash } from "node:crypto";
import { act, createElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { buttonNamed, installMiniDom, MiniEvent, type MiniDom } from "./helpers/mini-dom.js";
import type { AgentView, WorkerJobView } from "../src/vendor/agenc-wallet/types.js";

const TASK = "35uvArfpQ1bqv1yDdV3wq9ZQq2C8a4x8dVnq7mW5r7C4";
const PULL = "The pull request: https://example.com/pull/27";
const small = { lamports: "5000", usdCents: 1 };
const agent = { id: "worker", name: "Worker", address: "worker", balance: small, balanceKnown: true, budgetCents: 500,
  earn: { enabled: true, retired: false, chooseOpenJobs: true, heldChosenJob: true } } as AgentView;
const held = (patch: Partial<WorkerJobView> = {}) => ({
  task: TASK, title: "Copy button for command output", request: "Open a PR.", criteria: [], direct: false, contest: false, selectionDeadline: null,
  buyer: "buyer", worker: "worker", treasury: "treasury", reward: small, payout: small, deposit: small, rent: small, recordRent: small, futureRent: small,
  feeReserve: small, networkFee: small, depositReturns: null, deadline: Math.floor(Date.now() / 1000) + 7200, reviewSeconds: 3600, releaseBy: null,
  releaseWindow: null, expiresAt: null, resultHash: null, resultBytes: null, preview: null, canSubmit: false, canRelease: true, ...patch,
} as unknown as WorkerJobView);

let dom: MiniDom;
beforeEach(() => { vi.resetModules(); dom = installMiniDom(); });
afterEach(() => { vi.unstubAllGlobals(); });

async function mount(job: WorkerJobView, ownDelivery: boolean, refuse?: string, refuseQuote?: string, previous?: string, keep = false) {
  const calls: [string, unknown][] = [];
  dom.window.agenc = { timeline: true, platform: "darwin", marketCall: async (method: string, params: unknown) => {
    calls.push([method, params]);
    if (method === "work.list") return { ok: true, result: { jobs: [], held: job, next: null } };
    if (method === "work.write" && refuse) return { ok: false, error: { code: "NOT_ALLOWED", message: refuse } };
    if (method === "work.inspect" && previous) return { ok: true, result: { hash: createHash("sha256").update(previous).digest("hex"),
      part: "previous", totalBytes: Buffer.byteLength(previous), base64: Buffer.from(previous).toString("base64"), next: null } };
    if (method === "work.quote" && refuseQuote) return { ok: false, error: { code: "NOT_ALLOWED", message: refuseQuote } };
    return { ok: true, result: method === "work.write" ? { hash: "ab".repeat(32) } : { id: "work_1", job: { resultHash: "ab".repeat(32) } } };
  } };
  const { createRoot } = await import("react-dom/client");
  const { MarketWorkerJobs } = await import("../src/renderer/src/components/market/MarketWorkerJobs.js");
  if (!keep) (await import("../src/renderer/src/components/market/openJobsMemory.js")).resetOpenJobsMemoryForTest();
  const box = dom.document.body.appendChild(dom.document.createElement("div"));
  const root = createRoot(box as unknown as Element);
  await act(async () => root.render(createElement(MarketWorkerJobs, { supported: true, ownDelivery, agents: [agent], refresh() {} })));
  const press = (label: string) => act(async () => {
    const button = buttonNamed(dom, label);
    if (!button) throw new Error(`no ${label} button in: ${box.textContent}`);
    button.dispatchEvent(new MiniEvent("click"));
  });
  await press(keep ? "Refresh jobs" : "Browse open jobs");
  return { calls, box, press, sent: () => calls.filter(([method]) => method === "work.write" || method === "work.quote"),
    type: (words: string) => act(async () => { const field = box.querySelector("textarea")!; field.value = words; field.dispatchEvent(new MiniEvent("input")); }),
    unmount: () => act(async () => root.unmount()) };
}

it("keeps the person's text in the wallet, then opens the submission card", async () => {
  const view = await mount(held(), true);
  try {
    // The room is still at work: its result is awaited, and the person may write the delivery already.
    expect(view.box.textContent).toContain("Waiting for the room result.");
    expect(view.box.querySelector("textarea")).toBeNull();
    await view.press("Write the delivery myself");
    expect(view.box.textContent).toContain("Nothing is sent before your yes.");
    expect(buttonNamed(dom, "Review submission")?.getAttribute("disabled")).not.toBeNull();
    await view.type(PULL);
    await view.press("Review submission");
    expect(view.sent()).toEqual([
      ["work.write", { agentId: "worker", task: TASK, text: PULL }],
      ["work.quote", { agentId: "worker", task: TASK, action: "submit", expectedResultHash: "ab".repeat(32) }],
    ]);
    expect(view.box.querySelector("textarea")).toBeNull();
    expect(buttonNamed(dom, "Write the delivery myself")).toBeTruthy();
  } finally { await view.unmount(); }
});

it("leaves one button to submit while the person writes, and the room's result waits behind Cancel", async () => {
  const view = await mount(held({ canSubmit: true }), true);
  const submits = () => [...view.box.querySelectorAll("button")].filter((button) => button.textContent === "Review submission").length;
  try {
    expect(submits()).toBe(1);
    await view.press("Write the delivery myself");
    expect(submits()).toBe(1);
    await view.type(PULL);
    await view.press("Review submission");
    expect(view.sent()[0]).toEqual(["work.write", { agentId: "worker", task: TASK, text: PULL }]);
    await view.press("Write the delivery myself");
    await view.press("Cancel");
    await view.press("Review submission");
    expect(view.sent().slice(2)).toEqual([["work.quote", { agentId: "worker", task: TASK, action: "submit" }]]);
  } finally { await view.unmount(); }
});

it("keeps the text and says why when the wallet refuses it, and asks for no card", async () => {
  const view = await mount(held(), true, "This job asks for shot.png. Only its job room can deliver that.");
  try {
    await view.press("Write the delivery myself");
    await view.type(PULL);
    await view.press("Review submission");
    expect(view.sent().map(([method]) => method)).toEqual(["work.write"]);
    expect(view.box.textContent).toContain("This job asks for shot.png. Only its job room can deliver that.");
    expect(view.box.querySelector("textarea")!.value).toBe(PULL);
    await view.press("Cancel");
    expect(view.box.querySelector("textarea")).toBeNull();
  } finally { await view.unmount(); }
});

it("is offered only by a wallet that can take it, and never on an expired claim", async () => {
  for (const [job, can] of [[held(), false], [held({ cleanup: true }), true]] as const) {
    const view = await mount(job, can);
    try { expect(buttonNamed(dom, "Write the delivery myself")).toBeFalsy(); } finally { await view.unmount(); }
  }
});


it("counts a full paste in UTF-8 bytes and never submits a clipped or blank delivery", async () => {
  const view = await mount(held(), true);
  const disabled = () => buttonNamed(dom, "Review submission")!.hasAttribute("disabled");
  const counter = () => view.box.querySelector(".market-own-delivery")!.querySelector("small")!.textContent;
  try {
    await view.press("Write the delivery myself");
    await view.type("   ");
    expect(disabled()).toBe(true);
    await view.type("é".repeat(50_000));
    expect(disabled()).toBe(false);
    expect(counter()).toBe("100,000 of 100,000 bytes");
    await view.type("é".repeat(50_000) + " ");
    expect(disabled()).toBe(true);
    expect(counter()).toBe("100,001 of 100,000 bytes. Remove 1 byte.");
    expect(view.box.querySelector("textarea")!.hasAttribute("maxlength")).toBe(false);
    expect(view.box.textContent).toContain("100,000 bytes");
    await view.type("a".repeat(99_998) + "🙂");
    expect(counter()).toBe("100,002 of 100,000 bytes. Remove 2 bytes.");
    expect(disabled()).toBe(true);
    await view.type("a".repeat(99_996) + "🙂");
    expect(counter()).toBe("100,000 of 100,000 bytes");
    expect(disabled()).toBe(false);
    expect(view.sent()).toEqual([]);
  } finally { await view.unmount(); }
});

it("refreshes the saved result and keeps the editor open with recovery instructions on a refused card", async () => {
  const view = await mount(held(), true, undefined, "Too many job requests are waiting.");
  try {
    const text = "  Fixed width  \n ";
    await view.press("Write the delivery myself");
    await view.type(text);
    await view.press("Review submission");
    expect(view.box.textContent).toMatch(/Saved.*No submission card.*Jobs/);
    expect(view.box.querySelector("textarea")!.value).toBe(text);
    expect(view.calls.filter(([method]) => method === "work.list")).toHaveLength(2);
  } finally { await view.unmount(); }
});

it("loads previous text without saving or asking for a card", async () => {
  const previous = "   Previous text.  ";
  const job = { ...held(), previousTextHash: createHash("sha256").update(previous).digest("hex") };
  const view = await mount(job, true, undefined, undefined, previous);
  try {
    await view.press("Write the delivery myself");
    const digest = vi.spyOn(crypto.subtle, "digest");
    await view.press("Load previous text");
    await act(async () => { await digest.mock.results[0]?.value; });
    expect(view.box.querySelector("textarea")!.value).toBe(previous);
    expect(view.sent()).toEqual([]);
  } finally { await view.unmount(); }
});

it("asks to review the held hash even if the person left the editor", async () => {
  const hash = "a".repeat(64);
  const view = await mount(held({ resultHash: hash, canSubmit: true }), true);
  try {
    await view.press("Review submission");
    expect(view.sent()).toEqual([["work.quote", { agentId: "worker", task: TASK, action: "submit", expectedResultHash: hash }]]);
  } finally { await view.unmount(); }
});

it("keeps a person's own delivery in this window only for the same claim, without creating a card", async () => {
  const job = { ...held(), claimId: "first" };
  const first = await mount(job, true);
  await first.press("Write the delivery myself");
  await first.type(PULL);
  await first.unmount();
  const back = await mount(job, true, undefined, undefined, undefined, true);
  try {
    expect(back.box.querySelector("textarea")?.value).toBe(PULL);
    expect(back.sent()).toEqual([]);
  } finally { await back.unmount(); }
  const other = await mount({ ...job, claimId: "second" } as WorkerJobView, true, undefined, undefined, undefined, true);
  try {
    expect(other.box.querySelector("textarea")).toBeNull();
    await other.press("Write the delivery myself");
    expect(other.box.querySelector("textarea")!.value).toBe("");
    expect(other.sent()).toEqual([]);
  } finally { await other.unmount(); }
});
