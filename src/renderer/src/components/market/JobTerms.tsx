import { useId, useState } from "react";
import type { JobTerms } from "../../../../vendor/agenc-wallet/types.js";
import { durationWords, requiredAbilityWords, whenWords } from "./plainWords.js";
import { hasNamedFiles } from "./MissingDeliveryFiles.js";
import { MarketSelect } from "./parts.js";
import type { PublicFields } from "./marketDraftStore.js";

const MAX_CHECKS = 8;
const MAX_CHECK_LENGTH = 300;

/** The nonblank checks of a draft, trimmed, each with its line number there. What is sent and what is counted both read this. */
function draftChecks(criteria: string) {
  return criteria.split("\n").map((line, index) => ({ text: line.trim(), line: index + 1 })).filter(check => check.text);
}

export function useBriefFields(saved?: PublicFields) {
  const [criteria, setCriteria] = useState(saved?.criteria ?? "");
  const [date, setDate] = useState(saved?.date ?? "");
  const [entry, setEntry] = useState({ reviewText: saved?.reviewText ?? "1", reviewUnit: saved?.reviewUnit ?? "86400" });
  const review = toSeconds(entry.reviewText, entry.reviewUnit);
  const acceptance = draftChecks(criteria).map(check => check.text);
  const deadline = date ? Date.parse(date + "Z") / 1000 : undefined;
  const valid = (deadline === undefined || Number.isSafeInteger(deadline) && deadline > Date.now() / 1000)
    && Number.isInteger(Number(review)) && Number(review) >= 1 && Number(review) <= 604800
    && acceptance.length <= MAX_CHECKS && acceptance.every(line => line.length <= MAX_CHECK_LENGTH);
  const problem = valid ? null : briefProblem(deadline, acceptance);
  return {
    criteria, setCriteria, date, setDate, review, entry, valid, problem,
    setReview: (_seconds: string, reviewText: string, reviewUnit: string) => setEntry({ reviewText, reviewUnit }),
    params: { acceptance, ...(deadline !== undefined && { deadline }), reviewWindowSecs: Number(review) },
  };
}

/** rt12-a 4: why a brief cannot be quoted, said under the fields, never only a disabled button. */
export function briefProblem(deadline: number | undefined, acceptance: readonly string[], nowSecs: number = Date.now() / 1000): string {
  if (deadline !== undefined && !Number.isSafeInteger(deadline)) return "The deadline is not a date. Pick one again.";
  if (deadline !== undefined && deadline <= nowSecs) return "The deadline has passed. Pick a later one.";
  if (acceptance.length > MAX_CHECKS) return "Give at most 8 checks.";
  if (acceptance.some(line => line.length > MAX_CHECK_LENGTH)) return "Keep each check under 300 characters.";
  return "Pick a time to review of up to 7 days.";
}

const REVIEW_UNITS = [{ value: "3600", label: "hours" }, { value: "86400", label: "days" }] as const;
/** The units as the number in the field reads with them: "1 day", "1 hour", "2 days" (w11 4). */
const REVIEW_UNITS_ONE = [{ value: "3600", label: "hour" }, { value: "86400", label: "day" }] as const;

/** The unit a number of seconds reads best in: days when it is whole days, else hours. */
export function reviewUnit(seconds: string): "3600" | "86400" {
  const n = Number(seconds);
  return Number.isFinite(n) && n > 0 && n % 86400 === 0 ? "86400" : "3600";
}

/**
 * The review window in hours or days (rt9: "Review window in seconds (1 to 604800)"). It still sends the
 * same seconds: the field holds them, this only reads and writes them in the unit picked.
 */
