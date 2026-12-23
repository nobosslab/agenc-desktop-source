/**
 * The per-session options menu (rename, pin, fork, archive, delete) and the
 * small text prompt two of its items open. Shared by the sidebar rows and
 * the panel header's dots button so both offer the same actions.
 */

import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { timelineEnabled } from "../timeline.js";

import { ChatDialog, ModalOverlay } from "./ModalOverlay.js";

import type { SessionInfo } from "../../../shared/types.js";
import {
  displayTitle,
  isLeakedPrefixTitle,
  renamedTitle,
  type SessionMeta,
} from "../sessionMeta.js";
import { sessionLabel } from "../store.js";
import {
  ArchiveIcon,
  BranchIcon,
  FolderArrowIcon,
  GroupIcon,
  MoveDownIcon,
  MoveUpIcon,
  PencilIcon,
  PinIcon,
  TrashIcon,
} from "./ActionIcons.js";

export const SESSION_MENU_ID = "session-options-menu";

export function TextPrompt({
  title,
  placeholder,
  initial,
  onSave,
  onClose,
}: {
  readonly title: string;
  readonly placeholder: string;
  readonly initial: string;
  readonly onSave: (value: string) => void;
  readonly onClose: () => void;
}): ReactNode {
  const [value, setValue] = useState(initial);
  const look = timelineEnabled();
  const content = (
    <div
      className="dialog secret-dialog"
      onClick={(event) => event.stopPropagation()}
    >
      <h2>{title}</h2>
      <input
        className="secret-input"
        style={{ fontFamily: "var(--sans)", letterSpacing: "-0.084px" }}
        type="text"
        autoFocus
        aria-label={look ? title : undefined}
        placeholder={placeholder}
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || event.keyCode === 229) {
            // The key belongs to the input method. Escape must not cancel the native dialog
            // or close something behind it.
            if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); }
            return;
          }
          if (event.key === "Enter") {
            onSave(value.trim());
            onClose();
          }
          if (!look && event.key === "Escape") onClose();
        }}
      />
      <div className="dialog-actions">
        <button className="btn-secondary" onClick={onClose}>
          Cancel
        </button>
        <button
          className="btn-primary"
          onClick={() => {
            onSave(value.trim());
            onClose();
          }}
        >
          Save
        </button>
      </div>
    </div>
  );
  return look ? <ChatDialog className="overlay" label={title} onClose={onClose}>{content}</ChatDialog>
    : <ModalOverlay className="overlay" onClick={onClose}>{content}</ModalOverlay>;
}

/** Where the menu hangs: from a row's left edge, or from a button's right. */
export type MenuAnchor =
  | { readonly top: number; readonly left: number }
  | { readonly top: number; readonly right: number };

function focusSessionMenuItem(
  menu: HTMLElement,
  direction: "first" | "last" | "next" | "previous",
): void {
  const items = [
    ...menu.querySelectorAll<HTMLElement>(
      '[role="menuitem"], [role="menuitemcheckbox"]',
    ),
  ];
  if (items.length === 0) return;
  const current = items.indexOf(document.activeElement as HTMLElement);
  const index =
    direction === "first"
      ? 0
      : direction === "last"
        ? items.length - 1
        : direction === "next"
          ? (current + 1 + items.length) % items.length
          : (current - 1 + items.length) % items.length;
  items[index]?.focus();
}

type PromptState = "rename" | "group" | null;

/**
 * A chat row's title: its first line, whole. The chat look fades a long one out at the row's edge
 * (look/lead.css) instead of cutting it with "…" (product decision, 2026-11-18); 120 characters is only a guard.
 */
function shortChatTitle(title: string): string {
  const line = title.trim().split(/\r?\n/, 1)[0] ?? "";
  return Array.from(line).slice(0, 120).join("");
}

export function sessionRowTitle(session: SessionInfo, meta: SessionMeta | undefined, compact: boolean) {
  const fullTitle =
    meta?.title !== undefined && !isLeakedPrefixTitle(meta.title)
      ? displayTitle(meta.title)
      : (compact && (session.title || session.objective)) || sessionLabel(session);
  const label = compact ? shortChatTitle(fullTitle) : fullTitle;
  return { fullTitle, label };
}

