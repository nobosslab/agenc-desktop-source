import { act, createElement, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TodoCard, type Todo } from "../src/renderer/src/components/TodoCard.js";
import { buttonNamed, installMiniDom, MiniEvent } from "./helpers/mini-dom.js";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const done = (content: string): Todo => ({ content, status: "completed" });
const active = (content: string): Todo => ({ content, status: "in_progress", activeForm: `Doing ${content}` });
const pending = (content: string): Todo => ({ content, status: "pending" });

async function mount(first: readonly Todo[], options: { open?: boolean; working?: boolean } = {}) {
  const dom = installMiniDom();
  const write = vi.fn(async (_text: string): Promise<void> => {});
  dom.window.agenc = { clipboardWrite: write };
  const toggled = vi.fn();
  // The pane owns the open state, as SessionView does.
  function Pane({ todos }: { readonly todos: readonly Todo[] }) {
    const [open, setOpen] = useState(options.open ?? true);
    return createElement(TodoCard, {
      todos, open, working: options.working ?? false,
      onToggle: () => { toggled(); setOpen(value => !value); },
    });
  }
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(dom.document.body as unknown as Element);
  const render = (todos: readonly Todo[]) => act(async () => { root.render(createElement(Pane, { todos })); });
  await render(first);
  const copyButton = () => dom.document.querySelector("button.todo-card-copy");
  return {
    dom, write, toggled, render, copyButton,
    head: () => dom.document.querySelector("button.todo-card-head")!,
    status: () => dom.document.querySelector('[role="status"]')!.textContent,
    click: () => act(async () => { copyButton()!.dispatchEvent(new MiniEvent("click")); }),
    close: () => act(async () => root.unmount()),
  };
}

describe("Copy remaining on the to-do card", () => {
  it("copies pending and paused tasks in list order, without completed ones", async () => {
    const todos = Object.freeze([
      pending("Write *notes* for `a_b` [draft]"), done("Read the brief"), active("Build # 2"), done("Plan"), pending("  Ship <it>  "),
    ].map(todo => Object.freeze(todo)));
    const box = await mount(todos);
    try {
      expect(box.dom.document.querySelector("li.paused")!.textContent).toBe("Build # 2");
      await box.click();
      expect(box.write).toHaveBeenCalledExactlyOnceWith(
        "- [ ] Write *notes* for `a_b` [draft]\n- [ ] Build # 2\n- [ ]   Ship <it>  ",
      );
      expect(box.dom.document.querySelectorAll("li")).toHaveLength(5);
    } finally { await box.close(); }
  });

  it("includes the running task while the turn works", async () => {
    const box = await mount([active("Build"), pending("Ship")], { working: true });
    try {
      await box.click();
      expect(box.write).toHaveBeenCalledExactlyOnceWith("- [ ] Build\n- [ ] Ship");
    } finally { await box.close(); }
  });

  it("keeps every unfinished task that shares a name", async () => {
    const box = await mount([pending("Run tests"), done("Run tests"), active("Fix"), pending("Run tests")]);
    try {
      await box.click();
      expect(box.write).toHaveBeenCalledExactlyOnceWith("- [ ] Run tests\n- [ ] Fix\n- [ ] Run tests");
      expect(box.copyButton()!.textContent).toBe("Copied 3 tasks");
    } finally { await box.close(); }
  });

  it("keeps a task with line breaks on one checklist line", async () => {
    const box = await mount([done("Plan"), pending("First part\r\n\r\n- [x] second part\n")]);
    try {
      await box.click();
      expect(box.write).toHaveBeenCalledExactlyOnceWith("- [ ] First part - [x] second part");
    } finally { await box.close(); }
  });

  it.each([true, false])("sits outside the disclosure and leaves it as it was (open: %s)", async open => {
    const box = await mount([done("Plan"), active("Build")], { open });
    try {
      vi.useFakeTimers();
      const button = buttonNamed(box.dom, "Copy remaining")!;
      expect(button.getAttribute("type")).toBe("button");
      expect(button.closest(".todo-card-head")).toBeNull();
      expect(button.closest(".todo-card-body")).toBeNull();
      button.focus();
      await box.click();
      expect(button.textContent).toBe("Copied 1 task");
      expect(box.status()).toBe("Copied 1 task");
      await act(async () => { vi.advanceTimersByTime(2000); });
      expect(button.textContent).toBe("Copy remaining");
      expect(box.status()).toBe("");
      expect(box.dom.document.activeElement).toBe(button);
      expect(box.toggled).not.toHaveBeenCalled();
      expect(box.head().getAttribute("aria-expanded")).toBe(String(open));
      await act(async () => { box.head().dispatchEvent(new MiniEvent("click")); });
      expect(box.head().getAttribute("aria-expanded")).toBe(String(!open));
      expect(box.write).toHaveBeenCalledTimes(1);
    } finally { await box.close(); }
  });

  it("reports a rejected write and can be tried again", async () => {
    const box = await mount([done("Plan"), pending("Build")]);
    try {
      box.write.mockRejectedValueOnce(new Error("denied"));
      await box.click();
      expect(box.copyButton()!.textContent).toBe("Could not copy");
      expect(box.status()).toBe("Could not copy");
      expect(box.toggled).not.toHaveBeenCalled();
      await box.click();
      expect(box.write).toHaveBeenCalledTimes(2);
      expect(box.status()).toBe("Copied 1 task");
    } finally { await box.close(); }
  });

  it("offers nothing to copy once every task is complete", async () => {
    const box = await mount([done("Plan"), done("Build")]);
    try {
      expect(box.dom.document.querySelector("button")).toBeNull();
      await box.render([done("Plan"), active("Build")]);
      expect(box.copyButton()).not.toBeNull();
      await box.render([done("Plan"), done("Build")]);
      expect(box.dom.document.querySelector("button")).toBeNull();
      expect(box.write).not.toHaveBeenCalled();
    } finally { await box.close(); }
  });

  it("confirms only a finished write, by what it copied, when the list changes meanwhile", async () => {
    const box = await mount([active("Build"), pending("Ship")]);
    try {
      let finish!: () => void;
      box.write.mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
      await box.click();
      await box.click();
      expect(box.write).toHaveBeenCalledExactlyOnceWith("- [ ] Build\n- [ ] Ship");
      expect(box.copyButton()!.getAttribute("aria-disabled")).toBe("true");
      expect(box.status()).toBe("");
      await box.render([done("Build"), active("Ship")]);
      await act(async () => { finish(); });
      expect(box.status()).toBe("Copied 2 tasks");
      await box.click();
      expect(box.write).toHaveBeenLastCalledWith("- [ ] Ship");
      expect(box.status()).toBe("Copied 1 task");
    } finally { await box.close(); }
  });

  it.each(["resolves", "rejects"])("stays quiet when the card goes before the write %s", async outcome => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const box = await mount([done("Plan"), active("Build")]);
    try {
      let settle!: () => void;
      box.write.mockImplementationOnce(() => new Promise<void>((resolve, reject) => {
        settle = outcome === "resolves" ? resolve : () => reject(new Error("denied"));
      }));
      await box.click();
      await box.render([done("Plan"), done("Build")]);
      await act(async () => { settle(); });
      expect(box.dom.document.querySelector(".todo-card")).toBeNull();
      await box.render([done("Plan"), active("Next")]);
      expect(box.copyButton()!.textContent).toBe("Copy remaining");
      expect(errors).not.toHaveBeenCalled();
    } finally { await box.close(); }
  });
});
