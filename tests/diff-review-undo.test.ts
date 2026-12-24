import { act, createElement, type ReactElement } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { buttonNamed, installMiniDom, MiniEvent } from "./helpers/mini-dom.js";
import { DiffReviewProvider, ReviewDraft, reviewMessage, useDiffReview } from "../src/renderer/src/components/DiffReview.js";
import type { ReviewComment } from "../src/renderer/src/components/DiffReview.js";
import { DiffView } from "../src/renderer/src/components/DiffView.js";

// One Undo for the last removed draft comment. It only changes the draft; nothing here may send it.
let review: ReturnType<typeof useDiffReview> = null;
function Capture() { review = useDiffReview(); return null; }

const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
  vi.unstubAllGlobals();
});

const note = (text: string, line: number): ReviewComment => ({
  reference: `src/a.ts:${line} [new]`, label: `a.ts line ${line}`, scope: `commit ${line}`, excerpt: `+  const value = ${line}\n `,
  lines: [JSON.stringify(["src/a.ts", "new", line, `const value = ${line}`])], text,
});
const [first, second, third] = [note("First note", 1), note("Second note\n  with an indent", 2), note("Third note", 3)] as const;

async function mount(sessionId: string, comments: readonly ReviewComment[] = [], view?: ReactElement) {
  const dom = installMiniDom();
  // Minimal DOM has no browser reflection of textarea.defaultValue.
  const create = dom.document.createElement.bind(dom.document);
  dom.document.createElement = tag => {
    const el = create(tag);
    if (tag === "textarea") Object.defineProperty(el, "defaultValue", { get: () => el.value, set: value => { el.value = value; } });
    return el;
  };
  const { createRoot } = await import("react-dom/client");
  const container = dom.document.createElement("div");
  dom.document.body.appendChild(container);
  const root = createRoot(container as unknown as Element);
  cleanup.push(async () => { await act(async () => root.unmount()); });
  const onSend = vi.fn((_message: string) => true);
  const onReview = vi.fn();
  const render = (id: string | undefined, panel = true) => act(async () => {
    root.render(createElement(DiffReviewProvider, { sessionId: id, onSend, onReview, children: [
      createElement(Capture, { key: "capture" }), createElement("div", { key: "view" }, view),
      ...(panel ? [createElement(ReviewDraft, { key: "draft" })] : []),
    ] }));
  });
  await render(sessionId);
  const add = (comment: ReviewComment) => act(async () => { review!.add(comment); });
  for (const comment of comments) await add(comment);
  onReview.mockClear();
  const fire = (selector: string, type = "click", value?: string) => act(async () => {
    const node = container.querySelector(selector);
    if (node === null) throw new Error(`no element ${selector}`);
    if (value !== undefined) node.value = value;
    node.dispatchEvent(new MiniEvent(type));
  });
  const undo = () => buttonNamed(dom, "Undo");
  const press = (label: string) => act(async () => { buttonNamed(dom, label)!.dispatchEvent(new MiniEvent("click")); });
  const remove = (row: number) => fire(`[aria-label="Remove comment ${row}"]`);
  return { container, render, onSend, onReview, add, fire, undo, press, remove };
}

it("puts a removed middle comment back in its place with its text, excerpt, scope and line reference", async () => {
  const app = await mount("undo-middle", [first, second, third]);
  expect(app.undo()).toBeUndefined();

  await app.remove(2);
  expect(review!.comments).toEqual([first, third]);
  expect(app.container.textContent).toContain("Comment removed");

  await app.press("Undo");
  expect(review!.comments).toEqual([first, second, third]);
  expect(review!.comments[1]).toBe(second);
  expect(app.container.querySelectorAll("p").map(row => row.textContent)).toEqual([first.text, second.text, third.text]);
  expect(app.container.textContent).not.toContain("Comment removed");
  expect(app.onSend).not.toHaveBeenCalled();
  expect(app.onReview).not.toHaveBeenCalled();
});

it("puts a removed last comment back at the end", async () => {
  const app = await mount("undo-last", [first, second, third]);
  await app.remove(3);
  await app.press("Undo");
  expect(review!.comments).toEqual([first, second, third]);
  expect(app.onSend).not.toHaveBeenCalled();
});

