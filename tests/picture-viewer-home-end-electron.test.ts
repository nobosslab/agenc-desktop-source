/**
 * Home and End in the picture viewer, with the real dialog, focus, zoom and scrolling of an offscreen window.
 * Keys go to whatever has focus, as they do from a keyboard.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { measureInLook } from "./helpers/look-page.js";

interface View {
  readonly position: string | null;
  readonly picture: string | null;
  readonly drawn: boolean;
  readonly zoom: string;
  readonly scroll: readonly number[];
  readonly status: string | null;
  readonly focusInside: boolean;
  /** For a key: whether the viewer took it, and whether the page behind still heard it. */
  readonly taken?: boolean;
  readonly heard?: boolean;
}

let runs: Record<string, View[]>;

beforeAll(async () => {
  const result = await measureInLook<Record<string, View[]>>(String.raw`
    import React from "react";
    import { createRoot } from "react-dom/client";
    import { flushSync } from "react-dom";
    import { PictureViewer } from "./src/renderer/src/components/timeline/PictureViewer.tsx";

    const svg = "<svg xmlns='http://www.w3.org/2000/svg' width='720' height='480'><rect width='720' height='480' fill='teal'/></svg>";
    const resolveSrc = path => path.includes("broken") ? "data:image/png;base64,broken" : "data:image/svg+xml," + encodeURIComponent(svg + "<!--" + path + "-->");
    const root = createRoot(document.getElementById("root"));
    const frames = async () => { for (let i = 0; i < 3; i++) await new Promise(done => requestAnimationFrame(done)); };
    let heard = false, closed = 0;
    window.addEventListener("keydown", () => { heard = true; });
    const named = name => [...document.querySelectorAll(".tl-viewer button")].find(button => (button.getAttribute("aria-label") ?? button.textContent) === name);

    const view = () => {
      const img = document.querySelector(".tl-viewer img"), box = document.querySelector(".tl-viewer-canvas");
      return {
        position: document.querySelector('[aria-label="Picture number"]')?.textContent ?? null,
        picture: img?.alt ?? null,
        drawn: Boolean(img?.complete && img.getBoundingClientRect().width > 100),
        zoom: document.querySelector('[aria-label="Zoom"]').textContent,
        scroll: [box.scrollLeft, box.scrollTop],
        status: document.querySelector(".tl-picture-status")?.textContent ?? null,
        focusInside: Boolean(document.activeElement?.closest(".tl-viewer")),
      };
    };
    const settle = async () => {
      await document.querySelector(".tl-viewer img")?.decode().catch(() => {});
      await frames();
    };
    // A step is a key ("End", "Control+End") or a button ("click Zoom in").
    const step = async text => {
      if (text.startsWith("click ")) {
        const button = named(text.slice(6));
        button.focus(); button.click();
        await settle();
        return view();
      }
      const parts = text.split("+"), key = parts.pop() || "+";
      heard = false;
      const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, shiftKey: parts.includes("Shift"),
        ctrlKey: parts.includes("Control"), metaKey: parts.includes("Meta"), altKey: parts.includes("Alt") });
      document.activeElement.dispatchEvent(event);
      await settle();
      return { ...view(), taken: event.defaultPrevented, heard };
    };
    let opened = 0;
    const run = async (paths, initialIndex, steps) => {
      flushSync(() => root.render(<PictureViewer key={opened++} paths={paths} initial={paths[initialIndex]} initialIndex={initialIndex}
        resolveSrc={resolveSrc} onClose={() => { closed++; }} />));
      await settle();
      const views = [view()];
      for (const text of steps) views.push(await step(text));
      return views;
    };
    const five = ["a", "b", "c", "d", "e"].map(name => "/pictures/" + name + ".png");
    window.measure = async () => {
      const out = {
        end: await run(five, 2, ["End", "End", "ArrowLeft"]),
        home: await run(five, 2, ["Home", "Home", "ArrowRight"]),
        single: await run(five.slice(0, 1), 0, ["Home", "End", "+", "End"]),
        zoomed: await run(five, 2, ["+", "+", "click copy", "End", "+", "0"]),
        modified: await run(five, 2, ["Shift", "Control", "Meta", "Alt"].flatMap(name => [name + "+Home", name + "+End"])),
        buttons: await run(five, 3, ["click Next picture", "Home", "End"]),
        previous: await run(five, 1, ["click Previous picture", "End"]),
        focusedNext: await run(five, 2, ["click Next picture", "End", "Home"]),
        zoomButtons: await run(five, 2, ["click Zoom in", "click Zoom out", "Home", "+", "+", "click Zoom out", "End", "Home"]),
        broken: await run([five[0], "/pictures/broken.png", five[1]], 1, ["End"]),
        repeated: await run([five[0], five[1], five[0]], 0, ["End", "Home"]),
      };
      const before = closed;
      const closing = await run(five, 2, ["End", "click Close viewer"]);
      out.closing = closed === before + 1 ? closing : [];
      return out;
    };
  `, { light: "platform-mac tl-motion tl-look" });
  runs = result.light!;
}, 60_000);

