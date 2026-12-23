import type { ChatContextUsage, PlanWindow } from "../../../shared/chatUsage.js";
import "./chat-usage.css";

const compact = new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 });
const percentage = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });
const time = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

function Meter({ label, value, max }: { label: string; value: number; max: number }) {
  return <meter aria-label={label} min={0} max={max} value={Math.min(value, max)} />;
}

/** The chat's context as a ring that fills as it is used. A click opens Session context. */
export function ChatContextRing({ usage, onOpen, tooltip = false }: {
  usage: ChatContextUsage | null;
  onOpen?: (() => void) | undefined;
  /** The chat look: the label shows as the header tools' own tooltip, not the system's. */
  tooltip?: boolean;
}) {
  const percent = usage?.window ? Math.round(usage.tokens / usage.window * 100) : null;
  const label = usage === null ? "Context not reported"
    : `Context ${compact.format(usage.tokens)}${usage.window ? ` of ${compact.format(usage.window)}, ${percent}%` : " tokens"}${usage.mark === "estimated" ? ", estimated" : ""}`;
  // A plain ring on the icon grid: no glyph inside. It fills clockwise from the top once a window is known.
  const fraction = usage?.window ? Math.min(1, Math.max(0, usage.tokens / usage.window)) : 0;
  const level = percent === null ? "" : percent >= 90 ? " critical" : percent >= 75 ? " warning" : "";
  const ring = <svg className={`chat-context-ring${level}`} width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
    <circle className="chat-context-track" cx="8" cy="8" r="6.25" />
    {fraction > 0 && <circle className="chat-context-value" cx="8" cy="8" r="6.25" pathLength="100"
      strokeDasharray="100" strokeDashoffset={100 - fraction * 100} />}
  </svg>;
  const data = { "data-tokens": usage?.tokens, "data-window": usage?.window, "data-mark": usage?.mark ?? "none" };
  return onOpen === undefined
    ? <span className="chat-context" role="img" aria-label={label} title={label} {...data}>{ring}</span>
    : <button type="button" className="chat-context" aria-label={label} {...(tooltip ? {} : { title: label })}
      onClick={onOpen} {...data}>{ring}{tooltip && <span className="pane-name" aria-hidden="true">{label}</span>}</button>;
}

/** A reset time a Date can hold. Formatting any other value throws and would take the whole list down. */
function isResetTime(value: number | undefined): value is number {
  return typeof value === "number" && Number.isFinite(new Date(value).getTime());
}

export function PlanWindowList({ windows }: { windows: readonly PlanWindow[] }) {
  return <ul className="plan-windows" aria-label="Account usage">{windows.map(row =>
    <li key={row.id}>
      <div><span>{row.label}</span><span>{row.usedPercent === undefined ? "Not reported" : `${percentage.format(row.usedPercent)}% used`}</span></div>
      {row.usedPercent !== undefined && <Meter label={row.label} value={row.usedPercent} max={100} />}
      {isResetTime(row.resetsAt)
        ? <time dateTime={new Date(row.resetsAt).toISOString()}>Resets {time.format(row.resetsAt)}</time>
        : <small>Reset not reported</small>}
    </li>)}</ul>;
}
