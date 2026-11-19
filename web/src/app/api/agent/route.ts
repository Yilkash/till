import { NextResponse } from "next/server";
import { createPublicClient, http } from "viem";
import { erc8004Aevum, erc8004IdentityAbi } from "@aevum-kit/aevum";
import { agentAccount } from "@/lib/agent";
import { defaultNetwork } from "@/lib/env";

/**
 * GET /api/agent: the demo agent's address and its ERC-8004 identity, checked on-chain:
 * the registry must list this address as the agent's wallet.
 */
export const runtime = "nodejs";

export async function GET() {
  const agent = agentAccount();
  if (!agent) return NextResponse.json({ address: null });
  let verified = false;
  if (defaultNetwork.chain.id === 44005) {
    try {
      const client = createPublicClient({ chain: defaultNetwork.chain, transport: http() });
      const wallet = await client.readContract({ address: erc8004Aevum.identityRegistry, abi: erc8004IdentityAbi, functionName: "getAgentWallet", args: [erc8004Aevum.tillAgentId] });
      verified = wallet.toLowerCase() === agent.address.toLowerCase();
    } catch {
      verified = false;
    }
  }
  return NextResponse.json({
    address: agent.address,
    erc8004: { registry: erc8004Aevum.identityRegistry, agentId: erc8004Aevum.tillAgentId.toString(), verified },
  });
}
