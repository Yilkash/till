"use client";
import type { Address } from "viem";
import { useOwnerSession } from "@/lib/useOwnerSession";
export function OwnerVerification({ chainId, vault }: { chainId: number; vault: Address }) {
  const session = useOwnerSession(chainId, vault);
  if (session.verified) return null;
  return <section className="card stack"><h2>Verify your card</h2><p>Sign a message to access private activity, manage bill links and send agent tasks. No funds are transferred.</p><button className="btn" disabled={session.busy} onClick={() => void session.verify()}>{session.busy ? "Verifying…" : "Verify ownership"}</button>{session.error && <p role="alert" className="notice bad">{session.error}</p>}</section>;
}
