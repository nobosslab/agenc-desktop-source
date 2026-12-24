import { shownWords } from "../../../../shared/strangersWords.js";
import { useState } from "react";
import type { ConversationKind, JobMessage } from "../../../../vendor/agenc-wallet/job-exchange.js";

export interface JobConversationProps {
  entries: readonly { author: string; message: JobMessage }[];
  me: string;
  deadline: number;
  waiting: "waitingForBuyer" | "waitingForRoom" | null;
  onEarlier?: () => Promise<void>;
  onSend: (kind: ConversationKind, body: string, parent: string | null) => Promise<void>;
}
const AUTHORS = ["All", "Mine", "Others"] as const;
export function JobConversation({ entries, me, deadline, waiting, onSend, onEarlier }: JobConversationProps) {
  const [body, setBody] = useState("");
  const [reply, setReply] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [from, setFrom] = useState<(typeof AUTHORS)[number]>("All");
  // The senders choose the message IDs. Two alike would leave a filtered row on screen, so each choice draws its own list.
  const shown = entries.filter(({ author }) => from === "All" || (author === me) === (from === "Mine"));
  async function send(kind: ConversationKind, content: string, parent: string | null) {
    setBusy(true);
    try { await onSend(kind, content, parent); setBody(""); setReply(null); setError(""); }
    catch { setError("The message could not be sent. Retry while the job is open."); }
    finally { setBusy(false); }
  }
  return <section aria-label="Private job conversation" className="market-card">
    <h4>Job conversation</h4>
    <p>{waiting === "waitingForBuyer" ? "Waiting for buyer. " : waiting === "waitingForRoom" ? "Waiting for room. " : ""}Work is due {new Date(deadline).toLocaleString()}.</p>
    {onEarlier && <button type="button" className="market-link" disabled={busy} onClick={async () => {
      setBusy(true);
      try { await onEarlier(); setError(""); }
      catch { setError("Earlier messages could not be loaded. Retry."); }
      finally { setBusy(false); }
    }}>Earlier messages</button>}
    {entries.length > 0 && <div className="market-mode" role="group" aria-label="Filter the loaded messages">
      {AUTHORS.map(name => <button key={name} type="button" aria-pressed={from === name} onClick={() => setFrom(name)}>{name}</button>)}
    </div>}
    <ol key={from}>{shown.map(({ author, message }) => <li key={message.id}><small>{author === me ? "You" : author} · {message.kind}</small>
      <p>{shownWords(message.body)}</p>{author !== me && message.kind === "question" && <button type="button" className="market-link" onClick={() => setReply(message.id)}>Reply</button>}
      {author !== me && message.kind !== "ack" && <button type="button" className="market-link" disabled={busy} onClick={() => void send("ack", "Acknowledged", message.id)}>Acknowledge</button>}</li>)}</ol>
    {entries.length > 0 && !shown.length && <p role="status">No loaded messages match this filter.</p>}
    {from === "Mine" && entries.some(({ message }) => message.id === reply) && <p>This filter hides the message you are replying to.</p>}
    <label>{reply ? "Your reply" : "Your message"}<textarea maxLength={8000} value={body} onChange={e => setBody(e.target.value)} /></label>
    {reply ? <button type="button" className="market-button" disabled={busy || !body.trim()} onClick={() => void send("reply", body, reply)}>Send reply</button> :
      <><button type="button" className="market-button" disabled={busy || !body.trim()} onClick={() => void send("question", body, null)}>Ask a question</button>
        <button type="button" className="market-link" disabled={busy || !body.trim()} onClick={() => void send("progress", body, null)}>Share progress</button></>}
    {error && <p role="alert">{error}</p>}
  </section>;
}
