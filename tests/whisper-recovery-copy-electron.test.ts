import { beforeAll, expect, it } from "vitest";
import { measureInLook } from "./helpers/look-page.js";

const message = "  First line\nSecond 🎤  ";
type Reading = { focused: boolean; selected: string; status: string | null };
type Result = {
  success: Reading; failure: Reading; replaced: Reading; superseded: Reading;
  writes: string[]; retries: number; readOnly: boolean;
};
let result: Result;

beforeAll(async () => {
  const { chat } = await measureInLook<Result>(`
    import React from "react";
    import { flushSync } from "react-dom";
    import { createRoot } from "react-dom/client";
    import { WhisperRecovery } from "./src/renderer/src/components/WhisperRecovery.tsx";
    import { WhisperController } from "./src/renderer/src/whisperController.ts";
    import { useWhisperTarget } from "./src/renderer/src/whisperMode.ts";

    window.measure = async () => {
      // Feed synthetic snapshots to the real recovery panel without opening a microphone.
      let state, retries = 0;
      WhisperController.prototype.setTarget = function () { this.snapshot = () => state; };
      WhisperController.prototype.retryUnsent = () => { retries++; return false; };
      function Target() {
        useWhisperTarget("fixture", () => false, async () => {});
        return null;
      }
      const root = createRoot(document.getElementById("root"));
      flushSync(() => root.render(<Target />));
      const show = unsentText => {
        state = { unsentText, canRetryUnsent: true };
        flushSync(() => root.render(<WhisperRecovery />));
      };
      const writes = [];
      let pending;
      Object.defineProperty(navigator, "clipboard", { value: {
        writeText: text => new Promise((resolve, reject) => {
          writes.push(text);
          pending = { resolve, reject };
        }),
      } });
      const field = () => document.querySelector("textarea");
      const copy = () => {
        const button = [...document.querySelectorAll("button")].find(b => b.textContent === "Copy text");
        button.focus();
        button.click();
        return pending;
      };
      const read = async () => {
        await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
        const box = field();
        return { focused: document.activeElement === box, selected: box.value.slice(box.selectionStart, box.selectionEnd),
          status: document.querySelector('[role="status"]')?.textContent ?? null };
      };
      show(${JSON.stringify(message)});
      const readOnly = field().readOnly;
      copy().resolve();
      const success = await read();
      copy().reject();
      const failure = await read();

      const old = copy();
      show("New message");
      field().setSelectionRange(1, 1);
      old.reject();
      const replaced = await read();

      const slow = copy();
      copy().resolve();
      slow.reject();
      const superseded = await read();
      root.unmount();
      return { success, failure, replaced, superseded, writes, retries, readOnly };
    };
  `, { chat: "platform-mac tl-look" }, { focused: true });
  result = chat!;
}, 60_000);

it("copies the exact transcript without selecting it on success", () => {
  expect(result.writes).toEqual([message, message, message, "New message", "New message"]);
  expect(result.success).toEqual({ focused: false, selected: "", status: "Copied" });
});

it("focuses and selects all the read-only text for manual copy after rejection", () => {
  expect(result.readOnly).toBe(true);
  expect(result.failure).toEqual({ focused: true, selected: message, status: "Copy the selected text manually." });
  expect(result.retries).toBe(0);
});

it("ignores a late failure after a replacement or another successful copy", () => {
  expect(result.replaced).toEqual({ focused: false, selected: "", status: null });
  expect(result.superseded).toEqual(result.success);
});
