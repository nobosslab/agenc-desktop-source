import { useId, useState } from "react";
import type { JobTerms } from "../../../../vendor/agenc-wallet/types.js";
import { asksAbility, durationWords, reputationWords, requiredAbilityWords, whenWords } from "./plainWords.js";
import { clockChangeNote, deadlineFromLocal, deadlineToLocal } from "./localDeadline.js";
import { hasNamedFiles } from "./MissingDeliveryFiles.js";
import { MarketSelect } from "./parts.js";
import type { PublicFields } from "./marketDraftStore.js";

/** The most checks one job takes. */
const MAX_CHECKS = 8;

/** The checks as they are sent, one per line without the blank ones. The count at the field reads this same list. */
const acceptanceChecks = (criteria: string): string[] => criteria.split("\n").map(line => line.trim()).filter(Boolean);

export function useBriefFields(saved?: PublicFields) {
  const [criteria, setCriteria] = useState(saved?.criteria ?? "");
  const [date, setDate] = useState(saved?.date ?? "");
  const [entry, setEntry] = useState({ reviewText: saved?.reviewText ?? "1", reviewUnit: saved?.reviewUnit ?? "86400" });
  const review = toSeconds(entry.reviewText, entry.reviewUnit);
  const acceptance = acceptanceChecks(criteria);
  const deadline = date ? Date.parse(date + "Z") / 1000 : undefined;
  const valid = (deadline === undefined || Number.isSafeInteger(deadline) && deadline > Date.now() / 1000)
    && reviewTime(review) !== null
    && acceptance.length <= MAX_CHECKS && acceptance.every(line => line.length <= 300);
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
  if (acceptance.length > MAX_CHECKS) return `Give at most ${MAX_CHECKS} checks.`;
  if (acceptance.some(line => line.length > 300)) return "Keep each check under 300 characters.";
  return "Pick a time to review of up to 7 days.";
}

const REVIEW_UNITS = [{ value: "3600", label: "hours" }, { value: "86400", label: "days" }] as const;
/** The units as the number in the field reads with them: "1 day", "1 hour", "2 days" (w11 4). */
const REVIEW_UNITS_ONE = [{ value: "3600", label: "hour" }, { value: "86400", label: "day" }] as const;

/** The time to review as the form takes it, null while the field holds none. */
const reviewTime = (seconds: string): number | null => {
  const n = Number(seconds);
  return Number.isInteger(n) && n >= 1 && n <= 604800 ? n : null;
};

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
    <input id="market-review-window" aria-label={`${label}, in ${unit === "3600" ? "hours" : "days"}`} className="market-input" style={{ maxWidth: "7em" }} type="number" min="0" step="any" value={shown} disabled={busy}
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

/** The person types their own time. What is kept stays the same second in UTC, so a saved draft never moves. */
function DeadlineField({ kept, busy, onKept }: { kept: string; busy: boolean; onKept: (kept: string) => void }) {
  const [typed, setTyped] = useState("");
  // The typed text stays while it means the kept second: a time the clocks skip is not rewritten under the person's hands.
  const shown = typed !== "" && deadlineFromLocal(typed) === kept ? typed : deadlineToLocal(kept);
  const note = clockChangeNote(shown, kept);
  return <>
    <label className="market-field">Deliver by (your time)
      <input className="market-input" type="datetime-local" step="1" value={shown} disabled={busy}
        onChange={event => { setTyped(event.target.value); onKept(deadlineFromLocal(event.target.value)); }} />
    </label>
    {note && <p className="market-muted" role="status">{note}</p>}
  </>;
}

/** The wallet reserves three hours for changes and needs more than two minutes to send one. */
export function shortReviewWarning(seconds: number): string | null {
  if (!(seconds > 0) || seconds > 3 * 3600) return null;
  if (seconds <= 120) return "This review is too short for Market to ask for a missing file safely. The provider can be paid when it ends.";
  return "If public text replaces a required file, Market can ask for changes immediately.";
}

