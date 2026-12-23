/** Settings > About > License: only the newest attempt to open a notice may show its error. */
import { act, createElement } from "react";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { buttonNamed, installMiniDom, MiniEvent, type MiniDom } from "./helpers/mini-dom.js";

const LICENSE = "License (AGPL-3.0)";
const EULA = "Terms for official builds";
const THIRD_PARTY = "Third-party licenses";

let dom: MiniDom;
let root: Root;
/** One entry per call, in order, so a test can settle them in any order. */
let requests: PromiseWithResolvers<void>[];
const openLegalNotice = vi.fn<(notice: string) => Promise<void>>();

beforeEach(async () => {
  dom = installMiniDom();
  requests = [];
  openLegalNotice.mockReset().mockImplementation(() => {
    const request = Promise.withResolvers<void>();
    requests.push(request);
    return request.promise;
  });
  dom.window.agenc = { openLegalNotice };
  const { createRoot } = await import("react-dom/client");
  const { LegalNoticeButtons } = await import("../src/renderer/src/components/LegalNotices.js");
  const container = dom.document.createElement("div");
  dom.document.body.appendChild(container);
  root = createRoot(container as unknown as Element);
  await act(async () => root.render(createElement(LegalNoticeButtons)));
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

const click = (label: string) => act(async () => { buttonNamed(dom, label)!.dispatchEvent(new MiniEvent("click")); });
const succeed = (index: number) => act(async () => requests[index]!.resolve());
const fail = (index: number, reason: string) => act(async () =>
  requests[index]!.reject(new Error(`Error invoking remote method 'agenc:openLegalNotice': Error: ${reason}`)));
const alerts = () => dom.document.querySelectorAll('[role="alert"]').map(node => node.textContent);

it("keeps an earlier failure hidden after a later request resolved", async () => {
  await click(LICENSE);
  await click(EULA);
  await succeed(1);
  await fail(0, "stale");
  expect(alerts()).toEqual([]);
});

it("keeps an earlier failure hidden while a later request is still open", async () => {
  await click(LICENSE);
  await click(LICENSE);
  await fail(0, "stale");
  expect(alerts()).toEqual([]);
  await fail(1, "current");
  expect(alerts()).toEqual(["current"]);
});

it("keeps the current error when an earlier request settles after it", async () => {
  await click(LICENSE);
  await click(EULA);
  await click(THIRD_PARTY);
  await fail(2, "current");
  await fail(0, "stale");
  await succeed(1);
  expect(alerts()).toEqual(["current"]);
});

it("shows a current failure, clears it when a retry starts and stays clear once it opens", async () => {
  await click(EULA);
  await fail(0, "The license could not be opened: no app for this file.");
  expect(alerts()).toEqual(["The license could not be opened: no app for this file."]);
  await click(EULA);
  expect(alerts()).toEqual([]);
  await succeed(1);
  expect(alerts()).toEqual([]);
});

it("shows the error of a retry that fails too", async () => {
  await click(EULA);
  await fail(0, "first");
  await click(EULA);
  await fail(1, "second");
  expect(alerts()).toEqual(["second"]);
});

it("asks for the same three notices", async () => {
  for (const label of [LICENSE, EULA, THIRD_PARTY]) await click(label);
  expect(openLegalNotice.mock.calls).toEqual([["license"], ["eula"], ["third-party-licenses"]]);
});
