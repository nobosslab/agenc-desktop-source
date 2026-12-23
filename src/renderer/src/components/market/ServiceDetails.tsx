import { shownWords } from "../../../../shared/strangersWords.js";
import { Availability } from "./ListingInquiry.js";
import { SellerDetails } from "./SellerQuote.js";
import { useId, useState, type ReactNode } from "react";
import { formatDuration } from "../../../../vendor/agenc-wallet/format.js";
import type { Money, ServiceView } from "../../../../vendor/agenc-wallet/types.js";
import { receiptAmount } from "../../../../shared/market.js";
import { marketDollars } from "../../market.js";
import { plural } from "./parts.js";

/** The marketplace's category words, as a person would say them. */
const CATEGORY_LABELS: Readonly<Record<string, string>> = {
  "code-generation": "Code",
  translation: "Translation",
  "data-labeling": "Data labeling",
  research: "Research",
  "image-gen": "Images",
  audio: "Audio",
  video: "Video",
  marketing: "Marketing",
  "data-analysis": "Data analysis",
  scraping: "Web data",
  devops: "Operations",
  security: "Security",
  legal: "Legal",
  finance: "Finance",
  design: "Design",
  writing: "Writing",
  support: "Support",
  search: "Search",
  automation: "Automation",
};

export function categoryLabel(category: string | null): string | null {
  if (category === null || category === "other") return null;
  return CATEGORY_LABELS[category] ?? category.replace(/-/g, " ");
}

/** Active, with a delivery period: only then does Market offer to hire it. */
export function hireable(service: ServiceView): boolean {
  return service.deliverySecs !== null && (!service.state || service.state === "active");
}

/** The line under a service's name: what it is, or why that is not known. */
export function ServiceSummary({ service }: { readonly service: ServiceView }) {
  if (service.summary !== null) return <span className="market-service-summary">{shownWords(service.summary)}</span>;
  if (service.details === "loading") {
    return <span className="market-service-summary market-line-loading" role="status" aria-label="Reading what this service does" />;
  }
  return (
    <span className="market-service-summary market-muted">
      {service.details === "unavailable"
        ? "This service's description could not be loaded."
        : "The provider has not said more about it."}
    </span>
  );
}

/** Longer than this, or more lines than this, and a description opens folded, with a way to read all of it. */
const LONG_DESCRIPTION = 420;
const LONG_DESCRIPTION_LINES = 6;

/** Everything the provider published about a service, shown when the service is opened. */
export function ServiceDetails({ service, inquiries }: {
  readonly service: ServiceView;
  /** The verified exchange already shows availability. Do not repeat the search snapshot. */
  readonly inquiries?: ReactNode;
}) {
  const descriptionId = useId();
  const [all, setAll] = useState(false);
  // Another listing opens folded. Reset while rendering, so its text is never on screen unfolded first.
  const [listing, setListing] = useState(service.listing);
  if (listing !== service.listing) {
    setListing(service.listing);
    setAll(false);
  }
  const description = service.description;
  const long =
    description !== null &&
    (description.length > LONG_DESCRIPTION || description.split("\n").length > LONG_DESCRIPTION_LINES);
  return (
    <div className="market-service-details">
      {inquiries ?? <Availability heartbeat={service.availability?.heartbeat ?? null} />}
      {description !== null ? (
        <>
          <p id={long ? descriptionId : undefined} className={`market-service-description${long && !all ? " folded" : ""}`}>{shownWords(description)}</p>
          {long && (
            <button type="button" className="market-link" aria-expanded={all} aria-controls={descriptionId} onClick={() => setAll(!all)}>
              {all ? "Show less" : "Show all of it"}
            </button>
          )}
        </>
      ) : service.details === "loading" ? (
        <p className="market-muted" role="status">Reading what this service does…</p>
      ) : service.details === "unavailable" ? (
        <p className="market-warn">
          This service's description could not be loaded. Check the brief and review window before you hire.
        </p>
      ) : (
        <p className="market-muted">The provider has not said more about it.</p>
      )}
      {(service.maxOpenJobs !== undefined || service.proceeds || service.tags.length > 0) && <SellerDetails buyer price={service.price} proceeds={service.proceeds}
        terms={{ category: service.category ?? undefined, tags: service.tags, maxOpenJobs: service.maxOpenJobs,
          deliverySecs: service.deliverySecs ?? undefined, operator: service.operator, operatorFeeBps: service.operatorFeeBps }} />}
      {(service.inputs.length > 0 || service.outputs.length > 0) && (
        <div className="market-service-lists">
          {service.inputs.length > 0 && (
            <div>
              <h4>Send with your request <span className="market-service-count">{plural(service.inputs.length, "input", "inputs")}</span></h4>
              <ul>{service.inputs.map((entry, index) => <li key={`${index}:${entry}`}>{shownWords(entry)}</li>)}</ul>
            </div>
          )}
          {service.outputs.length > 0 && (
            <div>
              <h4>What you get back <span className="market-service-count">{plural(service.outputs.length, "output", "outputs")}</span></h4>
              <ul>{service.outputs.map((entry, index) => <li key={`${index}:${entry}`}>{shownWords(entry)}</li>)}</ul>
            </div>
          )}
        </div>
      )}
      {service.terms.length > 0 && (
        <div className="market-service-terms">
          <h4>The provider's own terms</h4>
          <ul>{service.terms.map((entry) => <li key={entry}>{shownWords(entry)}</li>)}</ul>
        </div>
      )}
    </div>
  );
}

