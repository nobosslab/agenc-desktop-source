import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { GitComparison, GitFileDiff, GitLogEntry } from "../../../shared/gitPanel.js";
import type { TranscriptItem } from "../sessionProjection.js";
import { useSessionExtras } from "../turnExtras.js";
import { buildChatTurns, changesPart, type ChangedFile, type ChatTurn, type ChangesPart, type StepPart } from "../turnModel.js";
import { useOutsideTurns } from "../outsideTurns.js";
import { DiffView } from "./DiffView.js";
import { Select } from "./Select.js";
import { snapshotDiffLoader, timelineStepTitle } from "./TimelineWork.js";
import { changedFilePatch, filePatch, stepsByFile } from "./timeline/changesDiff.js";

const scopes = [
  { value: "turn", label: "this turn" }, { value: "call", label: "tool call" },
  { value: "uncommitted", label: "uncommitted" }, { value: "branch", label: "branch against base" },
  { value: "commit", label: "one commit" },
];
const noItems: readonly TranscriptItem[] = [];

export interface ReviewChat {
  readonly sessionId: string;
  readonly items: readonly TranscriptItem[];
  readonly outside: boolean;
}

export function GitDiffPane({ cwd, head, chat, running, children }: {
  cwd: string; head?: string | null; chat?: ReviewChat; running: boolean; children: ReactNode;
}) {
  const [scope, setScope] = useState("uncommitted");
  return <section className="gitp-section gitp-review" aria-label="Changes">
    <div className="gitp-section-head"><span>Changes</span>
      <Select ariaLabel="Diff scope" value={scope} options={scopes} onChange={setScope} /></div>
    {scope === "uncommitted" ? children : scope === "turn" || scope === "call" ?
      <TurnDiffs chat={chat} running={running} byCall={scope === "call"} /> :
      scope === "commit" ? <CommitDiffs key={`${cwd}:${head}`} cwd={cwd} /> :
      <HistoricalFiles key={head} cwd={cwd} />}
  </section>;
}

function CommitDiffs({ cwd }: { cwd: string }) {
  const [entries, setEntries] = useState<readonly GitLogEntry[]>([]);
  const [offset, setOffset] = useState(0);
  const [more, setMore] = useState(false);
  const [id, setId] = useState("");
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [retrying, setRetrying] = useState(false);
  useEffect(() => {
    let live = true;
    setMore(false);
    window.agenc.gitPanelLog(cwd, offset).then(page => {
      if (!live) return;
      // A commit made since the last page moves every row down, so this page can start with rows already shown.
      setEntries(old => offset === 0 ? page : [...old, ...page.filter(entry => !old.some(row => row.id === entry.id))]);
      setMore(page.length === 50);
      setError("");
    }).catch(() => { if (live) setError("Could not read commit history."); })
      .finally(() => { if (live) setRetrying(false); });
    return () => { live = false; };
  }, [cwd, offset, attempt]);
  const retry = () => {
    if (retrying) return;
    setRetrying(true);
    setAttempt(attempt + 1);
  };
  const commit = id || entries[0]?.id;
  return <>
    {entries.length > 0 && <Select ariaLabel="Commit to review" value={commit!} onChange={setId}
      options={entries.map(entry => ({ value: entry.id, label: entry.id.slice(0, 8) + " " + entry.subject }))} />}
    {/* Gone in the same step, so a quick second click cannot skip a page. */}
    {more && <button type="button" className="gitp-btn" onClick={() => { setMore(false); setOffset(offset + 50); }}>Older commits</button>}
    {error && <p className="gitp-note" role="status">{error}</p>}
    {/* aria-disabled, not disabled: the button keeps focus for another try. */}
    {error && <button type="button" className="gitp-btn" aria-disabled={retrying} onClick={retry}>{retrying ? "Retrying" : "Retry"}</button>}
    {commit ? <HistoricalFiles key={commit} cwd={cwd} commit={commit} /> : !error && <p className="gitp-note">No commits</p>}
  </>;
}

function HistoricalFiles({ cwd, commit }: { cwd: string; commit?: string }) {
  const [comparison, setComparison] = useState<GitComparison | null>(null);
  const [error, setError] = useState("");
  const [path, setPath] = useState("");
  useEffect(() => {
    let live = true;
    window.agenc.gitPanelComparison(cwd, commit ? { commit } : "branch").then(next => {
      if (live) setComparison(next);
    }).catch((e: Error) => { if (live) setError(e.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, "")); });
    return () => { live = false; };
  }, [cwd, commit]);
  if (!comparison) return <p className="gitp-note" role="status">{error || "Loading changes"}</p>;
  return <>
    <span className="review-revision">{comparison.label}</span>
    <Paths paths={comparison.paths} value={path} onChange={setPath} />
    {comparison.truncated && <p className="gitp-note">first 500 files</p>}
    {path && <HistoryPatch key={path} cwd={cwd} comparison={comparison} path={path} />}
  </>;
}

function HistoryPatch({ cwd, comparison, path }: { cwd: string; comparison: GitComparison; path: string }) {
  const [file, setFile] = useState<GitFileDiff | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    let live = true;
    window.agenc.gitPanelHistoryDiff(cwd, comparison.base, comparison.tip, path)
      .then(next => { if (live) setFile(next); }).catch(() => { if (live) setError(true); });
    return () => { live = false; };
  }, [cwd, comparison, path]);
  const patch = file && filePatch({ diff: file.diff }, path);
  return <Patch patch={patch} scope={comparison.label} waiting={!file && !error} binary={file?.binary} truncated={file?.truncated} />;
}

