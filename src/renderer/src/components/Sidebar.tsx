/**
 * AgenC's primary navigation rail. The shell stays compact and fixed while
 * the session hierarchy scrolls independently between the header and profile.
 */

import { MOTION, motionEnabled } from "../motion.js";
import { isCustomAgentId } from "../../../shared/outsideAgents.js";
import { agentLabel, agentLogo, AgentMark } from "./AgentPicker.js";
import { moveFocus } from "../chatKeyboard.js";
import { visibleOverlay } from "../typeToComposer.js";
import { timelineEnabled } from "../timeline.js";
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";

import type {
  DaemonStatus,
  SessionInfo,
} from "../../../shared/types.js";
import type { AppUpdateState } from "../../../shared/appUpdates.js";
import { sidebarUpdateCard } from "../appUpdatePresentation.js";
import type { AppUpdateAction } from "../useAppUpdate.js";
import { formatCount, sessionLabel } from "../store.js";
import { displayTitle, isLeakedPrefixTitle } from "../sessionMeta.js";
import { sessionPr, sessionPrIndicator, sessionPrLabel, type SessionPrRow } from "../sessionPr.js";
import { useSessionPrs } from "../useSessionPrs.js";
import type { SessionMeta, SessionMetaMap } from "../sessionMeta.js";
import {
  buildSidebarModel,
  groupRecentSessions,
  sidebarWorkspaceLabel,
  type SidebarProject,
} from "../sidebarModel.js";
import {
  buildSidebarActivityGroups,
  type SidebarActivityStatus,
} from "../sidebarActivity.js";
import { BranchIcon, FolderIcon, OverflowIcon } from "./ActionIcons.js";
import { RoutinesIcon } from "./RoutinesIcon.js";
import { MarketIcon } from "./market/MarketIcon.js";
import { ChatNavigationControls } from "./ChatNavigationControls.js";
import { HeaderIcon } from "./HeaderIcons.js";
import { ProjectMenu } from "./ProjectMenu.js";
import { SidebarToggleIcon } from "./SidebarToggle.js";
import { SESSION_MENU_ID, SessionMenu, sessionRowTitle } from "./SessionMenu.js";
import { SidebarProfileMenu } from "./SidebarProfileMenu.js";
import { SidebarUpdateCard } from "./SidebarUpdateCard.js";

// Disclosures leave their children mounted during the closing animation.
const SIDEBAR_ROWS = '.project-toggle, .session-item-main:not([aria-hidden="true"] *, [inert] *)';
const PROJECT_SESSION_LIMIT = 5;
const RECENT_SESSION_LIMIT = 8;
const EMPTY_ARCHIVED_SESSIONS: readonly SessionInfo[] = [];
/**
 * Projects list their sessions by default, the way the reference sidebar
 * does; only a project the user folded stays folded, and that choice is what
 * persists. (The older key remembered the opposite, which left every project
 * closed on a fresh profile and hid the sessions behind their names.)
 */
const COLLAPSED_PROJECTS_KEY = "agenc-desktop:collapsed-sidebar-projects";
const RECENTS_OPEN_KEY = "agenc-desktop:sidebar-recents-open";
/** Archived sessions are tucked away by default, same as Recents. */
const ARCHIVED_OPEN_KEY = "agenc-desktop:sidebar-archived-open";

