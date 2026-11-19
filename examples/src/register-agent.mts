/**
 * Registers Till's demo shopping agent in Till's own ERC-8004 Identity Registry (TillAgentRegistry)
 * on Aevum testnet. QDay provides no official ERC-8004 registry for this challenge and asked builders
 * to deploy their own.
 *
 * The agent registers itself, so it owns its identity token and its wallet is the agent's own
 * address. Its "agent card" (who it is, what it may do) is stored on-chain as a data: URI, so there
 * is nothing to host. Run once:
 *
 *   AGENT_KEY_FILE=../web/.env.local FUNDER_KEY_FILE=../contracts/.env.deploy \
 *     ./node_modules/.bin/tsx src/register-agent.mts
 *
 * Keys are read from those files and never printed. The funder only sends the agent a little gas.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { createPublicClient, createWalletClient, formatEther, http, parseAbi, parseEther, parseEventLogs, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { aevumTestnet } from "@aevum-kit/aevum";

/** Till's ERC-8004 Identity Registry (TillAgentRegistry) on Aevum testnet. */
export const IDENTITY_REGISTRY = (process.env.IDENTITY_REGISTRY ?? "0x99EA27D3192C75401528Cd5FC65062E610935845") as `0x${string}`;

const registryAbi = parseAbi([
  "function register(string agentURI) returns (uint256 agentId)",
  "function setAgentURI(uint256 agentId, string newURI)",
  "function tokenURI(uint256 agentId) view returns (string)",
  "function ownerOf(uint256 agentId) view returns (address)",
  "function getAgentWallet(uint256 agentId) view returns (address)",
  "event Registered(uint256 indexed agentId, string agentURI, address indexed owner)",
]);

function keyFrom(file: string, name: string): Hex {
  const m = new RegExp(`^${name}=(\\S+)`, "m").exec(readFileSync(file, "utf8"));
  if (!m) throw new Error(`${name} not found in ${file}`);
  return (m[1]!.startsWith("0x") ? m[1] : `0x${m[1]}`) as Hex;
}

function card(agentId?: bigint) {
  const json = {
    type: "https://eips.ethereum.org/EIPS/eip-8004#registration-v1",
    name: "Till Shopping Agent",
    description:
      "Buys from shops on Till for its owner. It never holds money: it signs one payment intent per purchase, and the owner's AgentVault (Till's spending card) pays only if the weekly budget, per-payment cap, allowed shops and expiry allow it. Payments above the owner's limit wait for approval. Orders are checked for scams and prompt injection before signing.",
    services: [{ name: "web", endpoint: "https://github.com/Yilkash/till" }],
    x402Support: false,
    active: true,
    registrations: agentId === undefined ? [] : [{ agentId: Number(agentId), agentRegistry: `eip155:${aevumTestnet.id}:${IDENTITY_REGISTRY}` }],
    supportedTrust: ["crypto-economic"],
  };
  return `data:application/json;base64,${Buffer.from(JSON.stringify(json)).toString("base64")}`;
}

const agent = privateKeyToAccount(keyFrom(process.env.AGENT_KEY_FILE ?? "../web/.env.local", "AGENT_PRIVATE_KEY"));
const funder = privateKeyToAccount(keyFrom(process.env.FUNDER_KEY_FILE ?? "../contracts/.env.deploy", "DEPLOYER_PRIVATE_KEY"));
const pub = createPublicClient({ chain: aevumTestnet, transport: http(undefined, { retryCount: 4 }) });

console.log("agent:", agent.address);
if ((await pub.getBalance({ address: agent.address })) < parseEther("0.001")) {
  const w = createWalletClient({ account: funder, chain: aevumTestnet, transport: http() });
  const h = await w.sendTransaction({ to: agent.address, value: parseEther("0.003"), type: "legacy" });
  await pub.waitForTransactionReceipt({ hash: h });
  console.log("sent the agent 0.003 tQDAY for gas");
}

const w = createWalletClient({ account: agent, chain: aevumTestnet, transport: http(undefined, { retryCount: 4 }) });
const h1 = await w.writeContract({ address: IDENTITY_REGISTRY, abi: registryAbi, functionName: "register", args: [card()], type: "legacy" });
const r1 = await pub.waitForTransactionReceipt({ hash: h1 });
const ev = parseEventLogs({ abi: registryAbi, logs: r1.logs, eventName: "Registered" })[0];
if (!ev) throw new Error("No Registered event");
const agentId = ev.args.agentId;
console.log("registered: agent #" + agentId, "tx", h1);

// Now that the id is known, store the card with its own registration entry (as ERC-8004 recommends).
const h2 = await w.writeContract({ address: IDENTITY_REGISTRY, abi: registryAbi, functionName: "setAgentURI", args: [agentId, card(agentId)], type: "legacy" });
await pub.waitForTransactionReceipt({ hash: h2 });

const owner = await pub.readContract({ address: IDENTITY_REGISTRY, abi: registryAbi, functionName: "ownerOf", args: [agentId] });
const wallet = await pub.readContract({ address: IDENTITY_REGISTRY, abi: registryAbi, functionName: "getAgentWallet", args: [agentId] });
console.log("owner:", owner, "| agentWallet:", wallet, "| matches agent:", wallet.toLowerCase() === agent.address.toLowerCase());
console.log("agent gas left:", formatEther(await pub.getBalance({ address: agent.address })), "tQDAY");

const file = "../deployments/aevum-testnet.json";
const d = JSON.parse(readFileSync(file, "utf8"));
d.ERC8004IdentityRegistry = IDENTITY_REGISTRY;
d.tillAgent = { address: agent.address, erc8004AgentId: Number(agentId), registerTx: h1 };
writeFileSync(file, JSON.stringify(d, null, 2) + "\n");
console.log("saved to deployments/aevum-testnet.json");
