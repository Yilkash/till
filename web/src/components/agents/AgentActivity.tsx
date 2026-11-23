"use client";
import { useQuery } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import type { Address } from "viem";
import { useAccount } from "wagmi";
import { Check, Hourglass, Ban, ShieldX, CopyX, CircleHelp, X, SlidersHorizontal, Play, Pause, ArrowUpFromLine } from "lucide-react";
import { money } from "@/lib/money";
import { ownerFetch, useOwnerSession } from "@/lib/useOwnerSession";
type HistoryEntry =
  | { kind: "task"; at: number; task: string; outcome: string; reason: string; tx?: string; shopId?: string; orderId?: string; source?: string }
  | { kind: "chain"; at: number | null; event: string; tx: string; args: Record<string, string | boolean> };

const OUTCOME: Record<string, { label: string; cls: string; icon: ReactNode }> = {
  pending: { label: "Confirming payment", cls: "warn", icon: <Hourglass size={15} /> },
  review: { label: "Needs a person to check", cls: "warn", icon: <CircleHelp size={15} /> },
  paid: { label: "Paid", cls: "ok", icon: <Check size={16} strokeWidth={2.5} /> },
  approval: { label: "Waiting for your OK", cls: "warn", icon: <Hourglass size={15} /> },
  refused: { label: "Stopped by your limits", cls: "bad", icon: <Ban size={15} /> },
  blocked: { label: "Stopped: looked like a scam", cls: "bad", icon: <ShieldX size={16} /> },
  duplicate: { label: "Not paid twice", cls: "warn", icon: <CopyX size={15} /> },
  unclear: { label: "Didn't understand", cls: "warn", icon: <CircleHelp size={15} /> },
  failed: { label: "Something went wrong", cls: "bad", icon: <X size={16} /> },
};

/** The card's audit trail: every task the agent was given (including blocked ones) and every on-chain event. */
export function AgentActivity({ chainId, vault, shopName }: { chainId: number; vault: Address; shopName: (id: string) => string }) {
  const session = useOwnerSession(chainId, vault);
  const { address } = useAccount();
  const history = useQuery({
    enabled: session.verified,
    queryKey: ["agent-history", chainId, vault, address],
    refetchInterval: 10_000,
    queryFn: async () => ((await ownerFetch(`/api/agent/history?chainId=${chainId}&vault=${vault}`)) as { entries: HistoryEntry[] }).entries,
  });
  const usd = (v: string | boolean | undefined) => `$${money(BigInt(String(v ?? "0")))}`;
  const when = (t: number | null) => (t ? new Date(t).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "…");

  function describe(e: Extract<HistoryEntry, { kind: "chain" }>): { title: string; icon: ReactNode; cls: string } | null {
    switch (e.event) {
      case "AgentPaid":
        return { title: `Paid ${usd(e.args.amount)} to ${shopName(String(e.args.shopId))}`, icon: <Check size={16} strokeWidth={2.5} />, cls: "ok" };
      case "ApprovalRequested":
        return { title: `Asked for your OK: ${usd(e.args.amount)} to ${shopName(String(e.args.shopId))}`, icon: <Hourglass size={15} />, cls: "warn" };
      case "RequestDecided":
        return { title: e.args.approved ? "You approved a payment" : "You declined a payment", icon: e.args.approved ? <Check size={16} /> : <X size={16} />, cls: e.args.approved ? "ok" : "bad" };
      case "AgentSet":
        return { title: "Limits saved", icon: <SlidersHorizontal size={15} />, cls: "" };
      case "AgentRevoked":
        return { title: "Agent stopped", icon: <Ban size={15} />, cls: "bad" };
      case "Frozen":
        return { title: e.args.frozen ? "Card paused" : "Card unpaused", icon: e.args.frozen ? <Pause size={15} /> : <Play size={15} />, cls: "" };
      case "Withdrawn":
        return { title: `Took back ${usd(e.args.amount)}`, icon: <ArrowUpFromLine size={15} />, cls: "" };
      default:
        return null;
    }
  }

  const all = (history.data ?? []).filter((e) => e.kind === "task" || describe(e) !== null);
  const [showAll, setShowAll] = useState(false);
  const rows = showAll ? all : all.slice(0, 3);
  return (
    <section className="card stack" aria-label="Activity">
      <div className="row-between">
        <h2>Activity</h2>
        <span className="fine">Latest first</span>
      </div>
      {!session.verified ? <p className="fine">Verify ownership to read private activity.</p> : history.error ? <p role="alert">{history.error.message}</p> : history.isLoading ? (
        <p className="fine">Reading the card&apos;s history…</p>
      ) : all.length === 0 ? (
        <p className="empty">Nothing yet. Give your agent a task to see it here.</p>
      ) : (
        <div className="activity">
          {rows.map((e, i) => {
            if (e.kind === "task") {
              const o = OUTCOME[e.outcome] ?? OUTCOME.failed!;
              const reason = e.reason.includes(": ") ? e.reason.slice(e.reason.indexOf(": ") + 2) : e.reason;
              return (
                <div key={`t${i}`} className="activity-row audit">
                  <span className={`chip ${o.cls}`} aria-hidden="true">
                    {o.icon}
                  </span>
                  <span className="activity-text">
                    <strong>
                      {o.label} <span className="tag">{e.source === "inbox" ? "From bill link" : "Agent task"}</span>
                    </strong>
                    <span className="audit-line" title={`"${e.task}" · ${reason}`}>
                      &ldquo;{e.task}&rdquo; · {reason}
                    </span>
                  </span>
                  <span className="audit-when">
                    {when(e.at)}
                    {e.tx && (
                      <a href={`https://explorer-test.qday.info/tx/${e.tx}`} target="_blank" rel="noreferrer">
                        Proof
                      </a>
                    )}
                  </span>
                </div>
              );
            }
            const d = describe(e);
            if (!d) return null;
            return (
              <div key={`c${i}`} className="activity-row audit">
                <span className={`chip ${d.cls}`} aria-hidden="true">
                  {d.icon}
                </span>
                <span className="activity-text">
                  <strong>
                    {d.title} <span className="tag">On-chain</span>
                  </strong>
                </span>
                <span className="audit-when">
                  {when(e.at)}
                  <a href={`https://explorer-test.qday.info/tx/${e.tx}`} target="_blank" rel="noreferrer">
                    Proof
                  </a>
                </span>
              </div>
            );
          })}
        </div>
      )}
      {all.length > 3 && (
        <button type="button" className="link-btn" style={{ alignSelf: "center" }} onClick={() => setShowAll(!showAll)}>
          {showAll ? "Show less" : `Show all (${all.length})`}
        </button>
      )}
    </section>
  );
}

