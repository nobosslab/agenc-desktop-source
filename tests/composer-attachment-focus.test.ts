import { act, createElement } from "react";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ComposerDraft, ComposerDraftTransfer } from "../src/renderer/src/components/Composer.js";
import { installMiniDom, MiniEvent, type MiniDom, type MiniElement } from "./helpers/mini-dom.js";

// The real Composer in a minimal DOM. Real key presses are in composer-attachment-keys-electron.test.ts.

// Every test loads the composer afresh, which is slow on a busy computer.
vi.setConfig({ testTimeout: 60_000 });

const notes = "/work/notes.md", voice = "/work/memo.mp3", plan = "/work/plan.txt";
const memo = { path: voice, mimeType: "audio/mpeg", durationMs: 1200, status: "ready", transcript: "Call the printer", model: "made-up", provider: "local" } as const;
const draft: ComposerDraft = {
  text: "Read these  ", attachments: [notes, voice, plan],
  attachmentSizes: { [notes]: 10, [voice]: 20, [plan]: 30 }, voiceNotes: { [voice]: memo },
};
let dom: MiniDom;
let root: Root;
let published: ComposerDraft;
let transcribeRecording: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.resetModules();
  dom = installMiniDom();
  transcribeRecording = vi.fn();
  dom.window.agenc = { platform: "darwin", transcribeRecording };
});
afterEach(async () => {
  await act(async () => { root.unmount(); });
  vi.unstubAllGlobals();
});

/** The composer beside a field that is not its own, as the browser panel's address is. */
async function show(chat: string, draftTransfer?: ComposerDraftTransfer): Promise<void> {
  const { Composer } = await import("../src/renderer/src/components/Composer.js");
  await act(async () => {
    root.render(createElement("main", null,
      createElement("input", { className: "elsewhere" }),
      createElement(Composer, {
        projectSessionId: chat, running: false, disabled: false, onSend: () => true, onStop: () => {},
        onDraftChange: (next: ComposerDraft) => { published = next; },
        ...(draftTransfer ? { draftTransfer } : {}),
      })));
  });
}
async function open(kept: ComposerDraft): Promise<void> {
  const { createRoot } = await import("react-dom/client");
  const container = dom.document.createElement("div");
  dom.document.body.appendChild(container);
  root = createRoot(container as unknown as Element);
  await show("chat", { id: "kept", draft: kept });
  expect(published).toEqual({ ...kept, ready: true });
}
const removeButton = (path: string): MiniElement => {
  const index = published.attachments.indexOf(path);
  const button = dom.document.querySelectorAll(".composer-attachment-x")[index];
  if (button === undefined) throw new Error(`No Remove for ${path}`);
  return button;
};
const field = (selector: string): MiniElement => dom.document.querySelector(selector)!;
const press = (button: MiniElement): Promise<void> => act(async () => {
  button.focus();
  button.dispatchEvent(new MiniEvent("keydown", { key: "Enter" }));
  button.dispatchEvent(new MiniEvent("click"));
});
const focusIsOn = (element: MiniElement): void => {
  expect(dom.document.body.contains(element)).toBe(true);
  expect(dom.document.activeElement === element).toBe(true);
};

describe("focus after the focused Remove button deletes an attachment", () => {
  it.each([
    ["start", notes, voice, [voice, plan]],
    ["middle", voice, plan, [notes, plan]],
    ["end", plan, voice, [notes, voice]],
  ])("at the %s goes to the next Remove, otherwise the previous, and keeps the rest of the draft", async (_place, removed, focused, left) => {
    await open(draft);
    await press(removeButton(removed));
    expect(published).toEqual({
      text: draft.text, attachments: left, ready: true,
      attachmentSizes: Object.fromEntries(left.map(path => [path, draft.attachmentSizes![path]])),
      voiceNotes: left.includes(voice) ? { [voice]: memo } : {},
    });
    focusIsOn(removeButton(focused));
  });

  it("goes to the message after the final attachment, with its text as it was", async () => {
    await open({ ...draft, attachments: [plan], attachmentSizes: { [plan]: 30 }, voiceNotes: {} });
    await press(removeButton(plan));
    expect(published).toEqual({ text: draft.text, attachments: [], ready: true, attachmentSizes: {}, voiceNotes: {} });
    focusIsOn(field("textarea"));
    expect(field("textarea").value).toBe(draft.text);
  });

  it("stays where it went, or where the person took it, through background draft updates", async () => {
    let finish = (_result: object): void => {};
    transcribeRecording.mockReturnValue(new Promise(resolve => { finish = resolve; }));
    const { setChatDraft } = await import("../src/renderer/src/chatDrafts.js");
    await open({ ...draft, voiceNotes: { [voice]: { ...memo, status: "transcribing" } } });
    await press(removeButton(notes));
    const next = removeButton(voice);
    focusIsOn(next);
    // The chat's text changes and the transcript arrives.
    await act(async () => { setChatDraft("chat", "Written elsewhere"); });
    await act(async () => { finish({ text: "New words", model: "made-up", provider: "local" }); });
    expect(published.text).toBe("Written elsewhere");
    expect(published.voiceNotes?.[voice]).toMatchObject({ status: "ready", transcript: "New words" });
    focusIsOn(next);
    // The person moves on. A new draft with one file, then with none, leaves them there.
    field(".elsewhere").focus();
    for (const attachments of [[plan], []]) {
      await show("chat", { id: `background-${attachments.length}`, draft: { text: "Again", attachments } });
      expect(published.attachments).toEqual(attachments);
      focusIsOn(field(".elsewhere"));
    }
  });

  it("is not taken back by a chat switch", async () => {
    await open(draft);
    await press(removeButton(voice));
    field(".elsewhere").focus();
    for (const chat of ["other chat", "chat"]) {
      await show(chat);
      focusIsOn(field(".elsewhere"));
    }
  });

  it("does not move when the button that removes a file is not the focused one", async () => {
    await open(draft);
    field("textarea").focus();
    await act(async () => { removeButton(notes).dispatchEvent(new MiniEvent("click")); });
    expect(published.attachments).toEqual([voice, plan]);
    focusIsOn(field("textarea"));
  });
});
