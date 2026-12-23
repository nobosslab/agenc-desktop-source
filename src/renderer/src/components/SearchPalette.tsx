/**
 * Session search: a centered command-palette popup. Type to filter by
 * title or folder, arrows to move, Enter to open, Esc to close.
 */

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useBrowserSuspension } from "../useBrowserSuspension.js";

import type { SessionInfo } from "../../../shared/types.js";
import { sessionLabel } from "../store.js";
import { displayTitle, isLeakedPrefixTitle } from "../sessionMeta.js";
import type { SessionMetaMap } from "../sessionMeta.js";

export function SearchPalette({
  models, onPickModel,
  sessions,
  sessionMeta,
  onPick,
  onClose,
}: {
  readonly models?: readonly { id: string; label: string }[];
  readonly onPickModel?: (id: string) => void;
  readonly sessions: readonly SessionInfo[];
  readonly sessionMeta: SessionMetaMap;
  readonly onPick: (session: SessionInfo) => void;
  readonly onClose: () => void;
}): ReactNode {
  useBrowserSuspension(true);
  const [query, setQuery] = useState("");
  const [highlight, setHighlight] = useState(0);

  const labelOf = (session: SessionInfo): string => {
    const title = sessionMeta[session.sessionId]?.title;
    return title !== undefined && !isLeakedPrefixTitle(title)
      ? displayTitle(title)
      : sessionLabel(session);
  };

  const results = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const matches = (session: SessionInfo): boolean =>
      needle.length === 0 ||
      labelOf(session).toLowerCase().includes(needle) ||
      (session.cwd ?? "").toLowerCase().includes(needle);
    // Archived sessions are still findable, just ranked behind the sessions
    // the user has not tucked away, so an active chat never loses its spot
    // to one that was deliberately hidden.
    const active: SessionInfo[] = [];
    const archived: SessionInfo[] = [];
    for (const session of sessions) {
      if (!matches(session)) continue;
      (sessionMeta[session.sessionId]?.archived === true ? archived : active).push(
        session,
      );
    }
    return [...active, ...archived].slice(0, 8);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, sessions, sessionMeta]);

  const needle = query.trim().toLowerCase();
  const modelResults = needle ? models?.filter(model => model.id.toLowerCase().includes(needle) || model.label.toLowerCase().includes(needle)).slice(0, 8) ?? [] : [];
  const count = results.length + modelResults.length;

  useEffect(() => {
    setHighlight(0);
  }, [query]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      // While an input method is composing, Escape cancels its text, not the palette.
      if (event.key === "Escape" && !event.isComposing) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return createPortal(
    <div className="overlay search-overlay" onClick={onClose}>
      <div className="search-box" onClick={(event) => event.stopPropagation()}>
        <svg
          className="search-glass"
          viewBox="0 0 16 16"
          width="15"
          height="15"
          aria-hidden="true"
        >
          <circle
            cx="7"
            cy="7"
            r="4.6"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
          />
          <path
            d="m10.6 10.6 3 3"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
        <input
          autoFocus
          type="text"
          placeholder={models ? "search chats and models" : "search sessions ..."}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            // Enter and the arrows belong to the input method until it is done.
            if (event.nativeEvent.isComposing) return;
            if (event.key === "ArrowDown") {
              event.preventDefault();
              setHighlight((h) => Math.min(h + 1, count - 1));
            } else if (event.key === "ArrowUp") {
              event.preventDefault();
              setHighlight((h) => Math.max(h - 1, 0));
            } else if (event.key === "Enter") {
              const picked = results[highlight];
              if (picked !== undefined) {
                onPick(picked);
                onClose();
              } else {
                const model = modelResults[highlight - results.length];
                if (model) { onPickModel?.(model.id); onClose(); }
              }
            }
          }}
        />
        <div className="search-results">
          {count === 0 && (
            <div className="search-empty">{models ? "No matches" : "No sessions match"}</div>
          )}
          {results.map((session, index) => {
            const archived = sessionMeta[session.sessionId]?.archived === true;
            return (
              <button
                key={session.sessionId}
                className={`search-row ${index === highlight ? "hot" : ""}`}
                onMouseEnter={() => setHighlight(index)}
                onClick={() => {
                  onPick(session);
                  onClose();
                }}
              >
                <span className="dot" />
                <span className="search-title">{labelOf(session)}</span>
                {archived && <span className="archived-tag">Archived</span>}
                <span className="search-sub">
                  {(session.cwd ?? "").split("/").filter(Boolean).pop() ?? ""}
                </span>
              </button>
            );
          })}
          {modelResults.map((model, index) => <button key={model.id}
            className={`search-row ${index + results.length === highlight ? "hot" : ""}`}
            onMouseEnter={() => setHighlight(index + results.length)} onClick={() => { onPickModel?.(model.id); onClose(); }}>
            <span className="search-title">{model.label}</span><span className="search-sub">model</span>
          </button>)}
        </div>
      </div>
    </div>,
    document.body,
  );
}
