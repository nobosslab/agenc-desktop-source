/** A page of commit history that could not be read can be asked for again, from the page that failed. */
import { act, createElement } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { buttonNamed, installMiniDom, MiniEvent, type MiniElement } from "./helpers/mini-dom.js";
import type { GitLogEntry } from "../src/shared/gitPanel.js";

const FAILED = "Could not read commit history.";
const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of cleanup.splice(0)) await close();
  vi.unstubAllGlobals();
});

/** Made-up commits, newest first: number `from` to `from + count - 1`. */
const commits = (from: number, count: number, name = "Change"): GitLogEntry[] =>
  Array.from({ length: count }, (_, i) => ({ id: (from + i).toString(16).padStart(8, "0").padEnd(40, name === "Change" ? "a" : "b"), subject: `${name} ${from + i}` }));
const label = (entry: GitLogEntry) => `${entry.id.slice(0, 8)} ${entry.subject}`;

/** The Changes section with "one commit" picked. Every page waits until the test answers it. */
async function history(cwd = "/w/one") {
  const dom = installMiniDom();
  vi.stubGlobal("getComputedStyle", () => ({ width: "0px", height: "0px" }));
  const pages: { resolve(page: readonly GitLogEntry[]): void; reject(error: Error): void }[] = [];
  const gitPanelLog = vi.fn((_cwd: string, _skip: number) => new Promise<readonly GitLogEntry[]>((resolve, reject) => { pages.push({ resolve, reject }); }));
  const gitPanelComparison = vi.fn(async (_cwd: string, scope: { readonly commit: string }) =>
    ({ base: "0".repeat(40), tip: scope.commit, label: scope.commit.slice(0, 8), paths: ["notes.txt"], truncated: false }));
  const gitPanelHistoryDiff = vi.fn(async () => ({ path: "notes.txt", diff: "", binary: false, truncated: false }));
  dom.window.agenc = { gitPanelLog, gitPanelComparison, gitPanelHistoryDiff };
  const { createRoot } = await import("react-dom/client");
  const { GitDiffPane } = await import("../src/renderer/src/components/GitDiffPane.js");
  const container = dom.document.body.appendChild(dom.document.createElement("div"));
  const root = createRoot(container as unknown as Element);
  cleanup.push(() => act(async () => root.unmount()));
  const show = (folder: string) => act(async () => root.render(createElement(GitDiffPane, { cwd: folder, head: "abc1234", running: false, children: null })));
  const click = (node: MiniElement | null | undefined) => act(async () => {
    if (!node) throw new Error("nothing to click");
    node.dispatchEvent(new MiniEvent("click"));
  });
  const press = (name: string) => click(buttonNamed(dom, name));
  const picker = (name = "Commit to review") => dom.document.querySelector(`button[aria-label="${name}"]`);
  const options = () => dom.document.querySelectorAll('[role="option"]');
  const pick = async (name: string, option: string) => {
    await click(picker(name));
    await click(options().find(node => node.getAttribute("aria-label") === option));
  };
  await show(cwd);
  await pick("Diff scope", "one commit");
  return {
    dom, gitPanelLog, gitPanelComparison, show, press, pick, picker,
    asked: () => gitPanelLog.mock.calls.map(call => [...call]),
    answer: (page: readonly GitLogEntry[]) => act(async () => { pages.at(-1)!.resolve(page); }),
    fail: () => act(async () => { pages.at(-1)!.reject(new Error("made-up failure")); }),
    page: (index: number) => pages[index]!,
    button: (name: string) => buttonNamed(dom, name),
    text: () => container.textContent,
    status: () => dom.document.querySelectorAll('[role="status"]').map(node => node.textContent),
    chosen: () => picker()?.querySelector(".select-label")?.textContent,
    /** Every row of the commit list, read from the open menu. */
    rows: async () => {
      await click(picker());
      const found = options().map(node => node.getAttribute("aria-label"));
      await click(picker());
      return found;
    },
  };
}

it("offers Retry when the first page fails, and reads that page again", async () => {
  const pane = await history();
  expect(pane.button("Retry")).toBeUndefined();
  await pane.fail();
  expect(pane.status()).toEqual([FAILED]);
  expect(pane.text()).not.toContain("No commits");
  expect(pane.picker()).toBeNull();

  await pane.press("Retry");
  expect(pane.asked()).toEqual([["/w/one", 0], ["/w/one", 0]]);
  await pane.answer(commits(1, 3));
  expect(pane.text()).not.toContain(FAILED);
  expect(pane.button("Retry")).toBeUndefined();
  expect(pane.button("Older commits")).toBeUndefined();
  expect(await pane.rows()).toEqual(commits(1, 3).map(label));
  expect(pane.chosen()).toBe(label(commits(1, 1)[0]!));
});

it("says No commits when the retried first page is empty", async () => {
  const pane = await history();
  await pane.fail();
  await pane.press("Retry");
  expect(pane.text()).not.toContain("No commits");
  await pane.answer([]);
  expect(pane.text()).toContain("No commits");
  expect(pane.text()).not.toContain(FAILED);
  expect(pane.button("Retry")).toBeUndefined();
});

