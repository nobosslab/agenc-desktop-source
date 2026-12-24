import { useEffect, useRef, useState, type ReactNode } from "react";
import { MarketError, marketCall, showMadeCard } from "../../market.js";
import { readHeldPart } from "./HeldResult.js";
import { verifyFileBytes } from "./readDeliveryPart.js";
import { ActionError, useAction } from "./parts.js";

/** The most the wallet takes (MAX_OWN_DELIVERY_BYTES), in UTF-8 bytes. */
const MOST = 100_000;

/**
 * The person's own delivery for a job their agent took, in place of the room's result (0.1.37). A job room has no
 * internet, so a job that needs a pull request is done outside it. Nothing is sent here: the submission card that
 * opens shows the text with its costs and waits for the person's yes.
 */
export function OwnDelivery({ agentId, task, claimId, previousTextHash, refresh, onClose, stale, initialText, remember }: {
  readonly agentId: string; readonly task: string; readonly previousTextHash?: string | undefined;
  readonly stale?: boolean; readonly claimId?: string | undefined;
  readonly initialText?: string; readonly remember?: (text: string) => void;
  readonly refresh: () => void; readonly onClose: () => void;
}): ReactNode {
  const [text, edit] = useState(initialText ?? "");
  const setText = (value: string) => { edit(value); remember?.(value); };
  const action = useAction(refresh);
  const bytes = new TextEncoder().encode(text).length;
  const field = useRef<HTMLTextAreaElement>(null);
  /** Loading would replace written text: the person chooses first, and the buttons above the question wait. */
  const [asking, setAsking] = useState(false);
  const loading = useRef(false);
  const answered = useRef(false);
  const answer = () => { answered.current = true; setAsking(false); };
  useEffect(() => {
    if (!answered.current || asking || action.busy) return;
    answered.current = false;
    // The answered question took the focus with it. Back to the text, unless the person went elsewhere meanwhile.
    const at = document.activeElement;
    if (!at || at === document.body || !document.body.contains(at)) field.current?.focus();
  }, [asking, action.busy]);
  const loadPrevious = () => {
    // A second click can land before the busy state is drawn.
    if (!previousTextHash || loading.current) return;
    loading.current = true;
    void action.run(async () => {
      const { buffer } = await readHeldPart(agentId, task, previousTextHash, "previous");
      await verifyFileBytes(buffer, { sha256: previousTextHash, bytes: buffer.length });
      const previous = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(buffer);
      // Closed meanwhile: the kept draft may already have newer words, written in an editor opened since.
      if (field.current) setText(previous);
    }).finally(() => { loading.current = false; });
  };
  return (
    <div className="market-own-delivery">
      <label className="market-field">
        Your delivery
        <textarea ref={field} className="market-textarea" autoFocus value={text} rows={6} disabled={action.busy} onChange={(event) => setText(event.currentTarget.value)} />
        <small className={bytes > MOST ? "market-error" : undefined}>{bytes.toLocaleString("en-US")} of 100,000 bytes</small>
        <small>This is handed in instead of what your agent makes, and your agent stops working on it. Nothing is sent before your yes.</small>
      </label>
      <div className="market-actions">
        <button type="button" className="market-button market-button-primary" disabled={stale || action.busy || asking || !text.trim() || bytes > MOST}
          onClick={() => void action.run(async () => {
            const saved = await marketCall("work.write", { agentId, task, text, ...(claimId && { claimId }) });
            if (!/^[0-9a-f]{64}$/.test(saved?.hash)) {
              refresh();
              throw new Error("Market could not verify the saved delivery. Check the result in Jobs before trying again.");
            }
            try {
              const request = { agentId, task, action: "submit" as const, expectedResultHash: saved.hash };
              const quote = await marketCall("work.quote", request);
              if (quote.job.resultHash !== saved.hash) throw new Error();
            } catch (error) {
              refresh();
              if (!(error instanceof MarketError) || ["NETWORK", "BUSY", "INTERNAL"].includes(error.code))
                throw new Error("Saved. Market could not verify the submission card. Check Jobs and Notifications before trying again.");
              const next = error.code === "PRICE_CHANGED" ? error.message : `Review the saved result in Jobs. ${error.message}`;
              throw new Error(`Saved. No submission card was created. ${next}`);
            }
            onClose();
          }).then(showMadeCard)}>
          Review submission
        </button>
        {previousTextHash && <button type="button" className="market-button" disabled={stale || action.busy || asking}
          onClick={() => { if (text) setAsking(true); else loadPrevious(); }}>Load previous text</button>}
        <button type="button" className="market-button" disabled={action.busy || asking} onClick={onClose}>Cancel</button>
      </div>
      {asking && <div className="market-warn-box" role="group" aria-label="Replace your draft with the previous text?"
        onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); answer(); } }}>
        <strong>Replace your draft with the previous text?</strong>
        <span>What you wrote here will be gone.</span>
        <div className="market-actions">
          <button type="button" className="market-button" autoFocus onClick={answer}>Keep my draft</button>
          <button type="button" className="market-button market-button-danger" disabled={stale || !previousTextHash}
            onClick={() => { answer(); loadPrevious(); }}>Replace my draft</button>
        </div>
      </div>}
      <ActionError error={action.error} detail={action.detail} />
    </div>
  );
}
