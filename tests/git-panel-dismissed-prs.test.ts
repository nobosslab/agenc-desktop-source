import { act, createElement } from "react";
import { afterEach, expect, it, vi } from "vitest";

import { PullRequests } from "../src/renderer/src/components/GitRail.js";
import { installMiniDom, MiniEvent, type MiniElement } from "./helpers/mini-dom.js";

const KEY = "agenc-git-dismissed";
let close = async () => {};

afterEach(async () => {
  await close();
  close = async () => {};
  vi.unstubAllGlobals();
});

const pr = (number: number, state: "open" | "draft" | "merged" | "closed", day: number, repo = "demo/app") => ({
  number, title: `Change ${number}`, repo, branch: `branch-${number}`, state, additions: 1, deletions: 1, files: 1, author: "someone",
  updatedAt: `2026-12-${String(day).padStart(2, "0")}T10:00:00Z`, url: `https://github.com/${repo}/pull/${number}`,
  ci: state === "open" ? { passed: 1, failed: 0, pending: 0 } : null,
});
type Pr = ReturnType<typeof pr>;

function memory(keys: readonly string[]) {
  const stored = new Map([[KEY, JSON.stringify(keys)]]);
  return {
    keys: () => JSON.parse(stored.get(KEY)!) as string[],
    localStorage: { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => { stored.set(key, value); } },
  };
}

/** Mounts the panel's pull requests at /app. Without a storage, reading `window.localStorage` throws. */
async function mount(projects: Readonly<Record<string, readonly Pr[]>>, localStorage: unknown) {
  const dom = installMiniDom();
  const calls: string[] = [];
  const ticks = new Set<() => void>();
  // Every call to the main process is recorded, so one that changes something on GitHub cannot go unseen.
  const agenc = new Proxy({ timeline: true } as Record<string, unknown>, {
    get: (target, name) => name in target ? target[String(name)] : async (cwd: string) => {
      calls.push(String(name));
      return name === "gitPrs" ? { repo: null, prs: projects[cwd] ?? [] } : { ok: true };
    },
  });
  Object.assign(dom.window, { agenc, setInterval: (tick: () => void) => { ticks.add(tick); return tick; }, clearInterval: (tick: () => void) => { ticks.delete(tick); } });
  Object.defineProperty(dom.window, "localStorage", { get: () => {
    if (localStorage === null) throw new Error("Storage is blocked");
    return localStorage;
  } });
  const { createRoot } = await import("react-dom/client");
  let show = async (_cwd: string) => {};
  const open = async () => {
    const root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as unknown as Element);
    show = cwd => act(async () => root.render(createElement(PullRequests, { cwd })));
    close = () => act(async () => root.unmount());
    await show("/app");
  };
  await open();
  const all = (selector: string) => dom.document.querySelectorAll(selector);
  const fold = () => all("section").find(node => node.getAttribute("aria-label") === "Dismissed pull requests");
  const toggle = () => fold()?.querySelector("button[aria-expanded]");
  const click = (node: MiniElement | null | undefined) => act(async () => { node!.dispatchEvent(new MiniEvent("click")); });
  const labelled = (label: string) => all("button").find(node => node.getAttribute("aria-label")?.startsWith(label));
  return {
    calls, fold, toggle, click, labelled,
    show: (cwd: string) => show(cwd),
    reopen: async () => { await close(); await open(); },
    refresh: () => act(async () => { for (const tick of ticks) tick(); }),
    active: () => dom.document.activeElement.getAttribute("aria-label"),
    unfold: () => click(toggle()),
    restore: (name: string) => click(labelled(`Restore pull request ${name},`)),
    rows: () => all(".git-row-open").map(node => node.getAttribute("aria-label")!.replace("Open pull request ", "")),
    dismissed: () => (fold()?.querySelectorAll("li") ?? []).map(node => node.getAttribute("title")!.split(":")[0]),
  };
}

it("offers every dismissed pull request when all of them are hidden", async () => {
  const store = memory(["demo/app#3", "demo/app#1", "demo/app#2", "demo/app#4"]);
  const h = await mount({ "/app": [pr(1, "merged", 9), pr(2, "open", 2), pr(3, "draft", 5), pr(4, "closed", 3)] }, store.localStorage);
  expect(h.rows()).toEqual([]);
  expect(h.toggle()!.textContent).toBe("Dismissed pull requests4");
  expect(h.toggle()!.getAttribute("aria-expanded")).toBe("false");
  expect(h.dismissed()).toEqual([]);

  await h.unfold();
  expect(h.toggle()!.getAttribute("aria-expanded")).toBe("true");
  // The panel's order: open and draft first, then the newest.
  expect(h.dismissed()).toEqual(["demo/app #3", "demo/app #2", "demo/app #1", "demo/app #4"]);
  expect(h.fold()!.querySelectorAll(".git-row-restore").map(node => node.textContent)).toEqual(["Restore", "Restore", "Restore", "Restore"]);
  await h.refresh();
  expect(h.dismissed()).toHaveLength(4);

  await h.unfold();
  expect(h.toggle()!.getAttribute("aria-expanded")).toBe("false");
  expect(h.dismissed()).toEqual([]);
});

it("shows no list when the project has nothing dismissed", async () => {
  const h = await mount({ "/app": [pr(1, "open", 1)], "/none": [] }, memory(["demo/site#1"]).localStorage);
  expect(h.rows()).toEqual(["#1, Change 1"]);
  expect(h.fold()).toBeUndefined();
  await h.show("/none");
  expect(h.rows()).toEqual([]);
  expect(h.fold()).toBeUndefined();
});