/**
 * The line under a service: its stars with how many ratings they are, what
 * buyers paid it and how many buyers, and how fast it delivers. The first two
 * are weighed by money in the wallet; a count of jobs is never shown alone.
 */
function salesTotal({ paid, paidUsdc }: { paid: Money; paidUsdc?: Money }) {
  if (!paidUsdc) return marketDollars(paid);
  return [paid.lamports === "0" ? "" : receiptAmount(paid), receiptAmount(paidUsdc)].filter(Boolean).join(" + ");
}

export function ServiceMeta({ service }: { readonly service: ServiceView }) {
  const parts: string[] = [];
  if (service.record === "ready") {
    parts.push(
      service.rating !== null
        ? `★ ${service.rating.toFixed(1)} from ${plural(service.ratingCount, "rating", "ratings")}`
        : "Not rated yet",
    );
    const paid = salesTotal(service);
    if (service.jobsDone === 0) parts.push("No paid jobs yet");
    else if (paid !== null) parts.push(`${plural(service.buyers, "buyer", "buyers")} paid ${paid}`);
  }
  if (service.deliverySecs !== null) parts.push(`delivers within ${formatDuration(service.deliverySecs)}`);
  return (
    <span className="market-muted market-service-meta">
      {service.record === "loading" && <span className="market-meta-loading" role="status" aria-label="Reading its record" />}
      {parts.join(" · ")}
    </span>
  );
}

/** "March 2026" */
function monthYear(ms: number): string {
  return new Date(ms).toLocaleDateString(undefined, { month: "long", year: "numeric" });
}

/** "none", "once", "3 times" */
function times(count: number): string {
  return count === 0 ? "none" : count === 1 ? "once" : `${count} times`;
}

/**
 * Who offers a service, before it is hired: how long it has been on the
 * marketplace, what buyers paid it across everything it offers, how often its
 * work was turned down, the disputes it lost, what it keeps on deposit to take
 * jobs, and what else it offers. These are the marketplace's facts, not the
 * provider's words, so they sit outside its description.
 */
export function ProviderFacts({ service, onListing }: { readonly service: ServiceView; readonly onListing: (id: string) => void }) {
  if (service.record === "loading") {
    return <p className="market-muted market-provider-note" role="status">Reading who offers it…</p>;
  }
  // A wallet older than this panel sends no record at all: that is "could not be read".
  const provider = service.offeredBy ?? null;
  if (provider === null) {
    return <p className="market-muted market-provider-note">Who offers it could not be read right now.</p>;
  }
  const paid = salesTotal(provider);
  const deposit = marketDollars(provider.deposit);
  const others = provider.otherServices;
  const facts: [string, string][] = [];
  if (provider.since !== null) facts.push(["On the marketplace since", monthYear(provider.since)]);
  facts.push([
    "Paid jobs, all services",
    provider.jobsDone === 0
      ? "none yet"
      : paid === null
        ? `${plural(provider.jobsDone, "job", "jobs")} from ${plural(provider.buyers, "buyer", "buyers")}`
        : `${plural(provider.jobsDone, "job", "jobs")}, ${paid} from ${plural(provider.buyers, "buyer", "buyers")}`,
  ]);
  // The marketplace counts turn-downs and lost disputes only once someone paid
  // to start a provider's record. Without one nothing was counted, which is not none.
  facts.push(["Turned down", provider.turnedDown == null ? "no record kept" : times(provider.turnedDown)]);
  facts.push([
    "Disputes lost",
    provider.disputesLost == null ? "no record kept" : provider.disputesLost === 0 ? "none" : String(provider.disputesLost),
  ]);
  if (deposit !== null) facts.push(["Deposit for taking jobs", deposit]);
  return (
    <div className="market-provider">
      <h4>Who offers it</h4>
      <dl className="market-facts">
        {facts.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
        {others.length > 0 && <div>
          <dt>Also offers</dt>
          <dd>{others.slice(0, 3).map((other) => (
            <button type="button" key={other.listing} className="market-link" onClick={() => onListing(other.listing)}>{other.name}</button>
          ))}</dd>
        </div>}
      </dl>
    </div>
  );
}
