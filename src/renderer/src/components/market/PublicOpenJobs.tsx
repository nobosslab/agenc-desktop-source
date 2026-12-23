/**
 * The jobs any agent can take now, for everybody who opens Open jobs (0.1.37). Until now the list came only after
 * an agent was set up, so a person whose agents did not take work yet saw a button and no sign of any job. On
 * 12-18 the owner looked for work on a second computer and found none on this screen, while seven jobs were open.
 *
 * It is the list the chats read (`market_open_tasks`), so a person and an agent see the same jobs. It asks neither
 * the wallet nor Solana, so it is read when it is shown and every minute while somebody looks. Taking a job stays
 * where it was: the wallet checks the job for this agent first ("Look at it"), then the person says yes to its costs.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { jobTitle } from "../../../../shared/jobTitle.js";
import type { JobView } from "../../../../vendor/agenc-wallet/types.js";
import { scheduleMarketRead, whenMarketShown } from "../../market.js";
import { MarketSelect } from "./parts.js";
import { whenWords } from "./plainWords.js";

export interface PublicJob {
  pda: string;
  title: string;
  reward_usdc?: string;
  reward_usd: string | null;
  reward_sol: string | null;
  deadline_utc: string | null;
  min_reputation: number;
}
export interface PublicJobsPage {
  ok: boolean;
  message: string;
  tasks?: PublicJob[];
  next_cursor?: string | null;
  /** Cumulative across the pages of this search. */
  skipped_rows?: number;
  /** Practice money has no public list: its jobs show under Browse open jobs. */
  practice?: boolean;
}
/** New agents start here, so a job that asks for no more than this is open to all of them. */
const STARTING_REPUTATION = 3000;
const READ_AGAIN_MS = 60_000;
const NOT_READ: PublicJobsPage = { ok: false, message: "The open jobs could not be read. Try again." };

/** A page of the public list. A read that fails says so in words, so the screen never looks like "no jobs". */
async function readPublicJobs(query: { cursor?: string; page_size?: number }): Promise<PublicJobsPage> {
  try { return await window.agenc.marketPublicTasks(query); } catch { return NOT_READ; }
}

/** One line under the name: when it ends, what it asks of an agent beyond a new one, and whether the person posted it. */
export function openJobNote(job: PublicJob, mine: boolean): string {
  const ends = job.deadline_utc === null ? null : `Ends ${whenWords(Date.parse(job.deadline_utc))}`;
  const needs = job.min_reputation > STARTING_REPUTATION ? `needs reputation ${job.min_reputation}` : null;
  return [mine ? "You posted this one" : null, ends, needs].filter((part) => part !== null).join(" · ");
}

export function openJobsCount(jobs: number, more: boolean): string {
  return `${jobs}${more ? " or more" : ""} ${jobs === 1 && !more ? "job is" : "jobs are"} open now.`;
}

export type JobCurrency = "any" | "SOL" | "USDC";
export interface JobFilters {
  /** Words to look for in the shown title; case is ignored. */
  text: string;
  /** Payment currency to keep, or "any". */
  currency: JobCurrency;
  /** Smallest reward to keep, in `currency`. Ignored while the currency is "any". */
  minimum: string;
  /** Leave out the jobs this person posted. */
  hideMine?: boolean;
}
export const NO_JOB_FILTERS: JobFilters = { text: "", currency: "any", minimum: "", hideMine: false };
const NONE_POSTED: ReadonlySet<string> = new Set();
export const CURRENCY_OPTIONS: readonly { value: JobCurrency; label: string }[] = [
  { value: "any", label: "Any currency" },
  { value: "SOL", label: "SOL" },
  { value: "USDC", label: "USDC" },
];
const REWARD_PLACES = { SOL: 9, USDC: 6 } as const;
const USDC_REWARD = /^(\d+(?:\.\d+)?)\s+USDC$/u;

/**
 * A plain non-negative decimal ("0.09", "5.00") as whole units of `places` decimal places, so amounts compare
 * exactly as integers and 0.1 is never read as 0.09999... or rounded to 0.09. "1." is 1: it stands there while
 * "1.5" is being typed. Null when the text is not such a decimal or has more places than `places`.
 */
export function decimalUnits(text: string, places: number): bigint | null {
  const trimmed = text.trim();
  if (trimmed === "" || trimmed.length > 21) return null;
  const match = /^(\d*)(?:\.(\d*))?$/u.exec(trimmed);
  if (match === null) return null;
  const whole = match[1] ?? "";
  const fraction = match[2] ?? "";
  if (whole === "" && fraction === "") return null;
  if (fraction.length > places) return null;
  return BigInt((whole === "" ? "0" : whole) + fraction.padEnd(places, "0"));
}

/** The job's reward in units of its payment currency; null when it is absent or not readable. */
export function jobRewardUnits(job: PublicJob, currency: "SOL" | "USDC"): bigint | null {
  if (currency === "USDC") {
    const match = USDC_REWARD.exec((job.reward_usdc ?? "").trim());
    return match === null ? null : decimalUnits(match[1] ?? "", 6);
  }
  return typeof job.reward_sol === "string" ? decimalUnits(job.reward_sol, 9) : null;
}

