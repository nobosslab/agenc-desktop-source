import { act, createElement } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { buttonNamed, installMiniDom, MiniElement, MiniEvent } from "./helpers/mini-dom.js";

const A = "/made-up/a.png", B = "/made-up/b.png", C = "/made-up/c.png";
const words = {
  save: { resolves: "Saved", rejects: "Could not save picture" },
  copy: { resolves: "Copied", rejects: "Could not copy picture" },
} as const;
type Action = keyof typeof words;
type End = "resolves" | "rejects";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** Every call waits until the test settles it, in any order. */
function deferredCalls() {
  const calls: (PromiseWithResolvers<unknown> & { readonly args: readonly unknown[] })[] = [];
  const run = (...args: unknown[]) => {
    const call = { ...Promise.withResolvers<unknown>(), args };
    calls.push(call);
    return call.promise;
  };
  return { calls, run };
}

async function mount(paths: readonly string[] = [A, B], initialIndex = 0) {
  const dom = installMiniDom();
  Object.assign(dom.document, { compatMode: "CSS1Compat" });
  const save = deferredCalls(), copy = deferredCalls(), read = deferredCalls();
  dom.window.agenc = { savePicture: save.run, copyPictureAt: copy.run };
  vi.stubGlobal("fetch", read.run);
  vi.stubGlobal("HTMLElement", MiniElement);
  // The mini DOM has no native dialog and no scrolling. Add the methods the viewer calls.
  const create = dom.document.createElement.bind(dom.document);
  vi.spyOn(dom.document, "createElement").mockImplementation(tag => Object.assign(create(tag), {
    showModal() {}, close() {}, scrollTo() {},
  }));
  const { createRoot } = await import("react-dom/client");
  const { PictureViewer } = await import("../src/renderer/src/components/timeline/PictureViewer.js");
  const root = createRoot(dom.document.body.appendChild(create("div")) as unknown as Element);
  const onClose = vi.fn();
  const render = (shown: readonly string[]) => act(async () => {
    root.render(createElement(PictureViewer, { paths: shown, initial: shown[initialIndex]!, initialIndex, onClose }));
  });
  await render(paths);
  const dialog = () => dom.document.querySelector("dialog")!;
  const send = (event: MiniEvent, target = dialog()) => act(async () => { target.dispatchEvent(event); });
  const calls = { save: save.calls, copy: copy.calls, read: read.calls };
  return {
    calls, onClose, render, send,
    click: (label: string) => send(new MiniEvent("click"), dialog().querySelector(`button[aria-label="${label}"]`) ?? buttonNamed(dom, label)!),
    key: (key: string, held: object = {}) => send(Object.assign(new MiniEvent("keydown", { key }), held)),
    resolve: (kind: keyof typeof calls, index: number, value?: unknown) => act(async () => { calls[kind][index]!.resolve(value); }),
    reject: (kind: keyof typeof calls, index: number) => act(async () => { calls[kind][index]!.reject(new Error("Made-up failure")); }),
    finish(action: Action, index: number, end: End) { return end === "resolves" ? this.resolve(action, index, true) : this.reject(action, index); },
    notice: () => dialog().querySelector(".tl-picture-status")?.textContent ?? null,
    title: () => dialog().querySelector(".tl-viewer-title")!.textContent,
    zoom: () => dialog().querySelector('output[aria-label="Zoom"]')!.textContent,
    unmount: () => act(async () => root.unmount()),
  };
}

it.each(["save", "copy"] as const)("reports success and failure of a %s in the picture it was started in", async action => {
  const view = await mount();
  await view.click(action);
  expect(view.notice()).toBeNull();
  await view.finish(action, 0, "resolves");
  expect(view.notice()).toBe(words[action].resolves);
  await view.click(action);
  await view.finish(action, 1, "rejects");
  expect(view.notice()).toBe(words[action].rejects);
  await view.click("Next picture");
  expect(view.notice()).toBeNull();
  await view.unmount();
});

const everyEnd = [["save", "resolves"], ["save", "rejects"], ["copy", "resolves"], ["copy", "rejects"]] as const;

it.each(everyEnd)("ignores a %s started in A that %s in B", async (action, end) => {
  const view = await mount();
  await view.click(action);
  await view.click("Next picture");
  expect(view.title()).toBe("b.png");
  await view.finish(action, 0, end);
  expect(view.notice()).toBeNull();
  await view.unmount();
});

it.each(everyEnd)("ignores a %s started in A that %s after A to B to A", async (action, end) => {
  const view = await mount();
  await view.click(action);
  await view.click("Next picture");
  await view.click("Previous picture");
  expect(view.title()).toBe("a.png");
  await view.finish(action, 0, end);
  expect(view.notice()).toBeNull();
  await view.unmount();
});

it("reports the save of the second visit to A and keeps it when the first visit's save fails later", async () => {
  const view = await mount();
  await view.click("save");
  await view.key("ArrowRight");
  await view.key("ArrowLeft");
  await view.click("save");
  expect(view.calls.save.map(call => call.args)).toEqual([[A], [A]]);
  await view.finish("save", 1, "resolves");
  expect(view.notice()).toBe("Saved");
  await view.finish("save", 0, "rejects");
  expect(view.notice()).toBe("Saved");
  await view.unmount();
});

