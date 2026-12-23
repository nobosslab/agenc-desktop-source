import { act, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { installMiniDom, MiniEvent } from "./helpers/mini-dom.js";
import { FileRow } from "../src/renderer/src/components/GitPanel.js";
import { ChangesCard } from "../src/renderer/src/components/timeline/ChangesCard.js";
import type { ChangesPart } from "../src/renderer/src/components/timeline/types.js";

type ChangedFile = ChangesPart["files"][number];

const file = (path: string, added: number, removed: number, extra: Partial<ChangedFile> = {}): ChangedFile =>
  ({ path, added, removed, op: "update", ...extra });
const card = (files: readonly ChangedFile[], embedded = false): string =>
  renderToStaticMarkup(createElement(ChangesCard, { part: { id: "changes", from: "tools", files }, embedded }));
const row = (added: number | null, removed: number | null): string => renderToStaticMarkup(createElement(FileRow, {
  file: { path: "src/a.ts", kind: "modified", added, removed, staged: false },
  picked: false, open: false, onPick: () => {}, onOpen: () => {}, diff: null,
}));
/** Each count as [accessible label, visible text], in reading order. */
const counts = (html: string): string[][] =>
  [...html.matchAll(/<span class="(?:tl|gitp)-(?:added|removed)" aria-label="([^"]*)">([^<]*)<\/span>/g)].map(match => [match[1]!, match[2]!]);

const cases = [
  [0, 0, "0 lines added", "0 lines removed"],
  [1, 1, "1 line added", "1 line removed"],
  [2, 5, "2 lines added", "5 lines removed"],
  [1, 0, "1 line added", "0 lines removed"],
  [0, 1, "0 lines added", "1 line removed"],
  [1, 12, "1 line added", "12 lines removed"],
  [21, 1, "21 lines added", "1 line removed"],
  [101, 11, "101 lines added", "11 lines removed"],
] as const;

afterEach(() => vi.unstubAllGlobals());

describe("changed file line labels", () => {
  it.each(cases)("names +%i and −%i in the changes card, alone or inside a step", (added, removed, more, less) => {
    const expected = [[more, `+${added}`], [less, `−${removed}`]];
    expect(counts(card([file("src/a.ts", added, removed)]))).toEqual(expected);
    expect(counts(card([file("src/a.ts", added, removed)], true))).toEqual(expected);
  });

  it.each(cases)("names +%i and −%i in the git panel's file row", (added, removed, more, less) => {
    expect(counts(row(added, removed))).toEqual([[more, `+${added}`], [less, `−${removed}`]]);
  });

  it("words each file by its own counts", () => {
    expect(counts(card([file("a.ts", 1, 3), file("b.ts", 4, 1)])).map(([label]) => label))
      .toEqual(["1 line added", "3 lines removed", "4 lines added", "1 line removed"]);
  });

  it.each([0, 1, 3])("gives a binary file or unknown lines no count, whatever the record holds (%i)", (held) => {
    const binary = card([file("logo.png", held, held, { binary: true })]);
    expect(binary).toContain('<span class="tl-muted">binary</span>');
    const unknown = card([file("notes.md", held, held, { op: "write", linesUnknown: true })]);
    expect(unknown).toContain('title="notes.md">notes.md</span><span class="tl-muted">write</span></button>');
    for (const html of [binary, unknown]) {
      expect(counts(html)).toEqual([]);
      expect(html).not.toMatch(/\blines? (?:added|removed)|[+−]\d/);
    }
  });

  it("gives a binary file in the git panel no count", () => {
    const html = row(null, null);
    expect(html).toContain('<span class="gitp-dim">binary</span>');
    expect(html).not.toMatch(/\blines? (?:added|removed)|[+−]\d|null/);
  });

  it("still opens the chosen file's own diff, and closes it", async () => {
    const dom = installMiniDom();
    const { createRoot } = await import("react-dom/client");
    const host = dom.document.body.appendChild(dom.document.createElement("div"));
    const root = createRoot(host as unknown as Element);
    const part: ChangesPart = {
      id: "changes", from: "tools",
      files: [file("src/one.ts", 1, 1), file("src/two.ts", 2, 0), file("logo.png", 0, 0, { binary: true }), file("notes.md", 0, 0, { linesUnknown: true })],
      diff: "*** Begin Patch\n*** Update File: src/one.ts\n@@\n-old one\n+new one\n*** Update File: src/two.ts\n@@\n+first two\n+second two\n*** End Patch",
    };
    const buttons = () => host.querySelectorAll("button.tl-file");
    const click = (index: number) => act(async () => { buttons()[index]!.dispatchEvent(new MiniEvent("click")); });
    const region = () => host.querySelector("div.tl-diff");
    const expanded = () => buttons().map(button => button.getAttribute("aria-expanded"));
    try {
      await act(async () => { root.render(createElement(ChangesCard, { part })); });
      expect(host.querySelectorAll(".tl-path").map(path => path.textContent)).toEqual(["src/one.ts", "src/two.ts", "logo.png", "notes.md"]);
      expect(region()).toBeNull();
      await click(0);
      expect(region()?.getAttribute("aria-label")).toBe("Diff for src/one.ts");
      expect(region()?.textContent).toContain("new one");
      expect(region()?.textContent).not.toContain("second two");
      await click(1);
      expect(expanded()).toEqual(["false", "true", "false", "false"]);
      expect(region()?.getAttribute("aria-label")).toBe("Diff for src/two.ts");
      expect(region()?.textContent).toContain("second two");
      await click(2);
      expect(region()?.textContent).toBe("A binary file has no text diff.");
      await click(3);
      expect(region()?.textContent).toBe("Diff not available for this file.");
      await click(3);
      expect(region()).toBeNull();
      expect(host.querySelectorAll("span.tl-added, span.tl-removed").map(count => count.getAttribute("aria-label")))
        .toEqual(["1 line added", "1 line removed", "2 lines added", "0 lines removed"]);
    } finally { await act(async () => root.unmount()); }
  });
});
