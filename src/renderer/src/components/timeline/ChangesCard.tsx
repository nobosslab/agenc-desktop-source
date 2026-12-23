import { useEffect, useId, useMemo, useState } from "react";
import { StepRow } from "../ActivityGroup.js";
import { DiffView } from "../DiffView.js";
import { changedFilePatch, stepsByFile } from "./changesDiff.js";
import { approvalPath } from "../approvalPath.js";
import type { ChangesPart } from "./types.js";
import { motionEnabled } from "../../motion.js";
import type { ChatTurn } from "../../turnModel.js";

/** One file's diff text, asked for when the person opens the file. */
export type LoadFileDiff = (path: string) => Promise<string | null>;

type Loaded = { readonly state: "loading" } | { readonly state: "ready"; readonly diff: string | null };

function FileCalls({ file, part, turn }: { file: ChangesPart["files"][number]; part: ChangesPart; turn: ChatTurn }) {
  const ids = useMemo(() => new Set(file.stepIds ?? stepsByFile(part).get(file.path)), [file, part]);
  if (ids.size === 0) return null;
  const calls = turn.parts.filter(entry => entry.type === "step").flatMap((step, index) => ids.has(step.id)
    ? [<StepRow key={step.id} item={step.item} call={{ label: `Call ${index + 1} · ${step.title}`, tool: step.tool }} windowDiff />]
    : []);
  return calls.length > 0 ? <div className="tl-work-steps" role="group" aria-label={`Tool calls for ${file.path}`}>{calls}</div> : null;
}

export function ChangesCard({ part, turn, loadDiff, embedded = false, cwd }: {
  readonly part: ChangesPart;
  readonly turn?: ChatTurn;
  readonly loadDiff?: LoadFileDiff;
  readonly embedded?: boolean;
  readonly cwd?: string | undefined;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<Readonly<Record<string, Loaded>>>({});
  const panelId = useId();
  const selected = part.files.find(file => file.path === open);
  const lazy = part.diff === undefined && part.diffAvailable === true && loadDiff !== undefined;
  useEffect(() => {
    if (!lazy || selected === undefined || loaded[selected.path] !== undefined) return;
    const path = selected.path;
    setLoaded(current => ({ ...current, [path]: { state: "loading" } }));
    void loadDiff(path).catch(() => null).then(diff => {
      setLoaded(current => ({ ...current, [path]: { state: "ready", diff } }));
    });
  }, [lazy, selected, loaded, loadDiff]);
  const fetched = selected !== undefined ? loaded[selected.path] : undefined;
  const diff = lazy && fetched?.state === "ready" ? fetched.diff ?? undefined : part.diff;
  const patch = useMemo(() => selected && changedFilePatch({ diff }, selected), [diff, selected]);
  const waiting = lazy && selected !== undefined && fetched?.state !== "ready";
  // The chat look: no word on where the list came from, and plain words when it is not known.
  const look = motionEnabled();
  return <section className={embedded ? "tl-job-files" : "tl-part tl-changes"} aria-label="Changed files">
    {!embedded && <header className="tl-head"><strong>Changes</strong>{!look && <span className="tl-muted">{part.from === "tools" ? "from tool calls" : "from a workspace snapshot"}</span>}</header>}
    {part.skipped ? <p className="tl-empty">{look ? "Not known for this turn." : "The workspace snapshot was not available for this turn, so its changes are not known."}</p>
      : part.files.length === 0 ? <p className="tl-empty">No changed files reported.</p> : <ul className="tl-files">
      {part.files.map(file => <li key={file.path}><button type="button" className="tl-file" aria-expanded={open === file.path} aria-controls={panelId} onClick={() => setOpen(open === file.path ? null : file.path)}>
        <span className="tl-path" title={file.path}>{approvalPath(file.path, cwd)}</span><span className="tl-muted">{file.op}</span>
        {file.binary ? <span className="tl-muted">binary</span> : file.linesUnknown ? null : <>
          <span className="tl-added" aria-label={`${file.added} ${file.added === 1 ? "line" : "lines"} added`}>+{file.added}</span>
          <span className="tl-removed" aria-label={`${file.removed} ${file.removed === 1 ? "line" : "lines"} removed`}>−{file.removed}</span>
        </>}
      </button></li>)}
    </ul>}
    {part.note ? <p className="tl-muted tl-changes-note">{part.note}</p> : null}
    {selected ? <div id={panelId} className="tl-diff" role="region" aria-label={`Diff for ${selected.path}`}>
      {look && turn && part.from === "tools" && <FileCalls key={selected.path} file={selected} part={part} turn={turn} />}
      {patch ? <DiffView patch={patch} windowed scope={part.id} />
        : waiting ? <p className="tl-empty">Loading the diff.</p>
        : selected.binary ? <p className="tl-empty">A binary file has no text diff.</p>
        : <p className="tl-empty">{part.diffTruncated ? "Diff not available for this file: the turn's diff was too long." : "Diff not available for this file."}</p>}
    </div> : null}
  </section>;
}
