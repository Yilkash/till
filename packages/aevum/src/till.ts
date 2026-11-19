import { parseAbi, type Address } from "viem";

/** Till on QDay Aevum testnet (deployments/aevum-testnet.json). */
export const tillAevum = {
  registry: "0x8b93A7fC8aF791bbD92c7Fe238B9c04Ef50ab993" as Address,
  till: "0xFa2480926aB9532fFa22978def76a075065fEb7B" as Address,
  vaultFactory: "0x064808553bF5BcbF008190b65e07D20142E30A5d" as Address,
  /** Earlier factories, newest first: their vaults still work and the app still finds them. */
  previousVaultFactories: ["0xBC71F1Ba9a171c6aC56B7a6183Eef161eBAbAd78", "0xB3C7E6250D4b8ac0953AE552299C9a74Dc81baD0"] as Address[],
  deployBlock: 3407380n,
} as const;

/** ABI of contracts/src/TillRegistry.sol. */
export const tillRegistryAbi = parseAbi([
  "struct Shop { address owner; address payout; bool active; string name; }",
  "function shopCount() view returns (uint256)",
  "function shop(uint256 shopId) view returns (Shop)",
  "function canOperate(uint256 shopId, address account) view returns (bool)",
  "function isOperator(uint256 shopId, address operator) view returns (bool)",
  "function registerShop(string name, address payout) returns (uint256 shopId)",
  "function setPayout(uint256 shopId, address payout)",
  "function rename(uint256 shopId, string name)",
  "function setActive(uint256 shopId, bool active)",
  "function setOperator(uint256 shopId, address operator, bool allowed)",
  "event ShopRegistered(uint256 indexed shopId, address indexed owner, address payout, string name)",
  "event OperatorChanged(uint256 indexed shopId, address indexed operator, bool allowed)",
  "error NotShopOwner(uint256 shopId)",
  "error UnknownShop(uint256 shopId)",
  "error ZeroAddress()",
  "error EmptyName()",
]);

/** ABI of contracts/src/Till.sol. */
export const tillAbi = parseAbi([
  "struct Payment { address payer; uint64 paidAt; uint32 refunds; uint128 amount; uint128 refunded; }",
  "function token() view returns (address)",
  "function registry() view returns (address)",
  "function pay(uint256 shopId, bytes32 orderId, uint256 amount)",
  "function payWithAuthorization(uint256 shopId, bytes32 orderId, address from, uint256 amount, uint256 validAfter, uint256 validBefore, uint8 v, bytes32 r, bytes32 s)",
  "function refund(uint256 shopId, bytes32 orderId, uint256 amount)",
  "function refundWithAuthorization(uint256 shopId, bytes32 orderId, uint256 amount, uint256 validAfter, uint256 validBefore, uint8 v, bytes32 r, bytes32 s)",
  "function paymentOf(uint256 shopId, bytes32 orderId) view returns (Payment)",
  "function isPaid(uint256 shopId, bytes32 orderId) view returns (bool)",
  "function paymentNonce(uint256 shopId, bytes32 orderId) view returns (bytes32)",
  "function refundNonce(uint256 shopId, bytes32 orderId) view returns (bytes32)",
  "event Paid(uint256 indexed shopId, bytes32 indexed orderId, address indexed payer, uint256 amount, address payout)",
  "event Refunded(uint256 indexed shopId, bytes32 indexed orderId, address indexed payer, uint256 amount, uint256 refundedTotal)",
  "error AlreadyPaid(uint256 shopId, bytes32 orderId)",
  "error NotPaid(uint256 shopId, bytes32 orderId)",
  "error ShopPaused(uint256 shopId)",
  "error ZeroAmount()",
  "error AmountTooLarge()",
  "error RefundTooLarge(uint256 refundable)",
  "error NotShopOperator(uint256 shopId)",
  "error ZeroAddress()",
]);