it("retries only page two, and keeps the rows, the picked commit and its open file", async () => {
  const pane = await history();
  const [first, second, third] = [commits(1, 50), commits(51, 50), commits(101, 2)];
  await pane.answer(first);
  await pane.pick("Commit to review", label(first[4]!));
  await pane.press("notes.txt");
  await pane.press("Older commits");
  await pane.fail();
  expect(pane.status()).toContain(FAILED);
  expect(pane.button("Older commits")).toBeUndefined();
  expect(await pane.rows()).toEqual(first.map(label));
  expect(pane.chosen()).toBe(label(first[4]!));
  const compared = pane.gitPanelComparison.mock.calls.length;

  await pane.press("Retry");
  expect(pane.asked()).toEqual([["/w/one", 0], ["/w/one", 50], ["/w/one", 50]]);
  expect(await pane.rows()).toEqual(first.map(label));
  await pane.answer(second);
  expect(await pane.rows()).toEqual([...first, ...second].map(label));
  expect(pane.chosen()).toBe(label(first[4]!));
  expect(pane.button("notes.txt")!.getAttribute("aria-expanded")).toBe("true");
  expect(pane.gitPanelComparison).toHaveBeenCalledTimes(compared);
  expect(pane.text()).not.toContain(FAILED);
  expect(pane.button("Retry")).toBeUndefined();

  await pane.press("Older commits");
  expect(pane.asked().slice(3)).toEqual([["/w/one", 100]]);
  await pane.answer(third);
  expect(await pane.rows()).toEqual([...first, ...second, ...third].map(label));
  expect(pane.button("Older commits")).toBeUndefined();
});

it("lists a commit once when the retried page starts with rows already shown", async () => {
  const pane = await history();
  await pane.answer(commits(1, 50));
  await pane.press("Older commits");
  await pane.fail();
  await pane.press("Retry");
  // Two commits were made meanwhile, so the page at 50 starts two rows earlier.
  await pane.answer(commits(49, 50));
  expect(await pane.rows()).toEqual(commits(1, 98).map(label));
  await pane.press("Older commits");
  expect(pane.asked().at(-1)).toEqual(["/w/one", 100]);
  await pane.answer(commits(99, 1));
  expect(await pane.rows()).toEqual(commits(1, 99).map(label));
});

it("asks for one older page when a second click is already waiting", async () => {
  const pane = await history();
  await pane.answer(commits(1, 50));
  const older = pane.button("Older commits")!;
  // As in the app, without the tests' own flushing: the second click arrives before React has run its next task.
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", false);
  for (let click = 0; click < 2; click++) {
    older.dispatchEvent(new MiniEvent("click"));
    for (let i = 0; i < 20; i++) await Promise.resolve();
  }
  await new Promise(done => setTimeout(done, 50));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  expect(pane.asked()).toEqual([["/w/one", 0], ["/w/one", 50]]);
  await pane.answer(commits(51, 1));
  expect(await pane.rows()).toEqual(commits(1, 51).map(label));
});

it("is busy while it reads: more clicks ask nothing, focus stays, and a second failure can be retried", async () => {
  const pane = await history();
  await pane.answer(commits(1, 50));
  await pane.press("Older commits");
  await pane.fail();
  const retry = pane.button("Retry")!;
  expect(retry.getAttribute("aria-disabled")).toBe("false");
  retry.focus();
  // Two clicks before React draws anything, then one on the busy button.
  await act(async () => { retry.dispatchEvent(new MiniEvent("click")); retry.dispatchEvent(new MiniEvent("click")); });
  expect(pane.button("Retrying")).toBe(retry);
  expect(retry.getAttribute("aria-disabled")).toBe("true");
  expect(retry.hasAttribute("disabled")).toBe(false);
  expect(pane.status()).toContain(FAILED);
  await pane.press("Retrying");
  expect(pane.asked()).toEqual([["/w/one", 0], ["/w/one", 50], ["/w/one", 50]]);

  await pane.fail();
  expect(pane.button("Retry")).toBe(retry);
  expect(retry.getAttribute("aria-disabled")).toBe("false");
  expect(pane.dom.document.activeElement).toBe(retry);
  expect(pane.asked()).toHaveLength(3);
  await pane.press("Retry");
  expect(pane.asked().slice(3)).toEqual([["/w/one", 50]]);
  await pane.answer(commits(51, 1));
  expect(await pane.rows()).toEqual(commits(1, 51).map(label));
  expect(pane.text()).not.toContain(FAILED);
});

it.each(["arrives", "fails"])("starts over in another workspace, and ignores an old retry that %s late", async outcome => {
  const pane = await history();
  await pane.answer(commits(1, 50));
  await pane.pick("Commit to review", label(commits(5, 1)[0]!));
  await pane.press("Older commits");
  await pane.fail();
  await pane.press("Retry");

  await pane.show("/w/two");
  expect(pane.asked().slice(3)).toEqual([["/w/two", 0]]);
  expect(pane.text()).not.toContain(FAILED);
  expect(pane.button("Retrying")).toBeUndefined();
  expect(pane.picker()).toBeNull();
  const late = () => act(async () => { if (outcome === "arrives") pane.page(2).resolve(commits(51, 50)); else pane.page(2).reject(new Error("made-up failure")); });
  await late();
  expect(pane.picker()).toBeNull();
  expect(pane.text()).not.toContain(FAILED);

  const other = commits(1, 2, "Other");
  await pane.answer(other);
  expect(await pane.rows()).toEqual(other.map(label));
  expect(pane.chosen()).toBe(label(other[0]!));
  expect(pane.button("Retry")).toBeUndefined();
  expect(pane.button("Older commits")).toBeUndefined();
});

it("clears the old workspace's error and offers Retry for the new one's own failure", async () => {
  const pane = await history();
  await pane.fail();
  await pane.show("/w/two");
  expect(pane.text()).not.toContain(FAILED);
  expect(pane.button("Retry")).toBeUndefined();
  await pane.fail();
  await pane.press("Retry");
  expect(pane.asked()).toEqual([["/w/one", 0], ["/w/two", 0], ["/w/two", 0]]);
  await pane.answer(commits(1, 1));
  expect(await pane.rows()).toEqual(commits(1, 1).map(label));
});
