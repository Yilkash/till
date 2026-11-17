// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {TillRegistry} from "./TillRegistry.sol";

/// @notice EIP-3009 (USDC-style) signed transfers. tUSD8 on Aevum implements this.
interface IERC3009 {
    function receiveWithAuthorization(
        address from,
        address to,
        uint256 value,
        uint256 validAfter,
        uint256 validBefore,
        bytes32 nonce,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external;
}

/// @title Till
/// @notice Stablecoin payments for shops, from people and AI agents. Every order of every shop is
///         paid once; the money goes straight to the shop's registered payout address, and the
///         stored payment is the receipt. Refunds go back to whoever paid, never more than they paid.
/// @dev Three ways money comes in:
///      - `payWithAuthorization`: a customer signs an EIP-3009 message and anyone relays it, so the
///        customer needs no gas. The signed nonce ties the signature to one shop and one order.
///      - `pay`: the caller has approved this contract. AgentVault uses this.
///      Till never holds funds between calls and never decides prices: the app checks the amount.
contract Till {
    using SafeERC20 for IERC20;

    struct Payment {
        address payer;
        uint64 paidAt;
        uint32 refunds;
        uint128 amount;
        uint128 refunded;
    }

    IERC20 public immutable token;
    TillRegistry public immutable registry;

    mapping(bytes32 key => Payment) private _payments;

    event Paid(uint256 indexed shopId, bytes32 indexed orderId, address indexed payer, uint256 amount, address payout);
    event Refunded(uint256 indexed shopId, bytes32 indexed orderId, address indexed payer, uint256 amount, uint256 refundedTotal);

    error AlreadyPaid(uint256 shopId, bytes32 orderId);
    error NotPaid(uint256 shopId, bytes32 orderId);
    error ShopPaused(uint256 shopId);
    error ZeroAmount();
    error AmountTooLarge();
    error RefundTooLarge(uint256 refundable);
    error NotShopOperator(uint256 shopId);
    error ZeroAddress();

    constructor(IERC20 token_, TillRegistry registry_) {
        if (address(token_) == address(0) || address(registry_) == address(0)) revert ZeroAddress();
        token = token_;
        registry = registry_;
    }

    // ---------------------------------------------------------------- paying

    /// @notice Pay `amount` for `orderId` at `shopId` with tokens you approved to this contract.
    function pay(uint256 shopId, bytes32 orderId, uint256 amount) external {
        address payout = _record(shopId, orderId, msg.sender, amount);
        token.safeTransferFrom(msg.sender, payout, amount);
    }

    /// @notice Pay with an EIP-3009 `ReceiveWithAuthorization` signed by `from`. The payer needs no gas.
    /// @dev The signed `to` must be this contract and the signed nonce must be
    ///      `paymentNonce(shopId, orderId)`, so a relayer can't reuse the signature for another order.
    function payWithAuthorization(
        uint256 shopId,
        bytes32 orderId,
        address from,
        uint256 amount,
        uint256 validAfter,
        uint256 validBefore,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external {
        address payout = _record(shopId, orderId, from, amount);
        IERC3009(address(token)).receiveWithAuthorization(
            from, address(this), amount, validAfter, validBefore, paymentNonce(shopId, orderId), v, r, s
        );
        token.safeTransfer(payout, amount);
    }

    // ---------------------------------------------------------------- refunds

    /// @notice A cashier or the shop owner refunds part or all of a payment, from the shop's payout
    ///         address (which must have approved this contract) back to the payer.
    function refund(uint256 shopId, bytes32 orderId, uint256 amount) external {
        if (!registry.canOperate(shopId, msg.sender)) revert NotShopOperator(shopId);
        (address payer, address payout) = _recordRefund(shopId, orderId, amount);
        token.safeTransferFrom(payout, payer, amount);
    }

    /// @notice Refund signed by the shop's payout address with EIP-3009, so the shop needs no
    ///         approval and no gas. The nonce is `refundNonce(shopId, orderId)` and changes after
    ///         every refund, so one signature refunds once.
    function refundWithAuthorization(
        uint256 shopId,
        bytes32 orderId,
        uint256 amount,
        uint256 validAfter,
        uint256 validBefore,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external {
        bytes32 nonce = refundNonce(shopId, orderId);
        (address payer, address payout) = _recordRefund(shopId, orderId, amount);
        IERC3009(address(token)).receiveWithAuthorization(
            payout, address(this), amount, validAfter, validBefore, nonce, v, r, s
        );
        token.safeTransfer(payer, amount);
    }

    // ---------------------------------------------------------------- views

    function paymentOf(uint256 shopId, bytes32 orderId) external view returns (Payment memory) {
        return _payments[_key(shopId, orderId)];
    }

    function isPaid(uint256 shopId, bytes32 orderId) external view returns (bool) {
        return _payments[_key(shopId, orderId)].payer != address(0);
    }

    /// @notice The EIP-3009 nonce a customer signs to pay this order through Till.
    function paymentNonce(uint256 shopId, bytes32 orderId) public view returns (bytes32) {
        return keccak256(abi.encode(address(this), "pay", shopId, orderId));
    }

    /// @notice The EIP-3009 nonce the shop's payout address signs for the next refund of this order.
    function refundNonce(uint256 shopId, bytes32 orderId) public view returns (bytes32) {
        return keccak256(abi.encode(address(this), "refund", shopId, orderId, _payments[_key(shopId, orderId)].refunds));
    }

    // ---------------------------------------------------------------- internals

    function _key(uint256 shopId, bytes32 orderId) private pure returns (bytes32) {
        return keccak256(abi.encode(shopId, orderId));
    }

    function _record(uint256 shopId, bytes32 orderId, address payer, uint256 amount) private returns (address payout) {
        if (amount == 0) revert ZeroAmount();
        if (amount > type(uint128).max) revert AmountTooLarge();
        bool active;
        (payout, active) = registry.payoutOf(shopId);
        if (!active) revert ShopPaused(shopId);
        Payment storage p = _payments[_key(shopId, orderId)];
        if (p.payer != address(0)) revert AlreadyPaid(shopId, orderId);
        p.payer = payer;
        p.paidAt = uint64(block.timestamp);
        p.amount = uint128(amount);
        emit Paid(shopId, orderId, payer, amount, payout);
    }

    function _recordRefund(uint256 shopId, bytes32 orderId, uint256 amount)
        private
        returns (address payer, address payout)
    {
        if (amount == 0) revert ZeroAmount();
        Payment storage p = _payments[_key(shopId, orderId)];
        payer = p.payer;
        if (payer == address(0)) revert NotPaid(shopId, orderId);
        uint256 refundable = uint256(p.amount) - p.refunded;
        if (amount > refundable) revert RefundTooLarge(refundable);
        (payout,) = registry.payoutOf(shopId);
        p.refunded += uint128(amount);
        p.refunds += 1;
        emit Refunded(shopId, orderId, payer, amount, p.refunded);
    }
}
