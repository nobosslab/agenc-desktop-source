// How many of the eight acceptance checks a new job uses, said at the field. It counts the lines that are checked and sent.
import { act, createElement, Fragment } from "react";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BriefFields, useBriefFields } from "../src/renderer/src/components/market/JobTerms.js";
import { installMiniDom, MiniEvent, type MiniDom } from "./helpers/mini-dom.js";

let root: Root | undefined, dom: MiniDom;
let forms: ReturnType<typeof useBriefFields>[];
beforeEach(() => { dom = installMiniDom(); forms = []; });
afterEach(async () => { await act(async () => root?.unmount()); root = undefined; vi.unstubAllGlobals(); });

function Form({ index, criteria }: { index: number; criteria: string }) {
  const fields = forms[index] = useBriefFields({ request: "", criteria, date: "", reviewText: "1", reviewUnit: "86400" });
  return createElement(BriefFields, { fields, busy: false });
}
/** One form for each saved draft. */
const open = async (...drafts: string[]) => {
  const box = dom.document.body.appendChild(dom.document.createElement("div"));
  // React looks at the document once, when it is loaded.
  root = (await import("react-dom/client")).createRoot(box as never);
  await act(async () => root!.render(createElement(Fragment, null, drafts.map((criteria, index) => createElement(Form, { key: index, index, criteria })))));
};
const field = (index = 0) => dom.document.querySelectorAll("textarea")[index]!;
const enter = (value: string, index = 0) => act(async () => { field(index).value = value; field(index).dispatchEvent(new MiniEvent("input")); });
/** The elements the field names as its description. */
const hints = (index = 0) => (field(index).getAttribute("aria-describedby") ?? "").split(" ")
  .flatMap(id => dom.document.querySelectorAll("[id]").filter(node => node.getAttribute("id") === id));
const said = (index = 0) => hints(index).map(node => node.textContent);
const alerts = () => dom.document.querySelectorAll('[role="alert"]').map(node => node.textContent);
const lines = (count: number, end = "\n") => Array.from({ length: count }, (_, i) => `Check ${i + 1}`).join(end);

it.each<[string, string, string[]]>([
  ["an empty field", "", []],
  ["only blank lines", "\n   \n\t\n\r\n", []],
  ["one check", "In English", ["In English"]],
  ["blank lines around and between", "\n  In English \n\n   \n\tUnder 200 words\n\n", ["In English", "Under 200 words"]],
  ["Windows line ends", "In English\r\n\r\n   \r\nUnder 200 words\r\n", ["In English", "Under 200 words"]],
  ["the same check twice", "In English\nIn English", ["In English", "In English"]],
])("counts the checks that are sent: %s", async (_name, criteria, sent) => {
  // As a saved draft, then typed over something else.
  await open(criteria);
  expect(said()).toEqual([`${sent.length} of 8 checks used`]);
  await enter("Something\nelse\nbefore");
  expect(said()).toEqual(["3 of 8 checks used"]);
  await enter(criteria);
  expect(said()).toEqual([`${sent.length} of 8 checks used`]);
  expect(forms[0]!.params.acceptance).toEqual(sent);
  expect(alerts()).toEqual([]);
});

it("takes eight checks, with blank lines between them, without a complaint", async () => {
  await open("");
  await enter(lines(8, "\n \n") + "\n\n");
  expect(said()).toEqual(["8 of 8 checks used"]);
  expect(forms[0]!.valid).toBe(true);
  expect(alerts()).toEqual([]);
});

it("counts a ninth check and keeps the message, until one is taken out", async () => {
  await open(lines(8));
  await enter(lines(8) + "\n");
  expect(said()).toEqual(["8 of 8 checks used"]);
  expect(alerts()).toEqual([]);
  await enter(lines(8) + "\nC");
  expect(said()).toEqual(["9 of 8 checks used"]);
  expect(forms[0]!.valid).toBe(false);
  expect(alerts()).toEqual(["Give at most 8 checks."]);
  await enter(lines(8));
  expect(said()).toEqual(["8 of 8 checks used"]);
  expect(forms[0]!.valid).toBe(true);
  expect(alerts()).toEqual([]);
});

it("follows many lines put in at once, by a paste or by the app", async () => {
  await open("Check 0");
  await enter("Check 0\n" + lines(11, "\r\n"));
  expect(said()).toEqual(["12 of 8 checks used"]);
  expect(alerts()).toEqual(["Give at most 8 checks."]);
  await act(async () => forms[0]!.setCriteria(lines(4)));
  expect(said()).toEqual(["4 of 8 checks used"]);
  expect(alerts()).toEqual([]);
});

it("ties each count to its own field when two forms are open", async () => {
  await open(lines(2), lines(5));
  expect([said(0), said(1)]).toEqual([["2 of 8 checks used"], ["5 of 8 checks used"]]);
  await enter(lines(3), 1);
  expect([said(0), said(1)]).toEqual([["2 of 8 checks used"], ["3 of 8 checks used"]]);
});

it("is a description, not part of the field's name and not read out after each key", async () => {
  await open(lines(2));
  const hint = hints()[0]!;
  expect(hint?.textContent).toBe("2 of 8 checks used");
  expect(field().closest("label")!.textContent).toBe("Acceptance criteria (one check per line)");
  for (const live of ['[role="status"]', '[role="alert"]', '[role="log"]', "[aria-live]", "output"]) expect(hint.closest(live)).toBeNull();
  await enter(lines(3));
  // The same element with new words, so the field never points at one that is gone.
  expect(hints()[0] === hint).toBe(true);
  expect(said()).toEqual(["3 of 8 checks used"]);
});
