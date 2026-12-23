/**
 * Avatar picker row: the six bundled illustrations plus the local-image
 * tile. Shared by the profile popup and the settings Account section.
 */

import { useRef, useState, type ReactNode } from "react";

import { DEFAULT_AVATARS, type AvatarChoice } from "../avatar.js";

export function AvatarPicker({
  choice,
  onChange,
}: {
  readonly choice: AvatarChoice;
  readonly onChange: (choice: AvatarChoice) => void;
}): ReactNode {
  const [pickError, setPickError] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  // A second click can land before the busy state renders, so the ref decides.
  const pickingRef = useRef(false);

  const pickLocalImage = async (): Promise<void> => {
    if (pickingRef.current) return;
    pickingRef.current = true;
    setPicking(true);
    setPickError(null);
    try {
      const dataUrl = await window.agenc.pickImage();
      if (dataUrl !== null) {
        onChange({ kind: "custom", dataUrl });
      }
    } catch (error) {
      setPickError(error instanceof Error ? error.message : String(error));
    } finally {
      pickingRef.current = false;
      setPicking(false);
    }
  };

  return (
    <>
      <div className="avatar-grid">
        {DEFAULT_AVATARS.map((src, index) => (
          <button
            key={src}
            className={`avatar-option ${
              choice.kind === "default" && choice.index === index
                ? "selected"
                : ""
            }`}
            title={`Avatar ${index + 1}`}
            aria-pressed={choice.kind === "default" && choice.index === index}
            onClick={() => onChange({ kind: "default", index })}
          >
            <img src={src} alt={`Avatar ${index + 1}`} />
          </button>
        ))}
        <button
          className={`avatar-option upload ${
            choice.kind === "custom" ? "selected" : ""
          }`}
          title="Use a local image"
          aria-label="Use a local image"
          aria-pressed={choice.kind === "custom"}
          aria-busy={picking}
          // Not `disabled`: that would drop keyboard focus while the dialog is open.
          aria-disabled={picking}
          onClick={() => void pickLocalImage()}
        >
          {choice.kind === "custom" ? (
            <img src={choice.dataUrl} alt="Custom avatar" />
          ) : (
            <span className="upload-plus">+</span>
          )}
        </button>
      </div>
      {pickError !== null && (
        <div className="avatar-hint" style={{ color: "var(--err)" }}>
          {pickError}
        </div>
      )}
    </>
  );
}
