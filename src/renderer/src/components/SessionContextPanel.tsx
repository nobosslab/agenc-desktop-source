import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { UsageInfo } from "../../../shared/types.js";
import { deepSeekTurnEstimate } from "../sessionUsage.js";
import type { SessionSpend } from "../store.js";
import { formatCount } from "../store.js";
import { inspectChatContext, inspectContext, orderContextSources, type ContextSourceOrder } from "../contextInspection.js";
import type { ChatContextUsage, OutsideChatUsage, PlanWindow } from "../../../shared/chatUsage.js";
import { compactComposerModelLabel } from "../modelCatalog.js";
import { useBrowserSuspension } from "../useBrowserSuspension.js";
import { currentPlanWindows } from "../outsideUsageView.js";
import { OutsideSessionUsage, UsageByModel } from "./OutsideSessionUsage.js";
import { DeepSeekLimits } from "./DeepSeekLimits.js";
import { timelineEnabled } from "../timeline.js";
import "./context-polish.css";

const SOURCE_ORDERS: readonly { readonly value: ContextSourceOrder; readonly label: string }[] = [
  { value: "original", label: "Original order" },
  { value: "tokens", label: "Largest token estimate" },
  { value: "count", label: "Highest count" },
];

const tokens = (value: number | null | undefined): string => value == null ? "Not measured" : formatCount(value);
function cost(usage: UsageInfo | null): string {
  if (usage?.costKnown !== true) return "Not available";
  const billed = deepSeekTurnEstimate(usage.deepSeekBilledEstimateUsd, 0, usage.costUsd);
  const suffix = billed !== undefined ? " estimated" : usage.deepSeekNative ? " peak" : usage.costEstimated ? " estimated" : "";
  return `$${(billed ?? usage.costUsd).toFixed(4)}${suffix}`;
}

