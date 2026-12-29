import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TokenCorePanel } from "../src/renderer/src/components/SessionContextPanel.js";
import type { ChatContextUsage } from "../src/shared/chatUsage.js";

function panel(chatContext: ChatContextUsage | null) {
  const html = renderToStaticMarkup(createElement(TokenCorePanel, {
    sessionId: "chat", connectionGeneration: 0, model: null, provider: null,
    modelLabel: "Model", providerLabel: "Provider", reportedContextTokens: null,
    lastUsage: null, lastTurnModels: [], spend: null, running: false, liveOutputTokens: 0,
    chatContext, pinned: true, onTogglePinned() {}, onOpenActivity() {}, onClose() {}, onUsageSnapshot() {},
  }));
  const meter = html.match(/<div[^>]*role="meter"[^>]*>/)?.[0];
  expect(meter).toContain('aria-label="Context window used"');
  return { html, meter };
}

describe("Session context meter", () => {
  it.each(["estimated", "reported"] as const)("qualifies only estimates at the same usage (%s)", mark => {
    const { html, meter } = panel({ tokens: 7500, window: 10000, mark });
    const text = mark === "estimated" ? "7.5k of 10.0k tokens, estimated" : "7.5k of 10.0k tokens";
    expect(meter).toContain(`aria-valuetext="${text}"`);
    expect(meter).toContain('aria-valuenow="75"');
    expect(html).toContain("<strong>75%</strong>");
    expect(html).toContain('data-level="warning"');
  });

  it("keeps an estimated zero distinct from no reading", () => {
    const { meter } = panel({ tokens: 0, window: 100, mark: "estimated" });
    expect(meter).toContain('aria-valuetext="0 of 100 tokens, estimated"');
    expect(meter).toContain('aria-valuenow="0"');
  });

  it("does not claim a value or an estimate for an unknown reading", () => {
    const { html, meter } = panel(null);
    expect(meter).toContain('aria-valuetext="Not measured"');
    expect(meter).not.toContain("aria-valuenow");
    expect(html).toContain("<strong>Unknown</strong>");
    expect(html).toContain('data-level="unknown"');
  });
});