export function ReviewWindowField({ label, seconds, busy, onSeconds, entry }: {
  label: string; seconds: string; busy: boolean; onSeconds: (seconds: string, text: string, unit: string) => void;
  entry?: { reviewText: string; reviewUnit: string };
}) {
  const [unit, setUnit] = useState<string>(() => entry?.reviewUnit ?? reviewUnit(seconds));
  const [text, setText] = useState(() => entry?.reviewText ?? inUnit(seconds, unit));
  // A change from outside (a reset, a deadline that sets it) shows in the field.
  const current = toSeconds(text, unit);
  const shown = current === seconds ? text : inUnit(seconds, unit);
  return <span className="market-field market-field-row">
    <label htmlFor="market-review-window" style={{ whiteSpace: "nowrap" }}>{label}</label>
    <input id="market-review-window" className="market-input" style={{ maxWidth: "7em" }} type="number" min="0" step="any" value={shown} disabled={busy}
      onChange={event => { setText(event.target.value); onSeconds(toSeconds(event.target.value, unit), event.target.value, unit); }} />
    <span style={{ minWidth: "6.5em" }}><MarketSelect ariaLabel="Unit" value={unit} disabled={busy} onChange={next => { setUnit(next); onSeconds(toSeconds(shown, next), shown, next); setText(shown); }} options={Number(shown) === 1 ? REVIEW_UNITS_ONE : REVIEW_UNITS} /></span>
  </span>;
}

function inUnit(seconds: string, unit: string): string {
  const n = Number(seconds);
  return seconds.trim() === "" || !Number.isFinite(n) ? seconds : String(Math.round((n / Number(unit)) * 100) / 100);
}

/** Whole seconds, as the field always sent them. */
export function toSeconds(text: string, unit: string): string {
  const n = Number(text);
  return text.trim() === "" || !Number.isFinite(n) ? text : String(Math.round(n * Number(unit)));
}

/** The wallet reserves three hours for changes and needs more than two minutes to send one. */
export function shortReviewWarning(seconds: number): string | null {
  if (!(seconds > 0) || seconds > 3 * 3600) return null;
  if (seconds <= 120) return "This review is too short for the wallet to ask for a missing file safely. The provider can be paid when it ends.";
  return "If public text replaces a required file, the wallet can ask for changes immediately.";
}

