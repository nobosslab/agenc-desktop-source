// The brief form counts its acceptance checks by the same rules that validate and send them.
import { act, createElement } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { useBriefFields as UseBriefFields } from "../src/renderer/src/components/market/JobTerms.js";
import { postParams } from "../src/renderer/src/components/market/postListQuote.js";
import { installMiniDom, MiniEvent } from "./helpers/mini-dom.js";

let stop = async (): Promise<void> => {};
beforeEach(() => vi.resetModules());
afterEach(async () => {
  await stop();
  stop = async () => {};
  vi.unstubAllGlobals();
});

const saved = (criteria: string, date = "") => ({ request: "Write a report", criteria, date, reviewText: "1", reviewUnit: "86400" });
/** What a saved draft sends from the ready-to-post list. */
const listed = (criteria: string) => postParams({
  ...saved(criteria), reward: "1", usdc: false, days: "7", slots: "1", reputation: "0", mask: "1", fileNames: "",
}).acceptance;
const lines = (count: number) => Array.from({ length: count }, (_, i) => `Check ${i + 1}`);

async function form(criteria = "", date = "") {
  const dom = installMiniDom();
  Object.assign(dom.document, { compatMode: "CSS1Compat" });
  const { BriefFields, useBriefFields } = await import("../src/renderer/src/components/market/JobTerms.js");
  const { createRoot } = await import("react-dom/client");
  let fields!: ReturnType<typeof UseBriefFields>;
  function Form() {
    fields = useBriefFields(saved(criteria, date));
    return createElement(BriefFields, { fields, busy: false });
  }
  const root = createRoot(dom.document.body as unknown as Element);
  await act(async () => root.render(createElement(Form)));
  stop = () => act(async () => root.unmount());
  const area = () => dom.document.querySelector("textarea")!;
  const status = () => dom.document.querySelector('[role="status"]')!;
  return {
    area, status,
    fields: () => fields,
    alert: () => dom.document.querySelector('[role="alert"]')?.textContent ?? null,
    type: (text: string) => act(async () => {
      area().value = text;
      area().dispatchEvent(new MiniEvent("input"));
    }),
  };
}

it("counts nonblank checks as the draft changes, in one live line that describes the field", async () => {
  const f = await form();
  const live = f.status();
  expect(live.textContent).toBe("0 of 8 acceptance criteria used.");
  expect(live.getAttribute("id")).toBeTruthy();
  expect(f.area().getAttribute("aria-describedby")).toBe(live.getAttribute("id"));
  await f.type("Has a title");
  expect(live.textContent).toBe("1 of 8 acceptance criteria used.");
  await f.type("Has a title\nHas a title");
  expect(live.textContent).toBe("2 of 8 acceptance criteria used.");
  await f.type("");
  expect(live.textContent).toBe("0 of 8 acceptance criteria used.");
  expect(f.status()).toBe(live);
});

it("skips blank lines and sends the trimmed checks", async () => {
  const draft = "\n  First  \n\n \t \nSecond\n\n";
  const f = await form();
  await f.type(draft);
  expect(f.status().textContent).toBe("2 of 8 acceptance criteria used.");
  expect(f.fields().criteria).toBe(draft);
  expect(f.fields().params).toEqual({ acceptance: ["First", "Second"], reviewWindowSecs: 86400 });
  expect(listed(draft)).toEqual(["First", "Second"]);
});

it("counts a CRLF draft without the carriage returns", async () => {
  const draft = `First\r\n\r\n${"x".repeat(300)}\r\n${"y".repeat(301)}\r\n`;
  const f = await form(draft);
  expect(f.status().textContent).toBe("3 of 8 acceptance criteria used. Line 4 is over 300 characters.");
  expect(f.fields().criteria).toBe(draft);
  expect(f.fields().params.acceptance).toEqual(["First", "x".repeat(300), "y".repeat(301)]);
  expect(listed("First\r\n\r\nSecond\r\n")).toEqual(["First", "Second"]);
});

it("accepts 8 checks, and counts all 9 when there is one too many", async () => {
  const f = await form();
  await f.type(lines(8).join("\n"));
  expect(f.status().textContent).toBe("8 of 8 acceptance criteria used.");
  expect(f.fields().valid).toBe(true);
  expect(f.alert()).toBeNull();
  expect(f.fields().params.acceptance).toEqual(lines(8));
  expect(listed(lines(8).join("\n"))).toEqual(lines(8));
  await f.type(lines(9).join("\n"));
  expect(f.status().textContent).toBe("9 of 8 acceptance criteria used.");
  expect(f.fields().valid).toBe(false);
  expect(f.alert()).toBe("Give at most 8 checks.");
  expect(f.area().value).toBe(lines(9).join("\n"));
  expect(f.fields().params.acceptance).toEqual(lines(9));
});

it("accepts 300 characters and names the original line of 301", async () => {
  const fits = `\n\n  ${"x".repeat(300)}  `;
  const f = await form();
  await f.type(fits);
  expect(f.status().textContent).toBe("1 of 8 acceptance criteria used.");
  expect(f.fields().valid).toBe(true);
  expect(f.fields().params.acceptance).toEqual(["x".repeat(300)]);
  expect(listed(fits)).toEqual(["x".repeat(300)]);
  const long = `Short\n\n  ${"x".repeat(301)}  `;
  await f.type(long);
  expect(f.status().textContent).toBe("2 of 8 acceptance criteria used. Line 3 is over 300 characters.");
  expect(f.alert()).toBe("Keep each check under 300 characters.");
  expect(f.fields().valid).toBe(false);
  expect(f.area().value).toBe(long);
  expect(f.fields().criteria).toBe(long);
  expect(f.fields().params.acceptance).toEqual(["Short", "x".repeat(301)]);
});

it("names every long line, also when another problem is the one in the alert", async () => {
  const long = "x".repeat(301);
  const f = await form([long, "", long, ...lines(7)].join("\n"), "2020-01-01T00:00:00");
  expect(f.alert()).toBe("The deadline has passed. Pick a later one.");
  expect(f.status().textContent).toBe("9 of 8 acceptance criteria used. Lines 1, 3 are over 300 characters.");
  await f.type("Short");
  expect(f.status().textContent).toBe("1 of 8 acceptance criteria used.");
});
