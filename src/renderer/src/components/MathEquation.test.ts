import type { ReactElement, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

interface EffectRecord {
  deps: readonly unknown[] | undefined;
  cleanup: (() => void) | void;
}

class HookHarness {
  private values: unknown[] = [];
  private effects: EffectRecord[] = [];
  private pendingEffects: Array<{ index: number; create: () => void | (() => void); deps: readonly unknown[] | undefined }> = [];
  private index = 0;
  private effectIndex = 0;
  private unmounted = false;
  public stateUpdatesAfterUnmount = 0;

  render<T>(component: () => T, options?: { flushEffects?: boolean }): T {
    if (this.unmounted) throw new Error("Cannot render an unmounted harness");
    this.index = 0;
    this.effectIndex = 0;
    this.pendingEffects = [];
    active = this;
    let output: T;
    try {
      output = component();
    } finally {
      active = null;
    }
    if (options?.flushEffects !== false) this.flushEffects();
    return output;
  }

  flushEffects(): void {
    const queue = this.pendingEffects;
    this.pendingEffects = [];
    for (const item of queue) {
      const prev = this.effects[item.index];
      const changed = !prev || !item.deps || !prev.deps
        || item.deps.length !== prev.deps.length
        || item.deps.some((value, i) => !Object.is(value, prev.deps![i]));
      if (changed) {
        if (typeof prev?.cleanup === "function") prev.cleanup();
        const cleanup = item.create();
        this.effects[item.index] = { deps: item.deps, cleanup };
      }
    }
  }

  unmount(): void {
    if (this.unmounted) return;
    this.unmounted = true;
    for (const record of this.effects) {
      if (typeof record?.cleanup === "function") record.cleanup();
    }
    this.effects = [];
    this.pendingEffects = [];
  }

  state<T>(initial: T | (() => T)): [T, (next: T | ((previous: T) => T)) => void] {
    const index = this.index++;
    if (!(index in this.values)) {
      this.values[index] = typeof initial === "function" ? (initial as () => T)() : initial;
    }
    return [
      this.values[index] as T,
      (next) => {
        if (this.unmounted) {
          this.stateUpdatesAfterUnmount += 1;
          return;
        }
        this.values[index] = typeof next === "function"
          ? (next as (previous: T) => T)(this.values[index] as T)
          : next;
      },
    ];
  }

  ref<T>(initial: T): { current: T } {
    const index = this.index++;
    if (!(index in this.values)) this.values[index] = { current: initial };
    return this.values[index] as { current: T };
  }

  memo<T>(factory: () => T, deps: readonly unknown[]): T {
    const index = this.index++;
    const prev = this.values[index] as { deps: readonly unknown[]; value: T } | undefined;
    if (prev && prev.deps.length === deps.length && deps.every((value, i) => Object.is(value, prev.deps[i]))) {
      return prev.value;
    }
    const value = factory();
    this.values[index] = { deps, value };
    return value;
  }

  effect(create: () => void | (() => void), deps?: readonly unknown[]): void {
    const index = this.effectIndex++;
    this.pendingEffects.push({ index, create, deps });
  }
}

let active: HookHarness | null = null;
vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return {
    ...actual,
    useState: <T,>(initial: T | (() => T)) => (active ? active.state(initial) : actual.useState(initial)),
    useRef: <T,>(initial: T) => (active ? active.ref(initial) : actual.useRef(initial)),
    useMemo: <T,>(factory: () => T, deps: readonly unknown[]) => (active ? active.memo(factory, deps) : actual.useMemo(factory, deps)),
    useEffect: (create: () => void | (() => void), deps?: readonly unknown[]) =>
      (active ? active.effect(create, deps) : actual.useEffect(create, deps)),
  };
});

import { COPY_FEEDBACK_RESET_MS, MathEquation } from "./MathEquation.js";

const MathEquationFn = (MathEquation as unknown as {
  type: (props: { readonly source: string; readonly display?: boolean }) => ReactNode;
}).type;

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function elements(node: ReactNode): ReactElement[] {
  if (Array.isArray(node)) return node.flatMap(elements);
  if (node === null || typeof node !== "object" || !("props" in node)) return [];
  const element = node as ReactElement<{ children?: ReactNode }>;
  return [element, ...elements(element.props.children)];
}