/** ABI of contracts/src/AgentVault.sol. */
export const agentVaultAbi = parseAbi([
  "struct Policy { bool active; bool anyShop; uint64 validUntil; uint64 periodSeconds; uint128 maxPerPayment; uint128 budgetPerPeriod; uint128 approvalAbove; }",
  "struct Request { address agent; uint64 createdAt; uint8 status; uint256 shopId; bytes32 orderId; uint256 amount; }",
  "function owner() view returns (address)",
  "function frozen() view returns (bool)",
  "function policyOf(address agent) view returns (Policy)",
  "function allowedShop(address agent, uint256 shopId) view returns (bool)",
  "function shopsOf(address agent) view returns (uint256[])",
  "function remainingBudget(address agent) view returns (uint256)",
  "function request(uint256 requestId) view returns (Request)",
  "function requestCount() view returns (uint256)",
  "function intentDigest(address agent, uint256 shopId, bytes32 orderId, uint256 amount, uint256 deadline) view returns (bytes32)",
  "function intentUsed(bytes32 digest) view returns (bool)",
  "function setAgent(address agent, Policy policy, uint256[] shops)",
  "function removeShop(address agent, uint256 shopId)",
  "function revokeAgent(address agent)",
  "function setFrozen(bool frozen)",
  "function withdraw(address to, uint256 amount)",
  "function payByAgent(address agent, uint256 shopId, bytes32 orderId, uint256 amount, uint256 deadline, bytes signature) returns (bool paid, uint256 requestId)",
  "function approve(uint256 requestId)",
  "function reject(uint256 requestId)",
  "event AgentSet(address indexed agent, Policy policy, uint256[] shops)",
  "event AgentRevoked(address indexed agent)",
  "event Frozen(bool frozen)",
  "event AgentPaid(address indexed agent, uint256 indexed shopId, bytes32 indexed orderId, uint256 amount)",
  "event ApprovalRequested(uint256 indexed requestId, address indexed agent, uint256 shopId, bytes32 orderId, uint256 amount)",
  "event RequestDecided(uint256 indexed requestId, bool approved)",
  "event Withdrawn(address indexed to, uint256 amount)",
  "error NotOwner()",
  "error VaultFrozen()",
  "error AgentNotActive(address agent)",
  "error AgentExpired(address agent)",
  "error ShopNotAllowed(address agent, uint256 shopId)",
  "error OverPaymentCap(uint256 cap)",
  "error OverBudget(uint256 remaining)",
  "error IntentExpired()",
  "error IntentAlreadyUsed()",
  "error BadSignature()",
  "error NotPending(uint256 requestId)",
  "error BadPolicy()",
]);

/** ABI of contracts/src/AgentVaultFactory.sol. */
export const agentVaultFactoryAbi = parseAbi([
  "struct Policy { bool active; bool anyShop; uint64 validUntil; uint64 periodSeconds; uint128 maxPerPayment; uint128 budgetPerPeriod; uint128 approvalAbove; }",
  "function createVault() returns (address vault)",
  "function createVaultWithAgent(address agent, Policy policy, uint256[] shops, uint256 amount, uint256 deadline, uint8 v, bytes32 r, bytes32 s) returns (address vault)",
  "function vaultsOf(address owner) view returns (address[])",
  "event VaultCreated(address indexed owner, address vault)",
]);

/** EIP-712 domain and types an agent signs for AgentVault.payByAgent. */
export function payIntentTypedData(
  chainId: number,
  vault: Address,
  message: { agent: Address; shopId: bigint; orderId: `0x${string}`; amount: bigint; deadline: bigint },
) {
  return {
    domain: { name: "Till AgentVault", version: "1", chainId, verifyingContract: vault },
    types: {
      PayIntent: [
        { name: "agent", type: "address" },
        { name: "shopId", type: "uint256" },
        { name: "orderId", type: "bytes32" },
        { name: "amount", type: "uint256" },
        { name: "deadline", type: "uint256" },
      ],
    },
    primaryType: "PayIntent" as const,
    message,
  };
}

/** Till's own ERC-8004 Identity Registry (TillAgentRegistry) on Aevum testnet, and Till's demo agent in it.
 *  QDay provides no official ERC-8004 registry for this challenge and asked builders to deploy their own. */
export const erc8004Aevum = {
  identityRegistry: "0x99EA27D3192C75401528Cd5FC65062E610935845" as Address,
  tillAgentId: 1n,
} as const;

export const erc8004IdentityAbi = parseAbi([
  "function ownerOf(uint256 agentId) view returns (address)",
  "function tokenURI(uint256 agentId) view returns (string)",
  "function getAgentWallet(uint256 agentId) view returns (address)",
]);