it("restores the chosen row to its place and removes only its key, without a call to GitHub", async () => {
  const store = memory(["demo/site#9", "demo/app#2", "demo/app#1", "demo/app#200"]);
  const h = await mount({ "/app": [pr(1, "merged", 1), pr(2, "merged", 5), pr(3, "merged", 9), pr(4, "merged", 3)] }, store.localStorage);
  expect(h.rows()).toEqual(["#3, Change 3", "#4, Change 4"]);
  await h.unfold();
  await h.restore("demo/app #2");
  expect(h.rows()).toEqual(["#3, Change 3", "#2, Change 2", "#4, Change 4"]);
  expect(h.dismissed()).toEqual(["demo/app #1"]);
  expect(store.keys()).toEqual(["demo/site#9", "demo/app#1", "demo/app#200"]);
  expect(new Set(h.calls)).toEqual(new Set(["gitPrs"]));

  await h.reopen();
  expect(h.rows()).toEqual(["#3, Change 3", "#2, Change 2", "#4, Change 4"]);
  expect(h.toggle()!.textContent).toBe("Dismissed pull requests1");
});

it("keeps the same number hidden in every other repository", async () => {
  const store = memory(["demo/site#7", "demo/app#7", "other/app#7", "demo/app#77"]);
  const h = await mount({ "/app": [pr(7, "open", 1), pr(7, "open", 2, "other/app")], "/site": [pr(7, "open", 1, "demo/site")] }, store.localStorage);
  await h.unfold();
  expect(h.dismissed()).toEqual(["other/app #7", "demo/app #7"]);
  await h.restore("demo/app #7");
  expect(h.rows()).toEqual(["#7, Change 7"]);
  expect(h.dismissed()).toEqual(["other/app #7"]);
  expect(store.keys()).toEqual(["demo/site#7", "other/app#7", "demo/app#77"]);

  // Another project has its own list, folded again.
  await h.show("/site");
  expect(h.rows()).toEqual([]);
  expect(h.toggle()!.getAttribute("aria-expanded")).toBe("false");
  await h.unfold();
  expect(h.dismissed()).toEqual(["demo/site #7"]);
});

it.each([
  ["blocked", null],
  ["throwing", { getItem() { throw new Error("read"); }, setItem() { throw new Error("write"); } }],
  ["full", { getItem: () => null, setItem() { throw new Error("full"); } }],
])("dismisses and restores for as long as the panel is open when storage is %s", async (_name, localStorage) => {
  const h = await mount({ "/app": [pr(1, "open", 1), pr(2, "open", 2)] }, localStorage);
  expect(h.fold()).toBeUndefined();
  await h.click(h.labelled("Dismiss pull request #1"));
  await h.click(h.labelled("Dismiss pull request #2"));
  expect(h.rows()).toEqual([]);
  await h.unfold();
  await h.restore("demo/app #1");
  expect(h.rows()).toEqual(["#1, Change 1"]);
  expect(h.dismissed()).toEqual(["demo/app #2"]);
});

it("takes the second click of a double click for no Restore of the row that moved under the pointer", async () => {
  const store = memory(["demo/app#1", "demo/app#2", "demo/app#3"]);
  const h = await mount({ "/app": [1, 2, 3].map(number => pr(number, "open", number)) }, store.localStorage);
  await h.unfold();
  // `detail` is the click count the system sends: 2 for the second click of a double click.
  const press = (name: string, detail: number) => act(async () => {
    h.labelled(`Restore pull request ${name},`)!.dispatchEvent(Object.assign(new MiniEvent("click"), { detail }));
  });
  await press("demo/app #1", 1);
  await press("demo/app #2", 2);
  expect(h.dismissed()).toEqual(["demo/app #3", "demo/app #2"]);
  expect(store.keys()).toEqual(["demo/app#2", "demo/app#3"]);
  await press("demo/app #2", 1);
  expect(store.keys()).toEqual(["demo/app#3"]);
});

it("leaves a dismissal that was stored after the panel opened", async () => {
  const store = memory(["demo/app#1"]);
  const h = await mount({ "/app": [pr(1, "open", 1)] }, store.localStorage);
  store.localStorage.setItem(KEY, JSON.stringify(["demo/app#1", "demo/site#5"]));
  await h.unfold();
  await h.restore("demo/app #1");
  expect(store.keys()).toEqual(["demo/site#5"]);
});

it("moves the keyboard to the next Restore, and after the last one to the row that came back", async () => {
  const h = await mount({ "/app": [1, 2, 3, 4].map(number => pr(number, "open", number)) },
    memory(["demo/app#1", "demo/app#2", "demo/app#3"]).localStorage);
  await h.unfold();
  await h.restore("demo/app #2");
  expect(h.active()).toBe("Restore pull request demo/app #1, Change 1");
  await h.restore("demo/app #1");
  expect(h.active()).toBe("Restore pull request demo/app #3, Change 3");
  await h.restore("demo/app #3");
  expect(h.fold()).toBeUndefined();
  expect(h.active()).toBe("Open pull request #3, Change 3");
});

it("brings a pull request back with its checks closed", async () => {
  const h = await mount({ "/app": [pr(1, "open", 1)] }, memory([]).localStorage);
  // The opening checks ask for :focus-visible, which mini-dom does not know.
  Object.assign(document.body, { matches: () => false });
  await h.click(h.labelled("CI checks for #1"));
  expect(h.labelled("CI checks for #1")!.getAttribute("aria-expanded")).toBe("true");
  await h.click(h.labelled("Dismiss pull request #1"));
  await h.unfold();
  await h.restore("demo/app #1");
  expect(h.labelled("CI checks for #1")!.getAttribute("aria-expanded")).toBe("false");
});
