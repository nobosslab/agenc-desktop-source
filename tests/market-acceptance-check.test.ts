import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { BriefFields, briefProblem, useBriefFields } from "../src/renderer/src/components/market/JobTerms.js";

const limit = "a".repeat(300);
const long = limit + "b";

function form(criteria: string) {
  function Form() {
    const fields = useBriefFields({ request: "", criteria, date: "", reviewText: "1", reviewUnit: "86400" });
    return createElement(BriefFields, { fields, busy: false });
  }
  return renderToStaticMarkup(createElement(Form));
}

describe("acceptance checks in a job brief", () => {
  it("counts from one after leading blank lines", () => {
    expect(form(`\n \t\n${long}`)).toMatch(/role="alert"[^>]*>Shorten check 1 to 300 characters or fewer\./);
  });

  it("names the first of two oversized checks, skipping blank lines", () => {
    expect(briefProblem(undefined, ["", limit, " \t", long, long + "c"]))
      .toBe("Shorten check 2 to 300 characters or fewer.");
  });

  it("accepts eight checks of exactly 300 characters after trimming", () => {
    expect(form(Array(8).fill(` ${limit} `).join("\n\n"))).not.toContain('role="alert"');
  });

  it("reports the count before the length when there are nine checks", () => {
    expect(form([long, ...Array(8).fill("ok")].join("\n"))).toContain("Give at most 8 checks.");
  });
});
