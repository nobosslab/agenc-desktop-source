import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";

import {
  EDITABLE_SHORTCUTS, SHORTCUT_ROWS, filterShortcutGroups, isShortcutSheetKey, sheetKeys, shortcutGroups, type Chords,
} from "../keyboardShortcuts.js";
import type { AppSettings } from "../settings.js";
import { matchesShortcut } from "../shortcutValidation.js";
import { visibleOverlay } from "../typeToComposer.js";
import { ChatDialog } from "./ModalOverlay.js";
import "./shortcut-sheet.css";

export function ShortcutKeys({ chords }: { chords: Chords }): ReactNode {
  return (
    <span className="shortcut-keys">
      {chords.map((keys, index) => (
        <Fragment key={index}>
          {index > 0 && <span>or</span>}
          <span className="kbd-combo" aria-label={keys.join("+")}>
            {keys.map((key, i) => <kbd key={i}>{key}</kbd>)}
          </span>
        </Fragment>
      ))}
    </span>
  );
}

function ShortcutSheet({ settings, onClose }: { settings: AppSettings; onClose: () => void }): ReactNode {
  const { platform } = window.agenc;
  const [query, setQuery] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const groups = filterShortcutGroups(shortcutGroups(settings, platform), query);
  const search = (value: string): void => {
    setQuery(value);
    // The first match must not stay above a list that was scrolled down.
    if (list.current) list.current.scrollTop = 0;
  };
  const clear = (): void => {
    search("");
    field.current?.focus();
  };
  // By now showModal() has given the focus to the Close button.
  useEffect(() => field.current?.focus(), []);
  return (
    <ChatDialog label="Keyboard shortcuts" className="shortcut-sheet" onClose={onClose}>
      <div className="shortcut-sheet-content" onClick={event => event.stopPropagation()}
        onKeyDown={event => {
          // Keep the chat, menus and Settings underneath the dialog from handling its keys.
          event.stopPropagation();
          if (event.key !== "Escape") return;
          // The browser closes a dialog on Escape by itself, also while an input method composes in the field.
          event.preventDefault();
          if (event.nativeEvent.isComposing) return;
          // As in the Settings search: the first Escape in the field clears it.
          if (query !== "" && event.target === field.current) clear();
          else onClose();
        }}>
        <header>
          <h2>Keyboard shortcuts</h2>
          <button type="button" className="btn-secondary" aria-label="Close keyboard shortcuts" onClick={onClose}>Close</button>
        </header>
        <div className="shortcut-sheet-search">
          <input ref={field} type="search" aria-label="Search shortcuts" placeholder="Search by action or keys"
            autoComplete="off" spellCheck={false} value={query} onChange={event => search(event.target.value)}
            onKeyDown={event => {
              // The app menu runs its shortcuts unless the page takes the key. Looking one up must not run it.
              if (EDITABLE_SHORTCUTS.some(({ setting, fallback }) =>
                matchesShortcut(settings[setting] || fallback, event, platform))) event.preventDefault();
            }} />
        </div>
        <div ref={list} className={`shortcut-sheet-list${query.trim() ? " is-searching" : ""}`} tabIndex={0} role="region" aria-label="Shortcut groups">
          <div role="status">
            {groups.length === 0 && <p>
              No shortcuts match. Try an action such as “{SHORTCUT_ROWS.newSession.name}” or keys such as {sheetKeys(platform).join("+")}.
            </p>}
          </div>
          {groups.length === 0 && <button type="button" className="btn-secondary" onClick={clear}>Clear search</button>}
          <div className="shortcut-sheet-columns">
            {groups.map(group => (
              <section key={group.title}>
                <h3>{group.title}</h3>
                <dl>
                  {group.shortcuts.map(({ name, chords }) => (
                    <div key={name}>
                      <dt>{name}</dt>
                      <dd><ShortcutKeys chords={chords} /></dd>
                    </div>
                  ))}
                </dl>
              </section>
            ))}
          </div>
        </div>
      </div>
    </ChatDialog>
  );
}

/** Settings replaces the main view. Only the mounted view owns a listener and a dialog. */
export function useShortcutSheet(settings: AppSettings) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (!isShortcutSheetKey(event, window.agenc.platform) || visibleOverlay()) return;
      event.preventDefault();
      setOpen(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return {
    show: () => setOpen(true),
    sheet: open && <ShortcutSheet settings={settings} onClose={() => setOpen(false)} />,
  };
}

export function AppShortcuts({ settings }: { settings: AppSettings }): ReactNode {
  return useShortcutSheet(settings).sheet;
}
