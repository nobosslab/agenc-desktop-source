/** The All, Mine and Others filter over the loaded messages of a job conversation: it only hides rows. */
import { act, createElement } from "react";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { JobConversationProps } from "../src/renderer/src/components/market/JobConversation.js";
import type { ConversationKind } from "../src/vendor/agenc-wallet/job-exchange.js";
import type { JobView } from "../src/vendor/agenc-wallet/types.js";
import { buttonNamed, installMiniDom, MiniEvent, type MiniDom } from "./helpers/mini-dom.js";

const ME = "SellerWallet";
const BUYER = "BuyerWallet";
type Entry = JobConversationProps["entries"][number];
const entry = (id: string, author: string, kind: ConversationKind = "progress"): Entry =>
  ({ author, message: { id, kind, parent: null, body: `Text ${id}` } });
const THREAD = [entry("3", BUYER, "question"), entry("4", ME), entry("5", ME, "question"), entry("6", BUYER)];

let dom: MiniDom;
let root: Root;
const onSend = vi.fn<JobConversationProps["onSend"]>();
const onEarlier = vi.fn(async () => {});

beforeEach(async () => {
  onSend.mockReset().mockResolvedValue(undefined);
  onEarlier.mockClear();
  dom = installMiniDom();
  const { createRoot } = await import("react-dom/client");
  root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as unknown as Element);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

async function show(entries: readonly Entry[], more: Partial<JobConversationProps> = {}) {
  const { JobConversation } = await import("../src/renderer/src/components/market/JobConversation.js");
  await act(async () => root.render(createElement(JobConversation, { entries, me: ME, deadline: 1, waiting: null, onSend, onEarlier, ...more })));
}
const press = (label: string) => act(async () => { buttonNamed(dom, label)!.dispatchEvent(new MiniEvent("click")); });
const box = () => dom.document.querySelector("textarea")!;
const type = (text: string) => act(async () => { box().value = text; box().dispatchEvent(new MiniEvent("input")); });
/** The messages on screen, by the number in their text. */
const rows = () => dom.document.querySelectorAll("li").map(row => row.querySelector("p")!.textContent.replace("Text ", ""));
const pressed = () => dom.document.querySelectorAll('button[aria-pressed="true"]').map(button => button.textContent);
const page = () => dom.document.body.textContent;
const NONE = "No loaded messages match this filter.";
const HIDDEN = "This filter hides the message you are replying to.";

it("shows the messages of both authors, of this side and of the other side, each in the loaded order", async () => {
  await show(THREAD);
  expect(pressed()).toEqual(["All"]);
  expect(rows()).toEqual(["3", "4", "5", "6"]);
  await press("Mine");
  expect(pressed()).toEqual(["Mine"]);
  expect(rows()).toEqual(["4", "5"]);
  expect(dom.document.querySelectorAll("small").map(name => name.textContent)).toEqual(["You · progress", "You · question"]);
  await press("Others");
  expect(pressed()).toEqual(["Others"]);
  expect(rows()).toEqual(["3", "6"]);
});

it("compares the whole author, so a wallet that only looks like mine stays with the others", async () => {
  await show([entry("1", ME.toLowerCase()), entry("2", `${ME} `), entry("3", ME)]);
  await press("Mine");
  expect(rows()).toEqual(["3"]);
  await press("Others");
  expect(rows()).toEqual(["1", "2"]);
});

it("leaves no other author's message behind when two messages carry the same ID", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {}); // React names the repeated key.
  const text = (id: string, author: string, body: string): Entry => ({ author, message: { id, kind: "progress", parent: null, body } });
  await show([text("a", ME, "1"), text("a", BUYER, "2"), text("b", BUYER, "3"), text("b", ME, "4")]);
  await press("Mine");
  expect(rows()).toEqual(["1", "4"]);
  await press("Others");
  expect(rows()).toEqual(["2", "3"]);
  await press("All");
  expect(rows()).toEqual(["1", "2", "3", "4"]);
});

it("says when no loaded message matches, and offers no filter before the first message", async () => {
  await show([]);
  expect(buttonNamed(dom, "All")).toBeUndefined();
  expect(page()).not.toContain(NONE);
  await show([entry("1", BUYER)]);
  expect(page()).not.toContain(NONE);
  await press("Mine");
  expect(rows()).toEqual([]);
  expect(dom.document.querySelector('[role="status"]')!.textContent).toBe(NONE);
  expect(buttonNamed(dom, "Earlier messages")).toBeDefined();
  await press("Others");
  expect(rows()).toEqual(["1"]);
  expect(page()).not.toContain(NONE);
});

it("filters new messages as they arrive", async () => {
  await show(THREAD);
  await press("Others");
  await show([...THREAD, entry("7", ME), entry("8", BUYER)]);
  expect(pressed()).toEqual(["Others"]);
  expect(rows()).toEqual(["3", "6", "8"]);
  await press("Mine");
  await show([...THREAD, entry("7", ME), entry("8", BUYER), entry("9", ME)]);
  expect(rows()).toEqual(["4", "5", "7", "9"]);
});

