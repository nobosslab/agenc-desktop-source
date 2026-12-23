import { act, createElement, useState } from "react";
import { afterEach, expect, it, vi } from "vitest";

import type { AvatarChoice } from "../src/renderer/src/avatar.js";
import { AvatarPicker } from "../src/renderer/src/components/AvatarPicker.js";
import { installMiniDom, MiniEvent, type MiniElement } from "./helpers/mini-dom.js";

const FIRST = "data:image/png;base64,Zmlyc3Q=";
const SECOND = "data:image/png;base64,c2Vjb25k";

afterEach(() => { vi.unstubAllGlobals(); });

/** `count` pickers that keep their own avatar, over a pickImage each test settles by hand. */
async function mount(initial: AvatarChoice = { kind: "default", index: 1 }, count = 1) {
  const dom = installMiniDom();
  const requests: { resolve: (dataUrl: string | null) => void; reject: (error: unknown) => void }[] = [];
  const pickImage = vi.fn(() => new Promise<string | null>((resolve, reject) => { requests.push({ resolve, reject }); }));
  Object.assign(dom.window, { agenc: { pickImage } });
  const onChange = vi.fn();
  function Harness() {
    const [choice, setChoice] = useState(initial);
    return createElement(AvatarPicker, { choice, onChange: next => { onChange(next); setChoice(next); } });
  }
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as unknown as Element);
  await act(async () => root.render(Array.from({ length: count }, (_, key) => createElement(Harness, { key }))));
  const upload = (picker = 0) => dom.document.querySelectorAll('button[aria-label="Use a local image"]')[picker]!;
  const click = (...targets: MiniElement[]) => act(async () => {
    for (const target of targets) target.dispatchEvent(new MiniEvent("click"));
  });
  return {
    dom, pickImage, onChange, upload, click,
    settle: (index: number, how: "resolve" | "reject", value: unknown) =>
      act(async () => { requests[index]![how](value as string | null); }),
    busy: (picker = 0) => [upload(picker).getAttribute("aria-busy"), upload(picker).getAttribute("aria-disabled")],
    pressed: () => dom.document.querySelectorAll('button[aria-pressed="true"]')
      .map(button => button.getAttribute("aria-label") ?? button.getAttribute("title")),
    error: () => dom.document.querySelector(".avatar-hint")?.textContent,
    close: () => act(async () => root.unmount()),
  };
}

const IDLE = ["false", "false"];
const BUSY = ["true", "true"];

it("sends one request for rapid clicks and reports a single change on success", async () => {
  const h = await mount();
  expect(h.busy()).toEqual(IDLE);
  h.upload().focus();

  // All three land before React renders the busy state.
  await h.click(h.upload(), h.upload(), h.upload());
  expect(h.pickImage).toHaveBeenCalledTimes(1);
  expect(h.busy()).toEqual(BUSY);

  // And again once it is on screen. The control keeps its name, and focus because it is not `disabled`.
  await h.click(h.upload());
  expect(h.pickImage).toHaveBeenCalledTimes(1);
  expect(h.upload().hasAttribute("disabled")).toBe(false);
  expect(h.dom.document.activeElement).toBe(h.upload());
  expect(h.onChange).not.toHaveBeenCalled();

  await h.settle(0, "resolve", FIRST);
  expect(h.onChange.mock.calls).toEqual([[{ kind: "custom", dataUrl: FIRST }]]);
  expect(h.pressed()).toEqual(["Use a local image"]);
  expect(h.busy()).toEqual(IDLE);
  await h.close();
});

it.each<[string, AvatarChoice, string]>([
  ["built-in", { kind: "default", index: 1 }, "Avatar 2"],
  ["custom", { kind: "custom", dataUrl: FIRST }, "Use a local image"],
])("keeps the current %s avatar after cancel and failure, and each can be retried", async (_name, initial, selected) => {
  const h = await mount(initial);
  const image = () => h.upload().querySelector("img")?.getAttribute("src");
  const before = image();
  const unchanged = () => {
    expect(h.onChange).not.toHaveBeenCalled();
    expect(h.pressed()).toEqual([selected]);
    expect(image()).toBe(before);
    expect(h.busy()).toEqual(IDLE);
  };

  await h.click(h.upload());
  await h.settle(0, "resolve", null);
  unchanged();
  expect(h.error()).toBeUndefined();

  await h.click(h.upload());
  expect(h.pickImage).toHaveBeenCalledTimes(2);
  await h.settle(1, "reject", new Error("Image is larger than 3 MB."));
  unchanged();
  expect(h.error()).toBe("Image is larger than 3 MB.");

  // The retry is guarded like the first try, and clears the old error.
  await h.click(h.upload(), h.upload());
  expect(h.pickImage).toHaveBeenCalledTimes(3);
  expect(h.busy()).toEqual(BUSY);
  expect(h.error()).toBeUndefined();
  await h.settle(2, "resolve", SECOND);
  expect(h.onChange.mock.calls).toEqual([[{ kind: "custom", dataUrl: SECOND }]]);
  expect(image()).toBe(SECOND);
  expect(h.busy()).toEqual(IDLE);
  await h.close();
});

it("releases the control when pickImage throws before it returns a promise", async () => {
  const h = await mount();
  h.pickImage.mockImplementationOnce(() => { throw new Error("Picker unavailable"); });
  await h.click(h.upload());
  expect(h.error()).toBe("Picker unavailable");
  expect(h.busy()).toEqual(IDLE);
  await h.click(h.upload());
  expect(h.pickImage).toHaveBeenCalledTimes(2);
  expect(h.busy()).toEqual(BUSY);
  await h.close();
});

it("leaves the built-in avatars and other pickers usable while one waits", async () => {
  const h = await mount({ kind: "default", index: 1 }, 2);
  await h.click(h.upload(0));
  expect(h.busy(0)).toEqual(BUSY);
  expect(h.busy(1)).toEqual(IDLE);

  await h.click(h.dom.document.querySelector('button[title="Avatar 5"]')!);
  expect(h.onChange.mock.calls).toEqual([[{ kind: "default", index: 4 }]]);
  await h.click(h.upload(1));
  expect(h.pickImage).toHaveBeenCalledTimes(2);

  // Cancelling keeps the avatar chosen meanwhile and frees only its own picker.
  await h.settle(0, "resolve", null);
  expect(h.pressed()).toEqual(["Avatar 5", "Avatar 2"]);
  expect([h.busy(0), h.busy(1)]).toEqual([IDLE, BUSY]);
  await h.close();
});
