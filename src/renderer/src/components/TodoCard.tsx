/**
 * The agent's own task list, as it writes it. The runtime's TodoWrite tool
 * carries the whole list on every call, so the newest call is the current
 * state and earlier ones are history: one card, rewritten in place, rather
 * than a log of every revision.
 */

import { useEffect, useState, type ReactNode } from "react";

export type TodoStatus = "pending" | "in_progress" | "completed";

export interface Todo {
  readonly content: string;
  readonly status: TodoStatus;
  /** Present-tense form the runtime uses while a task runs. */
  readonly activeForm?: string;
}

/** TodoWrite's input, read defensively: it crosses the daemon as JSON. */
export function todosFrom(input: unknown): readonly Todo[] {
  if (input === null || typeof input !== "object") return [];
  const list = (input as { todos?: unknown }).todos;
  if (!Array.isArray(list)) return [];
  return list.flatMap((entry) => {
    if (entry === null || typeof entry !== "object") return [];
    const record = entry as Record<string, unknown>;
    const content = record.content;
    const status = record.status;
    if (typeof content !== "string" || content.length === 0) return [];
    return [
      {
        content,
        status:
          status === "completed" || status === "in_progress"
            ? status
            : "pending",
        ...(typeof record.activeForm === "string"
          ? { activeForm: record.activeForm }
          : {}),
      },
    ];
  });
}

/**
 * The list as it stands: TodoWrite carries the whole thing on every call,
 * so the newest call is the current state and the earlier ones are history.
 */
const PLANNING_TOOLS = new Set(["TodoWrite", "TaskCreate", "TaskUpdate"]);

const TODO_STATUSES: readonly TodoStatus[] = [
  "pending",
  "in_progress",
  "completed",
];

function todoStatusFrom(value: unknown): TodoStatus | undefined {
  return typeof value === "string" &&
    (TODO_STATUSES as readonly string[]).includes(value)
    ? (value as TodoStatus)
    : undefined;
}

/**
 * The task list is event-sourced, not a single snapshot: TodoWrite
 * replaces it wholesale, TaskCreate appends one row, and TaskUpdate
 * patches (or deletes) by task id — models drive whichever surface they
 * were given, so the card must understand all three or a list created
 * with TaskCreate stays frozen at zero forever.
 */
export function latestTodos(
  items: readonly {
    readonly kind: string;
    readonly toolName?: string;
    readonly input?: unknown;
    readonly output?: string;
    readonly acceptedAnswer?: boolean;
  }[],
): readonly Todo[] {
  type Row = { id?: string; todo: Todo };
  let rows: Row[] = [];
  for (const item of items) {
    if (item.kind !== "tool") continue;
    // The card reads a call's arguments, not the runtime's answer, so a
    // rejected write used to land here as fact: a final TodoWrite the
    // runtime refused (an empty activeForm is enough) struck every row
    // through and took the card away while the real list was unfinished.
    // Only a call the runtime answered, without an error, moves the list.
    // "done" is not that answer: a turn that stops or fails marks every
    // call still running as done, with no result.
    if (item.acceptedAnswer !== true) continue;
    if (item.toolName === "TodoWrite") {
      rows = todosFrom(item.input).map((todo) => ({ todo }));
      continue;
    }
    const input =
      typeof item.input === "object" && item.input !== null
        ? (item.input as Record<string, unknown>)
        : undefined;
    if (item.toolName === "TaskCreate") {
      const content =
        typeof input?.subject === "string" && input.subject.length > 0
          ? input.subject
          : typeof input?.description === "string"
            ? input.description
            : undefined;
      if (content === undefined) continue;
      const id = /#(\d+)/u.exec(item.output ?? "")?.[1];
      rows.push({
        ...(id !== undefined ? { id } : {}),
        todo: {
          content,
          status: todoStatusFrom(input?.status) ?? "pending",
          ...(typeof input?.activeForm === "string"
            ? { activeForm: input.activeForm }
            : {}),
        },
      });
      continue;
    }
    if (item.toolName === "TaskUpdate") {
      const taskId =
        typeof input?.taskId === "string" || typeof input?.taskId === "number"
          ? String(input.taskId)
          : undefined;
      const row =
        (taskId !== undefined
          ? rows.find((candidate) => candidate.id === taskId)
          : undefined) ??
        (typeof input?.subject === "string"
          ? rows.find((candidate) => candidate.todo.content === input.subject)
          : undefined);
      if (row === undefined) continue;
      if (input?.status === "deleted") {
        rows = rows.filter((candidate) => candidate !== row);
        continue;
      }
      row.todo = {
        content:
          typeof input?.subject === "string" && input.subject.length > 0
            ? input.subject
            : row.todo.content,
        status: todoStatusFrom(input?.status) ?? row.todo.status,
        ...(typeof input?.activeForm === "string"
          ? { activeForm: input.activeForm }
          : row.todo.activeForm !== undefined
            ? { activeForm: row.todo.activeForm }
            : {}),
      };
    }
  }
  return rows.map((row) => row.todo);
}

