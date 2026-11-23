import { tillRegistryAbi } from "@aevum-kit/aevum";
import { createPublicClient, http } from "viem";
import type { Network } from "./env";
import type { ShopInfo } from "./agent";
const cache = new Map<string, { until: number; shops: ShopInfo[] }>();
/** IDs work at any registry size. Name discovery is bounded and cached; selected shops are refreshed before signing. */
export async function agentShops(net: Network, task: string, invoiceShopId?: string): Promise<ShopInfo[]> {
  const client = createPublicClient({ chain: net.chain, transport: http() });
  const id = invoiceShopId ?? /\bshop\s*#?\s*(\d{1,20})\b/i.exec(task)?.[1];
  const read = async (id: bigint): Promise<ShopInfo> => ({ id, ...await client.readContract({ address: net.registry!, abi: tillRegistryAbi, functionName: "shop", args: [id] }) });
  if (id) return [await read(BigInt(id))];
  const key = `${net.chain.id}:${net.registry}`;
  const saved = cache.get(key);
  if (saved && saved.until > Date.now()) return saved.shops;
  const count = await client.readContract({ address: net.registry!, abi: tillRegistryAbi, functionName: "shopCount" });
  if (count > 200n) throw new Error("Include the shop number in your task, for example shop #201.");
  const shops: ShopInfo[] = [];
  for (let start = 1n; start <= count; start += 10n) {
    const ids = Array.from({ length: Number(count - start + 1n < 10n ? count - start + 1n : 10n) }, (_, i) => start + BigInt(i));
    shops.push(...await Promise.all(ids.map(read)));
  }
  cache.set(key, { until: Date.now() + 60_000, shops });
  return shops;
}