const positions = (name: string) => runs[name]!.map(view => view.position);
const pictures = (name: string) => runs[name]!.map(view => view.picture);

describe("Home and End in the picture viewer", () => {
  it("jumps from the middle to the last picture, and stays there when End repeats", () => {
    expect(positions("end")).toEqual(["3 / 5", "5 / 5", "5 / 5", "4 / 5"]);
    expect(pictures("end")).toEqual(["c.png", "e.png", "e.png", "d.png"]);
    expect(runs.end!.slice(1).map(view => [view.taken, view.heard])).toEqual([[true, false], [true, false], [true, false]]);
  });

  it("jumps from the middle to the first picture, and stays there when Home repeats", () => {
    expect(positions("home")).toEqual(["3 / 5", "1 / 5", "1 / 5", "2 / 5"]);
    expect(pictures("home")).toEqual(["c.png", "a.png", "a.png", "b.png"]);
  });

  it("leaves both keys alone for a single picture, zoomed or not", () => {
    const [, home, end, zoomed, zoomedEnd] = runs.single!;
    for (const view of [home!, end!, zoomedEnd!]) expect(view).toMatchObject({ position: null, picture: "a.png", taken: false, heard: true });
    expect(zoomedEnd!.zoom).toBe(zoomed!.zoom);
    expect(zoomed!.zoom).toBe("150%");
  });

  it("resets zoom, scroll and status like previous and next, and zoom keys still work after", () => {
    const [, , zoomed, copied, end, bigger, fitted] = runs.zoomed!;
    expect(zoomed!.zoom).toBe("225%");
    expect(zoomed!.scroll.every(value => value > 0)).toBe(true);
    expect(copied!.status).toBe("Copied");
    expect(end).toMatchObject({ position: "5 / 5", zoom: "100%", scroll: [0, 0], status: null, drawn: true });
    expect([bigger!.zoom, fitted!.zoom]).toEqual(["150%", "100%"]);
  });

  it("ignores Home and End with a modifier", () => {
    for (const view of runs.modified!.slice(1)) expect(view).toMatchObject({ position: "3 / 5", taken: false, heard: true });
    expect(runs.modified).toHaveLength(9);
  });

  it("still works after the focused button was disabled", () => {
    expect(positions("buttons")).toEqual(["4 / 5", "5 / 5", "1 / 5", "5 / 5"]);
    expect(positions("previous")).toEqual(["2 / 5", "1 / 5", "5 / 5"]);
    expect(positions("focusedNext")).toEqual(["3 / 5", "4 / 5", "5 / 5", "1 / 5"]);
    expect(positions("zoomButtons")).toEqual(["3 / 5", "3 / 5", "3 / 5", "1 / 5", "1 / 5", "1 / 5", "1 / 5", "5 / 5", "1 / 5"]);
    for (const name of ["buttons", "previous", "focusedNext", "zoomButtons"]) expect(runs[name]!.every(view => view.focusInside), name).toBe(true);
  });

  it("leaves a picture that could not be loaded", () => {
    expect(runs.broken![0]).toMatchObject({ position: "2 / 3", picture: null });
    expect(runs.broken![1]).toMatchObject({ position: "3 / 3", picture: "b.png", drawn: true });
  });

  it("draws the picture when the first and last are the same file", () => {
    expect(positions("repeated")).toEqual(["1 / 3", "3 / 3", "1 / 3"]);
    expect(runs.repeated!.map(view => view.drawn)).toEqual([true, true, true]);
  });

  it("closes from its button after a jump", () => {
    expect(positions("closing")).toEqual(["3 / 5", "5 / 5", "5 / 5"]);
  });
});
