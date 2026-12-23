import { createElement, useLayoutEffect } from "react";
import { afterEach, expect, it, vi } from "vitest";
import type { ServiceView } from "../src/vendor/agenc-wallet/types.js";
import { installMiniDom, MiniEvent, type MiniElement } from "./helpers/mini-dom.js";

const LONG_A = "Listing A edits long drafts. ".repeat(20).trim();
const LONG_B = "Listing B translates long pages. ".repeat(20).trim();
const LINES = Array.from({ length: 7 }, (_, line) => `Step ${line + 1}`).join("\n");

function service(listing: string, description: string | null, extra: Partial<ServiceView> = {}): ServiceView {
  return {
    listing,
    provider: "Seller1111",
    name: "Editing",
    summary: null,
    description,
    category: null,
    tags: [],
    inputs: [],
    outputs: [],
    terms: [],
    details: "ready",
    price: { lamports: "2000000", usdCents: 20 },
    marketFee: null,
    rating: null,
    ratingCount: 0,
    jobsDone: 0,
    paid: { lamports: "0", usdCents: 0 },
    buyers: 0,
    record: "unavailable",
    offeredBy: null,
    deliverySecs: 600,
    ...extra,
  };
}

interface Card { readonly text: string; readonly folded: boolean; readonly toggle: string | null; readonly expanded: string | null }

let unmount: (() => Promise<void>) | undefined;
afterEach(async () => {
  await unmount?.();
  unmount = undefined;
  vi.unstubAllGlobals();
});

/** Cards that stay mounted while the services they show change. `frames` holds what each commit put on screen. */
async function mount() {
  const dom = installMiniDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { ServiceDetails } = await import("../src/renderer/src/components/market/ServiceDetails.js");
  const container = dom.document.createElement("div");
  dom.document.body.appendChild(container);
  const root = createRoot(container as unknown as Element);
  unmount = async () => act(async () => root.unmount());

  const boxes = () => container.querySelectorAll(".market-service-details");
  const paragraph = (card = 0) => boxes()[card]!.querySelector(".market-service-description");
  const toggle = (card = 0) => boxes()[card]!.querySelector("button[aria-expanded]");
  const read = (card = 0): Card => ({
    text: paragraph(card)?.textContent ?? "",
    folded: paragraph(card)?.matches(".folded") ?? false,
    toggle: toggle(card)?.textContent ?? null,
    expanded: toggle(card)?.getAttribute("aria-expanded") ?? null,
  });
  const frames: Card[] = [];
  function Cards({ services }: { readonly services: readonly ServiceView[] }) {
    // Runs with the commit itself, before an effect could correct what it shows.
    useLayoutEffect(() => { frames.push(read()); });
    return services.map((entry, index) => createElement(ServiceDetails, { key: index, service: entry }));
  }
  const show = (...services: ServiceView[]) => act(async () => root.render(createElement(Cards, { services })));
  const press = (card = 0) => act(async () => { toggle(card)!.dispatchEvent(new MiniEvent("click")); });
  const controlled = (card = 0): MiniElement[] =>
    dom.document.querySelectorAll("[id]").filter(node => node.getAttribute("id") === toggle(card)!.getAttribute("aria-controls"));
  return { boxes, paragraph, toggle, read, frames, show, press, controlled };
}

const folded = (text: string): Card => ({ text, folded: true, toggle: "Show all of it", expanded: "false" });
const unfolded = (text: string): Card => ({ text, folded: false, toggle: "Show less", expanded: "true" });

it("opens another listing folded from its first frame, without a remount, and also on the way back", async () => {
  const page = await mount();
  await page.show(service("ListingA", LONG_A));
  expect(page.read()).toEqual(folded(LONG_A));
  await page.press();
  expect(page.read()).toEqual(unfolded(LONG_A));

  const box = page.boxes()[0];
  page.frames.length = 0;
  await page.show(service("ListingB", LONG_B));
  expect(page.frames).toEqual([folded(LONG_B)]);
  expect(page.read()).toEqual(folded(LONG_B));
  expect(page.boxes()[0]).toBe(box);

  await page.show(service("ListingA", LONG_A));
  expect(page.read()).toEqual(folded(LONG_A));
  await page.press();
  expect(page.read()).toEqual(unfolded(LONG_A));
});

