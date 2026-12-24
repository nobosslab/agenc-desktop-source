import type { UsageInfo } from "../../shared/types.js";
import type { ChatContextUsage } from "../../shared/chatUsage.js";
import { catalogContextWindow } from "./modelCatalog.js";

export function contextWindowFor(model: string | null, provider?: string | null): number | null {
  return model === null ? null : catalogContextWindow(model, provider);
}

/**
 * The model whose context a snapshot describes. A session that follows the
 * daemon's default has no model of its own in the renderer, so the runtime's
 * report of which model actually ran is the only identity there is.
 */
export function snapshotContextIdentity(
  usage: UsageInfo | null,
): { readonly model: string; readonly provider: string } | null {
  const model = usage?.contextModel ?? usage?.contextBreakdown?.model;
  const provider = usage?.contextProvider ?? usage?.contextBreakdown?.provider;
  return typeof model === "string" && model.length > 0 && typeof provider === "string" && provider.length > 0
    ? { model, provider } : null;
}

/** Selection to measure against: the session's own model, else what the runtime reports it ran. */
export function resolveContextIdentity(
  model: string | null,
  provider: string | null,
  usage: UsageInfo | null,
): { readonly model: string | null; readonly provider: string | null; readonly fromRuntime: boolean } {
  if (model !== null && model.length > 0 && provider !== null && provider !== "daemon") return { model, provider, fromRuntime: false };
  const reported = snapshotContextIdentity(usage);
  return reported === null ? { model, provider, fromRuntime: false } : { ...reported, fromRuntime: true };
}

export function matchingContextSnapshot(
  usage: UsageInfo | null,
  model: string | null,
  provider: string | null,
): UsageInfo["contextBreakdown"] | undefined {
  const breakdown = usage?.contextBreakdown;
  const identity = resolveContextIdentity(model, provider, usage);
  return identity.model !== null && identity.provider !== null &&
    (usage?.contextModel ?? breakdown?.model) === identity.model &&
    (usage?.contextProvider ?? breakdown?.provider) === identity.provider
    ? breakdown : undefined;
}

export function sessionContextWindow(
  model: string | null, usage: UsageInfo | null, provider?: string | null,
): number | null {
  const identity = resolveContextIdentity(model, provider ?? null, usage);
  const reported = matchingContextSnapshot(usage, model, provider ?? null)?.windowTokens;
  return typeof reported === "number" && Number.isFinite(reported) && reported > 0
    ? reported : contextWindowFor(identity.model, identity.provider);
}

export interface EstimatedContextSource {
  readonly id: string;
  readonly label: string;
  readonly tokens: number;
  readonly count?: number;
  readonly color: string;
}

export type ContextSourceOrder = "original" | "tokens" | "count";

/** The sources in the chosen order. Sorts a copy, and ties keep their original order because the sort is stable. */
export function orderContextSources(
  sources: readonly EstimatedContextSource[], order: ContextSourceOrder,
): readonly EstimatedContextSource[] {
  if (order === "original") return sources;
  // A known count is never negative, so -1 puts a missing one after zero.
  return [...sources].sort((a, b) => order === "tokens" ? b.tokens - a.tokens : (b.count ?? -1) - (a.count ?? -1));
}

const count = (value: number): number => Number.isFinite(value) ? Math.max(0, value) : 0;

/** Estimates explain the inventory, not the provider's tokenization or billing. */
/**
 * The reading an outside agent's CLI gave for its chat, in inspectContext's shape.
 * The CLI names the tokens and the window; nothing here is estimated from sources.
 */
export function inspectChatContext(usage: ChatContextUsage | null, model: string | null, provider: string | null): ReturnType<typeof inspectContext> {
  const used = usage?.tokens ?? null;
  const window = usage?.window ?? null;
  const known = used !== null && window !== null && window > 0;
  return { used, window, free: known ? Math.max(0, window - used) : null,
    fraction: known ? Math.min(1, used / window) : null, percent: known ? used / window * 100 : null,
    sources: [], estimatedTotal: 0, model, provider, modelFromRuntime: false,
    kind: usage?.mark ?? "unknown", deferredTokens: 0, deferredCount: 0, legacy: false };
}

export function inspectContext({ model, provider, snapshot, reportedTokens }: {
  readonly model: string | null;
  readonly provider: string | null;
  readonly snapshot: UsageInfo | null;
  readonly reportedTokens: number | null;
}) {
  const identity = resolveContextIdentity(model, provider, snapshot);
  const breakdown = matchingContextSnapshot(snapshot, model, provider);
  const sources: readonly EstimatedContextSource[] = breakdown === undefined ? [] : [
    { id: "messages", label: "Messages", tokens: count(breakdown.messageTokens), color: "var(--tcore-source-1)" },
    { id: "instructions", label: "System instructions", tokens: count(breakdown.systemPromptTokens), color: "var(--tcore-source-2)" },
    { id: "tools", label: "System tools", tokens: count(breakdown.systemToolTokens), count: count(breakdown.systemToolCount), color: "var(--tcore-source-3)" },
    { id: "mcp", label: "Loaded MCP tools", tokens: count(breakdown.mcpToolTokens), count: count(breakdown.mcpToolCount), color: "var(--tcore-source-4)" },
    { id: "memory", label: "Memory files", tokens: count(breakdown.memoryFileTokens), count: count(breakdown.memoryFileCount), color: "var(--tcore-source-5)" },
  ].filter(source => source.tokens > 0 || (source.count ?? 0) > 0);
  const estimatedTotal = sources.reduce((sum, source) => sum + source.tokens, 0);
  const reported = reportedTokens !== null && Number.isFinite(reportedTokens) && reportedTokens > 0;
  const used = reported ? reportedTokens : breakdown === undefined ? null : estimatedTotal;
  const window = sessionContextWindow(model, snapshot, provider);
  const free = used !== null && window !== null ? Math.max(0, window - used) : null;
  // A visual meter saturates; numeric overflow stays visible instead of being hidden.
  const fraction = used !== null && window !== null ? Math.min(1, used / window) : null;
  const percent = used !== null && window !== null ? used / window * 100 : null;
  return { used, window, free, fraction, percent, sources, estimatedTotal,
    model: identity.model, provider: identity.provider, modelFromRuntime: identity.fromRuntime,
    kind: reported ? "reported" as const : used !== null ? "estimated" as const : "unknown" as const,
    deferredTokens: count(breakdown?.deferredToolTokens ?? 0),
    deferredCount: count(breakdown?.deferredToolCount ?? 0),
    legacy: snapshot?.contextBreakdown !== undefined && breakdown === undefined,
  };
}
