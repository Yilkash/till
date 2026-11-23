import { authFailure, requireOwner } from "@/lib/ownerAuth";
import { NextResponse } from "next/server";
import { createPublicClient, http, isAddress, type Address, type PublicClient } from "viem";
import { agentVaultAbi, MAX_LOG_RANGE } from "@aevum-kit/aevum";
import { tasksFor } from "@/lib/agentLog";
import { defaultNetwork, networkByChainId } from "@/lib/env";

/**
 * GET /api/agent/history?chainId&vault
 * The spending card's full audit trail, newest first:
 *  - every task given to the agent (from the server log), including attempts that were blocked
 *    before anything reached the chain;
 *  - every event the card itself emitted on-chain (payments, approvals, limits, pauses, withdrawals).
 */
export const runtime = "nodejs";

interface ChainEntry {
  kind: "chain";
  event: string;
  block: string;
  tx: string;
  at: number | null;
  args: Record<string, string | boolean>;
}
interface Cache {
  from: bigint;
  scannedTo: bigint;
  entries: ChainEntry[];
  running?: Promise<void>;
}
const caches = new Map<string, Cache>();
const blockTimes = new Map<string, number>();

/** The block the vault was created in: binary search on "does it have code yet". */
async function creationBlock(client: PublicClient, vault: Address): Promise<bigint> {
  let lo = 0n;
  let hi = await client.getBlockNumber();
  while (hi - lo > 1n) {
    const mid = (lo + hi) / 2n;
    const code = await client.getCode({ address: vault, blockNumber: mid }).catch(() => undefined);
    if (code && code !== "0x") hi = mid;
    else lo = mid;
  }
  return hi;
}

function plain(args: Record<string, unknown>): Record<string, string | boolean> {
  const out: Record<string, string | boolean> = {};
  for (const [k, v] of Object.entries(args ?? {})) {
    if (typeof v === "bigint") out[k] = v.toString();
    else if (typeof v === "boolean" || typeof v === "string") out[k] = v;
    else if (v && typeof v === "object") out[k] = JSON.stringify(v, (_, x) => (typeof x === "bigint" ? x.toString() : x));
  }
  return out;
}

async function scan(client: PublicClient, vault: Address, c: Cache) {
  const latest = await client.getBlockNumber();
  const ranges: [bigint, bigint][] = [];
  for (let s = c.scannedTo + 1n; s <= latest; s += MAX_LOG_RANGE) ranges.push([s, s + MAX_LOG_RANGE - 1n > latest ? latest : s + MAX_LOG_RANGE - 1n]);
  for (let i = 0; i < ranges.length; i += 6) {
    const batch = await Promise.all(ranges.slice(i, i + 6).map(([fromBlock, toBlock]) => client.getContractEvents({ address: vault, abi: agentVaultAbi, fromBlock, toBlock })));
    for (const logs of batch) {
      for (const l of logs) {
        c.entries.push({ kind: "chain", event: l.eventName, block: l.blockNumber.toString(), tx: l.transactionHash, at: null, args: plain(l.args as Record<string, unknown>) });
      }
    }
  }
  c.scannedTo = latest;
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const chainParam = url.searchParams.get("chainId");
  const net = chainParam ? networkByChainId(Number(chainParam)) : defaultNetwork;
  const vault = url.searchParams.get("vault");
  if (!net) return NextResponse.json({ error: "Unknown network." }, { status: 400 });
  if (!vault || !isAddress(vault)) return NextResponse.json({ error: "Pick a vault." }, { status: 400 });

  try { await requireOwner(req, net.chain.id, vault); } catch (e) { return authFailure(e); }

  const client = createPublicClient({ chain: net.chain, transport: http(undefined, { retryCount: 3 }) }) as PublicClient;
  const id = `${net.chain.id}:${vault.toLowerCase()}`;
  let c = caches.get(id);
  try {
    if (!c) {
      const from = await creationBlock(client, vault as Address);
      c = { from, scannedTo: from - 1n, entries: [] };
      caches.set(id, c);
    }
    if (!c.running) {
      const cc = c;
      cc.running = scan(client, vault as Address, cc).finally(() => {
        cc.running = undefined;
      });
    }
    await c.running;
    for (const e of c.entries.slice(-100)) {
      const k = `${net.chain.id}:${e.block}`;
      if (!blockTimes.has(k)) blockTimes.set(k, Number((await client.getBlock({ blockNumber: BigInt(e.block) })).timestamp));
      e.at = blockTimes.get(k)! * 1000;
    }
  } catch (e) {
    console.error("[agent-history] scan failed", e);
  }

  const tasks = tasksFor(net.chain.id, vault).map((t) => ({ kind: "task" as const, ...t }));
  const entries = [...tasks, ...(c?.entries ?? [])].sort((a, b) => (b.at ?? 0) - (a.at ?? 0)).slice(0, 100);
  return NextResponse.json({ entries }, { headers: { "Cache-Control": "no-store" } });
}
