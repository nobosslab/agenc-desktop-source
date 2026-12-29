/**
 * The lineage panel (pw-lineage, behind AGENC_DESKTOP_TIMELINE=1): the chat's
 * tree. Its root chat, forks, chats moved to another agent, every agent's own
 * sub-agents (live and past) and Market jobs. Each row opens its chat, its
 * child view or its job, and shows what it used with its mark.
 */

import { useMemo, type ReactNode } from "react";

import { useOpenChild, useShownChatTurns } from "../childView.js";
import {
  buildLineage, chatNodeId, lineageJobs, type LineageChat, type LineageEdge, type LineageNode, type LineageOpen, type LineageRow,
} from "../lineage.js";
import { AgentMark, usageLine } from "./timeline/ChildCard.js";
import { HeaderIcon } from "./HeaderIcons.js";
import "./timeline/children.css";

export interface LineageSource {
  readonly focus: string;
  readonly chats: readonly LineageChat[];
  readonly edges: Readonly<Record<string, LineageEdge | undefined>>;
}

/** The tree for the chat on screen, with the turns its transcript published. */
export function useLineageRows(source: LineageSource | null): readonly LineageRow[] {
  const shown = useShownChatTurns();
  return useMemo(() => {
    if (source === null) return [];
    const turns = shown;
    const first = buildLineage({ ...source, turns });
    const sessions = first.flatMap((row) => (row.node.open.kind === "chat" ? [row.node.open.sessionId] : []));
    const jobs = lineageJobs(sessions);
    return jobs.length === 0 ? first : buildLineage({ ...source, turns, jobs });
  }, [source, shown]);
}

const KIND_LABEL: Record<LineageNode["kind"], string> = {
  chat: "chat", fork: "fork", transfer: "moved", child: "sub-agent", job: "job",
};

function stateLabel(node: LineageNode): string | null {
  if (node.state === "idle") return null;
  return node.state;
}

export function LineagePanel({
  rows,
  focusId,
  openChildId,
  onOpen,
  onClose,
}: {
  readonly rows: readonly LineageRow[];
  readonly focusId: string;
  readonly openChildId?: string | null;
  readonly onOpen: (open: LineageOpen) => void;
  readonly onClose: () => void;
}): ReactNode {
  const current = openChildId ?? chatNodeId(focusId);
  return (
    <aside className="lineage-panel" aria-label="Lineage" data-timeline="lineage">
      <header className="lineage-head">
        <LineageIcon />
        <strong>Lineage</strong>
        <button type="button" className="lineage-close" aria-label="Close the lineage panel" onClick={onClose}>
          <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
            <path d="m4 4 8 8M12 4l-8 8" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
        </button>
      </header>
      <ul className="lineage-list">
        {rows.map(({ node, depth }) => {
          const usage = usageLine(node.usage);
          const state = stateLabel(node);
          return (
            <li key={node.id}>
              <button
                type="button"
                className="lineage-row"
                data-kind={node.kind}
                aria-current={node.id === current ? "true" : undefined}
                title={node.title}
                onClick={() => onOpen(node.open)}
              >
                <span className="lineage-indent" style={{ width: `${depth * 16}px` }} aria-hidden="true" />
                <AgentMark kind={node.agent.kind} />
                <span className="lineage-title">{node.title}</span>
                {node.kind !== "chat" && <span className="lineage-kind">{KIND_LABEL[node.kind]}</span>}
                {state !== null && <span className={`tl-child-chip tl-child-state ${node.state}`}>{state}</span>}
                <span className="lineage-usage" title={usage.text}>{shortUsage(node)}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </aside>
  );
}

/** The row's usage: tokens in short with the mark, or "not reported". */
export function shortUsage(node: Pick<LineageNode, "usage">): string {
  const { usage } = node;
  if (usage.mark === "missing") return "not reported";
  const tokens = usage.total ?? ((usage.input ?? 0) + (usage.output ?? 0));
  // At one decimal place, 999,950 is the first count that would read 1000.0k.
  const short = tokens >= 999_950 ? `${(tokens / 1_000_000).toFixed(1)}M` : tokens >= 1000 ? `${(tokens / 1000).toFixed(1)}k` : String(tokens);
  // The cost carries its own mark when it differs (Claude Code's own estimate next to reported tokens).
  const costMark = usage.costMark !== undefined && usage.costMark !== usage.mark ? ` ${usage.costMark}` : "";
  const cost = usage.costUsd !== undefined ? ` · $${usage.costUsd.toFixed(usage.costUsd < 0.01 ? 4 : 2)}${costMark}` : "";
  return `${short} tokens · ${usage.mark}${cost}`;
}

/** Lineage lives only with the timeline switch on, so it draws from the look's header set. */
export function LineageIcon(): ReactNode {
  return <HeaderIcon name="lineage" />;
}

/** The header button: shown only when the chat has a tree (a parent, a fork, a sub-agent, a job). */
export function LineageToggle({
  source,
  open,
  onToggle,
}: {
  readonly source: LineageSource | null;
  readonly open: boolean;
  readonly onToggle: () => void;
}): ReactNode {
  const rows = useLineageRows(source);
  if (source === null || (rows.length < 2 && !open)) return null;
  return (
    <button
      type="button"
      className={`icon-btn lineage-toggle ${open ? "on" : ""}`}
      aria-label={open ? "Close the lineage panel" : "Open the lineage panel"}
      aria-pressed={open}
      onClick={onToggle}
    >
      <LineageIcon /><span className="pane-name">Lineage</span>
    </button>
  );
}

/** The docked panel for the chat on screen. */
export function LineageDock({
  source,
  onOpen,
  onClose,
}: {
  readonly source: LineageSource;
  readonly onOpen: (open: LineageOpen) => void;
  readonly onClose: () => void;
}): ReactNode {
  const rows = useLineageRows(source);
  const child = useOpenChild();
  return (
    <LineagePanel
      rows={rows}
      focusId={source.focus}
      openChildId={child !== null && child.sessionId === source.focus ? child.childId : null}
      onOpen={onOpen}
      onClose={onClose}
    />
  );
}
