import type { Address, PublicClient } from "viem";
import { erc8004IdentityAbi } from "@aevum-kit/aevum";

export type IdentityResult = "verified" | "mismatch" | "unreachable";

/**
 * Server-side check that an ERC-8004 agent ID belongs to the agent key about to sign. The spending card
 * contract doesn't read this registry; it binds the agent to its owner by accepting only the agent key
 * the owner set. This check adds a public, verifiable identity on top.
 */
export async function checkAgentIdentity(client: Pick<PublicClient, "readContract">, registry: Address, agentId: bigint, agent: Address): Promise<IdentityResult> {
  try {
    const wallet = await client.readContract({ address: registry, abi: erc8004IdentityAbi, functionName: "getAgentWallet", args: [agentId] });
    return wallet.toLowerCase() === agent.toLowerCase() ? "verified" : "mismatch";
  } catch {
    return "unreachable";
  }
}