it("tells listings apart by address, even with the same name and description", async () => {
  const page = await mount();
  await page.show(service("ListingA", LONG_A));
  await page.press();
  await page.show(service("ListingB", LONG_A));
  expect(page.read()).toEqual(folded(LONG_A));
});

it("keeps the same listing as the reader left it while its text, name, price or record refreshes", async () => {
  const page = await mount();
  await page.show(service("ListingA", LONG_A));
  await page.show(service("ListingA", LONG_A, { price: { lamports: "3000000", usdCents: 30 } }));
  expect(page.read()).toEqual(folded(LONG_A));
  await page.press();

  await page.show(service("ListingA", LONG_A));
  expect(page.read()).toEqual(unfolded(LONG_A));
  await page.show(service("ListingA", LONG_B, { name: "Better editing", record: "ready", price: { lamports: "4000000", usdCents: 40 } }));
  expect(page.read()).toEqual(unfolded(LONG_B));
  // A refresh can pass through "loading" before the text is back.
  await page.show(service("ListingA", null, { details: "loading" }));
  expect(page.toggle()).toBeNull();
  await page.show(service("ListingA", LONG_A));
  expect(page.read()).toEqual(unfolded(LONG_A));

  await page.press();
  await page.show(service("ListingA", LONG_B));
  expect(page.read()).toEqual(folded(LONG_B));
});

it("links each of two cards to its own paragraph and unfolds them apart, also for one listing shown twice", async () => {
  const page = await mount();
  for (const [first, second] of [
    [service("ListingA", LONG_A), service("ListingB", LONG_B)],
    [service("ListingC", LONG_A), service("ListingC", LONG_A)],
  ] as const) {
    await page.show(first, second);
    expect(page.toggle(0)!.getAttribute("aria-controls")).not.toBe(page.toggle(1)!.getAttribute("aria-controls"));
    for (const card of [0, 1]) expect(page.controlled(card)).toEqual([page.paragraph(card)]);

    await page.press(1);
    expect(page.read(0)).toEqual(folded(first.description!));
    expect(page.read(1)).toEqual(unfolded(second.description!));
    for (const card of [0, 1]) expect(page.controlled(card)).toEqual([page.paragraph(card)]);
  }

  // Only the card whose listing changes folds again.
  await page.show(service("ListingD", LONG_B), service("ListingC", LONG_A));
  expect(page.read(0)).toEqual(folded(LONG_B));
  expect(page.read(1)).toEqual(unfolded(LONG_A));
});

it("offers no toggle and no id for short text, at the limits too, and still folds the next long listing", async () => {
  const page = await mount();
  const next = async (shown: ServiceView) => {
    await page.show(service("ListingA", LONG_A));
    if (page.read().expanded === "false") await page.press();
    await page.show(shown);
  };
  for (const text of ["A short brief.", "", "x".repeat(420), LINES.split("\n").slice(0, 6).join("\n")]) {
    await next(service("ListingB", text));
    expect(page.read()).toEqual({ text, folded: false, toggle: null, expanded: null });
    expect(page.paragraph()!.hasAttribute("id")).toBe(false);
    await page.show(service("ListingC", LINES));
    expect(page.read()).toEqual(folded(LINES));
  }
});

it("offers no toggle while a description is loading, unavailable or not published", async () => {
  const page = await mount();
  for (const [details, says] of [
    ["loading", "Reading what this service does…"],
    ["unavailable", "This service's description could not be loaded."],
    ["ready", "The provider has not said more about it."],
  ] as const) {
    await page.show(service("ListingA", LONG_A));
    await page.press();
    await page.show(service("ListingB", null, { details }));
    expect(page.boxes()[0]!.textContent).toContain(says);
    expect(page.paragraph()).toBeNull();
    expect(page.toggle()).toBeNull();
    // The text of the new listing arrives: folded, whatever the last one was.
    await page.show(service("ListingB", LONG_B));
    expect(page.read()).toEqual(folded(LONG_B));
  }
});
