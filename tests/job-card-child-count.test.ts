import { createElement } from "react";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DelegationJobView } from "../src/shared/delegation.js";
import { buttonNamed, installMiniDom, MiniEvent, type MiniDom, type MiniElement } from "./helpers/mini-dom.js";

const job = (id: string, patch: Partial<DelegationJobView> = {}): DelegationJobView => ({
  id, parentJobId: null, parentSessionId: "s1", parentTurnId: null, parentCallId: null, childSessionId: `chat-${id}`,
  agent: "codex", text: `Task ${id}`, capCents: 50, payerAgentId: "a1", payerName: "Agent 1",
  state: "working", stateText: "Codex is working on it.", spend: { usd: 0.01, mark: "reported" },
  worktree: null, branch: null, result: null, changes: "none", createdAt: 0, updatedAt: 0, endedAt: null,
  ...patch,
});
const under = (parent: string, ...ids: string[]) => ids.map(id => job(id, { parentJobId: parent }));

let dom: MiniDom;
let root: Root;
let act: typeof import("react").act;
let store: typeof import("../src/renderer/src/delegationJobs.js");
let JobCard: typeof import("../src/renderer/src/components/timeline/JobCard.js").JobCard;

beforeEach(async () => {
  vi.resetModules();
  dom = installMiniDom();
  ({ act } = await import("react"));
  store = await import("../src/renderer/src/delegationJobs.js");
  ({ JobCard } = await import("../src/renderer/src/components/timeline/JobCard.js"));
  const { createRoot } = await import("react-dom/client");
  root = createRoot(dom.document.body as unknown as Element);
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

/** The card as the chat draws it: the list comes from the live store. */
async function draw(top: DelegationJobView, ...rest: DelegationJobView[]): Promise<void> {
  await act(async () => {
    store.setDelegationJobs([top, ...rest]);
    root.render(createElement(JobCard, { job: top }));
  });
}

const card = (id: string): MiniElement => dom.document.querySelector(`[data-job-id="${id}"]`)!;
/** What one card itself holds, without the cards nested in it. */
const own = (id: string, selector: string): MiniElement[] =>
  card(id).querySelectorAll(selector).filter(node => node.parentElement!.closest("[data-job-id]") === card(id));
const label = (id: string): string[] => own(id, ".tl-job-count").map(node => node.textContent);
const listName = (id: string): (string | null)[] =>
  own(id, ".tl-job-children").map(node => node.getAttribute("role") === "group" ? node.getAttribute("aria-label") : null);
const drawn = (): (string | null)[] => dom.document.querySelectorAll("[data-job-id]").map(node => node.getAttribute("data-job-id"));

describe("the count of jobs a job handed on", () => {
  it("shows nothing on a job that handed none on, even beside other jobs", async () => {
    await draw(job("p"), job("other"), ...under("other", "x"));
    expect(label("p")).toEqual([]);
    expect(listName("p")).toEqual([]);
    expect(card("p").textContent).not.toContain("handed on");
  });

  it("says one job in the singular, in the label and in the list's name", async () => {
    await draw(job("p"), ...under("p", "a"));
    expect(label("p")).toEqual(["1 job handed on"]);
    expect(listName("p")).toEqual(["1 job handed on"]);
    expect(label("a")).toEqual([]);
  });

  it("says several jobs in the plural right before the list, in the order they came", async () => {
    await draw(job("p"), ...under("p", "c", "a", "b"));
    expect(label("p")).toEqual(["3 jobs handed on"]);
    expect(listName("p")).toEqual(["3 jobs handed on"]);
    expect(own("p", ".tl-job-count")[0]!.nextSibling).toBe(own("p", ".tl-job-children")[0]);
    expect(drawn()).toEqual(["p", "c", "a", "b"]);
  });

  it("leaves a grandchild out of its grandparent's count", async () => {
    await draw(job("p"), ...under("a", "g1", "g2"), ...under("p", "a"));
    expect(label("p")).toEqual(["1 job handed on"]);
    expect(label("a")).toEqual(["2 jobs handed on"]);
    expect(listName("a")).toEqual(["2 jobs handed on"]);
    expect(label("g1")).toEqual([]);
    expect(drawn()).toEqual(["p", "a", "g1", "g2"]);
    // The cost still covers the whole tree.
    expect(own("p", ".tl-job-spend")[0]!.getAttribute("title")).toBe("Paid by Agent 1, $0.04 with the jobs it handed on");
    expect(own("p", ".tl-job-spend")[0]!.textContent).toBe("$0.01 of $0.50");
  });

  it("follows the live list as jobs come, end and go", async () => {
    const top = job("p");
    await draw(top);
    expect(label("p")).toEqual([]);
    await act(async () => store.setDelegationJobs([top, ...under("p", "a")]));
    expect(label("p")).toEqual(["1 job handed on"]);
    await act(async () => store.setDelegationJobs([top, job("a", { parentJobId: "p", state: "cancelled", endedAt: 1 }), ...under("p", "b")]));
    expect(label("p")).toEqual(["2 jobs handed on"]);
    await act(async () => store.setDelegationJobs([top]));
    expect(label("p")).toEqual([]);
    expect(listName("p")).toEqual([]);
  });

  it("keeps each card's own actions", async () => {
    const cancelled: string[] = [];
    dom.window.agenc = { delegationCancel: async (id: string) => { cancelled.push(id); return { ok: true }; } };
    await draw(job("p", { state: "delivered", changes: "waiting", endedAt: 1 }), ...under("p", "a"));
    expect(own("p", "button").map(node => node.textContent)).toEqual(["Open", "Bring in", "Discard"]);
    expect(own("a", "button").map(node => node.textContent)).toEqual(["Open", "Cancel"]);
    await act(async () => { buttonNamed(dom, "Cancel")!.dispatchEvent(new MiniEvent("click")); });
    expect(cancelled).toEqual(["a"]);
    expect(label("p")).toEqual(["1 job handed on"]);
  });
});
