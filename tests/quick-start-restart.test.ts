import { act, createElement } from "react";
import type { Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { buttonNamed, installMiniDom, MiniEvent } from "./helpers/mini-dom.js";

let root: Root | undefined;
afterEach(async () => {
  await act(async () => root?.unmount());
  root = undefined;
  vi.unstubAllGlobals();
});

it.each([false, true])("explains a failed restart until retry begins (timeline %s)", async timeline => {
  const dom = installMiniDom();
  const retry = Promise.withResolvers<void>();
  const restartDaemon = vi.fn<() => Promise<void>>()
    .mockRejectedValueOnce(new Error("internal restart detail"))
    .mockReturnValueOnce(retry.promise);
  dom.window.agenc = { timeline, restartDaemon };
  const { QuickStartError } = await import("../src/renderer/src/components/QuickStartError.js");
  const box = dom.document.body.appendChild(dom.document.createElement("div"));
  root = (await import("react-dom/client")).createRoot(box as never);
  const original = timeline ? "Could not start the chat." : "The request timed out.";
  const error = timeline ? { text: original, raw: "internal create detail: timed out" } : original;
  const onDismiss = vi.fn();
  await act(async () => root!.render(createElement(QuickStartError, { error, onDismiss })));

  const restart = () => buttonNamed(dom, "Restart daemon")!;
  const alert = "Could not restart the daemon. Try again.";
  expect(box.textContent).not.toContain(alert);
  await act(async () => { restart().dispatchEvent(new MiniEvent("click")); });
  expect(restartDaemon).toHaveBeenCalledOnce();
  expect(onDismiss).not.toHaveBeenCalled();
  expect(box.querySelector(".quickstart-error-text")?.textContent).toBe(original);
  expect(box.querySelectorAll('[role="alert"]').map(node => node.textContent)).toContain(alert);
  expect(box.textContent).not.toContain("internal");
  expect(restart().hasAttribute("disabled")).toBe(false);

  await act(async () => { restart().dispatchEvent(new MiniEvent("click")); });
  expect(restartDaemon).toHaveBeenCalledTimes(2);
  expect(box.textContent).not.toContain(alert);
  expect(box.textContent).toContain(original);
  expect(buttonNamed(dom, "Restarting…")?.hasAttribute("disabled")).toBe(true);
  expect(onDismiss).not.toHaveBeenCalled();
  await act(async () => retry.resolve());
  expect(onDismiss).toHaveBeenCalledOnce();
  expect(box.textContent).not.toContain(alert);
});
