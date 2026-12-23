import { act, createElement, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { COMPOSER_MODES } from "../src/renderer/src/components/composerModes.js";
import type { QueuedMessage } from "../src/renderer/src/components/QueuedMessages.js";
import { buttonNamed, installMiniDom, MiniEvent, MiniNode } from "./helpers/mini-dom.js";

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

type KeyInit = { readonly isComposing?: boolean; readonly keyCode?: number };

/** The marks of a key the IME has. The Enter that ends a word can come with the key code alone. */
const COMPOSING: readonly (readonly [string, KeyInit])[] = [
  ["isComposing and keyCode 229", { isComposing: true, keyCode: 229 }],
  ["isComposing only", { isComposing: true }],
  ["keyCode 229 only", { keyCode: 229 }],
];

const prefix = ["swarm", "plan"].map(key => `${COMPOSER_MODES.find(mode => mode.key === key)!.prefix}\n`).join("");
const image = "/tmp/sample.png";
const QUEUE: readonly QueuedMessage[] = [
  { id: "a", text: "First request" },
  { id: "b", text: "Second request" },
  { id: "c", text: `${prefix}Third request\n![attachment](${image})\nAttached file: /tmp/sample.txt`,
    imageAttachments: [image], textAttachments: ["/tmp/sample.txt"] },
];

async function mountQueue() {
  const dom = installMiniDom();
  vi.stubGlobal("Node", MiniNode);
  // React listens for composition events and reads an input's type only where the browser has them.
  dom.window.CompositionEvent = class {};
  const create = dom.document.createElement.bind(dom.document);
  vi.spyOn(dom.document, "createElement").mockImplementation(tag => Object.assign(create(tag), tag === "input" && { type: "text" }));
  const { createRoot } = await import("react-dom/client");
  const { QueuedMessages, editQueuedMessage } = await import("../src/renderer/src/components/QueuedMessages.js");
  const onEdit = vi.fn<(id: string, text: string) => void>();
  /** Every way a message could leave the queue or move in it. */
  const other = vi.fn();
  /** Stands for the window listeners of the panels around the queue. */
  const above = vi.fn();
  dom.window.addEventListener("keydown", event => above(event.key));
  let items = QUEUE;
  let setItems: (next: readonly QueuedMessage[]) => void;
  function Queue() {
    [items, setItems] = useState(QUEUE);
    return createElement(QueuedMessages, {
      items,
      onEdit: (id, text) => { onEdit(id, text); setItems(items.map(item => item.id === id ? editQueuedMessage(item, text) : item)); },
      onSteer: other, onRemove: other, onSideChat: other, onDisableQueueing: other, onReorder: other, onResume: other,
    });
  }
  const root = createRoot(dom.document.body.appendChild(create("div")) as unknown as Element);
  await act(async () => root.render(createElement(Queue)));
  const input = () => dom.document.querySelector("input.queue-input");
  const send = (type: string) => act(async () => { input()!.dispatchEvent(new MiniEvent(type)); });
  return {
    onEdit, other, above, input,
    items: () => items,
    setItems: (next: readonly QueuedMessage[]) => act(async () => setItems(next)),
    shown: () => dom.document.querySelectorAll("span.queue-text").map(node => node.textContent),
    edit: async (id: string) => {
      const more = dom.document.querySelectorAll('button[title="More"]')[items.findIndex(item => item.id === id)]!;
      await act(async () => { more.dispatchEvent(new MiniEvent("click")); });
      await act(async () => { buttonNamed(dom, "Edit message")!.dispatchEvent(new MiniEvent("click")); });
    },
    type: async (value: string) => { input()!.value = value; await send("input"); },
    /** Returns whether the page cancelled the key. */
    key: async (key: "Enter" | "Escape", init: KeyInit = {}) => {
      const event = Object.assign(new MiniEvent("keydown", { key }), { isComposing: false, keyCode: key === "Enter" ? 13 : 27 }, init);
      await act(async () => { input()!.dispatchEvent(event); });
      return event.defaultPrevented;
    },
    compositionStart: () => send("compositionstart"),
    compositionEnd: () => send("compositionend"),
    blur: () => send("focusout"),
    unmount: () => act(async () => root.unmount()),
  };
}

type Mounted = Awaited<ReturnType<typeof mountQueue>>;

async function withQueue(run: (queue: Mounted) => Promise<void>): Promise<void> {
  const queue = await mountQueue();
  try {
    await run(queue);
    // No test here may send, remove or move a message.
    expect(queue.other).not.toHaveBeenCalled();
  } finally { await queue.unmount(); }
}

describe("editing a queued message with an IME", () => {
  it.each(COMPOSING)("leaves a composing Enter to the IME, then saves once (%s)", (_marks, init) => withQueue(async queue => {
    await queue.edit("b");
    expect(queue.input()?.value).toBe("Second request");
    await queue.compositionStart();
    await queue.type("にほん");
    expect(await queue.key("Enter", init)).toBe(false);
    expect(await queue.key("Enter", init)).toBe(false);
    expect(queue.input()?.value).toBe("にほん");
    expect(queue.onEdit).not.toHaveBeenCalled();

    await queue.type("日本");
    await queue.compositionEnd();
    expect(queue.onEdit).not.toHaveBeenCalled();
    await queue.key("Enter");
    expect(queue.onEdit.mock.calls).toEqual([["b", "日本"]]);
    expect(queue.input()).toBeNull();
    expect(queue.items()).toEqual([QUEUE[0], { id: "b", text: "日本" }, QUEUE[2]]);
  }));

  it.each(COMPOSING)("leaves a composing Escape to the IME, then cancels once (%s)", (_marks, init) => withQueue(async queue => {
    await queue.edit("b");
    await queue.compositionStart();
    await queue.type("にほん");
    expect(await queue.key("Escape", init)).toBe(false);
    expect(await queue.key("Escape", init)).toBe(false);
    expect(queue.input()?.value).toBe("にほん");
    // Not prevented, so it must not reach a panel that would close on it.
    expect(queue.above).not.toHaveBeenCalled();

    await queue.compositionEnd();
    expect(await queue.key("Escape")).toBe(true);
    expect(queue.input()).toBeNull();
    expect(queue.onEdit).not.toHaveBeenCalled();
    expect(queue.items()).toEqual(QUEUE);
    expect(queue.shown()[1]).toBe("Second request");
  }));

  it("saves with the mode prefixes and the attachments the message was queued with", () => withQueue(async queue => {
    await queue.edit("c");
    const words = `Third request\n![attachment](${image})\nAttached file: /tmp/sample.txt`;
    expect(queue.input()?.value).toBe(words);
    await queue.compositionStart();
    await queue.type(`日本 ${words}`);
    await queue.key("Enter", { isComposing: true, keyCode: 229 });
    await queue.key("Escape", { isComposing: true, keyCode: 229 });
    await queue.compositionEnd();
    await queue.key("Enter");
    const text = `${prefix}日本 ${words}`;
    expect(queue.onEdit.mock.calls).toEqual([["c", text]]);
    expect(queue.items()).toEqual([QUEUE[0], QUEUE[1], { ...QUEUE[2], text }]);
  }));

  it("waits for the end of the word when focus leaves in the middle of it", () => withQueue(async queue => {
    await queue.edit("b");
    await queue.compositionStart();
    await queue.type("にほん");
    await queue.blur();
    expect(queue.input()?.value).toBe("にほん");
    expect(queue.onEdit).not.toHaveBeenCalled();
    await queue.type("日本");
    await queue.compositionEnd();
    expect(queue.onEdit.mock.calls).toEqual([["b", "日本"]]);
    expect(queue.input()).toBeNull();
  }));

  it("does not hold the next edit after a message left the queue in the middle of a word", () => withQueue(async queue => {
    await queue.edit("a");
    await queue.compositionStart();
    await queue.setItems(QUEUE.slice(1));
    expect(queue.input()).toBeNull();
    await queue.edit("b");
    await queue.type("Changed request");
    await queue.blur();
    expect(queue.onEdit.mock.calls).toEqual([["b", "Changed request"]]);
  }));
});

describe("editing a queued message without an IME", () => {
  it.each(["Enter", "blur"])("saves the trimmed text once on %s", how => withQueue(async queue => {
    await queue.edit("a");
    await queue.type("  Changed request ");
    if (how === "blur") await queue.blur(); else await queue.key("Enter");
    expect(queue.onEdit.mock.calls).toEqual([["a", "Changed request"]]);
    expect(queue.input()).toBeNull();
    expect(queue.shown()[0]).toBe("Changed request");
  }));

  it("closes without an edit on Escape", () => withQueue(async queue => {
    await queue.edit("a");
    await queue.type("Changed request");
    expect(await queue.key("Escape")).toBe(true);
    expect(queue.onEdit).not.toHaveBeenCalled();
    expect(queue.input()).toBeNull();
    expect(queue.shown()[0]).toBe("First request");
  }));

  it("keeps the message when the text is blank", () => withQueue(async queue => {
    await queue.edit("a");
    await queue.type("   ");
    await queue.key("Enter");
    expect(queue.onEdit).not.toHaveBeenCalled();
    expect(queue.items()).toEqual(QUEUE);
  }));
});