function textContent(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textContent).join("");
  if (node === null || typeof node !== "object" || !("props" in node)) return "";
  return textContent((node as ReactElement<{ children?: ReactNode }>).props.children);
}

function findCopyButton(tree: ReactNode): ReactElement<{ type: string; onClick: () => void; children?: ReactNode }> {
  const button = elements(tree).find(el => el.type === "button");
  if (!button) throw new Error("Copy TeX button not found");
  return button as ReactElement<{ type: string; onClick: () => void; children?: ReactNode }>;
}

function findLiveRegion(tree: ReactNode): ReactElement<{
  role?: string;
  "aria-live"?: string;
  "aria-atomic"?: string;
  className?: string;
  children?: ReactNode;
}> {
  const status = elements(tree).find(el => (el.props as { role?: string }).role === "status");
  if (!status) throw new Error("Accessible status live region not found");
  return status as ReactElement<{
    role?: string;
    "aria-live"?: string;
    "aria-atomic"?: string;
    className?: string;
    children?: ReactNode;
  }>;
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

describe("MathEquation Copy TeX feedback", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("copies exact source, announces success accessibly, and resets to Copy TeX after a short delay", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal("navigator", { clipboard: { writeText } });

    const harness = new HookHarness();
    const render = (source: string) => harness.render(() => MathEquationFn({ source, display: true }));

    let tree = render(String.raw`x^2 + y^2 = z^2`);
    expect(textContent(findCopyButton(tree))).toBe("Copy TeX");
    const initialStatus = findLiveRegion(tree);
    expect(initialStatus.props["aria-live"]).toBe("polite");
    expect(initialStatus.props["aria-atomic"]).toBe("true");
    expect(textContent(initialStatus)).toBe("");

    findCopyButton(tree).props.onClick();
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenCalledWith(String.raw`x^2 + y^2 = z^2`);

    await flushMicrotasks();
    tree = render(String.raw`x^2 + y^2 = z^2`);
    expect(textContent(findCopyButton(tree))).toBe("Copied");
    expect(textContent(findLiveRegion(tree))).toBe("Copied");

    vi.advanceTimersByTime(COPY_FEEDBACK_RESET_MS - 1);
    tree = render(String.raw`x^2 + y^2 = z^2`);
    expect(textContent(findCopyButton(tree))).toBe("Copied");

    vi.advanceTimersByTime(1);
    tree = render(String.raw`x^2 + y^2 = z^2`);
    expect(textContent(findCopyButton(tree))).toBe("Copy TeX");
    expect(textContent(findLiveRegion(tree))).toBe("");
  });

  it("handles clipboard rejection and missing clipboard accessibly and resets after the delay", async () => {
    const writeText = vi.fn(() => Promise.reject(new Error("Clipboard denied")));
    vi.stubGlobal("navigator", { clipboard: { writeText } });

    const harness = new HookHarness();
    const render = (source: string) => harness.render(() => MathEquationFn({ source, display: true }));

    let tree = render(String.raw`\alpha + \beta`);
    findCopyButton(tree).props.onClick();
    await flushMicrotasks();

    tree = render(String.raw`\alpha + \beta`);
    expect(textContent(findCopyButton(tree))).toBe("Copy unavailable");
    expect(textContent(findLiveRegion(tree))).toBe("Copy unavailable");

    vi.advanceTimersByTime(COPY_FEEDBACK_RESET_MS);
    tree = render(String.raw`\alpha + \beta`);
    expect(textContent(findCopyButton(tree))).toBe("Copy TeX");
    expect(textContent(findLiveRegion(tree))).toBe("");

    vi.stubGlobal("navigator", {});
    findCopyButton(tree).props.onClick();
    tree = render(String.raw`\alpha + \beta`);
    expect(textContent(findCopyButton(tree))).toBe("Copy unavailable");
    expect(textContent(findLiveRegion(tree))).toBe("Copy unavailable");

    vi.advanceTimersByTime(COPY_FEEDBACK_RESET_MS);
    tree = render(String.raw`\alpha + \beta`);
    expect(textContent(findCopyButton(tree))).toBe("Copy TeX");
  });

  it("resets the feedback timer on rapid sequential copies and ignores stale out-of-order results", async () => {
    const first = deferred<void>();
    const second = deferred<void>();
    const writeText = vi.fn<() => Promise<void>>()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    vi.stubGlobal("navigator", { clipboard: { writeText } });

    const harness = new HookHarness();
    const render = (source: string) => harness.render(() => MathEquationFn({ source, display: true }));

    // Overlapping rapid copies: second succeeds, then first rejects late.
    let tree = render("a + b");
    findCopyButton(tree).props.onClick();
    findCopyButton(tree).props.onClick();
    expect(writeText).toHaveBeenCalledTimes(2);

    second.resolve();
    await flushMicrotasks();
    tree = render("a + b");
    expect(textContent(findCopyButton(tree))).toBe("Copied");

    first.reject(new Error("Stale failure"));
    await flushMicrotasks();
    tree = render("a + b");
    expect(textContent(findCopyButton(tree))).toBe("Copied");
    expect(textContent(findLiveRegion(tree))).toBe("Copied");

    // Sequential rapid copy before the first reset timer expires extends the feedback window.
    const third = deferred<void>();
    writeText.mockReturnValueOnce(third.promise);
    vi.advanceTimersByTime(COPY_FEEDBACK_RESET_MS / 2);
    findCopyButton(tree).props.onClick();
    third.resolve();
    await flushMicrotasks();

    // Past the original second-copy deadline, feedback must still be shown.
    vi.advanceTimersByTime(COPY_FEEDBACK_RESET_MS / 2);
    tree = render("a + b");
    expect(textContent(findCopyButton(tree))).toBe("Copied");

    // Once the third copy's full delay elapses, it returns to Copy TeX.
    vi.advanceTimersByTime(COPY_FEEDBACK_RESET_MS / 2);
    tree = render("a + b");
    expect(textContent(findCopyButton(tree))).toBe("Copy TeX");
    expect(textContent(findLiveRegion(tree))).toBe("");
  });

  it("clears previous success or failure text immediately when the equation source changes", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal("navigator", { clipboard: { writeText } });

    const harness = new HookHarness();
    const render = (source: string, flushEffects = true) =>
      harness.render(() => MathEquationFn({ source, display: true }), { flushEffects });

    let tree = render("E = mc^2");
    findCopyButton(tree).props.onClick();
    await flushMicrotasks();
    tree = render("E = mc^2");
    expect(textContent(findCopyButton(tree))).toBe("Copied");

    // Even before effects run on the new render, the label and live region are already cleared.
    tree = render("F = ma", false);
    expect(textContent(findCopyButton(tree))).toBe("Copy TeX");
    expect(textContent(findLiveRegion(tree))).toBe("");
    harness.flushEffects();

    // Switching back to the earlier equation must not resurrect stale feedback.
    tree = render("E = mc^2");
    expect(textContent(findCopyButton(tree))).toBe("Copy TeX");
    expect(textContent(findLiveRegion(tree))).toBe("");

    // Failure feedback also clears on source change.
    writeText.mockReturnValueOnce(Promise.reject(new Error("Denied")));
    findCopyButton(tree).props.onClick();
    await flushMicrotasks();
    tree = render("E = mc^2");
    expect(textContent(findCopyButton(tree))).toBe("Copy unavailable");

    tree = render("p = mv");
    expect(textContent(findCopyButton(tree))).toBe("Copy TeX");
    expect(textContent(findLiveRegion(tree))).toBe("");
  });

  it("ignores a late clipboard result for an earlier equation after source changes before resolution", async () => {
    const first = deferred<void>();
    const staleReject = deferred<void>();
    const currentWrite = deferred<void>();
    const writeText = vi.fn<(text: string) => Promise<void>>()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(staleReject.promise)
      .mockReturnValueOnce(currentWrite.promise);
    vi.stubGlobal("navigator", { clipboard: { writeText } });

    const harness = new HookHarness();
    const render = (source: string) => harness.render(() => MathEquationFn({ source, display: true }));

    let tree = render("x = 1");
    findCopyButton(tree).props.onClick();
    expect(writeText).toHaveBeenCalledWith("x = 1");

    // Equation changes before the first clipboard write settles.
    tree = render("y = 2");
    expect(textContent(findCopyButton(tree))).toBe("Copy TeX");

    // Late resolution for x = 1 must be ignored and must not schedule a timer.
    first.resolve();
    await flushMicrotasks();
    expect(vi.getTimerCount()).toBe(0);
    tree = render("y = 2");
    expect(textContent(findCopyButton(tree))).toBe("Copy TeX");
    expect(textContent(findLiveRegion(tree))).toBe("");

    // Late rejection for y = 2 after switching to z = 3 must also be ignored.
    findCopyButton(tree).props.onClick();
    expect(writeText).toHaveBeenLastCalledWith("y = 2");
    tree = render("z = 3");
    staleReject.reject(new Error("Stale rejection"));
    await flushMicrotasks();
    expect(vi.getTimerCount()).toBe(0);
    tree = render("z = 3");
    expect(textContent(findCopyButton(tree))).toBe("Copy TeX");
    expect(textContent(findLiveRegion(tree))).toBe("");

    // Copying now copies the current equation z = 3.
    findCopyButton(tree).props.onClick();
    expect(writeText).toHaveBeenLastCalledWith("z = 3");
    currentWrite.resolve();
    await flushMicrotasks();
    tree = render("z = 3");
    expect(textContent(findCopyButton(tree))).toBe("Copied");
    expect(textContent(findLiveRegion(tree))).toBe("Copied");
  });

  it("cleans up pending promises and timers on unmount without updating state", async () => {
    const pending = deferred<void>();
    const writeText = vi.fn(() => pending.promise);
    vi.stubGlobal("navigator", { clipboard: { writeText } });

    // Unmount before clipboard promise resolves.
    const harnessA = new HookHarness();
    const treeA = harnessA.render(() => MathEquationFn({ source: "a = 1", display: true }));
    findCopyButton(treeA).props.onClick();
    harnessA.unmount();

    pending.resolve();
    await flushMicrotasks();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(COPY_FEEDBACK_RESET_MS * 2);
    expect(harnessA.stateUpdatesAfterUnmount).toBe(0);

    // Unmount before clipboard promise rejects.
    const pendingReject = deferred<void>();
    writeText.mockReturnValueOnce(pendingReject.promise);
    const harnessReject = new HookHarness();
    const treeReject = harnessReject.render(() => MathEquationFn({ source: "c = 3", display: true }));
    findCopyButton(treeReject).props.onClick();
    harnessReject.unmount();

    pendingReject.reject(new Error("Unmounted failure"));
    await flushMicrotasks();
    expect(vi.getTimerCount()).toBe(0);
    expect(harnessReject.stateUpdatesAfterUnmount).toBe(0);

    // Unmount while the reset timer is pending.
    writeText.mockReturnValueOnce(Promise.resolve());
    const harnessB = new HookHarness();
    const treeB = harnessB.render(() => MathEquationFn({ source: "b = 2", display: true }));
    findCopyButton(treeB).props.onClick();
    await flushMicrotasks();
    expect(vi.getTimerCount()).toBe(1);
    harnessB.unmount();
    expect(vi.getTimerCount()).toBe(0);

    vi.advanceTimersByTime(COPY_FEEDBACK_RESET_MS * 2);
    expect(harnessB.stateUpdatesAfterUnmount).toBe(0);
  });

  it("preserves exact source copying beyond the preview limit and preserves inline rendering", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    vi.stubGlobal("navigator", { clipboard: { writeText } });

    const longSource = "x".repeat(8193);
    const harness = new HookHarness();
    const displayTree = harness.render(() => MathEquationFn({ source: longSource, display: true }));
    expect(textContent(displayTree)).toContain("TeX source (truncated)");
    const codeElement = elements(displayTree).find(el => el.type === "code");
    expect(textContent(codeElement)).toHaveLength(8192);

    findCopyButton(displayTree).props.onClick();
    expect(writeText).toHaveBeenCalledWith(longSource);

    const inlineHarness = new HookHarness();
    const validInline = inlineHarness.render(() => MathEquationFn({ source: "x^2" }));
    expect((validInline as ReactElement<{ className?: string }>).type).toBe("span");
    expect((validInline as ReactElement<{ className?: string }>).props.className).toBe("rich-math-inline");
    expect(elements(validInline).find(el => el.type === "button")).toBeUndefined();

    const fallbackInline = inlineHarness.render(() => MathEquationFn({ source: longSource }));
    expect((fallbackInline as ReactElement<{ className?: string }>).type).toBe("code");
    expect((fallbackInline as ReactElement<{ className?: string }>).props.className).toBe("inline rich-math-fallback");
    expect(textContent(fallbackInline)).toContain("… (preview truncated)");
    expect(textContent(fallbackInline)).toHaveLength(8192 + "… (preview truncated)".length);
  });
});