/**
 * Whether the list belongs to the work that is running now.
 *
 * A card from earlier work is history: without this, asking anything unrelated
 * lit the old card up again, as if its last step had gone back to work. Three
 * things decide it, in this order.
 *
 * A turn ending or failing after the write is proof the work it belonged to is
 * over, and it outranks every identity, because the session's own idea of the
 * running turn can be behind what the transcript already shows. It is proof
 * about the work it names, though: a transcript interleaves turns, so one
 * turn's ending can land after another turn's rows while that turn runs on. A
 * prompt is not that proof at all: one can be committed while the turn it will
 * follow is still streaming, and pausing there would stop a list its own turn
 * is still writing.
 *
 * Otherwise identity decides, and the operation is the identity that is always
 * there: a turn is not named until the daemon names it, and a call can be made
 * and answered before that, so comparing turns alone pauses a list its own
 * prompt is still writing. The turn is the fallback for rows carrying no
 * operation, and work this write cannot be matched to is work it is not part of.
 *
 * With nothing named on either side the transcript is all there is, so the
 * write stands until a prompt or an ending follows it.
 */
export function checklistWrittenInLatestTurn(
  items: readonly {
    readonly kind: string;
    readonly toolName?: string;
    readonly acceptedAnswer?: boolean;
    readonly turnId?: string;
    readonly operationId?: string;
  }[],
  active: { readonly turnId?: string; readonly operationId?: string } = {},
): boolean {
  interface Work {
    readonly turnId?: string;
    readonly operationId?: string;
  }
  const names = (work: Work): boolean =>
    work.turnId !== undefined || work.operationId !== undefined;
  /**
   * Whether two rows name the same work, by whichever identity both carry.
   * When they carry different ones, the session can still join them: it knows
   * the turn and the operation of the work it is on, and a row naming either
   * of those names that work. A call answered before its turn was named and
   * the marker that later ended that turn are the case this exists for.
   */
  const joinsActive = (work: Work): boolean =>
    (work.operationId !== undefined && work.operationId === active.operationId) ||
    (work.turnId !== undefined && work.turnId === active.turnId);
  const sameWork = (one: Work, other: Work): boolean => {
    if (one.operationId !== undefined && other.operationId !== undefined) {
      return one.operationId === other.operationId;
    }
    if (one.turnId !== undefined && other.turnId !== undefined) {
      return one.turnId === other.turnId;
    }
    return names(active) && joinsActive(one) && joinsActive(other);
  };

  /* The newest accepted planning write: the list the card is showing. */
  let owner: Work | undefined;
  /* A turn ended or failed after that write. */
  let ended = false;
  /* Not even a prompt has followed it. */
  let open = false;
  /* Work named by some row after that write. */
  let after: Work | undefined;
  for (const item of items) {
    if (
      item.kind === "tool" &&
      item.acceptedAnswer === true &&
      PLANNING_TOOLS.has(item.toolName ?? "")
    ) {
      owner = { turnId: item.turnId, operationId: item.operationId };
      ended = false;
      open = true;
      after = undefined;
      continue;
    }
    if (item.kind === "turn-result" || item.kind === "error") {
      // A transcript interleaves turns: a marker saying something ended can
      // sit after rows from a turn that is still running. It ends this list
      // only when it is this list's work that ended, or when it names no work
      // at all, which is the older transcript that has nothing else to go on.
      // Endings accumulate: once the list's own work has been shown to end, a
      // later marker for something else cannot reopen it.
      if (!ended) {
        ended =
          owner === undefined || !names(item) || !names(owner)
            ? true
            : sameWork(owner, item);
      }
      open = false;
      continue;
    }
    if (item.kind === "user") {
      open = false;
      continue;
    }
    if (names(item)) after = { turnId: item.turnId, operationId: item.operationId };
  }
  if (owner === undefined || ended) return false;
  for (const other of [active, after]) {
    if (other === undefined || !names(other)) continue;
    if (!names(owner)) return false;
    return sameWork(owner, other);
  }
  return open;
}

const stroke = {
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.4,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
};