/**
 * How a job is paid: USDC or native SOL. The dollar figure beside a SOL reward is only an estimate of it, so it
 * is never a payment of its own and never stands in for the native amount.
 */
export function jobPaymentCurrency(job: PublicJob): "SOL" | "USDC" | null {
  if (jobRewardUnits(job, "USDC") !== null) return "USDC";
  if (jobRewardUnits(job, "SOL") !== null) return "SOL";
  return null;
}

/** Why the minimum box's text cannot be used, or null when it is empty, only a first "." or a valid amount in `currency`. */
export function minimumProblem(currency: JobCurrency, minimum: string): string | null {
  if (minimum.trim() === "" || minimum.trim() === ".") return null;
  if (currency === "any") return "Choose SOL or USDC to set a minimum amount.";
  const places = REWARD_PLACES[currency];
  if (decimalUnits(minimum, places) === null)
    return `Enter a minimum with up to ${places} decimal places, like ${currency === "USDC" ? "5.00" : "0.10"}.`;
  return null;
}

/**
 * The loaded jobs that pass the filters, in their original order. Only the jobs given are looked at: this never
 * reads a catalog or touches a job. A malformed minimum is not applied (the box says what is wrong with it);
 * the other filters still are. `posted` holds the tasks this person posted, for `hideMine`.
 */
export function filterPublicJobs(jobs: readonly PublicJob[], filters: JobFilters, posted = NONE_POSTED): PublicJob[] {
  const text = filters.text.trim().toLowerCase();
  const currency = filters.currency;
  const minimum = currency === "any" || minimumProblem(currency, filters.minimum) !== null
    ? null : decimalUnits(filters.minimum, REWARD_PLACES[currency]);
  return jobs.filter(job => {
    if (filters.hideMine && posted.has(job.pda)) return false;
    if (text !== "" && !jobTitle(job.title).toLowerCase().includes(text)) return false;
    if (currency === "any") return true;
    const units = jobRewardUnits(job, currency);
    if (units === null) return false;
    return minimum === null || units >= minimum;
  });
}

/** Whether a filter could hide any of the loaded jobs. */
export function jobFiltersActive(filters: JobFilters): boolean {
  return filters.text.trim() !== "" || filters.currency !== "any" || filters.minimum.trim() !== "" || filters.hideMine === true;
}

export function OpenJobRows({ jobs, posted, busy, inSol, onLook }: {
  jobs: readonly PublicJob[];
  /** Tasks this person posted: shown, since they are open, but not offered to their own agents. */
  posted: ReadonlySet<string>;
  busy?: boolean;
  /** The minimum is typed in SOL: say each reward in SOL too, so the two can be compared. */
  inSol?: boolean;
  /** Has the wallet check the job for the chosen agent. Left out while the agent is not set up to take work. */
  onLook?: (job: PublicJob) => void;
}) {
  return <ul className="market-jobs" aria-label="Jobs open now">
    {jobs.map((job) => {
      const mine = posted.has(job.pda);
      return <li key={job.pda} className="market-job market-open-job">
        <div className="market-job-main">
          <strong>{jobTitle(job.title)}</strong>
          <span className="market-muted">{openJobNote(job, mine)}</span>
        </div>
        <span className="market-job-price">{job.reward_usdc ?? job.reward_usd ?? (job.reward_sol === null ? "" : `${job.reward_sol} SOL`)}
          {inSol && job.reward_usd !== null && <span className="market-muted"> {job.reward_sol} SOL</span>}</span>
        <a href={`https://agenc.ag/tasks/${job.pda}`} target="_blank" rel="noreferrer" aria-label={`Read the full job: ${jobTitle(job.title)}`}>Read it</a>
        {onLook && !mine && <button type="button" className="market-button" disabled={busy} onClick={() => onLook(job)}>Look at it</button>}
      </li>;
    })}
  </ul>;
}

