import { createElement, memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import katex from "katex";
import { parseFragment, type DefaultTreeAdapterMap } from "parse5";
import "./rich-equation.css";

// We use only MathML from KaTeX, parsed as an inert tree and recreated with
// React. No raw markup reaches a DOM sink; links, styles, HTML and SVG are absent.
const MATH_TAGS = new Set([
  "math", "semantics", "annotation", "mrow", "mi", "mn", "mo", "mtext", "mspace",
  "msup", "msub", "msubsup", "mfrac", "msqrt", "mroot", "munder", "mover", "munderover",
  "mtable", "mtr", "mtd", "mlabeledtr", "mstyle", "mpadded", "mphantom", "menclose", "mmultiscripts", "mprescripts", "none",
]);
const MATH_ATTRIBUTES = new Set([
  "display", "encoding", "mathvariant", "mathsize", "displaystyle", "scriptlevel",
  "stretchy", "fence", "separator", "symmetric", "largeop", "movablelimits", "accent", "accentunder",
  "lspace", "rspace", "width", "height", "depth", "voffset", "linethickness", "minsize", "maxsize",
  "columnalign", "rowalign", "columnspacing", "rowspacing", "columnlines", "rowlines", "columnspan",
  "rowspan", "columnwidth", "equalrows", "equalcolumns", "side", "notation",
]);

export type EquationResult = { readonly ok: true; readonly node: ReactNode } | { readonly ok: false; readonly reason: string };
export const COPY_FEEDBACK_RESET_MS = 2000;
const EQUATION_SOURCE_LIMIT = 8192;
// maxExpand counts macro invocations, not the tokens each invocation creates.
// Keep untrusted previews declarative: a short user definition repeated a few
// hundred times can exhaust the renderer before any output-size check runs.
const EQUATION_MACRO_PROGRAM = /\\(?:(?:def|gdef|edef|xdef|let|futurelet|newcommand|renewcommand|providecommand|global|long|expandafter|noexpand|csname|endcsname)(?![a-zA-Z@])|[a-zA-Z]*@)/;

type CopyStatus = "copied" | "unavailable";
type CopyFeedback = { readonly source: string; readonly status: CopyStatus };

/** Render declarative TeX with bounded source, expansion and output. */
export function renderEquation(source: string, display: boolean): EquationResult {
  if (!source.trim() || source.length > EQUATION_SOURCE_LIMIT) return { ok: false, reason: "Equation is empty or too large to preview." };
  if (EQUATION_MACRO_PROGRAM.test(source)) return { ok: false, reason: "Custom TeX macros are not supported in previews. The original TeX is available below." };
  let depth = 0;
  for (const character of source) {
    if (character === "{") depth += 1;
    else if (character === "}") depth -= 1;
    if (depth > 64) return { ok: false, reason: "Equation is too deeply nested to preview." };
  }
  try {
    const markup = katex.renderToString(source, {
      output: "mathml", displayMode: display, trust: false, strict: "error",
      throwOnError: true, maxSize: 10, maxExpand: 500, macros: {},
    });
    if (markup.length > 262144) return { ok: false, reason: "Equation is too large to preview." };
    const tree = parseFragment(markup);
    let remaining = 4096;
    const convert = (node: DefaultTreeAdapterMap["childNode"], key: string, level: number): ReactNode => {
      remaining -= 1;
      if (remaining < 0 || level > 96) throw new Error("Equation limit");
      if (node.nodeName === "#text") return (node as DefaultTreeAdapterMap["textNode"]).value;
      if (!("tagName" in node)) return null;
      const children = node.childNodes.map((child, i) => convert(child, `${key}-${i}`, level + 1));
      // KaTeX's outer span is presentation only; the actual MathML is native.
      if (node.tagName === "span") return children;
      if (node.namespaceURI !== "http://www.w3.org/1998/Math/MathML" || !MATH_TAGS.has(node.tagName)) return null;
      const props: Record<string, string> = { key };
      for (const attr of node.attrs) {
        if (MATH_ATTRIBUTES.has(attr.name) && /^[a-zA-Z0-9+.,% /_=-]{0,160}$/.test(attr.value)) props[attr.name] = attr.value;
      }
      return createElement(node.tagName, props, ...children);
    };
    return { ok: true, node: tree.childNodes.map((node, index) => convert(node, `math-${index}`, 0)) };
  } catch {
    // Never echo library errors containing user input as HTML or log them.
    return { ok: false, reason: "Unable to preview this equation. The original TeX is available below." };
  }
}

export const MathEquation = memo(function MathEquation({ source, display = false }: {
  readonly source: string; readonly display?: boolean;
}): ReactNode {
  const result = useMemo(() => renderEquation(source, display), [source, display]);
  const [copyFeedback, setCopyFeedback] = useState<CopyFeedback | null>(null);
  const copyAttemptRef = useRef(0);
  const resetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);

  const clearResetTimer = () => {
    if (resetTimerRef.current !== null) {
      clearTimeout(resetTimerRef.current);
      resetTimerRef.current = null;
    }
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      copyAttemptRef.current += 1;
      clearResetTimer();
    };
  }, []);

  useEffect(() => {
    copyAttemptRef.current += 1;
    clearResetTimer();
    setCopyFeedback(current => (current === null ? current : null));
    return () => {
      copyAttemptRef.current += 1;
      clearResetTimer();
    };
  }, [source]);

  const activeStatus: CopyStatus | null = copyFeedback && copyFeedback.source === source ? copyFeedback.status : null;
  const feedbackText = activeStatus === "copied" ? "Copied" : activeStatus === "unavailable" ? "Copy unavailable" : "";
  const buttonLabel = feedbackText || "Copy TeX";

  const handleCopy = () => {
    clearResetTimer();
    const attempt = ++copyAttemptRef.current;
    const copiedSource = source;
    const applyFeedback = (status: CopyStatus) => {
      if (!mountedRef.current || copyAttemptRef.current !== attempt) return;
      setCopyFeedback({ source: copiedSource, status });
      clearResetTimer();
      resetTimerRef.current = setTimeout(() => {
        resetTimerRef.current = null;
        if (!mountedRef.current || copyAttemptRef.current !== attempt) return;
        setCopyFeedback(current => (current?.source === copiedSource ? null : current));
      }, COPY_FEEDBACK_RESET_MS);
    };

    const clipboard = typeof navigator !== "undefined" ? navigator.clipboard : undefined;
    if (!clipboard || typeof clipboard.writeText !== "function") {
      applyFeedback("unavailable");
      return;
    }
    try {
      void Promise.resolve(clipboard.writeText(copiedSource)).then(
        () => applyFeedback("copied"),
        () => applyFeedback("unavailable"),
      );
    } catch {
      applyFeedback("unavailable");
    }
  };

  const truncated = source.length > EQUATION_SOURCE_LIMIT;
  const preview = source.slice(0, EQUATION_SOURCE_LIMIT);
  if (!display) return result.ok
    ? <span className="rich-math-inline">{result.node}</span>
    : <code className="inline rich-math-fallback" title={result.reason}>{preview}{truncated ? "… (preview truncated)" : ""}</code>;
  return (
    <figure className={`rich-equation${result.ok ? "" : " rich-equation-invalid"}`}>
      {result.ok ? <div className="rich-equation-scroll" tabIndex={0} aria-label="Equation">{result.node}</div>
        : <p className="rich-equation-notice">{result.reason}</p>}
      <figcaption className="rich-equation-controls">
        <details open={!result.ok}>
          <summary>TeX source{truncated ? " (truncated)" : ""}</summary>
          {truncated && <p>Preview limited to 8,192 characters. Copy TeX retains the full source.</p>}
          <pre><code>{preview}</code></pre>
        </details>
        <button type="button" onClick={handleCopy}>{buttonLabel}</button>
        <span className="visually-hidden" role="status" aria-live="polite" aria-atomic="true">{feedbackText}</span>
      </figcaption>
    </figure>
  );
});
