// The local filters above Open jobs: title text, payment currency and a minimum in that currency (0.1.38).
// They look only at the jobs already loaded, compare decimal amounts exactly and never start a read or a claim.
import { act, createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { buttonNamed, installMiniDom, MiniEvent, type MiniDom } from "./helpers/mini-dom.js";
import type { PublicJob } from "../src/renderer/src/components/market/PublicOpenJobs.js";

const { PublicOpenJobs, filterPublicJobs, jobPaymentCurrency, minimumProblem, decimalUnits } =
  await import("../src/renderer/src/components/market/PublicOpenJobs.js");

const sol = (pda: string, title: string, reward_sol: string, reward_usd: string | null = null): PublicJob =>
  ({ pda, title, reward_usd, reward_sol, deadline_utc: null, min_reputation: 3000 });
const usdc = (pda: string, title: string, reward_usdc: string): PublicJob =>
  ({ pda, title, reward_usd: null, reward_sol: null, reward_usdc, deadline_utc: null, min_reputation: 3000 });
const none = { text: "", currency: "any" as const, minimum: "" };
const floor = (jobs: readonly PublicJob[], currency: "any" | "SOL" | "USDC", minimum: string) =>
  filterPublicJobs(jobs, { ...none, currency, minimum }).map((job) => job.pda);

type View = {
  readonly dom: MiniDom;
  text(): string;
  type(ariaLabel: string, value: string): Promise<void>;
  choose(ariaLabel: string, value: string): Promise<void>;
  click(label: string): Promise<void>;
  has(label: string): boolean;
  field(ariaLabel: string): { value: string; hasAttribute(name: string): boolean };
  close(): Promise<void>;
};

async function open(read: (query: unknown) => Promise<unknown>, props: {
  buying?: readonly { task: string }[];
  onLook?: (job: PublicJob) => void;
} = {}): Promise<View> {
  const dom = installMiniDom();
  dom.window.agenc = { marketPublicTasks: read };
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(dom.document.body.appendChild(dom.document.createElement("div")) as unknown as Element);
  await act(async () => root.render(createElement(PublicOpenJobs, {
    buying: (props.buying ?? []) as never, onLook: props.onLook,
  })));
  await act(async () => { await Promise.resolve(); });
  const field = (ariaLabel: string) => dom.document.querySelector(`input[aria-label="${ariaLabel}"]`)!;
  return {
    dom,
    text: () => dom.document.body.textContent,
    field,
    async type(ariaLabel, value) {
      await act(async () => {
        const input = field(ariaLabel);
        input.value = value;
        input.dispatchEvent(new MiniEvent("input"));
      });
    },
    async choose(ariaLabel, value) {
      await act(async () => {
        const select = dom.document.querySelector(`select[aria-label="${ariaLabel}"]`)!;
        select.value = value;
        select.dispatchEvent(new MiniEvent("change"));
      });
    },
    async click(label) {
      await act(async () => {
        const button = buttonNamed(dom, label);
        if (!button) throw new Error(`no button named ${label}`);
        button.dispatchEvent(new MiniEvent("click"));
      });
    },
    has: (label) => buttonNamed(dom, label) !== undefined,
    async close() { await act(async () => root.unmount()); },
  };
}

afterEach(() => { vi.unstubAllGlobals(); });

describe("filtering the loaded jobs", () => {
  it("compares reward decimals exactly: 0.1 is above 0.09, 0.10 equals 0.1, and big amounts keep all nine places", () => {
    const jobs = [sol("Ten", "Ten", "0.1"), sol("Nine", "Nine", "0.09"), sol("Many", "Many", "100000000")];
    expect(floor(jobs, "SOL", "")).toEqual(["Ten", "Nine", "Many"]);
    expect(floor(jobs, "SOL", "0.1")).toEqual(["Ten", "Many"]);
    expect(floor(jobs, "SOL", "0.09")).toEqual(["Ten", "Nine", "Many"]);
    expect(floor(jobs, "SOL", "0.10")).toEqual(["Ten", "Many"]);
    expect(floor(jobs, "SOL", "0.100000000")).toEqual(["Ten", "Many"]);
    expect(floor(jobs, "SOL", "0.100000001")).toEqual(["Many"]);
    expect(floor(jobs, "SOL", "100000000")).toEqual(["Many"]);
    // A float compare reads 100000000.000000001 as 100000000; exact units keep Many (100000000) below the floor.
    expect(floor(jobs, "SOL", "100000000.000000001")).toEqual([]);
    expect(jobs.map((job) => job.pda)).toEqual(["Ten", "Nine", "Many"]);
    expect(decimalUnits("0.09", 9)).toBe(90_000_000n);
    expect(decimalUnits("0.1", 9)).toBe(100_000_000n);
    expect(decimalUnits(".5", 6)).toBe(500_000n);
    expect(decimalUnits("1.", 6)).toBe(1_000_000n);
    expect(decimalUnits(".", 6)).toBeNull();
  });

  it("keeps currencies apart and never treats a dollar estimate as a payment", () => {
    const cheapSolBigDollars = sol("Sol1", "Cheap SOL job", "0.05", "$9.99");
    const bigSolSmallDollars = sol("Sol2", "Big SOL job", "1.2", "$1.00");
    const token = usdc("Usd1", "USDC job", "5.00 USDC");
    const dollarsOnly: PublicJob = { pda: "Usd2", title: "Dollar estimate only", reward_usd: "$3.00",
      reward_sol: null, deadline_utc: null, min_reputation: 3000 };
    const jobs = [cheapSolBigDollars, bigSolSmallDollars, token, dollarsOnly];
    expect(floor(jobs, "USDC", "1")).toEqual(["Usd1"]);          // $9.99 is not USDC
    expect(floor(jobs, "SOL", "1")).toEqual(["Sol2"]);           // $9.99 on a 0.05 SOL job is not its SOL reward
    expect(floor(jobs, "SOL", "0.05")).toEqual(["Sol1", "Sol2"]);
    expect(floor(jobs, "SOL", "5.01")).toEqual([]);              // the 5.00 USDC job is not mixed in
    expect(floor(jobs, "any", "")).toEqual(["Sol1", "Sol2", "Usd1", "Usd2"]);
    expect(floor(jobs, "any", "5")).toEqual(["Sol1", "Sol2", "Usd1", "Usd2"]); // no currency to compare a minimum in
    expect(jobPaymentCurrency(token)).toBe("USDC");
    expect(jobPaymentCurrency(cheapSolBigDollars)).toBe("SOL");
    expect(jobPaymentCurrency(dollarsOnly)).toBeNull();
  });

  it("says what is wrong with an unusable minimum and still applies the other filters", () => {
    expect(minimumProblem("SOL", "")).toBeNull();
    expect(minimumProblem("SOL", "0.1")).toBeNull();
    expect(minimumProblem("SOL", ".5")).toBeNull();
    expect(minimumProblem("USDC", "1.234567")).toBeNull();
    for (const bad of ["abc", "-1", "1e3", "0.1234567890", "1..", "1,000"])
      expect(minimumProblem("SOL", bad)).toMatch(/up to 9 decimal places/u);
    expect(minimumProblem("USDC", "1.2345678")).toMatch(/up to 6 decimal places/u);
    expect(minimumProblem("any", "1")).toMatch(/Choose SOL or USDC/u);
    const jobs = [sol("Low", "Alpha job", "0.05"), sol("High", "Beta job", "0.5")];
    expect(filterPublicJobs(jobs, { text: "alpha", currency: "SOL", minimum: "banana" }).map((job) => job.pda))
      .toEqual(["Low"]);
    expect(filterPublicJobs(jobs, { text: "", currency: "SOL", minimum: "banana" }).map((job) => job.pda))
      .toEqual(["Low", "High"]);
  });
});

describe("the filters above the public rows", () => {
  const garden = sol("Sol1", "Water the garden", "0.1");
  const signs = sol("Sol2", "Garden signs", "0.09");
  const banner = usdc("Usd1", "Garden banner", "5.00 USDC");
  const bakery = sol("Sol3", "Bakery logo", "0.5", "$35.00");
  const all = [garden, signs, banner, bakery];

  it("says nothing is wrong and keeps the list still while an amount is being typed", async () => {
    const view = await open(async () => ({ ok: true, tasks: all }));
    try {
      await view.choose("Payment currency", "SOL");
      for (const typed of ["0", "0.", "0.5"]) {
        await view.type("Minimum reward", typed);
        expect(view.text(), typed).not.toContain("Enter a minimum");
      }
      expect(view.text()).toContain("Showing 1 of 4 loaded jobs.");
      for (const typed of ["1", "1.", "1.5"]) {
        await view.type("Minimum reward", typed);
        expect(view.text(), typed).toContain("No loaded jobs match these filters.");
      }
      await view.type("Minimum reward", ".");
      expect(view.text()).not.toContain("Enter a minimum");
      expect(view.text()).toContain("Water the garden");
    } finally { await view.close(); }
  });

  it("filters by title, currency and minimum, keeps order and says they only look at loaded jobs", async () => {
    const read = vi.fn(async () => ({ ok: true, tasks: all }));
    const view = await open(read);
    try {
      expect(view.text()).toContain("Filters apply only to the jobs loaded so far.");
      expect(read).toHaveBeenCalledTimes(1);
      expect(read).toHaveBeenCalledWith({ page_size: 100 });
      expect(view.field("Minimum reward").hasAttribute("disabled")).toBe(true);
      for (const job of all) expect(view.text()).toContain(job.title);

      await view.type("Filter jobs by title", "GARDEN");
      expect(view.text()).not.toContain("Bakery logo");
      const shown = ["Water the garden", "Garden signs", "Garden banner"].map((t) => view.text().indexOf(t));
      expect(shown).toEqual([...shown].sort((a, b) => a - b));
      expect(view.text()).toContain("Showing 3 of 4 loaded jobs.");

      await view.type("Filter jobs by title", "");
      await view.choose("Payment currency", "SOL");
      expect(view.field("Minimum reward").hasAttribute("disabled")).toBe(false);
      expect(view.text()).toContain("Water the garden");
      expect(view.text()).toContain("Garden signs");
      expect(view.text()).not.toContain("Garden banner");

      await view.type("Minimum reward", "0.1");
      expect(view.text()).toContain("Water the garden");
      expect(view.text()).not.toContain("Garden signs");
      expect(view.text()).toContain("Bakery logo");
      expect(view.text()).toContain("Showing 2 of 4 loaded jobs.");

      await view.type("Minimum reward", "0.09");
      expect(view.text()).toContain("Garden signs");

      await view.type("Minimum reward", "0.1000000001");
      expect(view.text()).toContain("Enter a minimum with up to 9 decimal places");
      expect(view.text()).toContain("Garden signs");       // a broken minimum does not hide the list
      expect(view.text()).not.toContain("Garden banner");  // the currency filter still holds

      await view.choose("Payment currency", "USDC");
      expect(view.text()).toContain("Enter a minimum with up to 6 decimal places");
      expect(view.text()).toContain("Garden banner");
      expect(view.text()).not.toContain("Water the garden");

      await view.type("Minimum reward", "5.01");
      expect(view.text()).toContain("No loaded jobs match these filters.");
      expect(view.text()).not.toContain("Garden banner");
      expect(view.text()).not.toContain("No jobs are open right now.");
      expect(view.has("Show all loaded jobs")).toBe(true);

      await view.click("Show all loaded jobs");
      for (const job of all) expect(view.text()).toContain(job.title);
      expect(view.field("Filter jobs by title").value).toBe("");
      const currency = view.dom.document.querySelector('select[aria-label="Payment currency"]')!;
      expect(Array.from(currency.options).filter((option) => (option as unknown as { selected?: boolean }).selected)
        .map((option) => option.textContent)).toEqual(["Any currency"]);
      expect(view.field("Minimum reward").value).toBe("");
      expect(view.text()).not.toContain("Enter a minimum");
      expect(read).toHaveBeenCalledTimes(1);
    } finally { await view.close(); }
  });

  it("applies the filters to jobs loaded from a later page and keeps the skipped-row notice", async () => {
    const read = vi.fn().mockResolvedValueOnce({ ok: true, tasks: [garden, signs], next_cursor: "one", skipped_rows: 1 })
      .mockResolvedValueOnce({ ok: true, tasks: [bakery, banner], next_cursor: null, skipped_rows: 1 });
    const view = await open(read);
    try {
      await view.choose("Payment currency", "SOL");
      await view.type("Minimum reward", "0.1");
      expect(view.text()).toContain("Water the garden");
      expect(view.text()).not.toContain("Garden signs");
      expect(view.text()).toContain("Incomplete list. 1 row could not be read.");
      expect(view.has("Show more jobs")).toBe(true);

      await view.click("Show more jobs");
      expect(read).toHaveBeenLastCalledWith({ cursor: "one" });
      expect(view.text()).toContain("Water the garden");
      expect(view.text()).toContain("Bakery logo");        // the later page is filtered in
      expect(view.text()).not.toContain("Garden signs");
      expect(view.text()).not.toContain("Garden banner");  // and its USDC job stays out
      expect(view.text()).toContain("Showing 2 of 4 loaded jobs.");
      expect(view.has("Show more jobs")).toBe(false);
      expect(view.text()).toContain("Incomplete list. 1 row could not be read.");
    } finally { await view.close(); }
  });

  it("keeps the restart control and the stale-rows alert with a filter on after a failed next page", async () => {
    const read = vi.fn().mockResolvedValueOnce({ ok: true, tasks: [garden, signs], next_cursor: "one" })
      .mockResolvedValueOnce({ ok: false, message: "That task cursor has expired." })
      .mockResolvedValueOnce({ ok: true, tasks: [garden] });
    const view = await open(read);
    try {
      await view.type("Filter jobs by title", "garden");
      expect(view.text()).toContain("Water the garden");
      await view.click("Show more jobs");
      expect(view.text()).toContain("That task cursor has expired.");
      expect(view.text()).toContain("The jobs shown may be out of date.");
      expect(view.has("Start again from page 1")).toBe(true);
      expect(view.text()).toContain("Water the garden");   // the filtered rows stay
      expect(view.text()).not.toContain("Bakery logo");
      await view.click("Start again from page 1");
      expect(read).toHaveBeenLastCalledWith({ page_size: 100 });
      expect(view.text()).toContain("Water the garden");
      expect(view.text()).not.toContain("Garden signs");  // the filter still applies to the restarted page
    } finally { await view.close(); }
  });

  it("keeps the own-job restriction and never starts a claim or a read from a filter action", async () => {
    const own = sol("Sol1", "Water the garden", "0.2");
    const other = sol("Sol2", "Garden signs", "0.3");
    const low = sol("Sol3", "Bakery logo", "0.05");
    const read = vi.fn(async () => ({ ok: true, tasks: [own, other, low] }));
    const onLook = vi.fn();
    const view = await open(read, { buying: [{ task: "Sol1" }], onLook });
    try {
      expect(view.text()).toContain("You posted this one");
      expect(view.text().match(/Look at it/gu)).toHaveLength(2);

      await view.type("Filter jobs by title", "garden");
      await view.choose("Payment currency", "SOL");
      await view.type("Minimum reward", "0.1");
      expect(view.text()).toContain("You posted this one");        // the own job is still listed
      expect(view.text().match(/Look at it/gu)).toHaveLength(1);   // but only the other job is offered
      expect(onLook).not.toHaveBeenCalled();
      expect(read).toHaveBeenCalledTimes(1);

      await view.type("Minimum reward", "banana");
      await view.choose("Payment currency", "USDC");
      await view.click("Show all loaded jobs");
      expect(onLook).not.toHaveBeenCalled();
      expect(read).toHaveBeenCalledTimes(1);
      expect(view.text().match(/Look at it/gu)).toHaveLength(2);

      await view.click("Look at it");
      expect(onLook).toHaveBeenCalledTimes(1);
      expect(onLook).toHaveBeenCalledWith(other);
    } finally { await view.close(); }
  });

  it("says each reward in SOL while the minimum is typed in SOL, so the two can be compared", async () => {
    const view = await open(async () => ({ ok: true, tasks: all }));
    const rewards = () => view.dom.document.querySelectorAll(".market-job-price").map((price) => price.textContent);
    try {
      expect(rewards()).toEqual(["0.1 SOL", "0.09 SOL", "5.00 USDC", "$35.00"]);
      await view.choose("Payment currency", "SOL");
      expect(rewards()).toEqual(["0.1 SOL", "0.09 SOL", "$35.00 0.5 SOL"]);
      await view.choose("Payment currency", "USDC");
      expect(rewards()).toEqual(["5.00 USDC"]);
    } finally { await view.close(); }
  });
});

describe("hiding my own jobs", () => {
  const mine = sol("Own1", "Water the garden", "0.2");
  const mineToo = usdc("Own2", "Garden banner", "5.00 USDC");
  const other = sol("Other1", "Garden signs", "0.3");
  const low = sol("Other2", "Garden gate", "0.05");
  const paid = usdc("Other3", "Bakery logo", "7.00 USDC");
  const buying = [{ task: "Own1" }, { task: "Own2" }];
  const titles = (view: View) => view.dom.document.querySelectorAll("strong").map((title) => title.textContent);
  const box = (view: View) => {
    const label = view.dom.document.querySelectorAll("label").find((node) => node.textContent.trim() === "Hide my jobs");
    return label!.querySelector("input") as unknown as { checked: boolean; dispatchEvent(event: MiniEvent): boolean };
  };
  const tick = (view: View, checked: boolean) => act(async () => {
    const input = box(view);
    input.checked = checked;
    input.dispatchEvent(new MiniEvent("click"));
  });

  it("shows every job until it is ticked, then leaves out only my own, in order and without a read", async () => {
    const read = vi.fn(async () => ({ ok: true, tasks: [mine, other, mineToo, paid] }));
    const onLook = vi.fn();
    const view = await open(read, { buying, onLook });
    try {
      expect(box(view).checked).toBe(false);
      expect(titles(view)).toEqual([mine, other, mineToo, paid].map((job) => job.title));
      expect(view.text()).not.toContain("Showing");
      await tick(view, true);
      expect(titles(view)).toEqual([other.title, paid.title]);
      expect(view.text()).toContain("Showing 2 of 4 loaded jobs. 4 jobs are open now.");
      expect(view.text()).not.toContain("You posted this one");
      await tick(view, false);
      expect(titles(view)).toEqual([mine, other, mineToo, paid].map((job) => job.title));
      expect(view.text()).not.toContain("Showing");
      expect(view.text().match(/You posted this one/gu)).toHaveLength(2);
      expect(view.text().match(/Look at it/gu)).toHaveLength(2); // still never offered for my own jobs
      expect(onLook).not.toHaveBeenCalled();
      expect(read).toHaveBeenCalledTimes(1);
    } finally { await view.close(); }
  });

  it("combines with the title, currency and minimum filters", async () => {
    const view = await open(async () => ({ ok: true, tasks: [mine, other, mineToo, low, paid] }), { buying });
    try {
      await tick(view, true);
      await view.type("Filter jobs by title", "garden");
      expect(titles(view)).toEqual([other.title, low.title]);
      await view.choose("Payment currency", "SOL");
      await view.type("Minimum reward", "0.1");
      expect(titles(view)).toEqual([other.title]);
      expect(view.text()).toContain("Showing 1 of 5 loaded jobs.");
      await tick(view, false);
      expect(titles(view)).toEqual([mine.title, other.title]); // the other three filters stay
      expect(view.text()).toContain("Showing 2 of 5 loaded jobs.");
    } finally { await view.close(); }
  });

  it("says so when every loaded job is mine, and Show all loaded jobs unticks the box", async () => {
    const read = vi.fn(async () => ({ ok: true, tasks: [mine, mineToo] }));
    const view = await open(read, { buying });
    try {
      await tick(view, true);
      expect(titles(view)).toEqual([]);
      expect(view.text()).toContain("Showing 0 of 2 loaded jobs.");
      expect(view.text()).toContain("No loaded jobs match these filters.");
      expect(view.text()).not.toContain("No jobs are open right now.");
      await view.click("Show all loaded jobs");
      expect(box(view).checked).toBe(false);
      expect(titles(view)).toEqual([mine.title, mineToo.title]);
      expect(view.text()).not.toContain("Showing");
      expect(read).toHaveBeenCalledTimes(1);
    } finally { await view.close(); }
  });

  it("keeps paging while all are hidden and applies to a newly loaded page", async () => {
    const read = vi.fn().mockResolvedValueOnce({ ok: true, tasks: [mine], next_cursor: "one" })
      .mockResolvedValueOnce({ ok: true, tasks: [other, mineToo], next_cursor: null });
    const view = await open(read, { buying });
    try {
      await tick(view, true);
      expect(titles(view)).toEqual([]);
      expect(read).toHaveBeenCalledTimes(1); // an empty result does not fetch the next page by itself
      await view.click("Show more jobs");
      expect(read).toHaveBeenCalledTimes(2);
      expect(read).toHaveBeenLastCalledWith({ cursor: "one" });
      expect(box(view).checked).toBe(true);
      expect(titles(view)).toEqual([other.title]);
      expect(view.text()).toContain("Showing 1 of 3 loaded jobs.");
      expect(view.has("Show more jobs")).toBe(false);
    } finally { await view.close(); }
  });
});
