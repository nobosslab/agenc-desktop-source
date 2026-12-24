// The search in the shortcuts sheet, in the real sheet as Settings opens it.
import { act, createElement, Fragment } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { shortcutGroups } from "../src/renderer/src/keyboardShortcuts.js";
import type { AppSettings } from "../src/renderer/src/settings.js";
import { buttonNamed, installMiniDom, MiniElement, MiniEvent } from "./helpers/mini-dom.js";

const choices = {
  shortcutNewSession: "CommandOrControl+Shift+J",
  shortcutReconnect: "Alt+F12",
  shortcutModelPicker: "CmdOrCtrl+Alt+7",
  modifiedSend: true,
} as AppSettings;

const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of cleanup.splice(0)) await close();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function openSheet(platform = "linux", settings = choices) {
  const dom = installMiniDom();
  vi.stubGlobal("HTMLElement", MiniElement);
  const create = dom.document.createElement.bind(dom.document);
  vi.spyOn(dom.document, "createElement").mockImplementation(tag => Object.assign(create(tag), tag === "dialog" && {
    // Like Chromium, give the focus to the first control.
    showModal(this: MiniElement) { this.querySelector("button")!.focus(); }, close() {},
  }));
  const browserSuspend = vi.fn();
  dom.window.agenc = { platform, browserSuspend };
  const { createRoot } = await import("react-dom/client");
  const { useShortcutSheet } = await import("../src/renderer/src/components/ShortcutSheet.js");
  function Host({ settings: current }: { settings: AppSettings }) {
    const { show, sheet } = useShortcutSheet(current);
    return createElement(Fragment, null, createElement("button", { onClick: show }, "Show"), sheet);
  }
  const root = createRoot(dom.document.body.appendChild(create("div")) as unknown as Element);
  const draw = (current: AppSettings) => act(async () => root.render(createElement(Host, { settings: current })));
  cleanup.push(() => act(async () => root.unmount()));
  const click = (label: string) => act(async () => { buttonNamed(dom, label)!.dispatchEvent(new MiniEvent("click")); });
  await draw(settings);
  buttonNamed(dom, "Show")!.focus();
  await click("Show");
  const field = () => dom.document.querySelector('input[aria-label="Search shortcuts"]')!;
  return {
    dom, draw, click, field,
    type: (text: string) => act(async () => { field().value = text; field().dispatchEvent(new MiniEvent("input")); }),
    press: async (key: string, keys: Partial<KeyboardEvent> = {}, target = field()) => {
      const event = Object.assign(new MiniEvent("keydown", { key }), { ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...keys });
      await act(async () => { target.dispatchEvent(event); });
      return event;
    },
    /** What the sheet shows: each group with its rows, and each row with its chords. */
    shown: () => dom.document.querySelectorAll("section").map(group => ({
      title: group.querySelector("h3")!.textContent,
      rows: group.querySelectorAll("dt").map((name, index) => [
        name.textContent, ...group.querySelectorAll("dd")[index]!.querySelectorAll(".kbd-combo").map(chord => chord.getAttribute("aria-label")),
      ]),
    })),
    names: () => dom.document.querySelectorAll("dt").map(name => name.textContent),
  };
}

const everything = (platform = "linux", settings = choices) => shortcutGroups(settings, platform).map(group => ({
  title: group.title, rows: group.shortcuts.map(({ name, chords }) => [name, ...chords.map(chord => chord.join("+"))]),
}));

it("matches action names in any case, with spaces around them, and hides the groups without a match", async () => {
  const sheet = await openSheet();
  expect(sheet.shown()).toEqual(everything());
  expect(sheet.dom.document.activeElement).toBe(sheet.field());
  for (const query of ["sidebar", "SideBar", "  SIDEBAR  "]) {
    await sheet.type(query);
    expect(sheet.shown(), query).toEqual([{ title: "App and sessions", rows: [
      ["Move between the sidebar, chat and message box", "F6", "Shift+F6"],
      ["Move through the sidebar", "↑", "↓"],
    ] }]);
  }
  await sheet.type("model");
  expect(sheet.shown().map(group => group.title)).toEqual(["App and sessions", "Search"]);
  // The name has a typographic apostrophe, the keyboard a straight one.
  await sheet.type("project's  menu");
  expect(sheet.names()).toEqual(["Open a focused project’s menu"]);
});

