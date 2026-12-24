/**
 * "Load previous text" put the earlier delivery over whatever the person had written. A draft with anything in it is
 * replaced only after they chose that, and it stays when they keep it, when the read fails and when the bytes do not
 * match. Loading only reads: it never saves a delivery or asks for a submission card.
 */
import { createHash } from "node:crypto";
import { act, createElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { buttonNamed, installMiniDom, MiniEvent, type MiniDom } from "./helpers/mini-dom.js";
import type { AgentView, WorkerJobView } from "../src/vendor/agenc-wallet/types.js";

const PREVIOUS = "  Previous delivery, é.\n ";
const DRAFT = "  My new draft \n";
const QUESTION = "Replace your draft with the previous text?";
const hashOf = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");
const small = { lamports: "5000", usdCents: 1 };
const agent = { id: "worker", name: "Worker", address: "worker", balance: small, balanceKnown: true, budgetCents: 500,
  earn: { enabled: true, retired: false, chooseOpenJobs: true, heldChosenJob: true } } as AgentView;
const held = (previousTextHash: string) => ({
  task: "made-up-task", claimId: "made-up-claim", previousTextHash, title: "Made-up job", request: "Write a text.", criteria: [], direct: false,
  contest: false, selectionDeadline: null, buyer: "buyer", worker: "worker", treasury: "treasury", reward: small, payout: small, deposit: small,
  rent: small, recordRent: small, futureRent: small, feeReserve: small, networkFee: small, depositReturns: null,
  deadline: Math.floor(Date.now() / 1000) + 7200, reviewSeconds: 3600, releaseBy: null, releaseWindow: null, expiresAt: null, resultHash: null,
  resultBytes: null, preview: null, canSubmit: false, canRelease: true,
} as unknown as WorkerJobView);
/** What the wallet answers for one part of the previous text. */
const part = (bytes: string | Buffer, patch: object = {}) => ({ ok: true, result: { hash: hashOf(bytes), part: "previous",
  totalBytes: Buffer.byteLength(bytes), base64: Buffer.from(bytes).toString("base64"), next: null, ...patch } });

let dom: MiniDom;
beforeEach(() => { vi.resetModules(); dom = installMiniDom(); });
afterEach(() => { vi.unstubAllGlobals(); });

/** The real job panel with its editor open. Every read of the previous text waits in `reads` for the test's answer. */
async function open(draft: string, previous: string | Buffer = PREVIOUS) {
  const calls: string[] = [];
  const written: unknown[] = [];
  const reads: ((answer: unknown) => void)[] = [];
  const wallet = { offline: false };
  dom.window.agenc = { timeline: true, platform: "darwin", marketCall: async (method: string, params: { text?: string }) => {
    calls.push(method);
    if (wallet.offline) return { ok: false, error: { code: "NETWORK", message: "Market is not reachable." } };
    if (method === "work.list") return { ok: true, result: { jobs: [], held: held(hashOf(previous)), next: null } };
    if (method === "work.inspect") return new Promise(resolve => { reads.push(resolve); });
    if (method === "work.write") { written.push(params.text); return { ok: true, result: { hash: "ab".repeat(32) } }; }
    return { ok: true, result: { id: "work_1", job: { resultHash: "ab".repeat(32) } } };
  } };
  const { createRoot } = await import("react-dom/client");
  const { MarketWorkerJobs } = await import("../src/renderer/src/components/market/MarketWorkerJobs.js");
  const box = dom.document.body.appendChild(dom.document.createElement("div"));
  const mount = async () => {
    const root = createRoot(box as unknown as Element);
    await act(async () => root.render(createElement(MarketWorkerJobs, { supported: true, ownDelivery: true, agents: [agent], refresh() {} })));
    return () => act(async () => root.unmount());
  };
  const field = () => box.querySelector("textarea")!;
  const button = (label: string) => {
    const found = buttonNamed(dom, label);
    if (!found) throw new Error(`no ${label} button in: ${box.textContent}`);
    return found;
  };
  /** `times` clicks before the page is drawn again. */
  const press = (label: string, times = 1) => act(async () => {
    const pressed = button(label);
    for (let click = 0; click < times; click++) pressed.dispatchEvent(new MiniEvent("click"));
  });
  const type = (words: string) => act(async () => { field().value = words; field().dispatchEvent(new MiniEvent("input")); });
  /** Answers the open read and waits until the editor has settled. */
  const answer = async (response: unknown) => {
    await act(async () => { reads.at(-1)!(response); });
    await vi.waitFor(async () => {
      await act(async () => { await new Promise(done => setTimeout(done, 1)); });
      expect(field().hasAttribute("disabled")).toBe(false);
    });
  };
  let unmount = await mount();
  await press("Browse open jobs");
  await press("Write the delivery myself");
  if (draft) await type(draft);
  return { box, wallet, reads, written, field, button, press, type, answer,
    asks: () => box.querySelector(`[aria-label="${QUESTION}"]`) !== null,
    disabled: (label: string) => button(label).hasAttribute("disabled"),
    sent: () => calls.filter(method => method !== "work.list" && method !== "work.inspect"),
    leave: () => unmount(), comeBack: async () => { unmount = await mount(); } };
}

it("asks before it reads anything and keeps the draft on Keep my draft", async () => {
  const view = await open(DRAFT);
  try {
    await view.press("Load previous text");
    expect(view.asks()).toBe(true);
    expect(view.box.textContent).toContain("What you wrote here will be gone.");
    expect(dom.document.activeElement).toBe(view.button("Keep my draft"));
    // The editor's own Cancel throws the draft away, so it cannot be taken for the question's.
    for (const label of ["Review submission", "Load previous text", "Cancel"]) expect(view.disabled(label)).toBe(true);
    await view.press("Keep my draft");
    expect(view.asks()).toBe(false);
    expect(view.field().value).toBe(DRAFT);
    expect(dom.document.activeElement).toBe(view.field());
    expect(view.reads).toHaveLength(0);
    expect(view.sent()).toEqual([]);
    // The kept draft is what is handed in, to the last space.
    await view.press("Review submission");
    expect(view.written).toEqual([DRAFT]);
  } finally { await view.leave(); }
});

it("keeps the draft on Escape, and other keys do not answer the question", async () => {
  const view = await open(DRAFT);
  const key = (name: string) => act(async () => { view.button("Keep my draft").dispatchEvent(new MiniEvent("keydown", { key: name })); });
  try {
    await view.press("Load previous text");
    await key("Tab");
    expect(view.asks()).toBe(true);
    await key("Escape");
    expect(view.asks()).toBe(false);
    expect(view.field().value).toBe(DRAFT);
    expect(view.reads).toHaveLength(0);
  } finally { await view.leave(); }
});

it("replaces the draft with the exact previous text after Replace my draft, and sends nothing", async () => {
  const view = await open(DRAFT);
  try {
    await view.press("Load previous text");
    await view.press("Replace my draft");
    // The draft stands until the read is checked.
    expect(view.field().value).toBe(DRAFT);
    await view.answer(part(PREVIOUS));
    expect(view.field().value).toBe(PREVIOUS);
    expect(view.asks()).toBe(false);
    expect(dom.document.activeElement).toBe(view.field());
    expect(view.reads).toHaveLength(1);
    expect(view.sent()).toEqual([]);
  } finally { await view.leave(); }
});

it("loads into an empty draft without a question", async () => {
  const view = await open("");
  try {
    await view.press("Load previous text");
    expect(view.asks()).toBe(false);
    await view.answer(part(PREVIOUS));
    expect(view.field().value).toBe(PREVIOUS);
    // Written, then emptied again: still nothing to protect.
    await view.type("");
    await view.press("Load previous text");
    expect(view.asks()).toBe(false);
    await view.answer(part(PREVIOUS));
    expect(view.field().value).toBe(PREVIOUS);
    expect(view.sent()).toEqual([]);
  } finally { await view.leave(); }
});

it("asks for a draft of only spaces or line breaks too", async () => {
  const view = await open(" \n ");
  try {
    await view.press("Load previous text");
    expect(view.asks()).toBe(true);
    await view.press("Keep my draft");
    expect(view.field().value).toBe(" \n ");
    expect(view.reads).toHaveLength(0);
  } finally { await view.leave(); }
});

it("cannot replace the draft while the job could not be refreshed, but can keep it", async () => {
  const view = await open(DRAFT);
  try {
    await view.press("Load previous text");
    view.wallet.offline = true;
    await view.press("Refresh jobs");
    expect(view.disabled("Replace my draft")).toBe(true);
    await view.press("Replace my draft");
    expect(view.reads).toHaveLength(0);
    await view.press("Keep my draft");
    expect(view.field().value).toBe(DRAFT);
  } finally { await view.leave(); }
});

const notText = Buffer.from([0x61, 0xff, 0x62]);
it.each<[string, string | Buffer, unknown, string]>([
  ["the bytes do not match the hash", PREVIOUS, part("Other bytes", { hash: hashOf(PREVIOUS) }), "The file changed."],
  ["the wallet answers for another result", PREVIOUS, part("Other bytes"), "The result changed."],
  ["the read stops short", PREVIOUS, part(PREVIOUS, { base64: "" }), "could not be read completely"],
  ["the bytes are not UTF-8 text", notText, part(notText), ""],
  ["the wallet refuses the read", PREVIOUS, { ok: false, error: { code: "NOT_ALLOWED", message: "This text is gone." } }, "This text is gone."],
])("keeps the draft and says why when %s", async (_case, previous, response, words) => {
  const view = await open(DRAFT, previous);
  try {
    await view.press("Load previous text");
    await view.press("Replace my draft");
    await view.answer(response);
    expect(view.field().value).toBe(DRAFT);
    const error = view.box.querySelector('[role="alert"]');
    expect(error?.textContent).toBeTruthy();
    expect(error!.textContent).toContain(words);
    // Another try asks again: the first yes was for a load that did not happen.
    await view.press("Load previous text");
    expect(view.asks()).toBe(true);
    expect(view.reads).toHaveLength(1);
    expect(view.sent()).toEqual([]);
  } finally { await view.leave(); }
});

it("reads once however often the buttons are clicked", async () => {
  const view = await open(DRAFT);
  try {
    await view.press("Load previous text", 3);
    expect(view.box.querySelectorAll(`[aria-label="${QUESTION}"]`)).toHaveLength(1);
    expect(view.reads).toHaveLength(0);
    await view.press("Replace my draft", 3);
    await view.press("Load previous text", 2);
    expect(view.reads).toHaveLength(1);
    expect(view.asks()).toBe(false);
    await view.answer(part(PREVIOUS));
    expect(view.field().value).toBe(PREVIOUS);
    // An empty draft has no question in between, so there the clicks reach the read itself.
    await view.type("");
    await view.press("Load previous text", 3);
    expect(view.reads).toHaveLength(2);
    await view.answer(part(PREVIOUS));
    expect(view.field().value).toBe(PREVIOUS);
    expect(view.sent()).toEqual([]);
  } finally { await view.leave(); }
});

it("does not let a read from a closed editor replace the draft kept for the next one", async () => {
  const view = await open(DRAFT);
  await view.press("Load previous text");
  await view.press("Replace my draft");
  const digest = vi.spyOn(crypto.subtle, "digest");
  await view.leave();
  await view.comeBack();
  expect(view.field().value).toBe(DRAFT);
  await view.type("Newer words");
  await view.answer(part(PREVIOUS));
  await vi.waitFor(() => expect(digest).toHaveBeenCalledTimes(1));
  await act(async () => { await digest.mock.results[0]!.value; await new Promise(done => setTimeout(done, 5)); });
  digest.mockRestore();
  expect(view.field().value).toBe("Newer words");
  await view.leave();
  await view.comeBack();
  try { expect(view.field().value).toBe("Newer words"); } finally { await view.leave(); }
});