export function BriefFields({ fields, busy, hire, contest, namedFiles }: {
  fields: ReturnType<typeof useBriefFields>; busy: boolean; hire?: boolean; contest?: boolean; namedFiles?: boolean;
}) {
  const warning = !contest && namedFiles && shortReviewWarning(Number(fields.review));
  const countId = useId();
  return <>
    <div className="market-field">
      <label className="market-field">Acceptance criteria (one check per line)
        <textarea className="market-textarea" rows={2} maxLength={8000} value={fields.criteria} disabled={busy} aria-describedby={countId}
          onChange={event => fields.setCriteria(event.target.value)} />
      </label>
      {/* Read out with the field, not after each key, so no live region. Too many checks still raise the alert below. */}
      <span id={countId}>{`${acceptanceChecks(fields.criteria).length} of ${MAX_CHECKS} checks used`}</span>
    </div>
    <DeadlineField kept={fields.date} busy={busy} onKept={fields.setDate} />
    {hire && <p className="market-muted">Leave the deadline blank to use the service's delivery period.</p>}
    {fields.problem !== null && <p role="alert" className="market-warn">{fields.problem}</p>}
    <ReviewWindowField label={contest ? "Recorded time to review" : "Time to review a delivery"} seconds={fields.review} entry={fields.entry} busy={busy} onSeconds={fields.setReview} />
    {warning && <p className="market-warn" role="status">{warning} Choose more than 3 hours to decide first.</p>}
    {!contest && <p className="market-muted">Up to 7 days. You can ask for changes twice{namedFiles && <>, including automatic requests.
      If a required file is still missing, Market can turn it down in the last 3 hours with automatic turn-down on.
      It needs more than 32 minutes from the first confirmed miss. Keep the app open</>}. {paidAloneWords(reviewTime(fields.review))}</p>}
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
    {/* Both in the same minute read as one time twice, so the second one is left out. */}
    {marketplaceDeadline !== undefined && whenWords(marketplaceDeadline * 1000) !== whenWords(terms.deadline * 1000)
      ? <div><dt>Marketplace takes it until</dt><dd>{whenWords(marketplaceDeadline * 1000)}. {marketplaceDeadlineWords(terms.deadline, marketplaceDeadline)}</dd></div>
      : marketplaceDeadline === undefined && terms.listingDurationSecs !== null &&
        <div><dt>Marketplace takes it until</dt><dd>{durationWords(terms.listingDurationSecs)} after the order</dd></div>}
    {reviewClosesAt != null && <div><dt>Review closes</dt><dd>{whenWords(reviewClosesAt)}</dd></div>}
    {terms.contest && <>
      <div><dt>Contest entry slots</dt><dd>{terms.contest.maxEntries}</dd></div>
      <div><dt>Winner selection closes</dt><dd>{whenWords(terms.contest.releaseAt * 1000)}</dd></div>
    </>}
    <div><dt>{terms.contest ? "Posted review setting" : "Review after delivery"}</dt><dd>{durationWords(terms.reviewWindowSecs)}</dd></div>
    {fileTerms && <div><dt>Change requests</dt><dd>Two at most, automatic ones included</dd></div>}
    {terms.eligibility && <>
      {(terms.eligibility.minReputation ?? 0) > 0 && <div><dt>Reputation</dt><dd>{reputationWords(terms.eligibility.minReputation!)}</dd></div>}
      {asksAbility(terms.eligibility.requiredCapabilities) && <div><dt>What the worker must be able to do</dt><dd>{requiredAbilityWords(terms.eligibility.requiredCapabilities)}
        <details><summary>Details</summary>Mask {terms.eligibility.requiredCapabilities}</details></dd></div>}
    </>}
  </dl>
  {fileTerms && <p className="market-muted">Keep the app open so Market can ask for missing files automatically.
    With automatic turn-down on, Market can turn down the delivery in the last 3 hours of review if a required file is still missing after two requests. It needs more than 32 minutes from the first confirmed miss.</p>}
  </>;
}

/** What happens when the person does nothing in the time to look at a delivery (null: not known yet). */
export function paidAloneWords(reviewSecs: number | null): string {
  return `If you do nothing${reviewSecs === null ? "" : ` for ${durationWords(reviewSecs)}`}, the provider can be paid.`;
}

/** Kept here for the panels that read it from this file; it lives in `plainWords.ts`, which a chat card can import. */
export { whenWords };

/**
 * Why a job shows two deadlines (rt5 A 5: "Delivery deadline 10:49 PM" beside
 * the marketplace's 10:52 PM): the brief's deadline was set when the hire
 * was asked for, the marketplace's clock started when it landed.
 */
export function marketplaceDeadlineWords(deliveryDeadline: number, marketplaceDeadline: number): string {
  return marketplaceDeadline > deliveryDeadline
    ? "The agreed time is the delivery deadline."
    : "That is before the delivery deadline.";
}