it.each([
  ["linux", "ctrl+k", ["Search sessions"]],
  ["linux", "CTRL K", ["Search sessions"]],
  ["linux", " Ctrl + Shift + j ", ["New session"]],
  ["win32", "ctrl alt 7", ["Open the model picker"]],
  ["darwin", "cmd+shift+j", ["New session"]],
  ["darwin", "Cmd Option 7", ["Open the model picker"]],
  ["darwin", "ctrl+shift+j", []],
  ["linux", "cmd+shift+j", []],
  ["linux", "shift+tab", ["Next or previous control"]],
  ["linux", "shift+arrow keys", ["Pan a picture"]],
  ["linux", "pageup", ["Stop following new messages in the transcript"]],
  ["linux", "1-9", ["Pick a numbered choice outside text fields"]],
  // The sheet draws no plus between keys, so a plus is only the + key.
  ["linux", "+", ["Zoom in"]],
])("on %s finds the keys %s", async (platform, query, names) => {
  const sheet = await openSheet(platform);
  await sheet.type(query);
  expect(sheet.names()).toEqual(names);
});

it("searches the shortcuts as they are set now", async () => {
  const sheet = await openSheet();
  await sheet.type("ctrl+shift+j");
  expect(sheet.names()).toEqual(["New session"]);
  await sheet.draw({ ...choices, shortcutNewSession: "Alt+F9", shortcutReconnect: "CommandOrControl+Shift+J" });
  expect(sheet.shown()).toEqual([{ title: "App and sessions", rows: [["Reconnect to the daemon", "Ctrl+Shift+J"]] }]);
  await sheet.type("alt+f9");
  expect(sheet.names()).toEqual(["New session"]);
  await sheet.type("shift+enter");
  expect(sheet.names()).toEqual(["Previous match in chat"]);
  await sheet.draw({ ...choices, modifiedSend: false });
  expect(sheet.names()).toEqual(["Insert a newline", "Previous match in chat"]);
});

it("says that nothing matches, and Clear search brings every group back in order", async () => {
  const sheet = await openSheet("darwin");
  const status = sheet.dom.document.querySelector('[role="status"]')!;
  expect(status.textContent).toBe("");
  expect(buttonNamed(sheet.dom, "Clear search")).toBeUndefined();
  await sheet.type("teleport");
  expect(sheet.shown()).toEqual([]);
  expect(status.textContent).toBe("No shortcuts match. Try an action such as “New session” or keys such as Cmd+/.");
  buttonNamed(sheet.dom, "Clear search")!.focus();
  await sheet.click("Clear search");
  expect(sheet.field().value).toBe("");
  expect(sheet.dom.document.activeElement).toBe(sheet.field());
  expect(status.textContent).toBe("");
  expect(buttonNamed(sheet.dom, "Clear search")).toBeUndefined();
  expect(sheet.shown()).toEqual(everything("darwin"));
});

it("shows every group in order for an emptied field and for spaces alone", async () => {
  const sheet = await openSheet();
  for (const blank of ["", "   "]) {
    await sheet.type("escape");
    expect(sheet.shown()).not.toEqual(everything());
    await sheet.type(blank);
    expect(sheet.shown()).toEqual(everything());
  }
});

it("clears with the first Escape in the field and closes with the next, or at once from elsewhere", async () => {
  const sheet = await openSheet();
  await sheet.type("zoom");
  // Taken from the browser too, which would close the dialog under an input method.
  expect((await sheet.press("Escape", { isComposing: true })).defaultPrevented).toBe(true);
  expect(sheet.field().value).toBe("zoom");
  expect(sheet.names()).toEqual(["Zoom in", "Zoom out", "Reset zoom"]);
  await sheet.press("Escape");
  expect(sheet.shown()).toEqual(everything());
  await sheet.press("Escape");
  expect(sheet.dom.document.querySelector("dialog")).toBeNull();
  // The next opening starts without the old query.
  await sheet.click("Show");
  expect(sheet.field().value).toBe("");
  await sheet.type("zoom");
  await sheet.press("Escape", {}, buttonNamed(sheet.dom, "Close"));
  expect(sheet.dom.document.querySelector("dialog")).toBeNull();
});

it("never runs a shortcut that is typed or pressed in the search", async () => {
  const sheet = await openSheet();
  const appKeys = vi.fn();
  sheet.dom.window.addEventListener("keydown", appKeys);
  await sheet.type("new session");
  // The app menu runs New session, Reconnect and the model picker unless the page takes the key.
  for (const [key, keys] of [["J", { ctrlKey: true, shiftKey: true }], ["F12", { altKey: true }], ["7", { ctrlKey: true, altKey: true }]] as const)
    expect((await sheet.press(key, keys)).defaultPrevented, key).toBe(true);
  // Typing and editing stay the field's own.
  for (const [key, keys] of [["Enter", {}], ["j", {}], ["a", { ctrlKey: true }], ["v", { ctrlKey: true }], ["k", { ctrlKey: true }]] as const)
    expect((await sheet.press(key, keys)).defaultPrevented, key).toBe(false);
  expect(appKeys).not.toHaveBeenCalled();
  expect(sheet.names()).toEqual(["New session"]);
  expect(sheet.dom.document.querySelectorAll("section").flatMap(group => group.querySelectorAll("button"))).toHaveLength(0);
});