it("treats the same path at another place in the list as another visit", async () => {
  const view = await mount([A, A]);
  await view.click("save");
  await view.click("Next picture");
  await view.finish("save", 0, "resolves");
  expect(view.notice()).toBeNull();
  await view.unmount();
});

it("treats a list that swaps the shown picture and swaps it back as new visits", async () => {
  const view = await mount([A, B]);
  await view.click("save");
  await view.render([C, B]);
  expect(view.title()).toBe("c.png");
  await view.render([A, B]);
  expect(view.title()).toBe("a.png");
  await view.finish("save", 0, "resolves");
  expect(view.notice()).toBeNull();
  await view.unmount();
});

// The two end differently, so a stale notice cannot pass for the right one.
it.each([
  ["save", "rejects", "save", "resolves"], ["save", "resolves", "save", "rejects"],
  ["copy", "rejects", "copy", "resolves"], ["copy", "resolves", "copy", "rejects"],
  ["save", "rejects", "copy", "resolves"], ["save", "resolves", "copy", "rejects"],
  ["copy", "rejects", "save", "resolves"], ["copy", "resolves", "save", "rejects"],
] as const)("an older %s that %s last leaves the notice of a newer %s that %s first", async (older, olderEnd, newer, newerEnd) => {
  const view = await mount();
  await view.click(older);
  await view.click(newer);
  await view.finish(newer, view.calls[newer].length - 1, newerEnd);
  expect(view.notice()).toBe(words[newer][newerEnd]);
  await view.finish(older, 0, olderEnd);
  expect(view.notice()).toBe(words[newer][newerEnd]);
  await view.unmount();
});

it.each(["resolves", "rejects"] as const)("says nothing for an older copy that %s while a newer save is pending", async end => {
  const view = await mount();
  await view.click("copy");
  await view.click("save");
  await view.finish("copy", 0, end);
  expect(view.notice()).toBeNull();
  await view.finish("save", 0, "resolves");
  expect(view.notice()).toBe("Saved");
  await view.unmount();
});

it("says nothing for a cancelled save and leaves an earlier notice in place", async () => {
  const view = await mount();
  await view.click("save");
  await view.resolve("save", 0, false);
  expect(view.notice()).toBeNull();
  await view.click("copy");
  await view.finish("copy", 0, "resolves");
  await view.click("save");
  await view.resolve("save", 1, false);
  expect(view.notice()).toBe("Copied");
  await view.unmount();
});

it.each(["resolves", "rejects"] as const)("a cancelled newer save does not bring back an older copy that %s", async end => {
  const view = await mount();
  await view.click("copy");
  await view.click("save");
  await view.resolve("save", 0, false);
  await view.finish("copy", 0, end);
  expect(view.notice()).toBeNull();
  await view.unmount();
});

it.each(["reading fails", "saving succeeds", "saving fails"])("ignores a pasted picture from an earlier visit when %s", async end => {
  const pasted = "blob:made-up";
  const view = await mount([pasted, B]);
  await view.click("save");
  expect(view.calls.read[0]!.args).toEqual([pasted]);
  await view.click("Next picture");
  await view.click("Previous picture");
  if (end === "reading fails") await view.reject("read", 0);
  else {
    await view.resolve("read", 0, { blob: async () => ({ type: "image/png", arrayBuffer: async () => new Uint8Array([7]).buffer }) });
    expect(view.calls.save.map(call => call.args)).toEqual([[new Uint8Array([7]), "image/png"]]);
    await view.finish("save", 0, end === "saving succeeds" ? "resolves" : "rejects");
  }
  expect(view.notice()).toBeNull();
  await view.unmount();
});

it("keeps the zoom when a late result is ignored", async () => {
  const view = await mount();
  await view.click("save");
  await view.click("Next picture");
  expect(view.zoom()).toBe("100%");
  await view.click("Zoom in");
  await view.finish("save", 0, "resolves");
  expect([view.zoom(), view.notice()]).toEqual(["150%", null]);
  await view.unmount();
});

it("still reports after zooming, because the picture stays the same", async () => {
  const view = await mount();
  await view.click("copy");
  await view.key("+");
  await view.finish("copy", 0, "resolves");
  expect([view.zoom(), view.notice()]).toEqual(["150%", "Copied"]);
  await view.key("0");
  expect([view.zoom(), view.notice()]).toEqual(["100%", "Copied"]);
  await view.unmount();
});

it("still reports when an arrow key at the end of the list or an equal new list changes nothing", async () => {
  const view = await mount([A, B], 1);
  await view.key("s", { metaKey: true });
  await view.key("ArrowRight");
  await view.render([A, B]);
  await view.finish("save", 0, "resolves");
  expect(view.notice()).toBe("Saved");
  await view.unmount();
});

it("closes on Escape while a save is pending and drops its late result", async () => {
  const view = await mount();
  const errors = vi.spyOn(console, "error");
  await view.click("save");
  // The browser turns Escape into this event on a modal dialog.
  const cancel = new MiniEvent("cancel", { bubbles: false });
  await view.send(cancel);
  expect(cancel.defaultPrevented).toBe(true);
  expect(view.onClose).toHaveBeenCalledOnce();
  await view.unmount();
  await view.finish("save", 0, "rejects");
  expect(errors).not.toHaveBeenCalled();
});
