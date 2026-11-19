"use client";

import { useEffect, useState } from "react";

/** A small fold-out with the x402 address an outside AI agent can pay at. */
export function X402Link({ path, hint, open }: { path: string; hint: string; open?: boolean }) {
  const [url, setUrl] = useState(path);
  const [copied, setCopied] = useState(false);
  useEffect(() => setUrl(`${window.location.origin}${path}`), [path]);
  return (
    <details className="more x402" open={open}>
      <summary>Pay with an AI agent (x402)</summary>
      <div className="stack" style={{ gap: 8 }}>
        <span className="fine">{hint}</span>
        <span className="x402-row">
          <code className="x402-url">{url}</code>
          <button
            type="button"
            className="btn small ghost"
            onClick={() => {
              void navigator.clipboard?.writeText(url);
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }}
          >
            {copied ? "Copied" : "Copy"}
          </button>
        </span>
      </div>
    </details>
  );
}
