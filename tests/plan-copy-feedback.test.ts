import { act, createElement, type ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PlanCard } from "../src/renderer/src/components/timeline/PlanCard.js";
import type { PlanPart } from "../src/renderer/src/components/timeline/types.js";
import { TurnCards } from "../src/renderer/src/components/TimelineWork.js";
import { timelinePlan } from "../src/renderer/src/timeline.js";
import { buttonNamed, installMiniDom, MiniEvent } from "./helpers/mini-dom.js";
import { FINISHED_TURN } from "./timelineFixtures.js";

type Steps = PlanPart["steps"];
type Outcome = "success" | "failure";
const COPYING = "Copying…", COPIED = "Plan copied.", FAILED = "Could not copy. Try again.";
const outcomes: readonly Outcome[] = ["success", "failure"];

const first: Steps = [{ text: "Read the notes", state: "done" }, { text: "Draft the list", state: "running" }];
const edited: Steps = [first[0]!, { text: "Draft the short list", state: "running" }];
const advanced: Steps = [first[0]!, { text: "Draft the list", state: "done" }];
const FIRST_TEXT = "- [x] Read the notes\n- [>] Draft the list";
const EDITED_TEXT = "- [x] Read the notes\n- [>] Draft the short list";

/** The same plan as a new snapshot sends it: no object is shared. */
const again = (steps: Steps): Steps => steps.map(step => ({ ...step }));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** A card whose clipboard writes wait until the test settles them, in any order. */
async function mount(card: (steps: Steps) => ReactElement =
  steps => createElement(PlanCard, { part: { id: "plan", steps } })) {
  const dom = installMiniDom();
  const waiting: { resolve: () => void; reject: (error: Error) => void }[] = [];
  const write = vi.fn((_text: string) => new Promise<void>((resolve, reject) => { waiting.push({ resolve, reject }); }));
  dom.window.agenc = { clipboardWrite: write, resolveMessagePaths: async () => ({}) };
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(dom.document.body as unknown as Element);
  const show = (steps: Steps) => act(async () => { root.render(card(steps)); });
  await show(first);
  const button = () => buttonNamed(dom, "copy")!;
  return {
    dom, write, show, button,
    status: () => dom.document.querySelector(".tl-copy-state")?.textContent ?? null,
    copy: () => act(async () => { button().dispatchEvent(new MiniEvent("click")); }),
    toggle: () => act(async () => { dom.document.querySelector(".tl-disclosure")!.dispatchEvent(new MiniEvent("click")); }),
    settle: (index: number, outcome: Outcome) => act(async () => {
      if (outcome === "success") waiting[index]!.resolve();
      else waiting[index]!.reject(new Error("Clipboard refused"));
    }),
    close: () => act(async () => root.unmount()),
  };
}