it("still offers Undo when the final comment is gone, and marks its diff lines again", async () => {
  const patch = "*** Begin Patch\n*** Update File: src/math.ts\n@@ -10,2 +10,2 @@\n-const total = a - b;\n+const total = a + b;\n*** End Patch";
  const app = await mount("undo-final", [], createElement(DiffView, { patch, scope: "commit abc1234" }));
  await app.fire("button.review-line");
  await app.fire('[aria-label="Line comment"]', "input", "Check the sign.");
  await app.fire(".review-form", "submit");
  const [original] = review!.comments;
  expect(original).toMatchObject({ reference: "src/math.ts:10 [old]", scope: "commit abc1234", excerpt: "-const total = a - b;", text: "Check the sign." });

  await app.remove(1);
  expect(review!.comments).toEqual([]);
  expect(app.container.querySelectorAll(".review-line.commented")).toHaveLength(0);
  expect(app.container.querySelector(".review-draft")!.querySelectorAll("button").map(button => button.textContent)).toEqual(["Undo"]);

  await app.press("Undo");
  expect(review!.comments).toEqual([original]);
  expect(app.container.querySelectorAll(".review-line.commented")).toHaveLength(1);
  expect(app.onSend).not.toHaveBeenCalled();

  // The restored comment is an ordinary draft again: only Send comments sends it, once.
  await app.press("Send comments");
  expect(app.onSend).toHaveBeenCalledExactlyOnceWith(reviewMessage([original!]));
});

it("undoes a removal once", async () => {
  const app = await mount("undo-once", [first, second]);
  await app.remove(1);
  await act(async () => { review!.restore(); review!.restore(); });
  expect(review!.comments).toEqual([first, second]);
  expect(app.undo()).toBeUndefined();
  await act(async () => { review!.restore(); });
  expect(review!.comments).toEqual([first, second]);
});

it("after two removals brings back only the second one", async () => {
  const app = await mount("undo-two", [first, second, third]);
  await app.remove(1);
  await app.remove(2);
  expect(review!.comments).toEqual([second]);
  await app.press("Undo");
  expect(review!.comments).toEqual([second, third]);
  expect(app.undo()).toBeUndefined();
});

it("drops Undo after a successful send, and keeps it when the chat refuses the review", async () => {
  const app = await mount("undo-send", [first, second]);
  await app.remove(1);
  app.onSend.mockReturnValueOnce(false);
  await app.press("Send comments");
  expect(app.container.textContent).toContain("This chat could not accept the review.");
  expect(app.undo()).toBeDefined();

  await app.press("Send comments");
  expect(app.onSend).toHaveBeenLastCalledWith(reviewMessage([second]));
  expect(app.container.querySelector(".review-draft")).toBeNull();
  await act(async () => { review!.restore(); });
  expect(review!.comments).toEqual([]);

  await app.add(third);
  expect(app.undo()).toBeUndefined();
  expect(app.onSend).toHaveBeenCalledTimes(2);
});

it.each([["another session", "undo-switch-b"], ["no session", undefined]])("drops Undo when the chat switches to %s and back", async (_name, other) => {
  const app = await mount("undo-switch-a", [first, second]);
  await app.remove(1);

  await app.render(other);
  expect(app.undo()).toBeUndefined();
  await act(async () => { review?.restore(); });
  expect(review?.comments ?? []).toEqual([]);

  await app.render("undo-switch-a");
  expect(app.undo()).toBeUndefined();
  await act(async () => { review!.restore(); });
  expect(review!.comments).toEqual([second]);
  expect(app.onSend).not.toHaveBeenCalled();
  await act(async () => { review!.remove(0); });
});

it("keeps Undo while only the git panel is closed", async () => {
  const app = await mount("undo-panel", [first]);
  await app.remove(1);
  await app.render("undo-panel", false);
  await app.render("undo-panel");
  await app.press("Undo");
  expect(review!.comments).toEqual([first]);
});

it("keeps what was edited, added or still being typed since the removal", async () => {
  const app = await mount("undo-edits", [first, second, third]);
  await app.remove(1);
  await app.fire('[aria-label="Edit comment 1"]');
  await app.fire('[aria-label="Edit comment 1"]', "input", "Second note, saved");
  await app.fire("form", "submit");
  const added = note("Added later", 4);
  await app.add(added);
  await app.fire('[aria-label="Edit comment 2"]');
  await app.fire('[aria-label="Edit comment 2"]', "input", "Third note, still open");

  await app.press("Undo");
  expect(review!.comments).toEqual([first, { ...second, text: "Second note, saved" }, third, added]);
  expect(app.container.querySelector<HTMLTextAreaElement>("textarea")!.getAttribute("aria-label")).toBe("Edit comment 3");
  expect(app.container.querySelector<HTMLTextAreaElement>("textarea")!.value).toBe("Third note, still open");
  await app.fire("form", "submit");
  expect(review!.comments[2]).toEqual({ ...third, text: "Third note, still open" });
  expect(app.onSend).not.toHaveBeenCalled();
});