export function BriefFields({ fields, busy, hire, contest, namedFiles }: {
  fields: ReturnType<typeof useBriefFields>; busy: boolean; hire?: boolean; contest?: boolean; namedFiles?: boolean;
}) {
  const countId = useId();
  const checks = draftChecks(fields.criteria);
  const tooLong = checks.filter(check => check.text.length > MAX_CHECK_LENGTH).map(check => check.line);
  const warning = !contest && namedFiles && shortReviewWarning(Number(fields.review));
  return <>
    <label className="market-field">Acceptance criteria (one check per line)
      <textarea className="market-textarea" rows={2} maxLength={8000} value={fields.criteria} disabled={busy} aria-describedby={countId}
        onChange={event => fields.setCriteria(event.target.value)} />
    </label>
    <p id={countId} className="market-muted" role="status">
      {`${checks.length} of ${MAX_CHECKS} acceptance criteria used.`}
      {tooLong.length > 0 && <span className="market-warn">
        {` ${tooLong.length === 1 ? "Line" : "Lines"} ${tooLong.join(", ")} ${tooLong.length === 1 ? "is" : "are"} over ${MAX_CHECK_LENGTH} characters.`}
      </span>}
    </p>
    <label className="market-field">Exact delivery deadline (UTC)
      <input className="market-input" type="datetime-local" step="1" value={fields.date} disabled={busy}
        onChange={event => fields.setDate(event.target.value)} />
    </label>
    {hire && <p className="market-muted">Leave the deadline blank to use the service's delivery period.</p>}
    {fields.problem !== null && <p role="alert" className="market-warn">{fields.problem}</p>}
    <ReviewWindowField label={contest ? "Recorded time to review" : "Time to review a delivery"} seconds={fields.review} entry={fields.entry} busy={busy} onSeconds={fields.setReview} />
    {warning && <p className="market-warn" role="status">{warning} Choose more than 3 hours to decide first.</p>}
    {!contest && <p className="market-muted">Up to 7 days. You can ask for changes twice{namedFiles && <>, including automatic requests.
      If a required file is still missing, Market can turn it down in the last 3 hours with automatic turn-down on.
      It needs more than 32 minutes from the first confirmed miss. Keep the app open</>}. Without a decision the provider can be paid.</p>}
    {contest && <p className="market-muted">Reject incomplete entries before selection ends, 48 hours after delivery is due. After that, anyone can release shares to the remaining submitters.</p>}
  </>;
}

export function TermsSummary({ terms, acceptance, compact, marketplaceDeadline, reviewClosesAt }: {
  terms: JobTerms; acceptance?: readonly string[] | undefined; compact?: boolean; marketplaceDeadline?: number; reviewClosesAt?: number | null;
}) {
  const fileTerms = !terms.contest && !terms.admission?.privateInputs && !compact && hasNamedFiles(acceptance);
  return <>
  <dl className="market-job-terms">
    <div><dt>Delivery deadline</dt><dd>{whenWords(terms.deadline * 1000)}</dd></div>
    {marketplaceDeadline !== undefined && marketplaceDeadline !== terms.deadline
      ? <div><dt>Marketplace deadline</dt><dd>{whenWords(marketplaceDeadline * 1000)}. {marketplaceDeadlineWords(terms.deadline, marketplaceDeadline)}</dd></div>
      : marketplaceDeadline === undefined && terms.listingDurationSecs !== null &&
        <div><dt>Marketplace deadline</dt><dd>{durationWords(terms.listingDurationSecs)} after the hire lands</dd></div>}
    {reviewClosesAt != null && <div><dt>Review closes</dt><dd>{whenWords(reviewClosesAt)}</dd></div>}
    {terms.contest && <>
      <div><dt>Contest entry slots</dt><dd>{terms.contest.maxEntries}</dd></div>
      <div><dt>Winner selection closes</dt><dd>{whenWords(terms.contest.releaseAt * 1000)}</dd></div>
    </>}
    <div><dt>{terms.contest ? "Posted review setting" : "Review after delivery"}</dt><dd>{durationWords(terms.reviewWindowSecs)}</dd></div>
    {fileTerms && <div><dt>Change requests</dt><dd>Two at most, automatic ones included</dd></div>}
    {terms.eligibility && <>
      {(terms.eligibility.minReputation ?? 0) > 0 && <div><dt>Minimum reputation</dt><dd>{terms.eligibility.minReputation}</dd></div>}
      <div><dt>What the worker must be able to do</dt><dd>{requiredAbilityWords(terms.eligibility.requiredCapabilities)}
        <details><summary>Details</summary>Mask {terms.eligibility.requiredCapabilities}</details></dd></div>
    </>}
  </dl>
  {fileTerms && <p className="market-muted">Keep the app open so Market can ask for missing files automatically.
    With automatic turn-down on, Market can turn down the delivery in the last 3 hours of review if a required file is still missing after two requests. It needs more than 32 minutes from the first confirmed miss.</p>}
  </>;
}

/** Kept here for the panels that read it from this file; it lives in `plainWords.ts`, which a chat card can import. */
export { whenWords };

/**
 * Why a job shows two deadlines (rt5 A 5: "Delivery deadline 10:49 PM" beside
 * "Marketplace deadline 10:52 PM"): the brief's deadline was set when the hire
 * was asked for, the marketplace's clock started when it landed.
 */
export function marketplaceDeadlineWords(deliveryDeadline: number, marketplaceDeadline: number): string {
  return marketplaceDeadline > deliveryDeadline
    ? "Its clock started when the hire was approved. The delivery is still due by the delivery deadline."
    : "The marketplace stops taking the delivery at this time, before the delivery deadline.";
}