function Paths({ paths, value, onChange }: { paths: readonly string[]; value: string; onChange: (path: string) => void }) {
  if (!paths.length) return <p className="gitp-note">No changed files</p>;
  return <ul className="gitp-files">{paths.map(path => <li key={path}>
    <button type="button" className="gitp-file-btn review-path" aria-expanded={path === value}
      onClick={() => onChange(value === path ? "" : path)}>{path}</button>
  </li>)}</ul>;
}

function TurnDiffs({ chat, running, byCall }: { chat?: ReviewChat; running: boolean; byCall: boolean }) {
  const extras = useSessionExtras(chat?.sessionId, !!chat);
  const outside = useOutsideTurns(chat?.sessionId, chat?.outside === true, running, timelineStepTitle);
  const items = chat?.items ?? noItems;
  const turns = useMemo(() => outside?.turns ?? buildChatTurns(items, running, extras, { title: timelineStepTitle }), [outside, items, running, extras]);
  const [id, setId] = useState("");
  const turn = turns.find(turn => turn.id === id) ?? turns.at(-1);
  if (!turn) return <p className="gitp-note">No turns</p>;
  const options = turns.map((turn, i) => ({ value: turn.id, label: `Turn ${i + 1}${turn.user?.text ? " · " + turn.user.text.slice(0, 64) : ""}` })).reverse();
  return <>
    <Select ariaLabel="Turn to review" value={turn.id} options={options} onChange={setId} />
    {byCall ? <CallDiffs key={turn.id} turn={turn} /> :
      <PartFiles key={turn.id} part={turn.parts.find(part => part.type === "changes")}
        scope={`turn ${turn.id}`} sessionId={chat?.sessionId} />}
  </>;
}

export function changesForCall(source: ChatTurn["source"], step: StepPart, aggregate?: ChangesPart): ChangesPart | undefined {
  if (step.state !== "done") return undefined;
  const fromInput = () => changesPart(step.id, [{ ...step.item, toolName: step.tool }]) ?? undefined;
  if (aggregate?.from !== "tools") return fromInput();
  const links = stepsByFile(aggregate);
  if (!links.size && !aggregate.sectionSteps) return fromInput();
  const files = aggregate.files.filter(file => links.get(file.path)?.includes(step.id));
  if (!files.length) return undefined;
  // A different write may have hidden this file's turn diff. Core still has the selected call's own edit.
  const single = source === "core" ? fromInput() : undefined;
  if (!single) return { ...aggregate, files };
  const byPath = new Map(single.files.map(file => [file.path, file]));
  return { ...single, files: files.map(file => byPath.get(file.path) ?? file) };
}

function CallDiffs({ turn }: { turn: ChatTurn }) {
  const steps = turn.parts.filter(part => part.type === "step");
  const [id, setId] = useState("");
  const step = steps.find(step => step.id === id) ?? steps.at(-1);
  const aggregate = turn.parts.find(part => part.type === "changes");
  const part = useMemo(() => step && changesForCall(turn.source, step, aggregate), [turn.source, step, aggregate]);
  if (!step) return <p className="gitp-note">No tool calls</p>;
  return <>
    <Select ariaLabel="Tool call to review" value={step.id} onChange={setId}
      options={steps.map((s, i) => ({ value: s.id, label: `${i + 1}. ${s.title}${s.target ? " · " + s.target : ""}` }))} />
    <PartFiles key={step.id} part={part} scope={`call ${step.id}`} stepId={step.id} />
  </>;
}

function PartFiles({ part, scope, sessionId, stepId }: { part?: ChangesPart; scope: string; sessionId?: string; stepId?: string }) {
  const [path, setPath] = useState("");
  if (!part || part.skipped || !part.files.length) return <p className="gitp-note">No changes reported</p>;
  const selected = part.files.find(file => file.path === path);
  return <>
    <Paths paths={part.files.map(file => file.path)} value={path} onChange={setPath} />
    {selected && <TurnPatch key={path} part={part} file={selected} scope={scope} sessionId={sessionId} stepId={stepId} />}
  </>;
}

function TurnPatch({ part, file, scope, sessionId, stepId }: {
  part: ChangesPart; file: ChangedFile; scope: string; sessionId?: string; stepId?: string;
}) {
  const { path, binary } = file;
  const [fetched, setFetched] = useState<string | null | undefined>();
  const lazy = !binary && !part.diff && part.diffAvailable === true;
  useEffect(() => {
    if (!lazy) return;
    let live = true;
    const load = snapshotDiffLoader(sessionId, part);
    if (!load) { setFetched(null); return; }
    load(path).catch(() => null).then(text => { if (live) setFetched(text); });
    return () => { live = false; };
  }, [lazy, sessionId, part.turnId, path]);
  const patch = changedFilePatch({ ...part, diff: part.diff ?? fetched ?? undefined }, file, stepId);
  return <Patch patch={patch} scope={scope} binary={binary} waiting={lazy && fetched === undefined} truncated={part.diffTruncated} />;
}

function Patch({ patch, scope, binary, waiting, truncated }: { patch?: string | null; scope: string; binary?: boolean; waiting?: boolean; truncated?: boolean }) {
  return <div className="gitp-diff" aria-label="File diff">
    {patch ? <DiffView patch={patch} scope={scope} /> : <p className="gitp-note">{binary ? "Binary file" : waiting ? "Loading diff" : "Diff unavailable"}</p>}
    {truncated && <p className="gitp-note">Diff truncated</p>}
  </div>;
}