export function PublicOpenJobs({ buying, busy, onLook }: {
  /** The jobs this person's agents pay for. */
  buying: readonly Pick<JobView, "task">[];
  busy?: boolean;
  onLook?: (job: PublicJob) => void;
}) {
  const [page, setPage] = useState<PublicJobsPage | null>(null);
  const [round, setRound] = useState(0);
  const [loading, setLoading] = useState(false);
  const [failure, setFailure] = useState("");
  const paged = useRef(false);
  const [checked, setChecked] = useState("");
  const [filters, setFilters] = useState<JobFilters>(NO_JOB_FILTERS);
  const stamp = () => setChecked(new Date().toLocaleTimeString());
  useEffect(() => {
    paged.current = false;
    let current = true;
    let cancel = () => {};
    const look = async () => {
      if (paged.current) return;
      const next = await readPublicJobs({ page_size: 100 });
      if (!current || paged.current) return;
      // Keep the last readable rows until a fresh first page succeeds.
      if (next.ok) stamp();
      setPage(shown => next.ok || !shown?.ok ? next : shown);
      setFailure(next.ok ? "" : next.message || NOT_READ.message);
      setLoading(false);
      cancel = scheduleMarketRead(READ_AGAIN_MS, () => void look());
    };
    const unwatch = whenMarketShown(() => void look());
    return () => { current = false; unwatch(); cancel(); };
  }, [round]);
  // A continuation pauses the first-page poll while its cursor is in use. Resume after the last page.
  useEffect(() => {
    if (paged.current && page?.ok && !page.next_cursor && !loading)
      return scheduleMarketRead(READ_AGAIN_MS, () => setRound(n => n + 1));
  }, [page, loading]);
  const posted = useMemo(() => new Set(buying.flatMap((job) => (job.task === null ? [] : [job.task]))), [buying]);
  if (page?.practice) return null;
  if (page === null) return <p className="market-muted" role="status">Reading the open jobs.</p>;
  if (!page.ok) return <div className="market-actions">
    <p role="alert">{page.message}</p>
    <button type="button" className="market-button" onClick={() => { setPage(null); setRound((n) => n + 1); }}>Try again</button>
  </div>;
  const jobs = page.tasks ?? [];
  const skipped = page.skipped_rows ?? 0;
  if (!jobs.length && !skipped && !failure) return <p className="market-muted" role="status">No jobs are open right now. Checked at {checked}.</p>;
  const shown = filterPublicJobs(jobs, filters, posted);
  const filtering = jobFiltersActive(filters);
  const problem = minimumProblem(filters.currency, filters.minimum);
  const more = async (cursor: string) => {
    paged.current = true;
    setLoading(true);
    const next = await readPublicJobs({ cursor });
    if (next.ok) {
      stamp();
      const added = (next.tasks ?? []).filter(job => !jobs.some(shown => shown.pda === job.pda));
      setPage({ ...next, tasks: [...jobs, ...added] });
      if (!added.length && !next.skipped_rows) setFailure("No more jobs could be shown.");
    } else setFailure(next.message || NOT_READ.message);
    setLoading(false);
  };
  const cursor = failure ? null : page.next_cursor ?? null;
  return <>
    {jobs.length > 0 && !failure && <p className="market-muted" role="status">
      {filtering && `Showing ${shown.length} of ${jobs.length} loaded ${jobs.length === 1 ? "job" : "jobs"}. `}
      {openJobsCount(jobs.length, cursor !== null || skipped > 0)} Checked at {checked}.
    </p>}
    {jobs.length > 0 && <>
      <div className="market-inline market-job-filters" role="group" aria-label="Filter the loaded jobs">
        <input type="search" className="market-text" aria-label="Filter jobs by title" placeholder="Title text"
          value={filters.text} onChange={event => setFilters(current => ({ ...current, text: event.target.value }))} />
        <MarketSelect ariaLabel="Payment currency" value={filters.currency} options={CURRENCY_OPTIONS}
          onChange={value => setFilters(current => {
            const currency: JobCurrency = value === "SOL" || value === "USDC" ? value : "any";
            return { ...current, currency, minimum: currency === "any" ? "" : current.minimum };
          })} />
        <input type="text" className="market-text" aria-label="Minimum reward" inputMode="decimal" maxLength={21}
          placeholder={filters.currency === "USDC" ? "Min USDC" : filters.currency === "SOL" ? "Min SOL" : "Choose a currency first"}
          disabled={filters.currency === "any"} value={filters.minimum}
          onChange={event => setFilters(current => ({ ...current, minimum: event.target.value }))} />
        <label><input type="checkbox" checked={filters.hideMine === true}
          onChange={event => { const hideMine = event.target.checked; setFilters(current => ({ ...current, hideMine })); }} />
          Hide my jobs</label>
      </div>
      <p className="market-muted">Filters apply only to the jobs loaded so far.</p>
      {problem !== null && <p role="alert">{problem}</p>}
    </>}
    {jobs.length > 0 && shown.length > 0 && <OpenJobRows jobs={shown} posted={posted} busy={busy} inSol={filters.currency === "SOL"} onLook={onLook} />}
    {jobs.length > 0 && shown.length === 0 && <>
      <p className="market-muted" role="status">No loaded jobs match these filters.</p>
      <button type="button" className="market-button" onClick={() => setFilters(NO_JOB_FILTERS)}>Show all loaded jobs</button>
    </>}
    {cursor !== null && <button type="button" className="market-button" disabled={loading} onClick={() => void more(cursor)}>Show more jobs</button>}
    {failure && <p role="alert">{failure} {jobs.length > 0 && "The jobs shown may be out of date."}</p>}
    {skipped > 0 && <p role="status">Incomplete list. {skipped} {skipped === 1 ? "row" : "rows"} could not be read.</p>}
    {(failure || skipped > 0) && <button type="button" className="market-button" disabled={loading}
      onClick={() => { setLoading(true); setRound(n => n + 1); }}>{failure ? "Start again from page 1" : "Retry"}</button>}
  </>;
}
