import { act, createElement, useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { buttonNamed, installMiniDom, MiniEvent, type MiniDom, type MiniElement } from "./helpers/mini-dom.js";

const catalog: Record<string, { id: string; label: string }[]> = {
  first: [
    { id: "acme/river-large", label: "River Large" },
    { id: "acme/stone", label: "Stone" },
    { id: "river-small", label: "River Small" },
    { id: "cloud-1", label: "Cloud One" },
  ],
  second: [{ id: "river-solo", label: "River Solo" }, { id: "lake", label: "Lake" }],
};
const providers = [{ id: "first", name: "First Provider" }, { id: "second", name: "Second Provider" }];

let dom: MiniDom;
beforeEach(() => { vi.resetModules(); dom = installMiniDom(); dom.window.agenc = { platform: "darwin" }; });
afterEach(() => { vi.unstubAllGlobals(); });

async function mount({ allowCustom = true, startWithProviders = false } = {}) {
  const { createRoot } = await import("react-dom/client");
  const { ModelPickerDialog } = await import("../src/renderer/src/components/ModelPickerDialog.js");
  const root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as unknown as Element);
  const picked: string[] = [];
  let setModels: (models: { id: string; label: string }[]) => void = () => {};
  function Fixture() {
    const [provider, setProvider] = useState("first");
    const [models, change] = useState(catalog.first!);
    setModels = change;
    return createElement(ModelPickerDialog, {
      providerId: provider, providerName: providers.find(entry => entry.id === provider)!.name, providers, models,
      onPickProvider: (id: string) => { setProvider(id); change(catalog[id]!); },
      current: "acme/stone", refreshing: false, allowCustom, startWithProviders,
      onPick: (id: string) => { picked.push(id); }, onClose: () => {},
    });
  }
  await act(async () => root.render(createElement(Fixture)));
  const all = (selector: string) => dom.document.querySelectorAll(selector);
  const input = all(".mp-search")[0]!;
  const status = all('[role="status"]')[0]!;
  return {
    all, input, status, picked,
    /** The count as the eye sees it, or null while it is hidden. */
    seen: () => {
      // The same single node all the time: a live region added with its text is often not read out.
      expect(all('[role="status"]')).toEqual([status]);
      if (!status.matches(".visually-hidden")) return status.textContent;
      expect(status.textContent).toBe("");
      return null;
    },
    rows: () => all(".mp-row").filter(row => !row.matches(".custom")).map(row => row.querySelector(".mp-row-name")!.textContent),
    type: (words: string) => act(async () => { input.focus(); input.value = words; input.dispatchEvent(new MiniEvent("input")); }),
    press: (key: string) => act(async () => { input.dispatchEvent(new MiniEvent("keydown", { key })); }),
    click: (node: MiniElement | undefined) => act(async () => { node!.dispatchEvent(new MiniEvent("click")); }),
    refresh: (models: { id: string; label: string }[]) => act(async () => setModels(models)),
    /** The provider panel folds away on a short timer. */
    settle: () => act(async () => { await new Promise(done => setTimeout(done, 160)); }),
    unmount: () => act(async () => root.unmount()),
  };
}

it("counts no, one and several matching models against the total", async () => {
  const view = await mount();
  try {
    expect(view.seen()).toBeNull();
    for (const [query, words, matched] of [
      ["zzz", "Matching models: 0 of 4", 0],
      ["stone", "Matching models: 1 of 4", 1],
      ["river", "Matching models: 2 of 4", 2],
      // An id and a label of one row that both match are still one model.
      ["  RIVER-small ", "Matching models: 1 of 4", 1],
      ["acme/", "Matching models: 2 of 4", 2],
      ["o", "Matching models: 2 of 4", 2],
    ] as const) {
      await view.type(query);
      expect(view.seen()).toBe(words);
      expect(view.all(".mp-row.match")).toHaveLength(matched);
      // Rows that miss stay listed, so the length of the list is no count of matches.
      expect(view.rows()).toHaveLength(4);
      expect(dom.document.activeElement).toBe(view.input);
    }
  } finally { await view.unmount(); }
});

it("counts models that share a label as separate rows", async () => {
  const view = await mount();
  try {
    await view.refresh([{ id: "host-a/river", label: "River" }, { id: "host-b/river", label: "River" }, { id: "lake", label: "Lake" }]);
    await view.type("river");
    expect(view.seen()).toBe("Matching models: 2 of 3");
    expect(view.all(".mp-row.match")).toHaveLength(2);
  } finally { await view.unmount(); }
});

