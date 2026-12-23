import { act, createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SessionMeta } from "../src/renderer/src/sessionMeta.js";
import { buttonNamed, installMiniDom, MiniElement, MiniEvent, MiniNode } from "./helpers/mini-dom.js";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

type KeyInit = { readonly isComposing?: boolean; readonly keyCode?: number };

/** The marks of a key the input method has: Chromium sets both, other cases only one of them. */
const COMPOSING: readonly (readonly [string, KeyInit])[] = [
  ["isComposing and keyCode 229", { isComposing: true, keyCode: 229 }],
  ["isComposing only", { isComposing: true }],
  ["keyCode 229 only", { isComposing: false, keyCode: 229 }],
];

const PROMPTS = [
  { item: "Rename…", title: "Rename session", initial: "Old name",
    saved: { title: "日本語", titleSource: "person" }, blank: { title: undefined, titleSource: undefined } },
  { item: "Move to group…", title: "Move to group", initial: "Old group",
    saved: { group: "日本語", pinned: false }, blank: { group: undefined } },
] as const;

/** Opens the prompt from the real session menu. `look` is the chat look, which draws a native dialog. */
async function openPrompt(item: string, look: boolean) {
  const dom = installMiniDom();
  vi.stubGlobal("Node", MiniNode);
  vi.stubGlobal("HTMLElement", MiniElement);
  dom.window.agenc = { timeline: look };
  // The mini DOM has no native dialog. Mirror the two methods ChatDialog uses.
  const create = dom.document.createElement.bind(dom.document);
  vi.spyOn(dom.document, "createElement").mockImplementation(tag => Object.assign(create(tag),
    tag === "dialog" && { showModal() {}, close() {} }));
  const { createRoot } = await import("react-dom/client");
  const { SessionMenu } = await import("../src/renderer/src/components/SessionMenu.js");
  const trigger = dom.document.body.appendChild(create("button"));
  const root = createRoot(dom.document.body.appendChild(create("div")) as unknown as Element);
  const onMetaChange = vi.fn<(id: string, patch: SessionMeta) => void>();
  const onClose = vi.fn(() => root.render(null));
  const behind = vi.fn();
  await act(async () => root.render(createElement(SessionMenu, {
    session: { sessionId: "sample" }, running: false, meta: { title: "Old name", group: "Old group" },
    anchor: { top: 0, left: 0 }, trigger: trigger as unknown as HTMLElement,
    onMetaChange, onForkSession() {}, onTerminateSession() {}, onClose,
  })));
  await act(async () => { buttonNamed(dom, item)!.dispatchEvent(new MiniEvent("click")); });
  // Stands for the window listeners of the panels under the prompt.
  dom.window.addEventListener("keydown", behind);
  const input = () => dom.document.querySelector("input.secret-input");
  return {
    onMetaChange, onClose, behind, input,
    title: () => dom.document.querySelector("h2")?.textContent,
    type: (value: string) => act(async () => {
      input()!.value = value;
      input()!.dispatchEvent(new MiniEvent("input"));
    }),
    /** As the browser does it: an Escape nobody prevented also cancels the open dialog. */
    key: (key: string, init: KeyInit = {}) => act(async () => {
      const event = Object.assign(new MiniEvent("keydown", { key }),
        { isComposing: false, keyCode: key === "Enter" ? 13 : 27 }, init);
      const dialog = dom.document.querySelector("dialog");
      input()!.dispatchEvent(event);
      if (key === "Escape" && !event.defaultPrevented) dialog?.dispatchEvent(new MiniEvent("cancel", { bubbles: false }));
    }),
    click: (label: string) => act(async () => { buttonNamed(dom, label)!.dispatchEvent(new MiniEvent("click")); }),
    unmount: () => act(async () => root.unmount()),
  };
}

describe.each([["classic look", false], ["chat look", true]] as const)("%s", (_name, look) => {
  describe.each(PROMPTS)("$title", ({ item, title, initial, saved, blank }) => {
    it.each(COMPOSING)("keeps the prompt open for composing Enter, then saves once (%s)", async (_marks, init) => {
      const prompt = await openPrompt(item, look);
      try {
        expect(prompt.title()).toBe(title);
        await prompt.type("にほんご");
        await prompt.key("Enter", init);
        await prompt.key("Enter", init);
        expect(prompt.input()?.value).toBe("にほんご");
        expect(prompt.onMetaChange).not.toHaveBeenCalled();
        expect(prompt.onClose).not.toHaveBeenCalled();

        await prompt.type(" 日本語 ");
        await prompt.key("Enter");
        expect(prompt.onMetaChange.mock.calls).toEqual([["sample", saved]]);
        expect(prompt.onClose).toHaveBeenCalledTimes(1);
        expect(prompt.input()).toBeNull();
      } finally { await prompt.unmount(); }
    });

    it.each(COMPOSING)("keeps the prompt open for composing Escape, then cancels once (%s)", async (_marks, init) => {
      const prompt = await openPrompt(item, look);
      try {
        await prompt.type("にほんご");
        await prompt.key("Escape", init);
        await prompt.key("Escape", init);
        expect(prompt.input()?.value).toBe("にほんご");
        expect(prompt.onClose).not.toHaveBeenCalled();
        expect(prompt.behind).not.toHaveBeenCalled();

        await prompt.key("Escape");
        expect(prompt.onClose).toHaveBeenCalledTimes(1);
        expect(prompt.onMetaChange).not.toHaveBeenCalled();
        expect(prompt.input()).toBeNull();
      } finally { await prompt.unmount(); }
    });

    it.each(["", "   "])("still saves blank input %j as an empty value", async value => {
      const prompt = await openPrompt(item, look);
      try {
        await prompt.type(value);
        await prompt.key("Enter");
        expect(prompt.onMetaChange).toHaveBeenCalledTimes(1);
        expect(prompt.onMetaChange.mock.calls[0]).toStrictEqual(["sample", blank]);
        expect(prompt.onClose).toHaveBeenCalledTimes(1);
      } finally { await prompt.unmount(); }
    });

    it("still cancels and saves once from the buttons", async () => {
      let prompt = await openPrompt(item, look);
      try {
        expect(prompt.input()?.value).toBe(initial);
        await prompt.type("日本語");
        await prompt.click("Cancel");
        expect(prompt.onMetaChange).not.toHaveBeenCalled();
        expect(prompt.onClose).toHaveBeenCalledTimes(1);
      } finally { await prompt.unmount(); }
      prompt = await openPrompt(item, look);
      try {
        await prompt.type("日本語");
        await prompt.click("Save");
        expect(prompt.onMetaChange.mock.calls).toEqual([["sample", saved]]);
        expect(prompt.onClose).toHaveBeenCalledTimes(1);
      } finally { await prompt.unmount(); }
    });
  });
});
