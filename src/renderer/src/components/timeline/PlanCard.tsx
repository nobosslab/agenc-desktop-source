import { useId, useLayoutEffect, useRef, useState } from "react";
import { motionEnabled } from "../../motion.js";
import { Chevron } from "../ActivityGroup.js";
import type { PlanPart } from "./types.js";

export function planText(part: PlanPart): string {
  return part.steps.map(step => `- [${step.state === "done" ? "x" : step.state === "running" ? ">" : " "}] ${step.text}`).join("\n");
}

export interface PlanCardProps {
  readonly part: PlanPart;
  readonly defaultOpen?: boolean;
  readonly onCopy?: (text: string) => void | Promise<void>;
}
export function PlanCard({ part, defaultOpen = true, onCopy }: PlanCardProps) {
  const [open, setOpen] = useState(defaultOpen);
  const [copy, setCopy] = useState<"idle" | "copying" | "copied" | "failed">("idle");
  const contentId = useId();
  const text = planText(part);
  const attempt = useRef(0);
  // Feedback belongs to the copied text. Once that changes, a copy still under way no longer reports here.
  useLayoutEffect(() => {
    setCopy("idle");
    return () => { attempt.current += 1; };
  }, [text]);
  // The chat look: its rows' chevron after the words, in place of the system triangle.
  const look = motionEnabled();
  const copyPlan = async () => {
    const mine = ++attempt.current;
    setCopy("copying");
    try {
      if (onCopy) await onCopy(text);
      else if (window.agenc?.clipboardWrite) await window.agenc.clipboardWrite(text);
      else await navigator.clipboard.writeText(text);
      if (mine === attempt.current) setCopy("copied");
    } catch { if (mine === attempt.current) setCopy("failed"); }
  };
  return <section className="tl-part tl-plan" aria-label="Plan">
    <header className="tl-head"><button type="button" className="tl-disclosure" aria-expanded={open} aria-controls={contentId} onClick={() => setOpen(value => !value)}>
      {!look && <span aria-hidden="true">{open ? "▾" : "▸"}</span>}<strong>Plan</strong><span className="tl-muted">{part.steps.filter(step => step.state === "done").length} of {part.steps.length} done</span>
      {look && <Chevron open={open} />}
    </button><button type="button" className="tl-action" disabled={copy === "copying" || part.steps.length === 0} onClick={() => void copyPlan()}>copy</button></header>
    {copy !== "idle" ? <p className="tl-copy-state tl-muted" role="status">{copy === "failed" ? "Could not copy. Try again." : copy === "copied" ? "Plan copied." : "Copying…"}</p> : null}
    {open ? <div id={contentId}>{part.steps.length ? <ol className="tl-steps">{part.steps.map((step, index) => <li key={index} data-state={step.state}>
      <span className="tl-step-mark" aria-hidden="true">{step.state === "done" ? "✓" : step.state === "running" ? "◉" : "○"}</span>
      <span className="tl-step-text">{step.text}</span><span className="tl-muted tl-step-state">{step.state}</span>
    </li>)}</ol> : <p className="tl-empty">No steps yet.</p>}</div> : null}
  </section>;
}