export function TokenCorePanel({ sessionId, connectionGeneration, model, provider, modelLabel, providerLabel,
  reportedContextTokens, lastUsage, lastTurnModels, spend, running, liveOutputTokens,
  showCost = true, chatContext, outsideUsage, planWindows,
  pinned, onTogglePinned, onOpenActivity, onClose, onUsageSnapshot,
}: {
  readonly sessionId: string;
  readonly connectionGeneration: number;
  readonly model: string | null;
  readonly provider: string | null;
  readonly modelLabel: string;
  readonly providerLabel: string;
  readonly reportedContextTokens: number | null;
  readonly lastUsage: UsageInfo | null;
  readonly lastTurnModels: readonly string[];
  readonly spend: SessionSpend | null;
  readonly running: boolean;
  readonly liveOutputTokens: number;
  readonly showCost?: boolean;
  /** An outside agent's own reading of its chat. Its CLI reports the context; Core has none for it. */
  readonly chatContext?: ChatContextUsage | null;
  /**
   * What an outside agent's CLI reported for the chat's turns, from the chat
   * host (timeline switch on). Given, it replaces Core's accounting below the
   * context, with the CLI's account windows.
   */
  readonly outsideUsage?: OutsideChatUsage | null;
  readonly planWindows?: readonly PlanWindow[];
  readonly pinned: boolean;
  readonly onTogglePinned: () => void;
  readonly onOpenActivity: () => void;
  readonly onClose: () => void;
  readonly onUsageSnapshot: (sessionId: string, usage: UsageInfo, connectionGeneration: number) => void;
}): ReactNode {
  useBrowserSuspension(!pinned);
  // The chat look: no helper sentences, only what was measured and plain states.
  const look = timelineEnabled();
  const titleId = useId();
  const sourcesId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const callbackRef = useRef({ onClose, onUsageSnapshot });
  callbackRef.current = { onClose, onUsageSnapshot };
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const [sourceOrder, setSourceOrder] = useState<ContextSourceOrder>("original");
  const [revision, setRevision] = useState(0);
  const ownUsage = outsideUsage !== undefined;
  // The picker's Usage row hides a window whose reset has passed; so does this.
  const [clock, setClock] = useState(Date.now);
  const windows = ownUsage ? currentPlanWindows(planWindows, clock) : [];
  const nextReset = Math.min(...windows.map(row => row.resetsAt ?? Infinity));
  useEffect(() => {
    if (!Number.isFinite(nextReset)) return;
    const timer = setTimeout(() => setClock(Date.now()), Math.max(1, Math.min(2_147_483_647, nextReset - Date.now())));
    return () => clearTimeout(timer);
  }, [nextReset, clock]);
  const identity = JSON.stringify([sessionId, provider, model, connectionGeneration]);
  const outside = chatContext !== undefined;
  const [reading, setReading] = useState<{
    identity: string; usage: UsageInfo | null; status: "loading" | "ready" | "error";
  }>({ identity, usage: null, status: "loading" });

  // Refresh at the boundaries that change accounting, not on every streamed token.
  // The next poll is scheduled only after the previous request settles.
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    setReading({ identity, usage: null, status: "loading" });
    const refresh = async (): Promise<void> => {
      try {
        const usage = await window.agenc.usage(sessionId);
        if (cancelled) return;
        setReading({ identity, usage, status: usage === null && !outside ? "error" : "ready" });
        if (usage !== null) callbackRef.current.onUsageSnapshot(sessionId, usage, connectionGeneration);
      } catch {
        if (!cancelled) setReading({ identity, usage: null, status: "error" });
      }
      if (!cancelled && running) timer = setTimeout(() => { void refresh(); }, 5000);
    };
    void refresh();
    return () => { cancelled = true; clearTimeout(timer); };
  }, [identity, sessionId, connectionGeneration, running, lastUsage, revision, outside]);

  useEffect(() => {
    if (pinned) return;
    const previous = document.activeElement instanceof HTMLElement && document.activeElement !== document.body
      ? document.activeElement : document.querySelector<HTMLButtonElement>(".session-title-btn");
    const frame = requestAnimationFrame(() => panelRef.current?.focus());
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); callbackRef.current.onClose(); return; }
      if (event.key !== "Tab") return;
      const buttons = [...(panelRef.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])];
      const first = buttons[0], last = buttons.at(-1);
      if (!first || !last) return;
      if (event.shiftKey && (document.activeElement === first || document.activeElement === panelRef.current)) {
        event.preventDefault(); last.focus();
      } else if (!event.shiftKey && (document.activeElement === last || document.activeElement === panelRef.current)) {
        event.preventDefault(); first.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      cancelAnimationFrame(frame); window.removeEventListener("keydown", onKey);
      if (previous?.isConnected) previous.focus();
    };
  }, [pinned]);

  const snapshot = reading.identity === identity ? reading.usage : null;
  const status = reading.identity === identity ? reading.status : "loading";
  const context = outside ? inspectChatContext(chatContext ?? null, model, provider)
    : inspectContext({ model, provider, snapshot, reportedTokens: reportedContextTokens });
  // A session on the daemon default has no model of its own: the runtime's report names the one that ran.
  const runtimeModel = context.modelFromRuntime && context.model !== null && context.provider !== null
    ? { label: compactComposerModelLabel(context.provider, context.model), provider: context.provider, model: context.model } : null;
  const lastModels = [...new Set(lastTurnModels)];
  const knownSession = spend?.totalsKnown === true;
  const nativeDeepSeek = !outside && context.provider === "deepseek";
  // While a turn runs, the snapshot already counts its finished model calls; the
  // completed-usage total is the baseline, so the difference is this turn so far.
  const liveTurn = running && snapshot !== null && knownSession && spend !== null
    ? { input: Math.max(0, snapshot.inputTokens - spend.inputTokens), output: Math.max(0, snapshot.outputTokens - spend.outputTokens) }
    : null;
  const cache = snapshot === null && status === "loading" && !running && knownSession
    ? spend?.cacheHitRate : snapshot?.cacheHitRate;
  const modelRows = (empty: string): ReactNode => <>
    {(spend?.modelUsage ?? []).map(row => <div className="tcore-model-usage-row" key={JSON.stringify([row.provider, row.model])}>
      <span title={`${row.provider} / ${row.model}`}><strong>{compactComposerModelLabel(row.provider, row.model)}</strong><small>{row.provider}</small></span><span>{formatCount(row.totalTokens)} tokens</span>
    </div>)}
    {(spend?.unattributedTokens ?? 0) > 0 && <div className="tcore-model-usage-row"><span>Model not recorded</span><span>{formatCount(spend!.unattributedTokens)} tokens</span></div>}
    {!spend?.totalTokens && <p className="tcore-note">{empty}</p>}
  </>;
  const cacheKnown = typeof cache === "number" && Number.isFinite(cache) && cache >= 0 && cache <= 1;

  const panel = (
    <div ref={panelRef} className={`dialog tcore context-polished${pinned ? " docked" : ""}`} aria-labelledby={titleId}
      tabIndex={-1} {...(!pinned ? { role: "dialog", "aria-modal": true } : {})}
      onClick={event => event.stopPropagation()}>
      <header className="tcore-head">
        <div><h2 id={titleId}>Session context</h2>{!look && <p>Current context and usage across this session.</p>}</div>
        <div className="tcore-head-actions">
          <button className="tcore-icon" aria-label="Refresh session context" title="Refresh" disabled={status === "loading"}
            onClick={() => setRevision(value => value + 1)}><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M12.7 6A5 5 0 1 0 13 9M12.7 6V2.5m0 3.5H9.2" /></svg></button>
          <button className={`tcore-icon tcore-pin${pinned ? " on" : ""}`}
            aria-label={pinned ? "Show Session context as a floating panel" : "Pin Session context to the right side"}
            aria-pressed={pinned} title={pinned ? "Unpin panel" : "Pin panel to the right"} onClick={onTogglePinned}>
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 2.5h6M6 2.5l.5 4.2-2 2v.8h7v-.8l-2-2 .5-4.2M8 9.5v4" /></svg>
          </button>
          <button className="tcore-icon" aria-label="Close Session context" onClick={onClose}>
            <svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4.5 4.5 7 7m0-7-7 7" /></svg>
          </button>
        </div>
      </header>
      <div className="tcore-model">
        <span>Selected model</span>
        <strong title={runtimeModel !== null ? `${runtimeModel.provider} / ${runtimeModel.model} (daemon default, reported by the runtime)` : `${providerLabel} / ${model ?? "unknown"}`}>
          {runtimeModel !== null ? runtimeModel.label : modelLabel}
        </strong>
        <span>{runtimeModel !== null ? `${runtimeModel.provider} · daemon default` : providerLabel}</span>
      </div>
      <section className="tcore-context" aria-label="Current model context"
        data-level={context.percent === null ? "unknown" : context.percent >= 90 ? "critical" : context.percent >= 75 ? "warning" : "normal"}>
        <div className="tcore-context-head">
          <div className="tcore-context-copy"><span className="tcore-section-title">Context window</span>
            {look ? context.kind === "estimated" && <span className="tcore-context-sub">Estimated</span>
              : <span className="tcore-context-sub">{context.kind === "reported" ? (outside ? `Last model call, as ${providerLabel} reported it` : "Last model call, input + output") : context.kind === "estimated" ? "Estimated from the current snapshot" : "Waiting for this model's measurement"}</span>}
          </div>
          <span className="tcore-context-value"><strong>{context.percent === null ? "Unknown" : `${Math.round(context.percent)}%`}</strong></span>
        </div>
        <div className="tcore-capacity"><strong>{tokens(context.used)}</strong><span> / {context.window === null ? "unknown limit" : `${formatCount(context.window)} tokens`}</span></div>
        <div className="tcore-track" role="meter" aria-label="Context window used" aria-valuemin={0}
          aria-valuemax={100} {...(context.fraction === null ? {} : { "aria-valuenow": Math.round(context.fraction * 100) })}
          aria-valuetext={context.used === null ? "Not measured" : `${tokens(context.used)} of ${tokens(context.window)} tokens`}>
          {context.fraction !== null && <span className="tcore-used" style={{ transform: `scaleX(${context.fraction})` }} />}
        </div>
        <div className="tcore-available"><span>Available</span><span>{context.free === null ? "Unknown" : `${formatCount(context.free)} tokens`}</span></div>
        {context.percent !== null && context.percent > 100 && <p className="tcore-note">This measurement exceeds the selected model's context limit.</p>}
        {!outside && <button className="tcore-sources-toggle" aria-expanded={sourcesOpen} aria-controls={sourcesId} onClick={() => setSourcesOpen(value => !value)}>
          <span>Estimated sources</span><svg className={`tcore-chev${sourcesOpen ? " open" : ""}`} viewBox="0 0 14 14" aria-hidden="true"><path d="m5 3.5 3.5 3.5L5 10.5" /></svg>
        </button>}
        {!outside && sourcesOpen && <div id={sourcesId} className="tcore-sources">
          {!look && <p className="tcore-note">Inventory estimates use a different counting method. They are not billing totals or a breakdown of the reported meter.</p>}
          {/* Also while a loading or failed refresh has emptied the list, so the choice keeps its place and the focus. */}
          {(context.sources.length > 0 || status !== "ready") && <div className="tcore-sort" role="group" aria-label="Sort estimated sources">
            {SOURCE_ORDERS.map(({ value, label }) => <button type="button" key={value} aria-pressed={sourceOrder === value} onClick={() => setSourceOrder(value)}>{label}</button>)}
          </div>}
          {context.sources.length > 0 ? <>
            <div className="tcore-thead"><span>Source</span><span>Est. tokens</span><span>Count</span></div>
            {orderContextSources(context.sources, sourceOrder).map(source => <div className="tcore-row" key={source.id}>
              <span className="tcore-rlabel"><span className="tcore-dot" style={{ background: source.color }} /><span className="tcore-rtext">{source.label}</span></span>
              <span className="tcore-rval">{formatCount(source.tokens)}</span><span className="tcore-rshare">{source.count ?? "·"}</span>
            </div>)}
            <div className="tcore-source-total"><span>Estimated loaded total</span><strong>{formatCount(context.estimatedTotal)}</strong></div>
          </> : <p className="tcore-note">{look ? "No estimate yet." : "No model-matched source estimate is available yet."}</p>}
          {context.deferredCount > 0 && <div className="tcore-deferred"><span>{context.deferredCount} tools available on demand</span><span>~{formatCount(context.deferredTokens)} tokens, not loaded</span></div>}
        </div>}
      </section>
      <div className="tcore-status" role="status" data-status={status}>{status === "loading" ? "Refreshing snapshot…" : status === "error" ? (look ? "Snapshot unavailable" : "Snapshot unavailable. Use Refresh to try again.") : context.legacy ? (look ? "Context not reported yet" : "The runtime has not reported context for the selected model yet.") : running ? "Updating during this turn" : "Snapshot up to date"}</div>
      {nativeDeepSeek && <DeepSeekLimits model={context.model} showCost={showCost} />}
      {ownUsage && <OutsideSessionUsage usage={outsideUsage} windows={windows} running={running} showCost={showCost} />}
      {!ownUsage && running && <p className="tcore-live">{liveTurn !== null
        ? `Turn in progress · this turn so far: ${formatCount(liveTurn.input)} input / ${formatCount(liveTurn.output)} output tokens${look ? "" : " · refreshed every 5 s."}`
        : `Turn in progress · ~${formatCount(liveOutputTokens)} output tokens streamed${look ? "" : ". Final usage settles when the turn ends."}`}</p>}
      {!ownUsage && <><section className="tcore-metrics">
        <article><h3>Last completed turn</h3>{(!look || lastModels.length > 0) && <p className="tcore-metric-caption" title={lastModels.join(" · ")}>{lastModels.length > 0 ? lastModels.join(" · ") : "Model attribution not available"}</p>}
          <dl><div><dt>Input</dt><dd>{tokens(lastUsage?.inputTokens)}</dd></div><div><dt>Output</dt><dd>{tokens(lastUsage?.outputTokens)}</dd></div><div><dt>Total tokens</dt><dd>{tokens(lastUsage?.totalTokens)}</dd></div>{showCost && <div><dt>Estimated cost</dt><dd>{cost(lastUsage)}</dd></div>}</dl>
        </article>
        <article><h3>Session total</h3>{!look && <p className="tcore-metric-caption">{knownSession ? "All models · completed usage" : "Available history · lower bound"}</p>}
          <dl><div><dt>Input / output</dt><dd>{spend && spend.totalTokens > 0 ? `${knownSession ? "" : "≥ "}${formatCount(spend.inputTokens)} / ${formatCount(spend.outputTokens)}` : "Not measured"}</dd></div><div><dt>Total tokens</dt><dd>{spend && (knownSession || spend.totalTokens > 0) ? `${knownSession ? "" : "≥ "}${tokens(spend.totalTokens)}` : "Not measured"}</dd></div><div><dt>Completed turns</dt><dd>{spend?.turnsKnown ? spend.turns : spend?.turns ? `${spend.turns}+ observed` : "Not available"}</dd></div>{showCost && <div><dt>Estimated cost</dt><dd>{cost(knownSession ? spend : null)}</dd></div>}</dl>
        </article>
      </section>
      {look ? <UsageByModel summary={`${spend?.modelUsage.length ?? 0} identified`}>{modelRows("No usage yet.")}</UsageByModel>
        : <details className="tcore-model-usage"><summary>Usage by model <span>{spend?.modelUsage.length ?? 0} identified</span></summary>
        <p className="tcore-note">Switching models does not reset session totals. Only usage with recorded model identity is attributed below.</p>
        {modelRows("No completed usage available.")}
      </details>}
      <div className="tcore-cache"><span>Session cache hit rate</span><strong>{cacheKnown ? `${(cache * 100).toFixed(1)}%` : "Not reported"}</strong></div></>}
      {ownUsage
        // Token activity charts Core's own usage; an outside agent's chat has none of it.
        ? <footer className="tcore-foot">{!look && <span>Cumulative, as {providerLabel} reported it.</span>}<div className="tcore-actions"><button className="btn-primary" onClick={onClose}>Done</button></div></footer>
        : <footer className="tcore-foot">{!look && <span>Usage is cumulative. Context belongs to the selected model.</span>}<div className="tcore-actions"><button className="btn-secondary" onClick={onOpenActivity}>Token activity</button><button className="btn-primary" onClick={onClose}>Done</button></div></footer>}
    </div>
  );
  return pinned ? <aside className="tcore-dock" aria-labelledby={titleId}>{panel}</aside> : createPortal(<div className="overlay tcore-overlay" onClick={onClose}>{panel}</div>, document.body);
}
