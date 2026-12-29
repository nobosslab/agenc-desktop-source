import { expect, it } from "vitest";
import { LOOK_THEMES, measureInLook } from "./helpers/look-page.js";

it("keeps the measured project menu inside each edge without moving a fitting anchor", async () => {
  const result = await measureInLook(String.raw`
    import React from "react";
    import { createRoot } from "react-dom/client";
    import { flushSync } from "react-dom";
    import { ProjectMenu } from "./src/renderer/src/components/ProjectMenu.tsx";

    const root = createRoot(document.getElementById("root"));
    const trigger = document.body.appendChild(document.createElement("button"));
    // Exercise a different size from the default three rows.
    const style = document.head.appendChild(document.createElement("style"));
    style.textContent = ".project-menu { width: 263px; min-height: 173px; }";

    window.measure = async () => {
      const actions = [];
      const positions = [];
      for (const [left, top] of [[48, 60], [innerWidth - 1, 60], [48, innerHeight - 1],
          [innerWidth + 6, innerHeight + 4], [-2, -4]]) {
        flushSync(() => root.render(
          <ProjectMenu name="Test" cwd="/work/test" trigger={trigger} anchor={{ left, top }}
            onNewSession={cwd => actions.push(cwd)} onClose={() => actions.push("closed")} />
        ));
        const menu = document.querySelector(".project-menu");
        await new Promise(resolve => requestAnimationFrame(resolve));
        await Promise.all(menu.getAnimations().map(animation => animation.finished));
        const box = menu.getBoundingClientRect();
        const first = menu.querySelector('[role="menuitem"]');
        positions.push({
          left: box.left, top: box.top, rightGap: innerWidth - box.right, bottomGap: innerHeight - box.bottom,
          focused: document.activeElement === first,
        });
        if (left > innerWidth) first.click();
        flushSync(() => root.render(null));
      }
      return { positions, actions };
    };
  `, { light: LOOK_THEMES.light, dark: LOOK_THEMES.dark }, { focused: true });

  for (const shown of Object.values(result)) {
    expect(shown).toMatchObject({
      positions: [
        { left: 48, top: 60, focused: true },
        { rightGap: 8, top: 60, focused: true },
        { left: 48, bottomGap: 8, focused: true },
        { rightGap: 8, bottomGap: 8, focused: true },
        { left: 8, top: 8, focused: true },
      ],
      actions: ["/work/test", "closed"],
    });
  }
}, 60_000);
