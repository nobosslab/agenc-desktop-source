import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PlanWindowList } from "../src/renderer/src/components/ChatUsage.js";
import type { PlanWindow } from "../src/shared/chatUsage.js";

const LIMIT = 8.64e15;
const NORMAL = Date.UTC(2026, 10, 25, 8, 30);
const local = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const missing = "<small>Reset not reported</small>";

/** The markup of each row, in order. */
function rows(windows: readonly PlanWindow[]): string[] {
  const markup = renderToStaticMarkup(createElement(PlanWindowList, { windows }));
  return [...markup.matchAll(/<li>(.*?)<\/li>/g)].map(match => match[1]!);
}
// Values from outside the type (null, text) can still arrive over IPC.
const row = (resetsAt: unknown, id = "row"): PlanWindow => ({ id, label: id, usedPercent: 25, resetsAt } as PlanWindow);

function expectReset(markup: string, iso: string, value: number): void {
  expect(markup.match(/<time datetime="([^"]*)">/i)?.[1]).toBe(iso);
  expect(markup).toContain(`>Resets ${local.format(value)}</time>`);
  expect(markup).not.toContain("Reset not reported");
}

describe("account window reset dates", () => {
  it.each([
    ["undefined", undefined], ["NaN", NaN], ["Infinity", Infinity], ["-Infinity", -Infinity],
    ["one past the last Date", LIMIT + 1], ["one before the first Date", -LIMIT - 1], ["the largest number", Number.MAX_VALUE],
    ["null", null], ["text", "2026-11-25T08:30:00Z"], ["numeric text", String(NORMAL)],
  ])("says the reset is not reported for %s and keeps the row's meter", (_name, value) => {
    const [markup] = rows([row(value)]);
    expect(markup).toContain(missing);
    expect(markup).not.toContain("<time");
    expect(markup).toContain("25% used");
    expect(markup).toContain("<meter");
  });

  it("says the reset is not reported when the field is absent", () => {
    expect(rows([{ id: "none", label: "none" }])[0]).toContain(missing);
  });

  it.each([
    ["zero", 0, "1970-01-01T00:00:00.000Z"],
    ["a normal timestamp", NORMAL, "2026-11-25T08:30:00.000Z"],
    ["a time before 1970", -1000, "1969-12-31T23:59:59.000Z"],
    ["the last Date", LIMIT, "+275760-09-13T00:00:00.000Z"],
    ["the first Date", -LIMIT, "-271821-04-20T00:00:00.000Z"],
  ])("shows the local time and the exact ISO time for %s", (_name, value, iso) => {
    expectReset(rows([row(value)])[0]!, iso, value);
  });

  it("keeps every row, meter and valid date in a mixed list", () => {
    const shown = rows([row(undefined, "a"), row(NORMAL, "b"), row(NaN, "c"), row(0, "d"), row(Infinity, "e"), row(LIMIT + 1, "f"), row(NORMAL, "g")]);
    expect(shown.map(markup => markup.match(/<span>(\w)<\/span>/)?.[1])).toEqual(["a", "b", "c", "d", "e", "f", "g"]);
    for (const markup of shown) expect(markup.match(/<meter/g)).toHaveLength(1);
    for (const index of [0, 2, 4, 5]) expect(shown[index]).toContain(missing);
    expectReset(shown[1]!, "2026-11-25T08:30:00.000Z", NORMAL);
    expectReset(shown[3]!, "1970-01-01T00:00:00.000Z", 0);
    expectReset(shown[6]!, "2026-11-25T08:30:00.000Z", NORMAL);
  });
});
