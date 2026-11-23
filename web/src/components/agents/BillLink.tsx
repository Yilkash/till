"use client";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import type { Address } from "viem";
import { useAccount } from "wagmi";
import { ownerFetch, useOwnerSession } from "@/lib/useOwnerSession";
export function BillLink({ chainId, vault }: { chainId: number; vault: Address }) {
  const session = useOwnerSession(chainId, vault);
  const { address } = useAccount();
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [revoked, setRevoked] = useState(false);
  const [error, setError] = useState<string>();
  const link = useQuery({ queryKey: ["bill-link", chainId, vault, address], enabled: session.verified && !revoked, retry: false,
    queryFn: async () => ((await ownerFetch(`/api/inbox/link?chainId=${chainId}&vault=${vault}`)) as { token: string }).token });
  const url = session.verified && !revoked && link.data && typeof window !== "undefined" ? `${window.location.origin}/bill/${link.data}` : "";
  async function change(method: "POST" | "DELETE") {
    setBusy(true); setError(undefined);
    try {
      await ownerFetch("/api/inbox/link", { method, headers: { "content-type": "application/json" }, body: JSON.stringify({ chainId, vault }) });
      setRevoked(method === "DELETE");
      if (method === "POST") await link.refetch();
    } catch (e) { setError((e as Error).message); }
    finally { setBusy(false); }
  }
  return <section className="card stack" aria-label="Bill link">
    <h2>Bill link</h2><p className="fine">Anyone with this private link can submit bills within your card's limits. Share it only with suppliers you trust.</p>
    {!session.verified ? <p>Verify ownership to manage your bill link.</p> : <>
      {revoked ? <p>Link revoked. Previous links no longer accept bills.</p> : <div className="link-row"><input className="inline-input mono" readOnly value={url || "…"} aria-label="Bill link" onFocus={(e) => e.target.select()} /><button className="btn small" disabled={!url} onClick={() => { void navigator.clipboard?.writeText(url).then(() => setCopied(true)); }}>{copied ? "Copied" : "Copy"}</button></div>}
      <div className="row"><button className="btn small ghost" disabled={busy} onClick={() => void change("POST")}>{revoked ? "Create new link" : "Replace link"}</button>{!revoked && <button className="btn small danger" disabled={busy} onClick={() => void change("DELETE")}>Revoke link</button>}</div>
    </>}
    {(error || link.error) && <p role="alert" className="notice bad">{error ?? link.error?.message}</p>}
  </section>;
}
