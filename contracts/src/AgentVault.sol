// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {Till} from "./Till.sol";

/// @title AgentVault
/// @notice One owner's money for their AI agents. Each agent gets a scoped key: a budget per
///         period, a cap per payment, an expiry, the shops it may pay, and a threshold above which
///         a person must approve. The vault enforces every rule itself, so an agent that is
///         hacked or tricked (for example by a hidden instruction in an order) still cannot spend
///         outside them. The owner can revoke one agent or freeze the whole vault at once.
/// @dev Agents never send transactions. They sign a `PayIntent` and anyone (Till's relayer)
///      submits it, so agent keys need no gas and hold no funds. Payments go through `Till.pay`,
///      so they land in the same receipts and dashboard as payments from people, and refunds
///      come back to this vault.
contract AgentVault is EIP712 {
    using SafeERC20 for IERC20;

    struct Policy {
        bool active;
        bool anyShop; // if false, only shops in `allowedShop`
        uint64 validUntil; // unix time after which the key is dead
        uint64 periodSeconds; // e.g. 7 days
        uint128 maxPerPayment;
        uint128 budgetPerPeriod;
        uint128 approvalAbove; // 0 = never ask; otherwise payments above this wait for the owner
    }

    struct Spend {
        uint64 periodStart;
        uint128 spent;
    }

    struct Request {
        address agent;
        uint64 createdAt;
        uint8 status; // 1 pending, 2 approved, 3 rejected
        uint256 shopId;
        bytes32 orderId;
        uint256 amount;
    }

    bytes32 public constant PAY_INTENT_TYPEHASH = keccak256(
        "PayIntent(address agent,uint256 shopId,bytes32 orderId,uint256 amount,uint256 deadline)"
    );

    IERC20 public immutable token;
    Till public immutable till;
    address public owner;
    bool public frozen;

    mapping(address agent => Policy) private _policies;
    mapping(address agent => mapping(uint256 shopId => bool)) public allowedShop;
    mapping(address agent => Spend) private _spend;
    mapping(address agent => uint256[] shops) private _shopList;

    /// @notice An agent can be limited to at most this many shops (keeps rule changes cheap).
    uint256 public constant MAX_SHOPS = 50;
    mapping(bytes32 intentHash => bool) public intentUsed;
    Request[] private _requests;

    event AgentSet(address indexed agent, Policy policy, uint256[] shops);
    event AgentRevoked(address indexed agent);
    event Frozen(bool frozen);
    event AgentPaid(address indexed agent, uint256 indexed shopId, bytes32 indexed orderId, uint256 amount);
    event ApprovalRequested(uint256 indexed requestId, address indexed agent, uint256 shopId, bytes32 orderId, uint256 amount);
    event RequestDecided(uint256 indexed requestId, bool approved);
    event Withdrawn(address indexed to, uint256 amount);
    event OwnershipTransferred(address indexed newOwner);

    error NotOwner();
    error VaultFrozen();
    error AgentNotActive(address agent);
    error AgentExpired(address agent);
    error ShopNotAllowed(address agent, uint256 shopId);
    error OverPaymentCap(uint256 cap);
    error OverBudget(uint256 remaining);
    error IntentExpired();
    error IntentAlreadyUsed();
    error BadSignature();
    error NotPending(uint256 requestId);
    error ZeroAddress();
    error BadPolicy();
    error TooManyShops();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    constructor(IERC20 token_, Till till_, address owner_) EIP712("Till AgentVault", "1") {
        if (address(token_) == address(0) || address(till_) == address(0) || owner_ == address(0)) revert ZeroAddress();
        token = token_;
        till = till_;
        owner = owner_;
    }

    // ---------------------------------------------------------------- owner controls

    /// @notice Give `agent` a scoped key, or change its rules. Replaces its shop list and starts a fresh budget.
    function setAgent(address agent, Policy calldata policy, uint256[] calldata shops) external onlyOwner {
        if (agent == address(0)) revert ZeroAddress();
        if (policy.periodSeconds == 0 || policy.maxPerPayment == 0 || policy.budgetPerPeriod == 0) revert BadPolicy();
        if (policy.maxPerPayment > policy.budgetPerPeriod) revert BadPolicy();
        if (shops.length > MAX_SHOPS) revert TooManyShops();
        _policies[agent] = policy;
        // New limits start fresh: spending under the old rules doesn't count against the new budget.
        delete _spend[agent];
        uint256[] storage old = _shopList[agent];
        for (uint256 i; i < old.length; ++i) {
            allowedShop[agent][old[i]] = false;
        }
        delete _shopList[agent];
        for (uint256 i; i < shops.length; ++i) {
            if (!allowedShop[agent][shops[i]]) {
                allowedShop[agent][shops[i]] = true;
                _shopList[agent].push(shops[i]);
            }
        }
        emit AgentSet(agent, policy, shops);
    }

    function removeShop(address agent, uint256 shopId) external onlyOwner {
        allowedShop[agent][shopId] = false;
        uint256[] storage list = _shopList[agent];
        for (uint256 i; i < list.length; ++i) {
            if (list[i] == shopId) {
                list[i] = list[list.length - 1];
                list.pop();
                break;
            }
        }
    }

    /// @notice Kill one agent's key at once.
    function revokeAgent(address agent) external onlyOwner {
        _policies[agent].active = false;
        emit AgentRevoked(agent);
    }

    /// @notice Stop every agent payment and every approval until unfrozen.
    function setFrozen(bool frozen_) external onlyOwner {
        frozen = frozen_;
        emit Frozen(frozen_);
    }

    function withdraw(address to, uint256 amount) external onlyOwner {
        if (to == address(0)) revert ZeroAddress();
        token.safeTransfer(to, amount);
        emit Withdrawn(to, amount);
    }

    function transferOwnership(address newOwner) external onlyOwner {
        if (newOwner == address(0)) revert ZeroAddress();
        owner = newOwner;
        emit OwnershipTransferred(newOwner);
    }

    // ---------------------------------------------------------------- agent payments

    /// @notice Submit an agent's signed intent. Pays at once if every rule passes; if the amount is
    ///         above the agent's approval threshold, records a request for the owner instead.
    /// @return paid true if paid now, false if waiting for approval
    /// @return requestId the approval request id when `paid` is false
    function payByAgent(
        address agent,
        uint256 shopId,
        bytes32 orderId,
        uint256 amount,
        uint256 deadline,
        bytes calldata signature
    ) external returns (bool paid, uint256 requestId) {
        if (block.timestamp > deadline) revert IntentExpired();
        bytes32 digest = intentDigest(agent, shopId, orderId, amount, deadline);
        if (intentUsed[digest]) revert IntentAlreadyUsed();
        if (ECDSA.recover(digest, signature) != agent) revert BadSignature();
        intentUsed[digest] = true;

        Policy memory policy = _checkRules(agent, shopId, amount);
        if (policy.approvalAbove != 0 && amount > policy.approvalAbove) {
            requestId = _requests.length;
            _requests.push(Request({
                agent: agent,
                createdAt: uint64(block.timestamp),
                status: 1,
                shopId: shopId,
                orderId: orderId,
                amount: amount
            }));
            emit ApprovalRequested(requestId, agent, shopId, orderId, amount);
            return (false, requestId);
        }
        _pay(agent, shopId, orderId, amount, policy);
        return (true, 0);
    }

    /// @notice The owner approves a waiting payment. Every rule is checked again, except the
    ///         approval threshold itself.
    function approve(uint256 requestId) external onlyOwner {
        Request storage r = _requests[requestId];
        if (r.status != 1) revert NotPending(requestId);
        r.status = 2;
        Policy memory policy = _checkRules(r.agent, r.shopId, r.amount);
        _pay(r.agent, r.shopId, r.orderId, r.amount, policy);
        emit RequestDecided(requestId, true);
    }

    function reject(uint256 requestId) external onlyOwner {
        Request storage r = _requests[requestId];
        if (r.status != 1) revert NotPending(requestId);
        r.status = 3;
        emit RequestDecided(requestId, false);
    }

    // ---------------------------------------------------------------- views

    function policyOf(address agent) external view returns (Policy memory) {
        return _policies[agent];
    }

    /// @notice What `agent` may still spend in the current period.
    /// @notice The shops `agent` may pay (empty with `anyShop` means any registered shop).
    function shopsOf(address agent) external view returns (uint256[] memory) {
        return _shopList[agent];
    }

    function remainingBudget(address agent) public view returns (uint256) {
        Policy memory policy = _policies[agent];
        Spend memory s = _spend[agent];
        if (block.timestamp >= uint256(s.periodStart) + policy.periodSeconds) return policy.budgetPerPeriod;
        return policy.budgetPerPeriod > s.spent ? policy.budgetPerPeriod - s.spent : 0;
    }

    function request(uint256 requestId) external view returns (Request memory) {
        return _requests[requestId];
    }

    function requestCount() external view returns (uint256) {
        return _requests.length;
    }

    function intentDigest(address agent, uint256 shopId, bytes32 orderId, uint256 amount, uint256 deadline)
        public
        view
        returns (bytes32)
    {
        return _hashTypedDataV4(keccak256(abi.encode(PAY_INTENT_TYPEHASH, agent, shopId, orderId, amount, deadline)));
    }

    function domainSeparator() external view returns (bytes32) {
        return _domainSeparatorV4();
    }

    // ---------------------------------------------------------------- internals

    function _checkRules(address agent, uint256 shopId, uint256 amount) private view returns (Policy memory policy) {
        if (frozen) revert VaultFrozen();
        policy = _policies[agent];
        if (!policy.active) revert AgentNotActive(agent);
        if (block.timestamp > policy.validUntil) revert AgentExpired(agent);
        if (!policy.anyShop && !allowedShop[agent][shopId]) revert ShopNotAllowed(agent, shopId);
        if (amount > policy.maxPerPayment) revert OverPaymentCap(policy.maxPerPayment);
        uint256 remaining = remainingBudget(agent);
        if (amount > remaining) revert OverBudget(remaining);
    }

    function _pay(address agent, uint256 shopId, bytes32 orderId, uint256 amount, Policy memory policy) private {
        Spend storage s = _spend[agent];
        if (block.timestamp >= uint256(s.periodStart) + policy.periodSeconds) {
            s.periodStart = uint64(block.timestamp);
            s.spent = 0;
        }
        s.spent += uint128(amount);
        token.forceApprove(address(till), amount);
        till.pay(shopId, orderId, amount);
        emit AgentPaid(agent, shopId, orderId, amount);
    }
}
