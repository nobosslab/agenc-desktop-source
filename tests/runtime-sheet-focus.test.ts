/** Tab stays inside the local runtime dialog, and moving focus never answers it. */
import { act, createElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { RuntimeSheet } from "../src/renderer/src/components/RuntimeSheet.js";
import type { RuntimeInstallOption } from "../src/shared/localModels.js";
import { installMiniDom, MiniEvent, type MiniDom, type MiniElement } from "./helpers/mini-dom.js";

const option = (kind: RuntimeInstallOption["kind"], label: string): RuntimeInstallOption =>
  ({ kind, label, note: "Fixture", method: "download", url: "https://example.test/runtime", automatic: true });
const ollama = option("ollama", "Runtime A");
const lmstudio = option("lmstudio", "Runtime B");

const onChoose = vi.fn();
let dom: MiniDom;
let outside: MiniElement;
let show: (options: readonly RuntimeInstallOption[]) => Promise<void>;
let unmount: () => Promise<void>;

beforeEach(async () => {
  dom = installMiniDom();
  Object.assign(dom.window, { setInterval, clearInterval });
  outside = dom.document.body.appendChild(dom.document.createElement("button"));
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as unknown as Element);
  show = (options) => act(async () => root.render(createElement(RuntimeSheet, { options, modelLabel: "Fixture 7B", onChoose })));
  unmount = () => act(async () => root.unmount());
});
afterEach(async () => {
  await unmount();
  vi.unstubAllGlobals();
});

const buttons = () => dom.document.querySelector('[role="dialog"]')!.querySelectorAll("button");
/** Which button has focus, counted from the top. The last one is Not now. */
const at = () => buttons().indexOf(dom.document.activeElement);
/** Sends a key to the focused element. True means the dialog handled it, false leaves it to the browser. */
const press = (key: string, more: object = {}) => {
  const event = Object.assign(new MiniEvent("keydown", { key }), more);
  dom.document.activeElement.dispatchEvent(event);
  return event.defaultPrevented;
};
const back = { shiftKey: true };

it("cycles from the last button to the first and back without choosing", async () => {
  await show([ollama, lmstudio]);
  expect(buttons()[2]!.textContent).toContain("Not now");
  expect(at()).toBe(0);
  expect(press("Tab", back)).toBe(true);
  expect(at()).toBe(2);
  expect(press("Tab")).toBe(true);
  expect(at()).toBe(0);
  expect(onChoose).not.toHaveBeenCalled();
});

it("focuses a single Not now button and keeps focus there in both directions", async () => {
  await show([]);
  expect(buttons()).toHaveLength(1);
  expect(dom.document.activeElement.textContent).toContain("Not now");
  for (const more of [{}, back]) {
    expect(press("Tab", more)).toBe(true);
    expect(at()).toBe(0);
  }
  expect(onChoose).not.toHaveBeenCalled();
});

it("leaves movement between the buttons to the browser", async () => {
  await show([ollama, lmstudio]);
  for (const [index, more] of [[0, {}], [1, {}], [1, back], [2, back]] as const) {
    buttons()[index]!.focus();
    expect(press("Tab", more)).toBe(false);
    expect(at()).toBe(index);
  }
  expect(onChoose).not.toHaveBeenCalled();
});

it("leaves other keys, shortcuts with Tab and a handled Tab alone", async () => {
  await show([ollama, lmstudio]);
  buttons()[2]!.focus();
  for (const more of [{ ctrlKey: true }, { altKey: true }, { metaKey: true }]) expect(press("Tab", more)).toBe(false);
  for (const key of ["Enter", " ", "ArrowDown", "Home"]) expect(press(key)).toBe(false);
  expect(at()).toBe(2);
  buttons()[2]!.addEventListener("keydown", (event) => event.preventDefault());
  press("Tab");
  expect(at()).toBe(2);
  expect(onChoose).not.toHaveBeenCalled();
});

it("takes Tab when nothing has focus, but not from a control outside", async () => {
  await show([ollama, lmstudio]);
  for (const [more, index] of [[{}, 0], [back, 2]] as const) {
    dom.document.body.focus();
    expect(press("Tab", more)).toBe(true);
    expect(at()).toBe(index);
  }
  dom.document.querySelector('[role="dialog"]')!.focus();
  expect(press("Tab", back)).toBe(true);
  expect(at()).toBe(2);
  for (const more of [{}, back]) {
    outside.focus();
    expect(press("Tab", more)).toBe(false);
    expect(dom.document.activeElement).toBe(outside);
  }
  expect(onChoose).not.toHaveBeenCalled();
});

it("uses the buttons that are there and enabled when Tab is pressed", async () => {
  await show([]);
  await show([ollama, lmstudio]);
  expect(at()).toBe(2);
  expect(press("Tab")).toBe(true);
  expect(at()).toBe(0);
  Object.assign(buttons()[2]!, { disabled: true });
  expect(press("Tab", back)).toBe(true);
  expect(at()).toBe(1);
  Object.assign(buttons()[2]!, { disabled: false });
  await show([]);
  buttons()[0]!.focus();
  expect(press("Tab")).toBe(true);
  expect(at()).toBe(0);
  expect(onChoose).not.toHaveBeenCalled();
});

it("keeps selection and Escape as they were", async () => {
  await show([ollama, lmstudio]);
  for (const button of buttons()) await act(async () => { button.dispatchEvent(new MiniEvent("click")); });
  expect(onChoose.mock.calls).toEqual([[ollama], [lmstudio], [null]]);
  expect(press("Escape")).toBe(true);
  expect(onChoose.mock.calls.slice(3)).toEqual([[null]]);
});

it("handles no key after it is unmounted", async () => {
  await show([ollama]);
  dom.document.body.focus();
  expect(press("Tab")).toBe(true);
  await unmount();
  dom.document.body.focus();
  for (const key of ["Tab", "Escape"]) expect(press(key)).toBe(false);
  expect(press("Tab", back)).toBe(false);
  expect(dom.document.activeElement).toBe(dom.document.body);
  expect(onChoose).not.toHaveBeenCalled();
});