it("loads earlier messages while filtered and puts the matching ones first", async () => {
  await show(THREAD);
  await press("Mine");
  expect(onEarlier).not.toHaveBeenCalled();
  await press("Earlier messages");
  expect(onEarlier).toHaveBeenCalledOnce();
  await show([entry("1", ME), entry("2", BUYER), ...THREAD], { onEarlier: undefined });
  expect(buttonNamed(dom, "Earlier messages")).toBeUndefined();
  expect(pressed()).toEqual(["Mine"]);
  expect(rows()).toEqual(["1", "4", "5"]);
  await press("Others");
  expect(rows()).toEqual(["2", "3", "6"]);
});

it("brings every message back in order with All, and keeps the draft", async () => {
  await show(THREAD);
  await type("  Half a thought");
  for (const name of ["Mine", "Others", "Mine"]) {
    await press(name);
    expect(box().value).toBe("  Half a thought");
  }
  await press("All");
  expect(rows()).toEqual(["3", "4", "5", "6"]);
  expect(box().value).toBe("  Half a thought");
  expect(buttonNamed(dom, "Ask a question")!.hasAttribute("disabled")).toBe(false);
  expect(onSend).not.toHaveBeenCalled();
});

it("keeps an active reply and its target while the filter hides the message", async () => {
  await show(THREAD);
  await press("Reply");
  await type("The answer");
  expect(page()).not.toContain(HIDDEN);
  await press("Mine");
  expect(rows()).toEqual(["4", "5"]);
  expect(page()).toContain(HIDDEN);
  expect(page()).toContain("Your reply");
  expect(box().value).toBe("The answer");
  await press("Others");
  expect(page()).not.toContain(HIDDEN);
  await press("Mine");
  expect(onSend).not.toHaveBeenCalled();
  await press("Send reply");
  expect(onSend.mock.calls).toEqual([["reply", "The answer", "3"]]);
  expect(box().value).toBe("");
  expect(page()).toContain("Your message");
  expect(page()).not.toContain(HIDDEN);
  expect(pressed()).toEqual(["Mine"]);
});

it("keeps the reply for a retry when sending it from a filtered list fails", async () => {
  onSend.mockRejectedValueOnce(new Error("offline"));
  await show(THREAD);
  await press("Reply");
  await type("The answer");
  await press("Mine");
  await press("Send reply");
  expect(dom.document.querySelector('[role="alert"]')!.textContent).toContain("could not be sent");
  await press("All");
  expect(box().value).toBe("The answer");
  await press("Send reply");
  expect(onSend.mock.calls).toEqual([["reply", "The answer", "3"], ["reply", "The answer", "3"]]);
});

it("acknowledges only on the button's own press, for the message beside it", async () => {
  await show(THREAD);
  await press("Mine");
  expect(buttonNamed(dom, "Acknowledge")).toBeUndefined();
  await press("Others");
  expect(onSend).not.toHaveBeenCalled();
  await press("Acknowledge");
  expect(onSend.mock.calls).toEqual([["ack", "Acknowledged", "3"]]);
  expect(pressed()).toEqual(["Others"]);
});

for (const [role, me, other] of [["buying", BUYER, ME], ["working", ME, BUYER]] as const) {
  it(`asks the wallet for nothing when a ${role} job's conversation is filtered`, async () => {
    const asked: string[] = [];
    dom.window.agenc = { marketCall: vi.fn(async (_method: string, { request }: { request: { action: string; beforeEntry?: number } }) => {
      asked.push(request.action);
      const result = request.action === "refresh" ? { deadline: 1, waiting: null, entries: [entry("3", other), entry("4", me)], beforeEntry: 3 }
        : request.action === "status" ? { deadline: 1, waiting: null, entries: [entry("1", me), entry("2", other)], beforeEntry: null } : undefined;
      return { ok: true, result };
    }) };
    const { ExchangeThread } = await import("../src/renderer/src/components/market/JobExchangePanels.js");
    const job = { id: "job_1", role, parties: { creatorWallet: BUYER, workerWallet: ME } } as unknown as JobView;
    await act(async () => root.render(createElement(ExchangeThread, { job, refresh() {} })));
    await press("Read job conversation");
    const before = [...asked];
    await press("Others");
    expect(rows()).toEqual(["3"]);
    await press("All");
    await press("Mine");
    expect(rows()).toEqual(["4"]);
    expect(asked).toEqual(before);
    await press("Earlier messages");
    expect(asked).toEqual([...before, "status"]);
    expect(rows()).toEqual(["1", "4"]);
    await press("All");
    expect(rows()).toEqual(["1", "2", "3", "4"]);
    expect(asked).toEqual([...before, "status"]);
  }, 30_000);
}
