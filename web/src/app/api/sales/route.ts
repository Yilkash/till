import { NextResponse } from "next/server";
import { createPublicClient, http, type Address, type Hash, type Hex, type PublicClient } from "viem";
import { MAX_LOG_RANGE, tillAbi } from "@aevum-kit/aevum";
import { defaultNetwork, networkByChainId } from "@/lib/env";

/**
 * Sales history for the dashboard: every Paid and Refunded event of Till, kept in this server's
 * memory. Aevum returns at most 1,000 blocks per log request (about 17 minutes), so the first call
 * scans from Till's deploy block in parallel chunks, and later calls only scan the new blocks.
 * The chain stays the source of truth: restart the server and it rebuilds the same list.
 */
export const runtime = "nodejs";

interface SaleEvent {
  kind: "paid" | "refunded";
  shopId: string;
  orderId: Hex;
  payer: Address;
  amount: string;
  block: string;
  tx: Hash;
  logIndex: number;
}

interface Cache {
  scannedTo: bigint;
  events: SaleEvent[];
  agentPayers: Map<string, boolean>;
  running?: Promise<void>;
}

const caches = new Map<number, Cache>();
const blockTimes = new Map<string, number>();
const CONCURRENCY = 6;

async function scan(client: PublicClient, till: Address, cache: Cache) {
  const latest = await client.getBlockNumber();
  if (latest <= cache.scannedTo) return;
  const ranges: [bigint, bigint][] = [];
  for (let start = cache.scannedTo + 1n; start <= latest; start += MAX_LOG_RANGE) {
    const end = start + MAX_LOG_RANGE - 1n > latest ? latest : start + MAX_LOG_RANGE - 1n;
    ranges.push([start, end]);
  }
  const found: SaleEvent[] = [];
  for (let i = 0; i < ranges.length; i += CONCURRENCY) {
    const batch = ranges.slice(i, i + CONCURRENCY);
    const results = await Promise.all(
      batch.map(([fromBlock, toBlock]) => client.getContractEvents({ address: till, abi: tillAbi, fromBlock, toBlock })),
    );
    for (const logs of results) {
      for (const log of logs) {
        if (log.eventName !== "Paid" && log.eventName !== "Refunded") continue;
        const a = log.args as { shopId: bigint; orderId: Hex; payer: Address; amount: bigint };
        found.push({
          kind: log.eventName === "Paid" ? "paid" : "refunded",
          shopId: a.shopId.toString(),
          orderId: a.orderId,
          payer: a.payer,
          amount: a.amount.toString(),
          block: log.blockNumber.toString(),
          tx: log.transactionHash,
          logIndex: log.logIndex,
        });
      }
    }
  }
  // Agent payments come from AgentVault contracts; people pay from ordinary wallets.
  for (const e of found) {
    const key = e.payer.toLowerCase();
    if (!cache.agentPayers.has(key)) {
      const code = await client.getCode({ address: e.payer });
      cache.agentPayers.set(key, Boolean(code && code !== "0x"));
    }
  }
  cache.events.push(...found);
  cache.scannedTo = latest;
}

export async function GET(req: Request) {
  const url = new URL(req.url);
  const chainParam = url.searchParams.get("chainId");
  const net = chainParam ? networkByChainId(Number(chainParam)) : defaultNetwork;
  if (!net?.till) return NextResponse.json({ error: "Till isn't set up on this network." }, { status: 400 });
  const shopId = url.searchParams.get("shopId");
  if (!shopId || !/^\d{1,20}$/.test(shopId)) return NextResponse.json({ error: "Pick a shop." }, { status: 400 });

  const client = createPublicClient({ chain: net.chain, transport: http() }) as PublicClient;
  let cache = caches.get(net.chain.id);
  if (!cache) {
    cache = { scannedTo: (net.deployBlock ?? 0n) - 1n, events: [], agentPayers: new Map() };
    caches.set(net.chain.id, cache);
  }
  // One scan at a time; concurrent requests wait for the same scan.
  if (!cache.running) {
    const c = cache;
    c.running = scan(client, net.till, c).finally(() => {
      c.running = undefined;
    });
  }
  try {
    await cache.running;
  } catch (e) {
    console.error("[sales] scan failed", e);
    return NextResponse.json({ error: "Couldn't read sales from the chain just now. Try again." }, { status: 502 });
  }

  const events = cache.events.filter((e) => e.shopId === shopId);
  // Block timestamps for the rows shown (cached per block).
  for (const e of events.slice(-200)) {
    if (!blockTimes.has(`${net.chain.id}:${e.block}`)) {
      const b = await client.getBlock({ blockNumber: BigInt(e.block) });
      blockTimes.set(`${net.chain.id}:${e.block}`, Number(b.timestamp));
    }
  }
  return NextResponse.json({
    scannedTo: cache.scannedTo.toString(),
    events: events.slice(-200).map((e) => ({ ...e, time: blockTimes.get(`${net.chain.id}:${e.block}`) ?? null, byAgent: cache!.agentPayers.get(e.payer.toLowerCase()) ?? false })),
  });
}
