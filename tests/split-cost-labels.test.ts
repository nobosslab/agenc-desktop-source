import { describe, expect, it } from "vitest";
import { evenedTexts } from "../src/renderer/src/components/market/centsAddUp.js";
import { centsOf, centsText } from "../src/renderer/src/components/market/chatCardWords.js";
import type { Money } from "../src/vendor/agenc-wallet/types.js";

/** The labels of a split cost, read and written the way the chat cards do it. All amounts are made up. */
type Part = Money | null | undefined;
const usd = (quotedUsd: string): Money => ({ lamports: "1000000", usdCents: Math.round(Number(quotedUsd) * 100), quotedUsd });
const labels = (total: Part, parts: readonly Part[]) => evenedTexts<Money>(total, parts, centsOf, centsText);
const shownCents = (texts: readonly string[]) => texts.reduce((sum, text) => sum + Math.round(Number(text.replace("$", "")) * 100), 0);

/** Every object and list frozen, so a write to an input throws. */
function frozen<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    Object.values(value).forEach(frozen);
    Object.freeze(value);
  }
  return value;
}

describe("the labels of a split cost", () => {
  it.each([
    { name: "alone the parts read a cent short", total: "1.00", parts: ["0.334", "0.333", "0.333"], alone: 99, shown: ["$0.33", "$0.33", "$0.34"] },
    { name: "alone the parts read a cent over", total: "0.618", parts: ["0.106", "0.206", "0.306"], alone: 63, shown: ["$0.11", "$0.21", "$0.30"] },
  ])("add up to the total when $name", ({ total, parts, alone, shown }) => {
    const money = parts.map(usd);
    expect(shownCents(money.map((part) => centsText(centsOf(part)!)))).toBe(alone);
    const texts = labels(usd(total), money);
    expect(texts).toEqual(shown);
    expect(shownCents(texts!)).toBe(Math.round(Number(total) * 100));
  });

  it("count a part that is not there as nothing and keep its place", () => {
    expect(labels(usd("1.00"), [usd("0.40"), null, undefined, usd("0.60")])).toEqual(["$0.40", "$0.00", "$0.00", "$0.60"]);
    expect(labels(usd("1.00"), [usd("1.00"), null])).toEqual(["$1.00", "$0.00"]);
  });

  it("are not made up without a total, without parts or for an amount without dollars", () => {
    const unpriced: Money = { lamports: "1000000", usdCents: null };
    expect(labels(null, [usd("1.00")])).toBeNull();
    expect(labels(undefined, [usd("1.00")])).toBeNull();
    expect(labels(unpriced, [usd("1.00")])).toBeNull();
    // Unlike a part that is not there: this one costs something, and nobody can say how much.
    expect(labels(usd("1.00"), [usd("1.00"), unpriced])).toBeNull();
    expect(labels(usd("0"), [])).toBeNull();
  });

  it("do not give a part under a cent a cent it does not hold", () => {
    expect(labels(usd("1.004"), [usd("1.00"), usd("0.004")])).toBeNull();
    expect(labels(usd("1.004"), [usd("0.004"), usd("1.00")])).toBeNull();
    // Exactly one cent is a full line.
    expect(labels(usd("1.01"), [usd("1.00"), usd("0.01")])).toEqual(["$1.00", "$0.01"]);
  });

  it("are left alone when the parts do not make up the total", () => {
    const parts = [usd("0.40"), usd("0.60")];
    expect(labels(usd("1.01"), parts)).toBeNull();
    expect(labels(usd("0.99"), parts)).toBeNull();
    // More than half a cent apart is a mismatch, less is rounding.
    expect(labels(usd("1.006"), parts)).toBeNull();
    expect(labels(usd("1.004"), parts)).toEqual(["$0.40", "$0.60"]);
  });

  it("leave the total and the parts as they were", () => {
    const total = frozen(usd("0.618"));
    const parts = frozen([usd("0.106"), null, usd("0.206"), undefined, usd("0.306")]);
    const before = structuredClone({ total, parts });
    const first = labels(total, parts);
    expect(first).toEqual(["$0.11", "$0.00", "$0.21", "$0.00", "$0.30"]);
    expect(labels(total, parts)).toEqual(first);
    expect({ total, parts }).toEqual(before);
  });
});