function StatusMark({
  status,
  paused = false,
}: {
  readonly status: TodoStatus;
  readonly paused?: boolean;
}): ReactNode {
  if (status === "in_progress" && paused) {
    // The turn ended without closing this step. It is not running, and the
    // live mark said it was: a hollow ring with a bar reads as "stopped
    // here", which is what actually happened.
    return (
      <svg viewBox="0 0 14 14" width="13" height="13" aria-hidden="true">
        <circle cx="7" cy="7" r="5.4" {...stroke} />
        <path d="M4.8 7h4.4" {...stroke} />
      </svg>
    );
  }
  if (status === "completed") {
    // A filled disc, not a check: the row is already struck through and
    // dimmed, and a second "done" glyph was one signal too many.
    return (
      <svg viewBox="0 0 14 14" width="13" height="13" aria-hidden="true">
        <circle cx="7" cy="7" r="5.4" fill="currentColor" stroke="none" />
      </svg>
    );
  }
  if (status === "in_progress") {
    return (
      <svg viewBox="0 0 14 14" width="13" height="13" aria-hidden="true">
        <circle cx="7" cy="7" r="5.4" {...stroke} />
        <circle cx="7" cy="7" r="2.4" fill="currentColor" stroke="none" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 14 14" width="13" height="13" aria-hidden="true">
      <circle cx="7" cy="7" r="5.4" {...stroke} />
    </svg>
  );
}

/** The tasks still to do, paused ones included, as a Markdown checklist in list order. */
export function remainingChecklist(todos: readonly Todo[]): string {
  return todos
    .filter((todo) => todo.status !== "completed")
    .map(({ content }) => {
      // A line break would end the item, and could start one nobody wrote.
      const line = /[\r\n]/u.test(content)
        ? content.split(/[\r\n]+/u).map((part) => part.trim()).filter((part) => part !== "").join(" ")
        : content;
      return `- [ ] ${line}`;
    })
    .join("\n");
}

function CopyRemaining({ todos }: { readonly todos: readonly Todo[] }): ReactNode {
  const [state, setState] = useState<"idle" | "copying" | "done">("idle");
  const [result, setResult] = useState("");
  useEffect(() => {
    if (state !== "done") return;
    const timer = window.setTimeout(() => setState("idle"), 1600);
    return () => window.clearTimeout(timer);
  }, [state]);

  const copy = async (): Promise<void> => {
    if (state === "copying") return;
    // The list can move on during the write, so the count is of what was copied.
    const count = todos.filter((todo) => todo.status !== "completed").length;
    setState("copying");
    try {
      await window.agenc.clipboardWrite(remainingChecklist(todos));
      setResult(`Copied ${count} task${count === 1 ? "" : "s"}`);
    } catch {
      setResult("Could not copy");
    }
    setState("done");
  };

  return (
    <>
      <button
        type="button"
        className="todo-card-copy"
        title="Copy unfinished tasks as a Markdown checklist"
        aria-disabled={state === "copying"}
        onClick={() => void copy()}
      >
        {state === "idle" ? "Copy remaining" : state === "copying" ? "Copying…" : result}
      </button>
      <span className="visually-hidden" role="status">
        {state === "done" ? result : ""}
      </span>
    </>
  );
}

export function TodoCard({
  todos,
  open,
  working = false,
  onToggle,
}: {
  readonly todos: readonly Todo[];
  /** Owned by the pane: what is queued decides how much room this gets. */
  readonly open: boolean;
  /** A turn is running: the collapsed header shows a live pulse. */
  readonly working?: boolean;
  readonly onToggle: () => void;
}): ReactNode {
  if (todos.length === 0) return null;
  const done = todos.filter((todo) => todo.status === "completed").length;
  /*
   * A finished list has nothing left to tell anyone, and it was sitting on
   * the input through the next turn. The card is for work in flight: when
   * the last task is struck through, it goes.
   */
  if (done === todos.length) return null;
  /*
   * A plan that never moved, on a turn that is over, is not progress to
   * read — it is a dead card parked on the composer. A turn that died after
   * writing its list left "0 out of 4 tasks completed" on screen for good.
   * Partial progress still shows while idle: that IS worth seeing before
   * the next message.
   */
  const started =
    done > 0 || todos.some((todo) => todo.status === "in_progress");
  if (!working && !started) return null;

  /*
   * Every task stays while the list is live, finished ones struck through:
   * seeing what is already done is how you read progress at a glance, and
   * a row that vanishes takes that with it. The whole card goes when the
   * last one lands — that is above, where a finished list returns null.
   */
  const remaining = todos.map((todo, index) => ({ todo, index }));

  return (
    <div
      className={`todo-card ${open ? "" : "collapsed"}${working ? " working" : ""}`}
    >
      <div className="todo-card-bar">
        <button
          className="todo-card-head"
          onClick={onToggle}
          aria-expanded={open}
          title={open ? "Hide the tasks" : "Show the tasks"}
        >
          <span className="todo-card-title">
            {/* Keyed on the value: a new count remounts the span, and the CSS
                slides it in from below — progress ticks upward, visibly. */}
            <span className="todo-count" key={done}>
              {done}
            </span>{" "}
            out of {todos.length} task{todos.length === 1 ? "" : "s"} completed
          </span>
          <span className="todo-card-toggle">
            <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
              <path d={open ? "M4 9.8 8 5.8l4 4" : "M4 6.2 8 10.2l4-4"} {...stroke} />
            </svg>
          </span>
        </button>
        <CopyRemaining todos={todos} />
      </div>
      {/* Kept mounted so opening and closing is a height the browser can
          animate, rather than a row of content appearing from nowhere. */}
      <div className="todo-card-body">
        <div className="todo-card-body-inner">
          <ol className="todo-list">
            {remaining.map(({ todo, index }) => (
              <li
                className={`todo-row ${todo.status}${
                  !working && todo.status === "in_progress" ? " paused" : ""
                }`}
                key={`${index}-${todo.content}`}
              >
                {/* The status mark already carries the row's meaning; a
                    number beside it was noise, not order anyone follows. */}
                <span className="todo-mark">
                  <StatusMark
                    status={todo.status}
                    paused={!working && todo.status === "in_progress"}
                  />
                </span>
                <span className="todo-text">{todo.content}</span>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </div>
  );
}