export function SessionMenu({
  session,
  running,
  meta,
  anchor,
  trigger,
  startRenaming,
  onMetaChange,
  onForkSession,
  onTerminateSession,
  onMove,
  onClose,
}: {
  readonly session: SessionInfo;
  readonly running: boolean;
  readonly meta: SessionMeta | undefined;
  readonly anchor: MenuAnchor;
  readonly trigger: HTMLElement;
  readonly startRenaming?: boolean;
  readonly onMetaChange: (sessionId: string, patch: SessionMeta) => void;
  readonly onForkSession: (session: SessionInfo) => void;
  readonly onTerminateSession: (session: SessionInfo) => void;
  /** Reordering only means something inside the sidebar's own list. */
  readonly onMove?: (session: SessionInfo, direction: -1 | 1) => void;
  readonly onClose: () => void;
}): ReactNode {
  const [deleting, setDeleting] = useState(false);
  const [prompt, setPrompt] = useState<PromptState>(startRenaming ? "rename" : null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const { label: menuLabel } = sessionRowTitle(session, meta, timelineEnabled());

  useEffect(() => {
    if (prompt !== null || deleting) return;
    const focusFrame = window.requestAnimationFrame(() => {
      const menu = menuRef.current;
      if (menu !== null) focusSessionMenuItem(menu, "first");
    });
    let dismissed = false;
    const dismiss = (): void => {
      if (dismissed) return;
      dismissed = true;
      onCloseRef.current();
    };
    const onPointerDown = (event: MouseEvent): void => {
      if (
        !dismissed &&
        menuRef.current !== null &&
        event.target instanceof Node &&
        !menuRef.current.contains(event.target) &&
        !trigger.contains(event.target) &&
        !event.composedPath().includes(menuRef.current) &&
        !event.composedPath().includes(trigger)
      ) {
        dismiss();
      }
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      const menu = menuRef.current;
      if (menu === null) return;
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
        window.requestAnimationFrame(() => trigger.focus());
        return;
      }
      if (event.key === "Tab") {
        if (timelineEnabled()) trigger.focus();
        onCloseRef.current();
        return;
      }
      const direction =
        event.key === "ArrowDown"
          ? "next"
          : event.key === "ArrowUp"
            ? "previous"
            : event.key === "Home"
              ? "first"
              : event.key === "End"
                ? "last"
                : null;
      if (direction !== null) {
        event.preventDefault();
        focusSessionMenuItem(menu, direction);
      }
    };
    // Capture survives unrelated stopPropagation; click also covers keyboard
    // activation. Exclude the trigger so its own toggle remains authoritative.
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("mousedown", onPointerDown, true);
    window.addEventListener("click", onPointerDown, true);
    window.addEventListener("blur", dismiss);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.cancelAnimationFrame(focusFrame);
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("mousedown", onPointerDown, true);
      window.removeEventListener("click", onPointerDown, true);
      window.removeEventListener("blur", dismiss);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [prompt, deleting, trigger]);

  const estimatedMenuHeight = onMove === undefined ? 232 : 288;
  const position =
    "left" in anchor
      ? {
          top: Math.max(
            8,
            Math.min(anchor.top, window.innerHeight - estimatedMenuHeight - 8),
          ),
          left: anchor.left,
        }
      : {
          top: Math.max(
            8,
            Math.min(anchor.top, window.innerHeight - estimatedMenuHeight - 8),
          ),
          right: anchor.right,
        };

  return (
    <>
      {prompt === null && !deleting &&
        createPortal(
          <div
            className="session-menu session-actions-menu"
            id={SESSION_MENU_ID}
            ref={menuRef}
            role="menu"
            aria-label={`Session options for ${menuLabel}`}
            style={position}
          >
            <button
              className="cwd-menu-item session-menu-action menu-pin-action"
              type="button"
              role="menuitemcheckbox"
              aria-checked={meta?.pinned === true}
              onClick={() => {
                onMetaChange(session.sessionId, {
                  pinned: meta?.pinned !== true,
                });
                onClose();
              }}
            >
              <PinIcon filled={meta?.pinned === true} />
              <span>
                {meta?.pinned === true ? "Unpin session" : "Pin session"}
              </span>
            </button>
            <button
              className="cwd-menu-item session-menu-action"
              type="button"
              role="menuitem"
              onClick={() => setPrompt("rename")}
            >
              <PencilIcon />
              <span>Rename…</span>
            </button>
            <div className="session-menu-separator" role="separator" />
            <button
              className="cwd-menu-item session-menu-action"
              type="button"
              role="menuitem"
              onClick={() => {
                if (session.cwd !== undefined) {
                  void window.agenc.revealFolder(session.cwd).catch(() => {});
                }
                onClose();
              }}
            >
              <FolderArrowIcon />
              <span>Open in file manager</span>
            </button>
            {onMove !== undefined && (
              <>
                <button
                  className="cwd-menu-item session-menu-action"
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onMove(session, -1);
                    onClose();
                  }}
                >
                  <MoveUpIcon />
                  <span>Move up</span>
                </button>
                <button
                  className="cwd-menu-item session-menu-action"
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onMove(session, 1);
                    onClose();
                  }}
                >
                  <MoveDownIcon />
                  <span>Move down</span>
                </button>
              </>
            )}
            <button
              className="cwd-menu-item session-menu-action"
              type="button"
              role="menuitem"
              onClick={() => setPrompt("group")}
            >
              <GroupIcon />
              <span>Move to group…</span>
            </button>
            <div className="session-menu-separator" role="separator" />
            <button
              className="cwd-menu-item session-menu-action"
              type="button"
              role="menuitem"
              onClick={() => {
                onForkSession(session);
                onClose();
              }}
            >
              <BranchIcon />
              <span>New session</span>
            </button>
            <button
              className="cwd-menu-item session-menu-action"
              type="button"
              role="menuitem"
              onClick={(event) => {
                onMetaChange(session.sessionId, {
                  archived: meta?.archived !== true,
                });
                onClose();
                // The row is gone. A key press goes on at Undo, whose countdown waits while it has the focus.
                if (!event.detail && meta?.archived !== true) window.requestAnimationFrame(() =>
                  document.querySelector<HTMLElement>(".archive-undo-button")?.focus());
              }}
            >
              <ArchiveIcon />
              <span>{meta?.archived === true ? "Unarchive" : "Archive"}</span>
            </button>
            <div className="session-menu-separator" role="separator" />
            <button
              className="cwd-menu-item session-menu-action danger"
              type="button"
              role="menuitem"
              onClick={() => {
                setDeleting(true);
              }}
            >
              <TrashIcon />
              <span>Delete</span>
            </button>
          </div>,
          document.body,
        )}

      {deleting && <ChatDialog label="Delete chat?" className="routine-confirm" onClose={() => {
        onClose(); window.requestAnimationFrame(() => trigger.focus());
      }}>
        <div onClick={event => event.stopPropagation()}>
          <h2>Delete chat?</h2>
          <p>“{menuLabel}” will be deleted. This cannot be undone.{running ? " Its running turn will stop." : ""}</p>
          <div className="routine-form-actions">
            <button autoFocus className="routine-button" onClick={() => {
              onClose(); window.requestAnimationFrame(() => trigger.focus());
            }}>Keep</button>
            <button className="routine-button routine-delete" onClick={() => {
              onTerminateSession(session); onClose();
            }}>Delete</button>
          </div>
        </div>
      </ChatDialog>}
      {prompt !== null && (
        <TextPrompt
          title={prompt === "rename" ? "Rename session" : "Move to group"}
          placeholder={
            prompt === "rename" ? "Session name" : "Group name (empty removes it)"
          }
          initial={
            prompt === "rename"
              ? (meta?.title ?? sessionLabel(session))
              : (meta?.group ?? "")
          }
          onSave={(value) => {
            if (prompt === "rename") {
              // The person's name: no agent title replaces it. Empty hands the chat back to its automatic title.
              onMetaChange(session.sessionId, renamedTitle(value));
            } else {
              // Filing into a workspace unpins: pinned rows live in the
              // Pinned section, which would swallow the new workspace.
              onMetaChange(session.sessionId, {
                group: value.length > 0 ? value : undefined,
                ...(value.length > 0 ? { pinned: false } : {}),
              });
            }
          }}
          onClose={() => {
            setPrompt(null);
            onClose();
            if (startRenaming || timelineEnabled()) window.requestAnimationFrame(() => trigger.focus());
          }}
        />
      )}
    </>
  );
}
