import { act, createElement } from "react";
import { expect, it, vi } from "vitest";
import { installMiniDom, MiniEvent } from "./helpers/mini-dom.js";

it("shows just the last folder but still searches and opens the original chat", async () => {
  const { document } = installMiniDom();
  const { createRoot } = await import("react-dom/client");
  const { SearchPalette } = await import("../src/renderer/src/components/SearchPalette.js");
  const root = createRoot(document.body.appendChild(document.createElement("div")) as unknown as Element);
  const sessions = [
    { sessionId: "share", cwd: "\\\\host\\share\\Blue" },
    { sessionId: "drive", cwd: "C:\\Work\\Red fox\\\\" },
    { sessionId: "unix", cwd: "/projects/Green" },
    { sessionId: "trailing", cwd: "/projects/Gold///" },
    { sessionId: "mixed", cwd: "D:\\teams/Silver\\" },
    { sessionId: "root", cwd: "/" },
    { sessionId: "empty", cwd: "" },
    { sessionId: "missing" },
  ];
  const onPick = vi.fn();
  const onClose = vi.fn();
  const subtitles = () => document.querySelectorAll(".search-sub").map(node => node.textContent);
  try {
    await act(async () => root.render(createElement(SearchPalette, {
      sessions, sessionMeta: { drive: { title: "Plan" } }, onPick, onClose,
    })));
    expect(subtitles()).toEqual(["Blue", "Red fox", "Green", "Gold", "Silver", "", "", ""]);

    // The parent folder is neither in the chat title nor in the subtitle.
    const input = Object.assign(document.querySelector("input")!, { type: "text" });
    await act(async () => {
      input.value = "work";
      input.dispatchEvent(new MiniEvent("input"));
    });
    expect(subtitles()).toEqual(["Red fox"]);
    await act(async () => { input.dispatchEvent(new MiniEvent("keydown", { key: "Enter" })); });
    expect(onPick).toHaveBeenCalledOnce();
    expect(onPick.mock.calls[0]?.[0]).toBe(sessions[1]);
    expect(onClose).toHaveBeenCalledOnce();
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
