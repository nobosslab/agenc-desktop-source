import { useId, useLayoutEffect, useRef, useState } from "react";
import { discardWhisperTranscript, dismissWhisperError, isWhisperAvailable, isWhisperPreview,
  retryWhisperTranscript, useWhisperMode } from "../whisperMode.js";
import "./whisper-recovery.css";

/** The saved message stays visible at its point of use, not behind Settings. */
export function WhisperRecovery() {
  const { unsentText, canRetryUnsent, unsentDeliveryUncertain, error } = useWhisperMode();
  const id = useId();
  const transcript = useRef<HTMLTextAreaElement>(null);
  const copyAttempt = useRef(0);
  const [copied, setCopied] = useState<boolean | null>(null);
  useLayoutEffect(() => {
    setCopied(null);
    // A later message can have the same words. Retire the pending copy on replacement or unmount.
    return () => { copyAttempt.current++; };
  }, [unsentText]);
  if (!isWhisperAvailable() || isWhisperPreview() || (!unsentText && !error)) return null;
  if (!unsentText) return <div className="session-notice error" role="alert">
    {/* The words without the error's class name ("AgencRpcError: ..."); the whole text on hover. */}
    <span className="session-notice-text" title={error ?? undefined}>{(error ?? "").replace(/^[A-Za-z]*Error:\s*/, "")}</span>
    <button type="button" className="btn-secondary" onClick={dismissWhisperError}>Dismiss</button>
  </div>;
  const copy = async () => {
    const attempt = ++copyAttempt.current;
    setCopied(null);
    try {
      await navigator.clipboard.writeText(unsentText);
      if (attempt === copyAttempt.current) setCopied(true);
    } catch {
      if (attempt !== copyAttempt.current || !transcript.current) return;
      transcript.current.focus();
      transcript.current.select();
      setCopied(false);
    }
  };
  return <section className="whisper-recovery" aria-labelledby={id}>
    <label id={id} htmlFor={`${id}-text`}>{unsentDeliveryUncertain ? "Voice message delivery unconfirmed" : "Unsent voice message"}</label>
    {unsentDeliveryUncertain && <p role="alert">Check the original chat before sending again.</p>}
    <textarea ref={transcript} id={`${id}-text`} readOnly value={unsentText} rows={2} />
    <div className="whisper-recovery-actions">
      <button type="button" className="btn-secondary" disabled={!canRetryUnsent}
        title={canRetryUnsent ? "Send to the original chat without restarting the microphone" : "Retry is only available after a confirmed refusal in the original chat connection"}
        onClick={retryWhisperTranscript}>Retry send</button>
      <button type="button" className="btn-secondary" onClick={copy}>Copy text</button>
      <button type="button" className="btn-secondary" onClick={discardWhisperTranscript}>Discard</button>
      {copied !== null && <span role="status">{copied ? "Copied" : "Copy the selected text manually."}</span>}
    </div>
  </section>;
}
