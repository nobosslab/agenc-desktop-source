import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { timelineEnabled } from "../timeline.js";
import { rootZoom } from "./selectMenuPlacement.js";

export const PROJECT_MENU_ID = "sidebar-project-menu";

function focusMenuItem(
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

export function ProjectMenu({
  name,
  cwd,
  anchor,
  trigger,
  onNewSession,
  onClose,
}: {
  readonly name: string;
  readonly cwd: string | null;
  readonly anchor: { readonly top: number; readonly left: number };
  readonly trigger: HTMLElement;
  readonly onNewSession: (cwd: string) => void;
  readonly onClose: () => void;
}): ReactNode {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const focusFrame = window.requestAnimationFrame(() => {
      const menu = menuRef.current;
      if (menu !== null) focusMenuItem(menu, "first");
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
        focusMenuItem(menu, direction);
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
  }, [trigger]);

  const [position, setPosition] = useState(anchor);
  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (menu === null) return;
    const place = (): void => {
      const gap = 8;
      const zoom = typeof getComputedStyle === "function" ? rootZoom() : 1;
      // Layout dimensions ignore the scale of the opening animation.
      const width = menu.offsetWidth || menu.getBoundingClientRect().width / zoom;
      const height = menu.offsetHeight || menu.getBoundingClientRect().height / zoom;
      setPosition({
        left: Math.max(gap, Math.min(anchor.left / zoom, window.innerWidth / zoom - width - gap)),
        top: Math.max(gap, Math.min(anchor.top / zoom, window.innerHeight / zoom - height - gap)),
      });
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [anchor.left, anchor.top, cwd]);

  return createPortal(
    <div
      className="session-menu project-menu"
      id={PROJECT_MENU_ID}
      ref={menuRef}
      role="menu"
      aria-label={`Project options for ${name}`}
      style={position}
    >
      {cwd !== null && (
        <>
          <button
            className="cwd-menu-item"
            type="button"
            role="menuitem"
            onClick={() => {
              onNewSession(cwd);
              onClose();
            }}
          >
            New session
          </button>
          <button
            className="cwd-menu-item"
            type="button"
            role="menuitem"
            onClick={() => {
              void window.agenc.revealFolder(cwd).catch(() => {});
              onClose();
            }}
          >
            Show in file manager
          </button>
          <button
            className="cwd-menu-item"
            type="button"
            role="menuitem"
            onClick={() => {
              void window.agenc.clipboardWrite(cwd).catch(() => {});
              onClose();
            }}
          >
            Copy path
          </button>
        </>
      )}
    </div>,
    document.body,
  );
}
