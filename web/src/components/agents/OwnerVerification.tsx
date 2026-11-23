"use client";
import type { Address } from "viem";
import { Lock } from "lucide-react";
import { useOwnerSession } from "@/lib/useOwnerSession";
export function OwnerVerification({ chainId, vault }: { chainId: number; vault: Address }) {
  const session = useOwnerSession(chainId, vault);
  if (session.verified) return null;
  return (
    <>
      <div className="verify-strip" role="region" aria-label="Verify ownership">
        <Lock size={16} aria-hidden />
        <span>Verify ownership to see activity, manage bill links and give tasks. No money moves.</span>
        <button type="button" className="btn small" disabled={session.busy} onClick={() => void session.verify()}>{session.busy ? "Verifying…" : "Verify"}</button>
      </div>
      {session.error && <p role="alert" className="notice bad">{session.error}</p>}
    </>
  );
}
