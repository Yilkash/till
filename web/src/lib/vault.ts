"use client";

import { agentVaultFactoryAbi, tillAevum } from "@aevum-kit/aevum";
import type { Address } from "viem";
import { useAccount, useReadContracts } from "wagmi";
import { useNetwork } from "./network";

/**
 * The connected owner's newest spending card (AgentVault). Looks in the current factory first, then in
 * earlier factories, so cards made before an upgrade still show up.
 */
export function useMyVault() {
  const { net } = useNetwork();
  const { address } = useAccount();
  const factories = [net.vaultFactory, ...(net.chain.id === 44005 ? tillAevum.previousVaultFactories : [])].filter(Boolean) as Address[];
  const reads = useReadContracts({
    contracts: address ? factories.map((f) => ({ address: f, abi: agentVaultFactoryAbi, functionName: "vaultsOf" as const, args: [address] as const, chainId: net.chain.id })) : [],
    query: { enabled: Boolean(address) && factories.length > 0 },
  });
  let vault: Address | undefined;
  for (const r of reads.data ?? []) {
    const list = r.result as readonly Address[] | undefined;
    if (list && list.length) {
      vault = list[list.length - 1];
      break;
    }
  }
  return { vault, isLoading: reads.isLoading, refetch: reads.refetch };
}