describe("plan copy feedback", () => {
  for (const [change, next] of [["editing a step", edited], ["a status change", advanced]] as const) {
    it.each(outcomes)(`ignores a deferred %s after ${change}`, async outcome => {
      const box = await mount();
      try {
        await box.copy();
        expect(box.write).toHaveBeenCalledExactlyOnceWith(FIRST_TEXT);
        expect(box.status()).toBe(COPYING);
        expect(box.button().hasAttribute("disabled")).toBe(true);
        await box.show(next);
        expect(box.status()).toBeNull();
        expect(box.button().hasAttribute("disabled")).toBe(false);
        await box.settle(0, outcome);
        expect(box.status()).toBeNull();
      } finally { await box.close(); }
    });
  }

  it.each(outcomes)("still reports a deferred %s after an identical rerender and keeps it through the next one", async outcome => {
    const box = await mount();
    const message = outcome === "success" ? COPIED : FAILED;
    try {
      await box.copy();
      await box.show(again(first));
      expect(box.status()).toBe(COPYING);
      expect(box.button().hasAttribute("disabled")).toBe(true);
      await box.settle(0, outcome);
      expect(box.status()).toBe(message);
      await box.show(again(first));
      expect(box.status()).toBe(message);
    } finally { await box.close(); }
  });

  it.each(outcomes)("keeps a deferred %s through collapse and expand", async outcome => {
    const box = await mount();
    const message = outcome === "success" ? COPIED : FAILED;
    try {
      await box.copy();
      await box.toggle();
      expect(box.dom.document.querySelector(".tl-steps")).toBeNull();
      expect(box.status()).toBe(COPYING);
      await box.settle(0, outcome);
      expect(box.status()).toBe(message);
      await box.toggle();
      expect(box.dom.document.querySelector(".tl-steps")).not.toBeNull();
      expect(box.status()).toBe(message);
    } finally { await box.close(); }
  });

  it("clears a successful retry when the plan changes", async () => {
    const box = await mount();
    try {
      await box.copy();
      await box.settle(0, "failure");
      expect(box.status()).toBe(FAILED);
      await box.copy();
      expect(box.status()).toBe(COPYING);
      await box.settle(1, "success");
      expect(box.status()).toBe(COPIED);
      expect(box.write.mock.calls).toEqual([[FIRST_TEXT], [FIRST_TEXT]]);
      await box.show(edited);
      expect(box.status()).toBeNull();
      await box.copy();
      expect(box.write).toHaveBeenLastCalledWith(EDITED_TEXT);
    } finally { await box.close(); }
  });

  it.each([
    ["a step is added", [...first, { text: "Check it", state: "pending" }]],
    ["a step is removed", first.slice(0, 1)],
    ["the steps swap places", [...first].reverse()],
    ["no step is left", []],
  ] as [string, Steps][])("clears an old failure when %s", async (_name, next) => {
    const box = await mount();
    try {
      await box.copy();
      await box.settle(0, "failure");
      expect(box.status()).toBe(FAILED);
      await box.show(next);
      expect(box.status()).toBeNull();
    } finally { await box.close(); }
  });

  it.each(outcomes)("a late %s of the old plan touches neither a pending nor a finished copy of the new one", async outcome => {
    const box = await mount();
    try {
      await box.copy();
      await box.show(edited);
      await box.copy();
      expect(box.write.mock.calls).toEqual([[FIRST_TEXT], [EDITED_TEXT]]);
      await box.settle(0, outcome);
      expect(box.status()).toBe(COPYING);
      expect(box.button().hasAttribute("disabled")).toBe(true);
      await box.settle(1, "success");
      expect(box.status()).toBe(COPIED);
    } finally { await box.close(); }
  });

  it("keeps the new result when the old plan's copy fails after it", async () => {
    const box = await mount();
    try {
      await box.copy();
      await box.show(edited);
      await box.copy();
      await box.settle(1, "success");
      await box.settle(0, "failure");
      expect(box.status()).toBe(COPIED);
    } finally { await box.close(); }
  });

  it.each(outcomes)("a %s from before the plan changed and changed back stays ignored", async outcome => {
    const box = await mount();
    try {
      await box.copy();
      await box.show(edited);
      await box.show(again(first));
      expect(box.status()).toBeNull();
      await box.copy();
      await box.settle(0, outcome);
      expect(box.status()).toBe(COPYING);
      await box.settle(1, "failure");
      expect(box.status()).toBe(FAILED);
    } finally { await box.close(); }
  });

  it.each(outcomes)("takes a %s after the card is gone without a complaint", async outcome => {
    const complain = vi.spyOn(console, "error").mockImplementation(() => {});
    const box = await mount();
    await box.copy();
    await box.close();
    await box.settle(0, outcome);
    expect(complain).not.toHaveBeenCalled();
  });

  it("does the same for the card under a chat turn", async () => {
    const turn = timelinePlan(FINISHED_TURN, false, { keep: () => false, absorbed: new Set<string>() }).turns[0]!;
    const box = await mount(steps => createElement(TurnCards, { hideUsage: true,
      turn: { ...turn, parts: [{ type: "plan", id: "plan-1", origin: "plan", steps }] } }));
    try {
      await box.copy();
      await box.show(again(first));
      expect(box.status()).toBe(COPYING);
      await box.show(advanced);
      expect(box.status()).toBeNull();
      await box.settle(0, "success");
      expect(box.status()).toBeNull();
    } finally { await box.close(); }
  });

  it("prefers the given copy handler, then the app bridge, then the browser clipboard", async () => {
    const onCopy = vi.fn((_text: string) => {});
    const own = await mount(steps => createElement(PlanCard, { part: { id: "plan", steps }, onCopy }));
    try {
      await own.copy();
      expect(onCopy).toHaveBeenCalledExactlyOnceWith(FIRST_TEXT);
      expect(own.write).not.toHaveBeenCalled();
      expect(own.status()).toBe(COPIED);
    } finally { await own.close(); }

    const browser = await mount();
    const writeText = vi.fn(async (_text: string) => {});
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    delete browser.dom.window.agenc;
    try {
      await browser.copy();
      expect(writeText).toHaveBeenCalledExactlyOnceWith(FIRST_TEXT);
      expect(browser.status()).toBe(COPIED);
      await browser.show(edited);
      expect(browser.status()).toBeNull();
    } finally { await browser.close(); }
  });
});