it("leaves the custom identifier row out of both numbers", async () => {
  const view = await mount();
  try {
    await view.type("my/own-model");
    expect(view.all(".mp-row.custom")).toHaveLength(1);
    expect(view.seen()).toBe("Matching models: 0 of 4");
    // Part of a known name: the custom row stands beside a real match.
    await view.type("cloud");
    expect(view.all(".mp-row.custom")).toHaveLength(1);
    expect(view.seen()).toBe("Matching models: 1 of 4");
    // The whole identifier of a listed model offers no custom row.
    await view.type("cloud-1");
    expect(view.all(".mp-row.custom")).toHaveLength(0);
    expect(view.seen()).toBe("Matching models: 1 of 4");
    await view.type("my/own-model");
    await view.click(view.all(".mp-row.custom")[0]);
    expect(view.picked).toEqual(["my/own-model"]);
    await view.refresh([]);
    expect(view.seen()).toBe("Matching models: 0 of 0");
  } finally { await view.unmount(); }
});

it("counts the same without custom identifiers", async () => {
  const view = await mount({ allowCustom: false });
  try {
    await view.type("my/own-model");
    expect(view.all(".mp-row.custom")).toHaveLength(0);
    expect(view.seen()).toBe("Matching models: 0 of 4");
  } finally { await view.unmount(); }
});

it("hides the count while providers are browsed and counts the new provider's models after a change", async () => {
  const view = await mount();
  try {
    await view.type("river");
    expect(view.seen()).toBe("Matching models: 2 of 4");
    await view.click(buttonNamed(dom, "First Provider"));
    expect(view.seen()).toBeNull();
    // This query matches a provider and no model.
    await view.type("second");
    expect(view.all(".mp-prow.match")).toHaveLength(1);
    expect(view.seen()).toBeNull();
    // And this one would match models.
    await view.type("river");
    expect(view.seen()).toBeNull();
    await view.click(view.all(".mp-prow").find(row => row.textContent.startsWith("Second Provider")));
    await view.settle();
    expect(view.all(".mp-provs")).toHaveLength(0);
    expect(view.rows()).toEqual(["River Solo", "Lake"]);
    expect(view.seen()).toBeNull();
    await view.type("river");
    expect(view.seen()).toBe("Matching models: 1 of 2");
  } finally { await view.unmount(); }
});

it("stays hidden when the picker opens on its providers", async () => {
  const view = await mount({ startWithProviders: true });
  try {
    expect(view.all(".mp-provs")).toHaveLength(1);
    await view.type("river");
    expect(view.seen()).toBeNull();
  } finally { await view.unmount(); }
});

it("hides the count for a blank search and after the input is cleared", async () => {
  const view = await mount();
  try {
    await view.type("   ");
    expect(view.seen()).toBeNull();
    await view.type("river");
    expect(view.seen()).toBe("Matching models: 2 of 4");
    await view.type("");
    expect(view.seen()).toBeNull();
    expect(view.rows()).toEqual(["River Large", "Stone", "River Small", "Cloud One"]);
    expect(dom.document.activeElement).toBe(view.input);
  } finally { await view.unmount(); }
});

it("follows a refreshed model list while the search stays", async () => {
  const view = await mount();
  try {
    await view.type("river");
    await view.refresh([...catalog.first!, { id: "river-new", label: "River New" }]);
    expect(view.seen()).toBe("Matching models: 3 of 5");
  } finally { await view.unmount(); }
});

it("keeps the result order, the selected row and what Enter picks", async () => {
  const view = await mount();
  try {
    await view.type("river");
    // Names that start with the search come first, then the rest in catalog order.
    expect(view.rows()).toEqual(["River Large", "River Small", "Stone", "Cloud One"]);
    expect(view.all(".mp-row.selected").map(row => row.querySelector(".mp-row-name")!.textContent)).toEqual(["Stone"]);
    await view.type("small");
    expect(view.rows()).toEqual(["River Small", "River Large", "Stone", "Cloud One"]);
    await view.press("Enter");
    expect(view.picked).toEqual(["river-small"]);
  } finally { await view.unmount(); }
});
