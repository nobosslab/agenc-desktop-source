import { act, createElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DeliveryManifest } from "../src/renderer/src/components/market/DeliveryManifest.js";
import { whenWords } from "../src/renderer/src/components/market/plainWords.js";
import { installMiniDom } from "./helpers/mini-dom.js";

const START = new Date(2030, 0, 10, 12, 0, 0).getTime();
const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const WARNING = "The job can pay automatically after that time.";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] });
  vi.setSystemTime(START);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function open(first: number | null) {
  const dom = installMiniDom();
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as unknown as Element);
  const show = (reviewEndsAt: number | null) => act(async () => root.render(createElement(DeliveryManifest, {
    text: null, files: [], repairs: [], verified: true, reviewEndsAt, onRetry() {}, async onRead() {},
  })));
  await show(first);
  return {
    show,
    text: () => dom.document.body.textContent,
    pass: (ms: number) => act(async () => { vi.advanceTimersByTime(ms); }),
    close: () => act(async () => root.unmount()),
  };
}

const line = (end: number, left: string) => `Delivered workReview by ${whenWords(end)}. ${left} ${WARNING}`;

it.each([
  ["just over one day", DAY + SECOND, "1d 1m"],
  ["one day", DAY, "1d"],
  ["half a minute under one day", DAY - 30 * SECOND, "1d"],
  ["one minute under one day", DAY - MINUTE, "23h 59m"],
  ["days, hours and minutes", 2 * DAY + 3 * HOUR + 4 * MINUTE, "2d 3h 4m"],
  ["days and hours", DAY + HOUR, "1d 1h"],
  ["a last minute that fills the day", 2 * DAY - 1, "2d"],
  ["more than a month", 45 * DAY, "45d"],
  ["just over an hour", HOUR + 1, "1h 1m"],
  ["an hour", HOUR, "1h"],
  ["one second under an hour", HOUR - SECOND, "1h"],
  ["just over a minute", MINUTE + 1, "2m"],
  ["one minute", MINUTE, "1m"],
  ["one second", SECOND, "1m"],
  ["one millisecond", 1, "1m"],
])("shows %s with the exact date and the payment warning", async (_name, ms, left) => {
  const end = START + ms;
  const page = await open(end);
  expect(page.text()).toBe(line(end, `${left} remaining.`));
  await page.close();
});

it("counts down across a day, then ends and stops the timer at the deadline", async () => {
  const end = START + DAY + SECOND;
  const page = await open(end);
  expect(page.text()).toContain(" 1d 1m remaining.");
  await page.pass(SECOND);
  expect(page.text()).toContain(" 1d remaining.");
  await page.pass(MINUTE);
  expect(page.text()).toContain(" 23h 59m remaining.");
  await page.pass(DAY - MINUTE - SECOND);
  expect(page.text()).toContain(" 1m remaining.");
  expect(vi.getTimerCount()).toBe(1);
  await page.pass(SECOND);
  expect(page.text()).toBe(line(end, "The review window has ended."));
  expect(vi.getTimerCount()).toBe(0);
  await page.close();
});

it.each([["now", 0], ["a day ago", -DAY]])("says the window has ended when the deadline was %s", async (_name, ms) => {
  const page = await open(START + ms);
  expect(page.text()).toBe(line(START + ms, "The review window has ended."));
  await page.close();
});

it("shows no review line and starts no timer without a deadline", async () => {
  const page = await open(null);
  expect(page.text()).toBe("Delivered work");
  expect(vi.getTimerCount()).toBe(0);
  await page.close();
});

it("follows a changed deadline with one timer and drops it when the deadline goes away", async () => {
  const page = await open(START + HOUR);
  await page.show(START + 2 * DAY);
  expect(page.text()).toBe(line(START + 2 * DAY, "2d remaining."));
  expect(vi.getTimerCount()).toBe(1);
  await page.show(null);
  expect(page.text()).toBe("Delivered work");
  expect(vi.getTimerCount()).toBe(0);
  await page.close();
});

it("clears the timer when it closes before the deadline", async () => {
  const page = await open(START + DAY);
  expect(vi.getTimerCount()).toBe(1);
  await page.close();
  expect(vi.getTimerCount()).toBe(0);
});
