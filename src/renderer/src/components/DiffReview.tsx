import { createContext, useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { flushSync } from "react-dom";

export interface ReviewComment {
  readonly reference: string;
  readonly label?: string;
  readonly lines?: readonly string[];
  readonly scope: string;
  readonly excerpt: string;
  readonly text: string;
}

const drafts = new Map<string, readonly ReviewComment[]>();
/** The last removed comment and the position it had. The next removal replaces it. */
const removals = new Map<string, { readonly index: number; readonly comment: ReviewComment }>();
const listeners = new Set<() => void>();
const empty: readonly ReviewComment[] = [];
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};

const Review = createContext<{
  sessionId: string;
  add: (comment: ReviewComment) => void;
  edit: (index: number, text: string) => boolean;
  remove: (index: number) => void;
  restore: () => void;
  send: () => boolean;
  comments: readonly ReviewComment[];
  removed?: { readonly index: number; readonly comment: ReviewComment };
} | null>(null);

export const useDiffReview = () => useContext(Review);

export function reviewMessage(comments: readonly ReviewComment[]): string {
  return "Diff review\n\n" + comments.map(({ reference, scope, excerpt, text }) =>
    `${reference} (${scope})\n${excerpt.split("\n").map(line => "> " + line).join("\n")}\n${text}`
  ).join("\n\n");
}

export function DiffReviewProvider({ sessionId, onSend, onReview, children }: {
  sessionId?: string; onSend: (message: string) => boolean; onReview: () => void; children: ReactNode;
}) {
  const read = () => sessionId ? drafts.get(sessionId) ?? empty : empty;
  const comments = useSyncExternalStore(subscribe, read, read);
  const lastRemoved = () => sessionId ? removals.get(sessionId) : undefined;
  const removed = useSyncExternalStore(subscribe, lastRemoved, lastRemoved);
  // Undo ends when this session leaves the screen, so coming back does not offer it again.
  useEffect(() => () => { if (sessionId) removals.delete(sessionId); }, [sessionId]);
  function save(next: readonly ReviewComment[]) {
    if (!sessionId) return;
    if (next.length) drafts.set(sessionId, next);
    else drafts.delete(sessionId);
    listeners.forEach(listener => listener());
  }
  return <Review.Provider value={sessionId ? {
    sessionId,
    comments,
    removed,
    add(comment) { save([...read(), comment]); onReview(); },
    edit(index, text) {
      const next = text.trim();
      const active = read();
      const current = active[index];
      if (!current || !next) return false;
      if (current.text !== next) save(active.map((comment, i) => i === index ? { ...comment, text: next } : comment));
      return true;
    },
    remove(index) {
      const active = read();
      const comment = active[index];
      if (!comment) return;
      removals.set(sessionId, { index, comment });
      save(active.filter((_, i) => i !== index));
    },
    // Goes into the draft as it is now, so comments edited or added since the removal stay.
    restore() {
      const last = lastRemoved();
      if (!last) return;
      removals.delete(sessionId);
      const active = read();
      save([...active.slice(0, last.index), last.comment, ...active.slice(last.index)]);
    },
    send() {
      const active = read();
      if (!active.length || !onSend(reviewMessage(active))) return false;
      removals.delete(sessionId);
      save([]);
      return true;
    },
  } : null}>{children}</Review.Provider>;
}

export function ReviewDraft() {
  const review = useDiffReview();
  const [refused, setRefused] = useState(false);
  const [editing, setEditing] = useState<{
    readonly sessionId: string;
    readonly comment: ReviewComment; readonly text: string;
  } | null>(null);
  const section = useRef<HTMLElement>(null);
  const sessionId = review?.sessionId;
  // An edit belongs to the session and comment it started on. It follows that comment when another
  // one is removed. Switching sessions or removing its own comment drops it instead of touching another row.
  const at = editing && editing.sessionId === sessionId ? review?.comments.indexOf(editing.comment) ?? -1 : -1;
  const active = editing && at >= 0 ? { ...editing, index: at } : null;
  useEffect(() => { if (editing && at < 0) setEditing(null); }, [editing, at]);
  if (!review || (!review.comments.length && !review.removed)) return null;
  const { removed } = review;
  const begin = (index: number) => {
    const comment = review.comments[index];
    if (comment) setEditing({ sessionId: review.sessionId, comment, text: comment.text });
  };
  const cancel = () => setEditing(null);
  const save = () => {
    if (!active) return true;
    const saved = review.edit(active.index, active.text);
    if (saved) setEditing(null);
    return saved;
  };
  // The words on screen are the ones to send, so an open edit goes with them. A blank one stays open.
  const send = () => { if (save()) setRefused(!review.send()); };
  // The pressed button can go away with its row. Then the keyboard goes on from `next`, unless an open edit took it.
  const change = (apply: () => void, next: string) => {
    flushSync(apply);
    if (document.activeElement === document.body) section.current?.querySelector<HTMLElement>(next)?.focus();
  };
  return <section ref={section} className="gitp-section review-draft" aria-label="Draft comments">
    <div className="gitp-section-head"><span>Draft comments</span><span className="gitp-count">{review.comments.length}</span></div>
    {review.comments.map((comment, index) => active !== null && active.index === index
      ? <div key={index} className="review-note">
        <div>
          <code title={comment.reference + " (" + comment.scope + ")"}>{comment.label ?? comment.reference}</code>
          <form className="review-form" onSubmit={event => { event.preventDefault(); save(); }}
            onKeyDown={event => { if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); cancel(); } }}>
            <textarea className="gitp-message" autoFocus aria-label={`Edit comment ${index + 1}`} value={active.text}
              onFocus={event => event.target.setSelectionRange(event.target.value.length, event.target.value.length)}
              onChange={event => setEditing({ sessionId: active.sessionId, comment: active.comment, text: event.target.value })} />
            <div className="gitp-actions">
              <button type="submit" className="gitp-btn" disabled={!active.text.trim()}>Save</button>
              <button type="button" className="gitp-btn" onClick={cancel}>Cancel</button>
            </div>
          </form>
        </div>
      </div>
      : <div key={index} className="review-note">
        <div><code title={comment.reference + " (" + comment.scope + ")"}>{comment.label ?? comment.reference}</code><p>{comment.text}</p></div>
        <span className="review-note-actions">
          <button type="button" className="gitp-icon-btn" aria-label={`Edit comment ${index + 1}`} title="Edit comment" onClick={() => begin(index)}>
            <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M11.2 2.8l2 2L5.6 12.4l-2.7.7.7-2.7 7.6-7.6z" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" /></svg>
          </button>
          <button type="button" className="gitp-icon-btn" aria-label={`Remove comment ${index + 1}`} onClick={() => change(() => review.remove(index), ".review-undo")}>×</button>
        </span>
      </div>
    )}
    {removed && <div className="review-removed" role="status">
      <span className="gitp-note">Comment removed</span>
      <button type="button" className="gitp-btn review-undo"
        onClick={() => change(review.restore, `[aria-label="Edit comment ${removed.index + 1}"]`)}>Undo</button>
    </div>}
    {review.comments.length > 0 && <button type="button" className="gitp-btn" disabled={active !== null && !active.text.trim()} onClick={send}>Send comments</button>}
    {refused && review.comments.length > 0 && <p className="gitp-note" role="status">This chat could not accept the review.</p>}
  </section>;
}
