/**
 * Keys pressed while an input method is composing belong to it, not to the
 * search palette. Mounted over the mini DOM with made-up chats and models.
 */
import { act, createElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SearchPalette } from "../src/renderer/src/components/SearchPalette.js";
import type { SessionInfo } from "../src/shared/types.js";
import { installMiniDom, MiniEvent, type MiniDom, type MiniElement } from "./helpers/mini-dom.js";

vi.mock("react-dom", async (load) => ({
  ...(await load<typeof import("react-dom")>()),
  createPortal: (children: unknown) => children,
}));

const sessions = ["alpha", "beta", "gamma"].map(name => ({ sessionId: name, cwd: `/fixture/${name}` })) as unknown as SessionInfo[];
const sessionMeta = Object.fromEntries(sessions.map(({ sessionId }) => [sessionId, { title: `Chat ${sessionId}` }]));
const models = [{ id: "chat-model", label: "Chat model" }];

let dom: MiniDom;
let unmount: () => Promise<void>;
let input: MiniElement & { type?: string };
const onPick = vi.fn();
const onPickModel = vi.fn();
const onClose = vi.fn();

beforeEach(async () => {
  dom = installMiniDom();
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as unknown as Element);
  await act(async () => root.render(createElement(SearchPalette, { models, onPickModel, sessions, sessionMeta, onPick, onClose })));
  unmount = () => act(async () => root.unmount());
  input = dom.document.querySelector("input")!;
});

afterEach(async () => {
  await unmount();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

/** Press a key as the browser does. Returns the event to see if it was taken. */
async function press(key: string, isComposing = false): Promise<MiniEvent> {
  const event = Object.assign(new MiniEvent("keydown", { key }), { isComposing });
  await act(async () => { input.dispatchEvent(event); });
  return event;
}

async function type(value: string): Promise<void> {
  // A browser reads an input without a type as text. React asks for it.
  input.type ??= "text";
  await act(async () => { input.value = value; input.dispatchEvent(new MiniEvent("input")); });
}

const highlighted = (): string[] => dom.document.querySelectorAll("button")
  .filter(row => (row.getAttribute("class") ?? "").split(" ").includes("hot")).map(row => row.textContent);

it("does not open a chat with the Enter that confirms composed text", async () => {
  await press("Enter", true);
  expect(onPick).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();

  await press("Enter");
  expect(onPick).toHaveBeenCalledExactlyOnceWith(sessions[0]);
  expect(onClose).toHaveBeenCalledOnce();
});

it("does not select a model with the Enter that confirms composed text", async () => {
  await type("model");
  await press("Enter", true);
  expect(onPickModel).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();

  await press("Enter");
  expect(onPickModel).toHaveBeenCalledExactlyOnceWith("chat-model");
  expect(onPick).not.toHaveBeenCalled();
  expect(onClose).toHaveBeenCalledOnce();
});

it("leaves the arrow keys to the input method, then moves the highlight again", async () => {
  expect(highlighted()).toEqual([expect.stringContaining("Chat alpha")]);
  for (const key of ["ArrowDown", "ArrowUp"]) {
    const event = await press(key, true);
    expect(event.defaultPrevented).toBe(false);
    expect(highlighted()).toEqual([expect.stringContaining("Chat alpha")]);
  }

  expect((await press("ArrowDown")).defaultPrevented).toBe(true);
  expect(highlighted()).toEqual([expect.stringContaining("Chat beta")]);
  // Composing again keeps the row that was reached.
  await press("ArrowDown", true);
  await press("ArrowUp", true);
  expect(highlighted()).toEqual([expect.stringContaining("Chat beta")]);
  await press("ArrowDown");
  await press("ArrowUp");
  await press("Enter");
  expect(onPick).toHaveBeenCalledExactlyOnceWith(sessions[1]);
});

it("stays open on the Escape that cancels composed text, then closes on the next one", async () => {
  await press("Escape", true);
  expect(onClose).not.toHaveBeenCalled();
  expect(dom.document.querySelector("input")).toBe(input);

  await press("Escape");
  expect(onClose).toHaveBeenCalledOnce();
  expect(onPick).not.toHaveBeenCalled();
});
