/**
 * A job this turn handed to another agent (delegation, timeline switch on):
 * who does it, where it stands, what it cost against its cap, and what came
 * back. The child's changes wait in its worktree; "Bring in" puts them in the
 * project uncommitted, "Discard" throws them away. Cancel stops the job and
 * everything under it. Jobs it handed on are listed under it.
 */

import { useState, type ReactNode } from "react";
import {
  childrenOf, delegateAgentLabel, isEnded, spendText, stateChip, stateText, treeSpend, usd, type DelegationJobView,
} from "../../../../shared/delegation.js";
import { jobActions, openJobChat, useDelegationJobs, type JobActionResult } from "../../delegationJobs.js";
import { AgentMark } from "../AgentPicker.js";
import { ApprovalText } from "../approvalText.js";
import { ChangesCard } from "./ChangesCard.js";
import { Markdown } from "../Markdown.js";
import "../../../market.css";

type Busy = "cancel" | "bring" | "discard" | null;

export function JobCard({ job, all }: { readonly job: DelegationJobView; readonly all?: readonly DelegationJobView[] }): ReactNode {
  const live = useDelegationJobs(all === undefined);
  const jobs = all ?? live;
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const run = async (kind: Exclude<Busy, null>, action: () => Promise<JobActionResult>): Promise<void> => {
    setBusy(kind);
    setError(null);
    try {
      const result = await action();
      if (!result.ok) setError(result.message);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "That did not work. Try again.");
    } finally {
      setBusy(null);
      setConfirmDiscard(false);
    }
  };
  const ended = isEnded(job.state);
  const below = childrenOf(jobs, job.id);
  // Direct children only: each child's own card counts the jobs under it.
  const handedOn = `${below.length} ${below.length === 1 ? "job" : "jobs"} handed on`;
  const spentTree = treeSpend(jobs, job.id);
  const name = delegateAgentLabel(job.agent);
  const result = job.result;
  return (
    <section className="tl-part tl-job" data-job-id={job.id} data-job-state={job.state} aria-label={`Job for ${name}`}>
      <header className="tl-head tl-job-head">
        <AgentMark agent={job.agent} />
        <strong>{name}</strong>
        <span className={`tl-job-chip tl-job-chip-${job.state}`}>{stateChip(job.state)}</span>
        <span className="tl-muted tl-job-spend"
          title={below.length > 0 ? `Paid by ${job.payerName}, ${spendText(spentTree)} with the jobs it handed on` : `Paid by ${job.payerName}`}>
          {job.spend.mark === "missing" ? `${usd(job.capCents)} cap` : `${spendText(job.spend)} of ${usd(job.capCents)}`}
        </span>
      </header>
      <p className="tl-job-text">{job.text}</p>
      {/* The chip says the state; the line shows only what it adds (an error, a closed app). */}
      {job.stateText !== stateText(job.state, job.agent) && <p className="tl-muted tl-job-status" role="status">{job.stateText}</p>}
      {below.length > 0 && <>
        <p className="tl-muted tl-job-count">{handedOn}</p>
        <div className="tl-job-children" role="group" aria-label={handedOn}>
          {below.map(child => <JobCard key={child.id} job={child} all={jobs} />)}
        </div>
      </>}
      {result !== null && result.text.length > 0 && (
        <div className="tl-job-result" aria-label="What came back">
          <Markdown text={result.text} />
        </div>
      )}
      {result !== null && result.files.length > 0 && (
        <ChangesCard embedded part={{ id: `${job.id}-changes`, files: result.files, from: "checkpoint", ...(result.diff !== undefined ? { diff: result.diff } : {}),
          ...(result.diffCut === true ? { diffTruncated: true } : {}),
          ...(job.changes === "brought_in" ? { note: "brought in" } : job.changes === "discarded" ? { note: "discarded" } : {}) }} />
      )}
      {error !== null && <p className="tl-ask-note" role="alert">{error}</p>}
      <div className="tl-job-actions">
        {job.childSessionId !== null && (
          <button type="button" className="tl-job-button" onClick={() => { if (!openJobChat(job.childSessionId!)) setError("That chat is not in this Desktop's list."); }}>Open</button>
        )}
        {!ended && job.state !== "needs_approval" && (
          <button type="button" className="tl-job-button" disabled={busy !== null} onClick={() => void run("cancel", () => jobActions.cancel(job.id))}>
            {busy === "cancel" ? "Cancelling…" : "Cancel"}
          </button>
        )}
        {ended && job.changes === "waiting" && !confirmDiscard && <>
          <button type="button" className="tl-job-button primary" disabled={busy !== null} onClick={() => void run("bring", () => jobActions.bringIn(job.id))}>
            {busy === "bring" ? "Bringing in…" : "Bring in"}
          </button>
          <button type="button" className="tl-job-button" disabled={busy !== null} onClick={() => setConfirmDiscard(true)}>Discard</button>
        </>}
        {confirmDiscard && <>
          <button type="button" className="tl-job-button danger" disabled={busy !== null} title="Removes the worktree and its changes" onClick={() => void run("discard", () => jobActions.discard(job.id))}>
            {busy === "discard" ? "Discarding…" : "Yes, discard"}
          </button>
          <button type="button" className="tl-job-button" disabled={busy !== null} onClick={() => setConfirmDiscard(false)}>Keep</button>
        </>}
      </div>
    </section>
  );
}

/** A delegation ask, in Market's words: who wants to hand what to whom, and for up to how much. */
export function DelegationAskBody({ detail }: { readonly detail: { readonly payerName: string; readonly agent: DelegationJobView["agent"]; readonly text: string; readonly capCents: number; readonly reason: string } }): ReactNode {
  return (
    <div className="market-approval tl-job-ask">
      <p className="market-approval-ask">
        <strong>{detail.payerName}</strong> wants to hand a job to <strong>{delegateAgentLabel(detail.agent)}</strong>
      </p>
      <ApprovalText prose className="market-request" text={detail.text} />
      <p className="tl-job-ask-cap"><span>Price cap</span><strong>{usd(detail.capCents)}</strong></p>
      <p className="market-muted">{detail.reason}</p>
    </div>
  );
}