/** A stored on/off flag; storage that cannot be read counts as off. */
function readStoredFlag(key: string): boolean {
  try {
    return window.localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}
const ACTIVITY_PANEL_ID = "sidebar-activity-panel";

function SearchIcon(): ReactNode {
  return (
    <svg viewBox="0 0 18 18" width="18" height="18" aria-hidden="true">
      <circle cx="7.8" cy="7.8" r="4.7" fill="none" stroke="currentColor" strokeWidth="1.45" />
      <path d="m11.3 11.3 3.4 3.4" fill="none" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" />
    </svg>
  );
}

export function NewSessionIcon(): ReactNode {
  return (
    <svg viewBox="0 0 18 18" width="18" height="18" aria-hidden="true">
      <path d="M4.3 3.2h7.1a2 2 0 0 1 2 2v4.1" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      <path d="M10.8 14.8H5a2 2 0 0 1-2-2V5.2" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      <path d="m10.4 12.8 4.1-4.1 1 1-4.1 4.1-1.8.8.8-1.8Z" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
    </svg>
  );
}

function PluginIcon(): ReactNode {
  return (
    <svg viewBox="0 0 18 18" width="18" height="18" aria-hidden="true">
      <path d="M6.2 2.8v3M11.8 2.8v3M4.3 5.8h9.4v1.4A4.7 4.7 0 0 1 9 11.9v3.3" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M6.7 15.2h4.6" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

function BellIcon(): ReactNode {
  return (
    <svg viewBox="0 0 18 18" width="18" height="18" aria-hidden="true">
      <path d="M3.1 12.7h11.8l-1.25-1.9V7.25A4.55 4.55 0 0 0 9 2.8a4.55 4.55 0 0 0-4.65 4.45v3.55L3.1 12.7Z" fill="none" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M6.95 14.35a2.25 2.25 0 0 0 4.1 0" fill="none" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" />
    </svg>
  );
}

function ChatIcon(): ReactNode {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <path
        d="M3.1 3.2h9.8c.9 0 1.6.7 1.6 1.6v5.1c0 .9-.7 1.6-1.6 1.6H7l-3.7 2v-2H3.1c-.9 0-1.6-.7-1.6-1.6V4.8c0-.9.7-1.6 1.6-1.6Z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function PlusIcon(): ReactNode {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <path d="M8 3.25v9.5M3.25 8h9.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

function Chevron({ open = false }: { readonly open?: boolean }): ReactNode {
  return (
    <svg className={`sidebar-chevron ${open ? "open" : ""}`} viewBox="0 0 12 12" width="12" height="12" aria-hidden="true">
      <path d="m4.2 2.7 3.2 3.3-3.2 3.3" fill="none" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

const sessionTitleAnimationFrames = new WeakMap<HTMLElement, number>();

function cancelSessionTitleAnimation(label: HTMLElement): void {
  const frame = sessionTitleAnimationFrames.get(label);
  if (frame === undefined) return;
  window.cancelAnimationFrame(frame);
  sessionTitleAnimationFrames.delete(label);
}

function reducedMotionRequested(): boolean {
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
}

/**
 * Scroll the clipped title itself so its native ellipsis remains intact at
 * rest. The distance controls the duration: long titles travel at the same
 * readable speed instead of flashing past faster than short ones.
 */
function animateSessionTitle(
  label: HTMLElement,
  target: number,
  duration: number,
  delay: number,
  onComplete?: () => void,
): void {
  cancelSessionTitleAnimation(label);

  const start = label.scrollLeft;
  const distance = target - start;
  if (Math.abs(distance) <= 0.5) {
    label.scrollLeft = target;
    onComplete?.();
    return;
  }

  const startedAt = window.performance.now();
  const tick = (now: number): void => {
    if (!label.isConnected) {
      sessionTitleAnimationFrames.delete(label);
      return;
    }

    const elapsed = now - startedAt;
    const progress = Math.min(
      1,
      Math.max(0, (elapsed - delay) / Math.max(1, duration)),
    );
    const eased = target === 0 ? 1 - (1 - progress) ** 3 : progress;
    label.scrollLeft = start + distance * eased;

    if (progress < 1) {
      const frame = window.requestAnimationFrame(tick);
      sessionTitleAnimationFrames.set(label, frame);
      return;
    }

    sessionTitleAnimationFrames.delete(label);
    onComplete?.();
  };

  const frame = window.requestAnimationFrame(tick);
  sessionTitleAnimationFrames.set(label, frame);
}

function revealSessionTitle(event: ReactMouseEvent<HTMLElement>): void {
  const row = event.currentTarget;
  if (row.closest("[data-chat-sidebar]")) return;
  const label = row.querySelector<HTMLElement>(".session-item-main .label");
  if (label === null) return;

  const overflow = label.scrollWidth - label.clientWidth;
  if (overflow <= 2) return;

  if (reducedMotionRequested()) {
    const button = row.querySelector<HTMLElement>(".session-item-main");
    if (button !== null) button.title = label.textContent?.trim() ?? "";
    return;
  }

  row.classList.add("title-revealing");
  animateSessionTitle(
    label,
    overflow,
    Math.max(700, Math.min(7_000, overflow * 22)),
    260,
  );
}

function resetSessionTitle(event: ReactMouseEvent<HTMLElement>): void {
  const row = event.currentTarget;
  if (row.closest("[data-chat-sidebar]")) return;
  const label = row.querySelector<HTMLElement>(".session-item-main .label");
  if (label === null) return;
  row.querySelector<HTMLElement>(".session-item-main")?.removeAttribute("title");

  if (reducedMotionRequested()) {
    cancelSessionTitleAnimation(label);
    label.scrollLeft = 0;
    row.classList.remove("title-revealing");
    return;
  }

  animateSessionTitle(label, 0, 200, 0, () => {
    row.classList.remove("title-revealing");
  });
}

const rowClock = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const rowDate = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });

function SessionTime({ session, meta }: { session: SessionInfo; meta: SessionMeta | undefined }): ReactNode {
  for (const stamp of [session.lastActiveAt, meta?.lastOpenedAt, session.createdAt]) {
    if (!stamp) continue;
    const date = new Date(stamp);
    if (!Number.isFinite(date.getTime())) continue;
    const format = date.toDateString() === new Date().toDateString() ? rowClock : rowDate;
    return <time dateTime={stamp} title={date.toLocaleString()}>{format.format(date)}</time>;
  }
  return null;
}

/**
 * One row per session. Memoized: the sidebar re-renders on every store
 * change, and with hundreds of sessions the rows are most of that work. The
 * callbacks take the session so the parent can pass the same two functions
 * to every row instead of a fresh closure per row per render.
 */
export const SessionRow = memo(function SessionRow({
  session,
  meta,
  active,
  running,
  menuOpen,
  attention,
  pr,
  onSelect,
  onMenu,
}: {
  readonly session: SessionInfo;
  readonly meta: SessionMeta | undefined;
  readonly active: boolean;
  readonly running: boolean;
  readonly menuOpen: boolean;
  readonly attention?: "input" | "done";
  readonly pr?: SessionPrRow | null;
  readonly onSelect: (session: SessionInfo) => void;
  readonly onMenu?: (session: SessionInfo, anchor: HTMLElement) => void;
}): ReactNode {
  const compact = timelineEnabled();
  const { fullTitle, label } = sessionRowTitle(session, meta, compact);
  const statusLabel =
    attention === "input"
      ? "Waiting for your input"
      : attention === "done"
        ? "Finished while you were away"
        : running
          ? "Running"
          : null;
  // A live session says what it is doing; the pull request is what it left
  // behind, so it only takes the glyph once nothing is happening.
  const prIndicator =
    pr !== undefined && pr !== null ? sessionPrIndicator(pr) : null;
  const prTitle =
    pr !== undefined && pr !== null && prIndicator !== null
      ? sessionPrLabel(pr, prIndicator)
      : null;

  const archived = meta?.archived === true;

  return (
    <div
      className={`session-item ${active ? "active" : ""}${attention !== undefined ? ` attention-${attention}` : ""}${archived ? " archived" : ""}`}
      data-session-id={session.sessionId}
      onMouseEnter={revealSessionTitle}
      onMouseLeave={resetSessionTitle}
    >
      <button
        className="session-item-main"
        title={compact ? fullTitle : undefined}
        onClick={() => onSelect(session)}
        aria-current={active ? "page" : undefined}
      >
        {compact ? (
          <span className="session-agent-mark" role="img" aria-label={session.outsideAgent ? agentLabel(session.outsideAgent) : "AgenC"}>
            <AgentMark agent={session.outsideAgent ?? "agenc"} />
            {(attention === "input" || running) && <span className={`session-live-dot ${attention === "input" ? "waiting" : "running"}`} title={attention === "input" ? "Waiting for you" : "Running"} />}
          </span>
        ) : statusLabel !== null ? (
          <span
            className={`session-status ${attention === "input" ? "needs-input" : attention === "done" ? "unseen-done" : "running"}`}
            aria-hidden="true"
          />
        ) : prIndicator !== null ? (
          // A session that produced a pull request says so in place of its
          // plain glyph: what happened to the work, without opening it.
          <span
            className={`session-pr state-${prIndicator}`}
            data-pr-state={prIndicator}
            title={prTitle ?? undefined}
            aria-hidden="true"
          >
            <BranchIcon />
          </span>
        ) : (
          <span className="session-glyph" aria-hidden="true" />
        )}
        {!compact && session.outsideAgent !== undefined && (
          // A chat whose agent is the person's own Claude Code or Codex.
          <span className="session-agent-mark" title={`With ${agentLabel(session.outsideAgent)}`}>
            {agentLogo(session.outsideAgent) === undefined ? <AgentMark agent={session.outsideAgent} /> : <img src={agentLogo(session.outsideAgent)} alt={agentLabel(session.outsideAgent)} />}
          </span>
        )}
        <span className="label">{label}</span>
        {archived && <span className="archived-tag">Archived</span>}
        {compact && <SessionTime session={session} meta={meta} />}
        {statusLabel !== null && <span className="visually-hidden">{statusLabel}</span>}
        {statusLabel === null && prTitle !== null && (
          <span className="visually-hidden">{prTitle}</span>
        )}
      </button>
      {onMenu && <button
        className="session-menu-btn"
        type="button"
        title="Session options"
        aria-label={`Session options for ${label}`}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        aria-controls={menuOpen ? SESSION_MENU_ID : undefined}
        onClick={(event) => {
          event.stopPropagation();
          onMenu(session, event.currentTarget);
        }}
      >
        <OverflowIcon />
      </button>}
    </div>
  );
});

function ActivityRow({
  session,
  meta,
  status,
  active,
  onSelect,
}: {
  readonly session: SessionInfo;
  readonly meta: SessionMeta | undefined;
  readonly status: SidebarActivityStatus | null;
  readonly active: boolean;
  readonly onSelect: () => void;
}): ReactNode {
  const label =
    meta?.title !== undefined && !isLeakedPrefixTitle(meta.title)
      ? displayTitle(meta.title)
      : sessionLabel(session);
  // A chat in the private folder Desktop made for it has no project either.
  const projectless = meta?.projectless === true || session.privateFolder === true;
  const group = meta?.group?.trim() ?? "";
  const cwdLabel =
    session.cwd !== undefined && session.cwd.trim().length > 0
      ? sidebarWorkspaceLabel(session.cwd).name
      : "";
  const workspace = projectless ? "" : group || cwdLabel;
  const statusLabel = status === "input"
    ? "Needs your input"
    : status === "running"
      ? "Working now"
      : status === "done"
        ? "Finished while you were away"
        : null;
  const detail = projectless || workspace.length === 0 ? "Chat" : workspace;

  return (
    <button
      className={`sidebar-activity-item${status === null ? "" : ` status-${status}`}${active ? " active" : ""}`}
      type="button"
      title={session.cwd ?? label}
      aria-label={`${label}, ${statusLabel ?? detail}`}
      aria-current={active ? "page" : undefined}
      onClick={onSelect}
    >
      <span className="sidebar-activity-copy">
        <span className="sidebar-activity-label">{label}</span>
        <span className="sidebar-activity-detail">
          <span className="sidebar-activity-detail-icon" aria-hidden="true">
            {workspace.length > 0 ? <FolderIcon /> : <ChatIcon />}
          </span>
          <span>{detail}</span>
        </span>
        {statusLabel !== null && (
          <span className="visually-hidden">{statusLabel}</span>
        )}
      </span>
      {status !== null && (
        <span className="sidebar-activity-marker" aria-hidden="true" />
      )}
    </button>
  );
}

type MenuState = {
  readonly rename: boolean;
  readonly session: SessionInfo;
  readonly top: number;
  readonly left: number;
  readonly trigger: HTMLElement;
} | null;

type ProjectMenuState = {
  readonly project: SidebarProject;
  readonly top: number;
  readonly left: number;
  readonly trigger: HTMLElement;
} | null;

function loadStringSet(key: string): ReadonlySet<string> {
  try {
    const raw = window.localStorage.getItem(key);
    const parsed: unknown = raw !== null ? JSON.parse(raw) : [];
    return new Set(
      Array.isArray(parsed)
        ? parsed.filter((entry): entry is string => typeof entry === "string")
        : [],
    );
  } catch {
    return new Set();
  }
}

function saveStringSet(key: string, values: ReadonlySet<string>): void {
  try {
    window.localStorage.setItem(key, JSON.stringify([...values]));
  } catch {
    // Storage unavailable: disclosure state simply will not persist.
  }
}

/** Most recently opened (or created, if never reopened) first, same idea as Recents. */
function archivedActivityTimestamp(
  session: SessionInfo,
  meta: SessionMeta | undefined,
): number {
  const raw = meta?.lastOpenedAt ?? session.createdAt;
  if (typeof raw !== "string" || raw.trim().length === 0) return 0;
  const parsed = Date.parse(raw);
  return Number.isNaN(parsed) ? 0 : parsed;
}

/**
 * Memoized: the app re-renders on every store change, and the sidebar only
 * needs a new pass when one of its own inputs did. The parent keeps its
 * callbacks and derived records stable for the same reason.
 */
export const Sidebar = memo(function Sidebar({
  collapsed = false,
  status,
  sessions,
  activeSessionId,
  personName = "",
  avatarImage,
  sessionMeta,
  runningSessions,
  attentionSessions,
  knownWorkspaces,
  archivedSessions = EMPTY_ARCHIVED_SESSIONS,
  archiveNotice,
  onMetaChange,
  onForkSession,
  onOpenSettings,
  appUpdate,
  appUpdateBusy = null,
  hasActiveWork = false,
  onOpenUpdates,
  onRelaunchToUpdate,
  onOpenUpdateDownloadPage,
  onOpenPlugins,
  pluginsActive,
  onOpenRoutines,
  routinesActive = false,
  onOpenMarket,
  marketActive = false,
  marketWaiting = 0,
  projectCwd = null,
  onSelectSession,
  onTerminateSession,
  onNewSession,
  onNewSessionIn,
  onProjectFocused,
  onToggleSidebar,
  showWindowNavigation,
  canGoBack,
  canGoForward,
  onGoBack,
  onGoForward,
  searchActive,
  onOpenSearch,
  onReconnect,
}: {
  readonly collapsed?: boolean;
  readonly status: DaemonStatus;
  readonly sessions: readonly SessionInfo[];
  readonly activeSessionId: string | null;
  /** The name the person gave in Settings > Profile; empty when none. */
  readonly personName?: string;
  readonly avatarImage: string;
  readonly sessionMeta: SessionMetaMap;
  readonly runningSessions: Readonly<Record<string, boolean>>;
  readonly attentionSessions: Readonly<Record<string, "input" | "done">>;
  readonly knownWorkspaces: readonly string[];
  /**
   * Archived sessions, pre-filtered by the caller the same way `sessions`
   * is (no deleted or child rows). Kept separate from `sessions` rather
   * than merged in: `buildSidebarModel` has no notion of archived and would
   * happily file one into Pinned, a project or Recents.
   */
  readonly archivedSessions?: readonly SessionInfo[];
  readonly archiveNotice?: ReactNode;
  readonly onMetaChange: (sessionId: string, patch: SessionMeta) => void;
  readonly onForkSession: (session: SessionInfo) => void;
  readonly onOpenSettings: () => void;
  readonly appUpdate?: AppUpdateState | null;
  /** The update action in flight, so the card can say it is relaunching. */
  readonly appUpdateBusy?: AppUpdateAction | null;
  /** Turns, goal runs or other work that a relaunch would interrupt. */
  readonly hasActiveWork?: boolean;
  readonly onOpenUpdates?: () => void;
  /** Installs the downloaded update and starts the new version. */
  readonly onRelaunchToUpdate?: () => void;
  /** For a copy that installs by hand: opens the page the update comes from. */
  readonly onOpenUpdateDownloadPage?: () => void;
  readonly onOpenPlugins: () => void;
  readonly pluginsActive: boolean;
  readonly onOpenRoutines?: () => void;
  readonly routinesActive?: boolean;
  readonly onOpenMarket?: () => void;
  readonly marketActive?: boolean;
  /** Hires waiting for a yes; shown as a count beside Market. */
  readonly marketWaiting?: number;
  /** The active project's folder, for the profile menu's Telegram agents dialog. */
  readonly projectCwd?: string | null;
  readonly onSelectSession: (session: SessionInfo) => void;
  readonly onTerminateSession: (session: SessionInfo) => void;
  readonly onNewSession: () => void;
  readonly onNewSessionIn: (cwd: string) => void;
  /**
   * A project row was clicked open. The welcome composer adopts this
   * project as its workspace so the global "New session" lands where the
   * user is looking, not wherever the previous session happened to live.
   */
  readonly onProjectFocused: (cwd: string) => void;
  readonly onToggleSidebar: () => void;
  readonly showWindowNavigation: boolean;
  readonly canGoBack: boolean;
  readonly canGoForward: boolean;
  readonly onGoBack: () => void;
  readonly onGoForward: () => void;
  readonly searchActive: boolean;
  readonly onOpenSearch: () => void;
  readonly onReconnect: () => void;
}): ReactNode {
  const [menu, setMenu] = useState<MenuState>(null);
  const showUpdateCard = onRelaunchToUpdate !== undefined && onOpenUpdateDownloadPage !== undefined &&
    sidebarUpdateCard(appUpdate, { busy: appUpdateBusy, hasActiveWork }) !== null;
  const [projectMenu, setProjectMenu] = useState<ProjectMenuState>(null);
  const [collapsedProjects, setCollapsedProjects] = useState<ReadonlySet<string>>(
    () => loadStringSet(COLLAPSED_PROJECTS_KEY),
  );
  const [recentsOpen, setRecentsOpen] = useState(
    () => readStoredFlag(RECENTS_OPEN_KEY),
  );
  const [archivedOpen, setArchivedOpen] = useState(
    () => readStoredFlag(ARCHIVED_OPEN_KEY),
  );
  const [showAllProjects, setShowAllProjects] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [showAllRecents, setShowAllRecents] = useState(false);
  // Refresh an open list across midnight even if no chat activity occurs.
  const [recentDay, setRecentDay] = useState(() => new Date());
  useEffect(() => {
    if (!recentsOpen) return;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = () => {
      const now = new Date();
      setRecentDay(day => day.toDateString() === now.toDateString() ? day : now);
      const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
      // A computer that sleeps through midnight does not count down meanwhile.
      timer = setTimeout(refresh, Math.min(60_000, next.getTime() - now.getTime()));
    };
    refresh();
    return () => clearTimeout(timer);
  }, [recentsOpen]);
  const sessionPrs = useSessionPrs(
    sessions.map((session) => session.cwd ?? "").filter((cwd) => cwd.length > 0),
  );
  const [activityOpen, setActivityOpen] = useState(false);
  const activityButtonRef = useRef<HTMLButtonElement>(null);
  const sideScrollRef = useRef<HTMLElement>(null);
  const previousSessionLayoutRef = useRef<
    Map<string, { readonly rect: DOMRect; readonly visible: boolean }>
  >(new Map());
  const capturedInitialSessionLayoutRef = useRef(false);
  const animateSessionLayoutRef = useRef(false);
  const movingSessionIdRef = useRef<string | null>(null);
  const focusSessionMenuAfterMoveRef = useRef<string | null>(null);
  const sessionLayoutAnimationsRef = useRef<Map<string, Animation>>(new Map());
  const sessionLayoutOverflowRef = useRef<Map<HTMLElement, number>>(new Map());

  useEffect(() => {
    if (searchActive) setActivityOpen(false);
  }, [searchActive]);

  useEffect(
    () => () => {
      for (const animation of sessionLayoutAnimationsRef.current.values()) {
        animation.cancel();
      }
      sessionLayoutAnimationsRef.current.clear();
      for (const parent of sessionLayoutOverflowRef.current.keys()) {
        parent.classList.remove("session-layout-overflow");
      }
      sessionLayoutOverflowRef.current.clear();
    },
    [],
  );

  useEffect(() => {
    if (!activityOpen) return;
    const closeOnEscape = (event: KeyboardEvent): void => {
      if (event.key !== "Escape") return;
      if (document.querySelector('.profile-menu[role="menu"]') !== null) return;
      event.preventDefault();
      setActivityOpen(false);
      window.requestAnimationFrame(() => activityButtonRef.current?.focus());
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [activityOpen]);

  const model = useMemo(
    () => buildSidebarModel({ sessions, sessionMeta, knownWorkspaces }),
    [knownWorkspaces, sessionMeta, sessions],
  );
  const orderedProjects = model.projects;
  const orderedArchivedSessions = useMemo(
    () =>
      [...archivedSessions].sort(
        (a, b) =>
          archivedActivityTimestamp(b, sessionMeta[b.sessionId]) -
            archivedActivityTimestamp(a, sessionMeta[a.sessionId]) ||
          a.sessionId.localeCompare(b.sessionId),
      ),
    [archivedSessions, sessionMeta],
  );
  const activeProjectIds = useMemo(
    () =>
      new Set(
        model.projects
          .filter((project) =>
            project.sessions.some(
              (session) => session.sessionId === activeSessionId,
            ),
          )
          .map((project) => project.id),
      ),
    [activeSessionId, model.projects],
  );

  useEffect(() => {
    // Selecting a session inside a folded project (search, a notification)
    // unfolds it; the selection must never land out of sight.
    if (activeProjectIds.size === 0) return;
    setCollapsedProjects((current) => {
      if (![...activeProjectIds].some((id) => current.has(id))) return current;
      const next = new Set(current);
      for (const projectId of activeProjectIds) next.delete(projectId);
      saveStringSet(COLLAPSED_PROJECTS_KEY, next);
      return next;
    });
  }, [activeProjectIds]);

  const isProjectOpen = (projectId: string): boolean =>
    !collapsedProjects.has(projectId);

  const toggleProject = (projectId: string): void => {
    setCollapsedProjects((current) => {
      const next = new Set(current);
      if (next.has(projectId)) next.delete(projectId);
      else next.add(projectId);
      saveStringSet(COLLAPSED_PROJECTS_KEY, next);
      return next;
    });
  };

  const toggleRecents = (): void => {
    setRecentsOpen((current) => {
      const next = !current;
      try {
        window.localStorage.setItem(RECENTS_OPEN_KEY, next ? "1" : "0");
      } catch {
        // Storage unavailable: disclosure state simply will not persist.
      }
      return next;
    });
  };

  const toggleArchived = (): void => {
    setArchivedOpen((current) => {
      const next = !current;
      try {
        window.localStorage.setItem(ARCHIVED_OPEN_KEY, next ? "1" : "0");
      } catch {
        // Storage unavailable: disclosure state simply will not persist.
      }
      return next;
    });
  };

  /**
   * A pinned row keeps its group, cwd and order metadata. Before removing the
   * pinned flag, expose the bucket that metadata resolves to so the moving row
   * has a real, visible destination for the layout animation.
   */
  const revealUnpinnedDestination = (session: SessionInfo): void => {
    const nextMeta: SessionMetaMap = {
      ...sessionMeta,
      [session.sessionId]: {
        ...sessionMeta[session.sessionId],
        pinned: false,
      },
    };
    const nextModel = buildSidebarModel({
      sessions,
      sessionMeta: nextMeta,
      knownWorkspaces,
    });
    const destinationProject = nextModel.projects.find((project) =>
      project.sessions.some((candidate) => candidate.sessionId === session.sessionId),
    );

    if (destinationProject !== undefined) {
      setCollapsedProjects((current) => {
        if (!current.has(destinationProject.id)) return current;
        const next = new Set(current);
        next.delete(destinationProject.id);
        saveStringSet(COLLAPSED_PROJECTS_KEY, next);
        return next;
      });
      if (
        destinationProject.sessions.findIndex(
          (candidate) => candidate.sessionId === session.sessionId,
        ) >= PROJECT_SESSION_LIMIT
      ) {
        setShowAllProjects((current) => {
          if (current.has(destinationProject.id)) return current;
          return new Set(current).add(destinationProject.id);
        });
      }
      return;
    }

    const recentIndex = nextModel.recents.findIndex(
      (candidate) => candidate.sessionId === session.sessionId,
    );
    if (recentIndex < 0) return;
    setRecentsOpen(true);
    try {
      window.localStorage.setItem(RECENTS_OPEN_KEY, "1");
    } catch {
      // Storage unavailable: the destination still opens for this render.
    }
    if (recentIndex >= RECENT_SESSION_LIMIT) setShowAllRecents(true);
  };

  const captureSessionLayout = (): Map<
    string,
    { readonly rect: DOMRect; readonly visible: boolean }
  > => {
    const container = sideScrollRef.current;
    const layout = new Map<
      string,
      { readonly rect: DOMRect; readonly visible: boolean }
    >();
    if (container === null) return layout;

    const viewport = container.getBoundingClientRect();
    for (const node of container.querySelectorAll<HTMLElement>(
      ".session-item[data-session-id]",
    )) {
      const sessionId = node.dataset.sessionId;
      if (sessionId === undefined) continue;
      const rect = node.getBoundingClientRect();
      const hiddenPanel = node.closest<HTMLElement>(
        '.disclosure-panel[aria-hidden="true"]',
      );
      layout.set(sessionId, {
        rect,
        visible:
          hiddenPanel === null &&
          rect.width > 0 &&
          rect.height > 0 &&
          rect.bottom > viewport.top &&
          rect.top < viewport.bottom,
      });
    }
    return layout;
  };

  const changeSessionMeta = (sessionId: string, patch: SessionMeta): void => {
    const wasPinned = sessionMeta[sessionId]?.pinned === true;
    if (typeof patch.pinned === "boolean" && patch.pinned !== wasPinned) {
      // Take the First frame at the moment of the action. A cached rect can be
      // stale after the user scrolls without causing a React render.
      previousSessionLayoutRef.current = captureSessionLayout();
      capturedInitialSessionLayoutRef.current = true;
      const session = sessions.find((candidate) => candidate.sessionId === sessionId);
      if (patch.pinned === false && session !== undefined) {
        revealUnpinnedDestination(session);
      }
      animateSessionLayoutRef.current = true;
      movingSessionIdRef.current = sessionId;
      focusSessionMenuAfterMoveRef.current = sessionId;
    }
    onMetaChange(sessionId, patch);
  };

  useLayoutEffect(() => {
    const container = sideScrollRef.current;
    if (container === null) return;
    const nodes = [
      ...container.querySelectorAll<HTMLElement>(".session-item[data-session-id]"),
    ];
    const nextLayout = captureSessionLayout();
    const focusSessionId = focusSessionMenuAfterMoveRef.current;
    if (focusSessionId !== null) {
      const destination = nodes.find(
        (node) => node.dataset.sessionId === focusSessionId,
      );
      const destinationMain =
        destination?.querySelector<HTMLButtonElement>(".session-item-main");
      const destinationMenu =
        destination?.querySelector<HTMLButtonElement>(".session-menu-btn");
      if (
        destinationMain !== undefined &&
        destinationMain !== null &&
        destinationMenu !== undefined &&
        destinationMenu !== null
      ) {
        // Reparenting removes the menu trigger that received the click. Focus
        // the visible row first so :focus-within exposes its replacement dots,
        // then restore focus to that equivalent trigger on the next frame.
        destinationMain.focus({ preventScroll: true });
        focusSessionMenuAfterMoveRef.current = null;
        window.requestAnimationFrame(() => {
          if (destinationMenu.isConnected) {
            destinationMenu.focus({ preventScroll: true });
          }
        });
      }
    }

    if (!capturedInitialSessionLayoutRef.current) {
      capturedInitialSessionLayoutRef.current = true;
      previousSessionLayoutRef.current = nextLayout;
      return;
    }

    const previousLayout = previousSessionLayoutRef.current;
    // Motion system: any small change to the list (a new chat, one leaving,
    // a reorder) glides the rows and fades the newcomer in, like pinning does.
    const before = [...previousLayout.keys()];
    const after = [...nextLayout.keys()];
    const listChanged = motionEnabled() && (before.length !== after.length || before.some((id, i) => after[i] !== id))
      && after.filter(id => !previousLayout.has(id)).length <= 6;
    const shouldAnimate = animateSessionLayoutRef.current || listChanged;
    animateSessionLayoutRef.current = false;
    const movingSessionId = movingSessionIdRef.current;
    movingSessionIdRef.current = null;
    previousSessionLayoutRef.current = nextLayout;
    if (reducedMotionRequested() || !shouldAnimate) return;

    for (const node of nodes) {
      const sessionId = node.dataset.sessionId;
      if (sessionId === undefined) continue;
      const previous = previousLayout.get(sessionId);
      const current = nextLayout.get(sessionId);
      if (listChanged && previous === undefined && current?.visible === true && typeof node.animate === "function") {
        node.animate([{ opacity: 0, transform: "translateY(-3px)" }, { opacity: 1, transform: "none" }],
          { duration: MOTION.medium, easing: MOTION.easeOut, delay: 60, fill: "backwards" });
        continue;
      }
      if (
        previous === undefined ||
        current === undefined ||
        (!previous.visible && !current.visible)
      ) {
        continue;
      }
      const translateX = previous.rect.left - current.rect.left;
      const translateY = previous.rect.top - current.rect.top;
      if (Math.abs(translateX) < 0.5 && Math.abs(translateY) < 0.5) continue;
      if (typeof node.animate !== "function") continue;

      node.classList.add("session-layout-moving");
      const overflowParent = node.closest<HTMLElement>(".disclosure-inner");
      if (overflowParent !== null) {
        const count = sessionLayoutOverflowRef.current.get(overflowParent) ?? 0;
        sessionLayoutOverflowRef.current.set(overflowParent, count + 1);
        overflowParent.classList.add("session-layout-overflow");
      }
      sessionLayoutAnimationsRef.current.get(sessionId)?.cancel();
      const animation = node.animate(
        [
          {
            transform: `translate(${translateX}px, ${translateY}px)`,
            opacity: sessionId === movingSessionId ? 0.72 : 1,
          },
          { transform: "translate(0, 0)", opacity: 1 },
        ],
        {
          duration: 280,
          easing: "cubic-bezier(0.23, 1, 0.32, 1)",
        },
      );
      sessionLayoutAnimationsRef.current.set(sessionId, animation);
      let cleanedUp = false;
      const cleanUp = (): void => {
        if (cleanedUp) return;
        cleanedUp = true;
        if (sessionLayoutAnimationsRef.current.get(sessionId) === animation) {
          sessionLayoutAnimationsRef.current.delete(sessionId);
          node.classList.remove("session-layout-moving");
        }
        if (overflowParent !== null) {
          const remaining =
            (sessionLayoutOverflowRef.current.get(overflowParent) ?? 1) - 1;
          if (remaining <= 0) {
            sessionLayoutOverflowRef.current.delete(overflowParent);
            overflowParent.classList.remove("session-layout-overflow");
          } else {
            sessionLayoutOverflowRef.current.set(overflowParent, remaining);
          }
        }
      };
      animation.addEventListener("finish", cleanUp, { once: true });
      animation.addEventListener("cancel", cleanUp, { once: true });
    }
  }, [archivedOpen, collapsedProjects, model, orderedArchivedSessions, recentsOpen, showAllProjects, showAllRecents]);

  const move = (session: SessionInfo, direction: -1 | 1): void => {
    const lists = [
      model.pinned,
      ...model.projects.map((project) => project.sessions),
      model.recents,
    ];
    const list = lists.find((entries) =>
      entries.some((entry) => entry.sessionId === session.sessionId),
    );
    if (list === undefined) return;
    const index = list.findIndex(
      (entry) => entry.sessionId === session.sessionId,
    );
    const swap = list[index + direction];
    if (swap === undefined) return;
    list.forEach((entry, itemIndex) => {
      if (itemIndex !== index && entry.sessionId !== swap.sessionId) {
        onMetaChange(entry.sessionId, { order: itemIndex * 10 });
      }
    });
    onMetaChange(session.sessionId, { order: (index + direction) * 10 });
    onMetaChange(swap.sessionId, { order: index * 10 });
  };

  // Stable: every memoized row receives this same function.
  const openMenu = useCallback((session: SessionInfo, anchor: HTMLElement, rename = false): void => {
    const rect = anchor.getBoundingClientRect();
    setProjectMenu(null);
    setMenu((current) =>
      current?.session.sessionId === session.sessionId
        ? null
        : {
            session,
            rename,
            top: rect.bottom + 4,
            left: rect.right + 6,
            trigger: anchor,
          },
    );
  }, []);

  const onSessionListKeyDown = (event: ReactKeyboardEvent<HTMLElement>): void => {
    const row = event.target;
    if (!(row instanceof HTMLButtonElement) || !row.matches(SIDEBAR_ROWS) ||
        event.defaultPrevented || event.nativeEvent.isComposing || event.altKey ||
        event.ctrlKey || event.metaKey || event.shiftKey || menu || projectMenu) return;
    if (!["ArrowUp", "ArrowDown", "Home", "End", "ArrowLeft", "ArrowRight", "F2"].includes(event.key) ||
        visibleOverlay()) return;

    if (event.key === "F2") {
      const id = row.closest<HTMLElement>("[data-session-id]")?.dataset.sessionId;
      if (!id) return;
      const session = sessions.find(item => item.sessionId === id) ??
        archivedSessions.find(item => item.sessionId === id);
      if (session) {
        event.preventDefault();
        openMenu(session, row, true);
      }
      return;
    }
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      if (!row.matches(".project-toggle")) return;
      event.preventDefault();
      // Reuse the click path for persistence and project focus.
      if ((row.getAttribute("aria-expanded") === "true") !== (event.key === "ArrowRight")) row.click();
      return;
    }
    moveFocus(event, event.currentTarget, SIDEBAR_ROWS);
  };

  const openProjectMenu = (
    project: SidebarProject,
    anchor: HTMLElement,
  ): void => {
    const rect = anchor.getBoundingClientRect();
    setMenu(null);
    setProjectMenu((current) =>
      current?.project.id === project.id
        ? null
        : {
            project,
            top: rect.bottom + 4,
            left: rect.right + 6,
            trigger: anchor,
          },
    );
  };

  /**
   * The PR for this session's own folder and branch. Sessions the git
   * workflow isolated each have their own worktree, so the branch is read per
   * folder rather than per repository.
   */
  const sessionPrFor = (session: SessionInfo): SessionPrRow | null => {
    const cwd = session.cwd;
    if (cwd === undefined) return null;
    const folder = sessionPrs[cwd];
    return folder === undefined ? null : sessionPr(folder.prs, folder.branch);
  };

  const renderSession = (session: SessionInfo): ReactNode => (
    <SessionRow
      key={session.sessionId}
      session={session}
      meta={sessionMeta[session.sessionId]}
      active={session.sessionId === activeSessionId}
      running={runningSessions[session.sessionId] === true}
      menuOpen={menu?.session.sessionId === session.sessionId}
      {...(attentionSessions[session.sessionId] !== undefined
        ? { attention: attentionSessions[session.sessionId] }
        : {})}
      pr={sessionPrFor(session)}
      onSelect={onSelectSession}
      onMenu={openMenu}
    />
  );

  const activityGroups = useMemo(
    () =>
      buildSidebarActivityGroups({
        sessions,
        runningSessions,
        attentionSessions,
      }),
    [attentionSessions, runningSessions, sessions],
  );
  const priorityActivity = activityGroups.find(({ priority }) => priority);
  const attentionCount = Object.keys(attentionSessions).filter((sessionId) =>
    sessions.some((session) => session.sessionId === sessionId),
  ).length;
  const runningActivityCount = (priorityActivity?.entries ?? []).filter(
    (entry) => entry.status === "running",
  ).length;
  const menuSession = menu?.session ?? null;
  const menuMeta =
    menuSession !== null ? sessionMeta[menuSession.sessionId] : undefined;
  const usesIntegratedWindowChrome =
    window.agenc.platform === "darwin" || window.agenc.platform === "linux" || window.agenc.platform === "win32";
  const sidebarToggleButton = (
    <button
      className="side-icon-button sidebar-toggle-button"
      type="button"
      title="Hide the sidebar"
      aria-label="Hide the sidebar"
      onClick={onToggleSidebar}
    >
      <SidebarToggleIcon action="collapse" />
    </button>
  );

  return (
    <aside className="sidebar app-sidebar" aria-label="AgenC navigation" tabIndex={-1} data-chat-sidebar={timelineEnabled() || undefined} inert={collapsed} aria-hidden={collapsed ? true : undefined}>
      {usesIntegratedWindowChrome && (
        <div className="side-window-chrome">
          {sidebarToggleButton}
          {showWindowNavigation && (
            <ChatNavigationControls
              canGoBack={canGoBack}
              canGoForward={canGoForward}
              onGoBack={onGoBack}
              onGoForward={onGoForward}
            />
          )}
        </div>
      )}
      <header className="side-header">
        {!usesIntegratedWindowChrome && showWindowNavigation && (
          <ChatNavigationControls
            className="sidebar-chat-navigation"
            canGoBack={canGoBack}
            canGoForward={canGoForward}
            onGoBack={onGoBack}
            onGoForward={onGoForward}
          />
        )}
        <div className="side-header-actions">
          <button
            className={`side-icon-button search-button ${searchActive ? "active" : ""}`}
            type="button"
            title="Search sessions (Ctrl+K)"
            aria-label="Search sessions"
            aria-pressed={searchActive}
            onClick={() => {
              setActivityOpen(false);
              onOpenSearch();
            }}
          >
            {timelineEnabled() ? <HeaderIcon name="search" /> : <SearchIcon />}
          </button>
          <button
            ref={activityButtonRef}
            className={`side-icon-button activity-button ${activityOpen && !searchActive ? "active" : ""}`}
            type="button"
            title={
              attentionCount > 0
                ? `Activity: ${attentionCount} session${attentionCount === 1 ? " needs" : "s need"} attention`
                : runningActivityCount > 0
                  ? `Activity: ${runningActivityCount} session${runningActivityCount === 1 ? "" : "s"} running`
                  : "Activity: no new updates"
            }
            aria-label={
              attentionCount > 0
                ? `Activity, ${attentionCount} session${attentionCount === 1 ? " needs" : "s need"} attention`
                : runningActivityCount > 0
                  ? `Activity, ${runningActivityCount} session${runningActivityCount === 1 ? "" : "s"} running`
                  : "Activity, no new updates"
            }
            aria-pressed={activityOpen && !searchActive}
            aria-expanded={activityOpen && !searchActive}
            aria-controls={ACTIVITY_PANEL_ID}
            onClick={() => {
              setMenu(null);
              setProjectMenu(null);
              setActivityOpen((current) => !current);
            }}
          >
            {timelineEnabled() ? <HeaderIcon name="bell" /> : <BellIcon />}
            {attentionCount > 0 && (
              <span className="attention-count" aria-hidden="true">
                {attentionCount > 9 ? "9+" : attentionCount}
              </span>
            )}
          </button>
          {!usesIntegratedWindowChrome && sidebarToggleButton}
        </div>
      </header>

      {activityOpen && !searchActive ? (
        <section
          className="sidebar-activity-view"
          id={ACTIVITY_PANEL_ID}
          aria-label="Activity"
        >
          {activityGroups.length > 0 ? (
            <div className="sidebar-activity-groups">
              {activityGroups.map((group, groupIndex) => {
                const headingId = `sidebar-activity-group-${groupIndex}`;
                return (
                  <section
                    className={`sidebar-activity-group${group.priority ? " priority" : ""}`}
                    key={group.id}
                    aria-labelledby={headingId}
                  >
                    <h2 id={headingId}>{group.label}</h2>
                    <div className="sidebar-activity-list">
                      {group.entries.map(({ session, status }) => (
                        <ActivityRow
                          key={session.sessionId}
                          session={session}
                          meta={sessionMeta[session.sessionId]}
                          status={status}
                          active={session.sessionId === activeSessionId}
                          onSelect={() => {
                            setActivityOpen(false);
                            onSelectSession(session);
                          }}
                        />
                      ))}
                    </div>
                  </section>
                );
              })}
            </div>
          ) : (
            <div className="sidebar-activity-empty">
              <strong>No new activity</strong>
              <span>Sessions waiting for you will appear here.</span>
            </div>
          )}
        </section>
      ) : (
        <>
          <nav className="side-primary" aria-label="Main">
            <button
              className="side-primary-item side-primary-new-session"
              type="button"
              onClick={onNewSession}
            >
              <NewSessionIcon />
              <span>New session</span>
            </button>
            <button
              className={`side-primary-item ${routinesActive ? "active" : ""}`}
              type="button"
              aria-current={routinesActive ? "page" : undefined}
              onClick={onOpenRoutines}
            >
              <RoutinesIcon />
              <span>Routines</span>
            </button>
            <button
              className={`side-primary-item ${pluginsActive ? "active" : ""}`}
              type="button"
              aria-current={pluginsActive ? "page" : undefined}
              onClick={onOpenPlugins}
            >
              <PluginIcon />
              <span>Plugins</span>
            </button>
            {onOpenMarket && <button
              className={`side-primary-item ${marketActive ? "active" : ""}`}
              type="button"
              aria-current={marketActive ? "page" : undefined}
              onClick={onOpenMarket}
            >
              <MarketIcon />
              <span>Market</span>
              {marketWaiting > 0 && <span className="side-primary-badge" aria-label={`${marketWaiting} waiting for you`}>{marketWaiting}</span>}
            </button>}
          </nav>

          <nav ref={sideScrollRef} className="side-scroll" aria-label="Sessions" onKeyDown={onSessionListKeyDown}>
        {model.pinned.length > 0 && (
          <section className="sidebar-section pinned-section" aria-labelledby="sidebar-pinned-label">
            <h2 className="sidebar-section-label" id="sidebar-pinned-label">
              Pinned
            </h2>
            <div className="sidebar-session-list">
              {model.pinned.map(renderSession)}
            </div>
          </section>
        )}

        {model.projects.length > 0 && (
          <section className="sidebar-section projects-section" aria-labelledby="sidebar-projects-label">
            <h2 className="sidebar-section-label visually-hidden" id="sidebar-projects-label">
              Projects
            </h2>
            <div className="project-list">
              {orderedProjects.map((project, projectIndex) => {
                const open = isProjectOpen(project.id);
                const panelId = `sidebar-project-${projectIndex}`;
                const projectSessions = showAllProjects.has(project.id)
                  ? project.sessions
                  : project.sessions.slice(0, PROJECT_SESSION_LIMIT);
                return (
                  <div className="project-entry" data-empty={timelineEnabled() && !project.sessions.length || undefined} key={project.id}>
                    <div
                      className={`project-row${
                        projectMenu?.project.id === project.id ? " menu-open" : ""
                      }`}
                      onContextMenu={(event) => {
                        if (project.cwd === null) return;
                        event.preventDefault();
                        const trigger = timelineEnabled() ? event.currentTarget.querySelector<HTMLButtonElement>(".project-toggle") : null;
                        openProjectMenu(project, trigger ?? event.currentTarget);
                      }}
                    >
                      <button
                        className="project-toggle"
                        type="button"
                        title={project.cwd ?? project.name}
                        aria-expanded={open}
                        aria-controls={panelId}
                        aria-haspopup={timelineEnabled() ? undefined : "menu"}
                        aria-keyshortcuts={timelineEnabled() && project.cwd ? "Shift+F10" : undefined}
                        onKeyDown={timelineEnabled() && project.cwd ? event => {
                          if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
                            event.preventDefault();
                            openProjectMenu(project, event.currentTarget);
                          }
                        } : undefined}
                        onClick={() => {
                          const opening = !isProjectOpen(project.id);
                          toggleProject(project.id);
                          if (opening && project.cwd !== null) {
                            onProjectFocused(project.cwd);
                          }
                        }}
                      >
                        <span className="project-name">{project.name}</span>
                        <Chevron open={open} />
                      </button>
                      {project.cwd !== null && (
                        <button
                          className="project-add-btn"
                          type="button"
                          title={`New session in ${project.name}`}
                          aria-label={`New session in ${project.name}`}
                          onClick={(event) => {
                            event.stopPropagation();
                            onNewSessionIn(project.cwd as string);
                          }}
                        >
                          <PlusIcon />
                        </button>
                      )}
                    </div>
                    <div
                      className={`project-sessions disclosure-panel ${open ? "open" : ""}`}
                      id={panelId}
                      aria-hidden={!open}
                      inert={timelineEnabled() && !open}
                    >
                      <div className="disclosure-inner">
                        <div className="sidebar-session-list nested">
                          {projectSessions.map(renderSession)}
                          {project.sessions.length > PROJECT_SESSION_LIMIT && (
                            <button
                              className="sidebar-show-more"
                              type="button"
                              aria-expanded={showAllProjects.has(project.id)}
                              onClick={() => {
                                setShowAllProjects((current) => {
                                  const next = new Set(current);
                                  if (next.has(project.id)) next.delete(project.id);
                                  else next.add(project.id);
                                  return next;
                                });
                              }}
                            >
                              {showAllProjects.has(project.id)
                                ? "show less"
                                : `show ${project.sessions.length - PROJECT_SESSION_LIMIT} more`}
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {model.recents.length > 0 && (
          <section className="sidebar-section recents-section" aria-labelledby="sidebar-recents-label">
            <button
              className="sidebar-section-toggle"
              type="button"
              id="sidebar-recents-label"
              aria-expanded={recentsOpen}
              aria-controls="sidebar-recents-panel"
              onClick={toggleRecents}
            >
              <span>Recents</span>
              <Chevron open={recentsOpen} />
            </button>
            <div
              className={`recents-panel disclosure-panel ${recentsOpen ? "open" : ""}`}
              id="sidebar-recents-panel"
              aria-hidden={!recentsOpen}
              inert={timelineEnabled() && !recentsOpen}
            >
              <div className="disclosure-inner">
                <div className="sidebar-session-list">
                  {groupRecentSessions(
                    showAllRecents ? model.recents : model.recents.slice(0, RECENT_SESSION_LIMIT),
                    sessionMeta,
                    recentDay,
                  ).flatMap(({ label, sessions }) => [
                    <h3 className="recent-day-heading" key={`day-${sessions[0]!.sessionId}`}>
                      {label}
                    </h3>,
                    ...sessions.map(renderSession),
                  ])}
                  {model.recents.length > RECENT_SESSION_LIMIT && (
                    <button
                      className="sidebar-show-more"
                      type="button"
                      aria-expanded={showAllRecents}
                      onClick={() => setShowAllRecents((current) => !current)}
                    >
                      {showAllRecents
                        ? "show less"
                        : `show ${model.recents.length - RECENT_SESSION_LIMIT} more`}
                    </button>
                  )}
                </div>
              </div>
            </div>
          </section>
        )}

        {orderedArchivedSessions.length > 0 && (
          <section className="sidebar-section archived-section" aria-labelledby="sidebar-archived-label">
            <button
              className="sidebar-section-toggle archived-toggle"
              type="button"
              id="sidebar-archived-label"
              aria-expanded={archivedOpen}
              aria-controls="sidebar-archived-panel"
              aria-label={`Archived, ${orderedArchivedSessions.length} session${orderedArchivedSessions.length === 1 ? "" : "s"}`}
              onClick={toggleArchived}
            >
              <span className="sidebar-section-toggle-label">
                <span>Archived</span>
                <span className="sidebar-section-count">{orderedArchivedSessions.length}</span>
              </span>
              <Chevron open={archivedOpen} />
            </button>
            <div
              className={`archived-panel disclosure-panel ${archivedOpen ? "open" : ""}`}
              id="sidebar-archived-panel"
              aria-hidden={!archivedOpen}
              // The closing transition keeps the rows visible for 200 ms;
              // inert keeps them out of the tab order at once.
              inert={!archivedOpen}
            >
              <div className="disclosure-inner">
                <div className="sidebar-session-list">
                  {orderedArchivedSessions.map(renderSession)}
                </div>
              </div>
            </div>
          </section>
        )}
          </nav>
        </>
      )}

      <footer className="side-bottom">
        {archiveNotice}
        {/* An update installing stops Core on purpose and the app refuses to
            reconnect until it is done: the update card says what is happening. */}
        {status !== "connected" && appUpdate?.status !== "installing" && (
          <nav className="side-connection" aria-label="Connection">
            <button className="side-utility-item" type="button" onClick={onReconnect}>
              <span className={`status-dot ${status}`} />
              <span>{status === "connecting" ? "Connecting…" : "Reconnect daemon"}</span>
            </button>
          </nav>
        )}
        {showUpdateCard && (
          <SidebarUpdateCard
            state={appUpdate}
            busy={appUpdateBusy}
            hasActiveWork={hasActiveWork}
            onRelaunch={onRelaunchToUpdate!}
            onOpenDownloadPage={onOpenUpdateDownloadPage!}
          />
        )}
        <SidebarProfileMenu
          personName={personName}
          avatarImage={avatarImage}
          projectCwd={projectCwd}
          onOpenSettings={onOpenSettings}
          // The card is the update's one control while it shows; the small
          // indicator beside the profile would only repeat it.
          appUpdate={showUpdateCard ? null : appUpdate}
          onOpenUpdates={onOpenUpdates}
        />
      </footer>

      {menu !== null && menuSession !== null && (
        <SessionMenu
          session={menuSession}
          running={runningSessions[menuSession.sessionId] === true}
          meta={menuMeta}
          anchor={{ top: menu.top, left: menu.left }}
          trigger={menu.trigger}
          startRenaming={menu.rename}
          onMetaChange={changeSessionMeta}
          onForkSession={onForkSession}
          onTerminateSession={onTerminateSession}
          // The Archived list has no manual order of its own to move within.
          onMove={menuMeta?.archived === true ? undefined : move}
          onClose={() => setMenu(null)}
        />
      )}
      {projectMenu !== null && (
        <ProjectMenu
          name={projectMenu.project.name}
          cwd={projectMenu.project.cwd}
          anchor={{ top: projectMenu.top, left: projectMenu.left }}
          trigger={projectMenu.trigger}
          onNewSession={onNewSessionIn}
          onClose={() => setProjectMenu(null)}
        />
      )}
    </aside>
  );
});

export function usageLine(usage: {
  readonly totalTokens: number;
  readonly costUsd: number;
}): string {
  return `${formatCount(usage.totalTokens)} tok`;
}
