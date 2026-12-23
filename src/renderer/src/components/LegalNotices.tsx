import { useRef, useState, type ReactNode } from "react";

import type { LegalNotice } from "../../../main/legalNotices.js";
import { cleanIpcError } from "../settingsData.js";
import "./legal-notices.css";

/**
 * Settings > About > License: the AgenC Desktop license, the terms of official builds and the third-party licenses every build ships,
 * opened with the system's default app by the main process (src/main/legalNotices.ts).
 */
export function LegalNoticeButtons(): ReactNode {
  const [error, setError] = useState<string | null>(null);
  const attempt = useRef(0);
  const open = (notice: LegalNotice): void => {
    // An older attempt can fail after a newer one started. Only the newest may show its error.
    const mine = ++attempt.current;
    setError(null);
    window.agenc.openLegalNotice(notice).catch((failure: unknown) => {
      if (mine === attempt.current) setError(cleanIpcError(failure));
    });
  };
  return (
    <div className="legal-notices">
      <div className="legal-notices-buttons">
        <button type="button" className="btn-secondary" onClick={() => open("license")}>
          License (AGPL-3.0)
        </button>
        <button type="button" className="btn-secondary" onClick={() => open("eula")}>
          Terms for official builds
        </button>
        <button type="button" className="btn-secondary" onClick={() => open("third-party-licenses")}>
          Third-party licenses
        </button>
      </div>
      {error !== null && <p className="settings-feedback is-error" role="alert">{error}</p>}
    </div>
  );
}
