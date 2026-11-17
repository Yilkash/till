// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Till} from "../src/Till.sol";
import {TillRegistry} from "../src/TillRegistry.sol";
import {MockUSD8} from "../src/mocks/MockUSD8.sol";
import {Signing} from "./Signing.sol";

contract TillTest is Test {
    MockUSD8 token;
    TillRegistry registry;
    Till till;

    address shopOwner = makeAddr("shopOwner");
    address payout;
    uint256 payoutKey;
    address cashier = makeAddr("cashier");
    address customer;
    uint256 customerKey;
    address relayer = makeAddr("relayer");
    address stranger = makeAddr("stranger");

    uint256 shopId;
    bytes32 constant ORDER = keccak256("order-1");
    uint256 constant PRICE = 12_500_000; // 12.50 tUSD8

    function setUp() public {
        (payout, payoutKey) = makeAddrAndKey("payout");
        (customer, customerKey) = makeAddrAndKey("customer");
        token = new MockUSD8();
        registry = new TillRegistry();
        till = new Till(IERC20(address(token)), registry);
        vm.prank(shopOwner);
        shopId = registry.registerShop("Mama Put Kitchen", payout);
        vm.prank(shopOwner);
        registry.setOperator(shopId, cashier, true);
        token.mint(customer, 100e6);
    }

    // ---------- registry ----------

    function test_registry_registersAndControlsShop() public view {
        TillRegistry.Shop memory s = registry.shop(shopId);
        assertEq(s.owner, shopOwner);
        assertEq(s.payout, payout);
        assertTrue(s.active);
        assertEq(s.name, "Mama Put Kitchen");
        assertTrue(registry.canOperate(shopId, cashier));
        assertFalse(registry.canOperate(shopId, stranger));
    }

    function test_registry_onlyOwnerChangesPayout() public {
        vm.prank(cashier);
        vm.expectRevert(abi.encodeWithSelector(TillRegistry.NotShopOwner.selector, shopId));
        registry.setPayout(shopId, cashier);
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(TillRegistry.NotShopOwner.selector, shopId));
        registry.setPayout(shopId, stranger);
    }

    function test_registry_rejectsBadInput() public {
        vm.expectRevert(TillRegistry.EmptyName.selector);
        registry.registerShop("", payout);
        vm.expectRevert(TillRegistry.ZeroAddress.selector);
        registry.registerShop("Shop", address(0));
        vm.expectRevert(abi.encodeWithSelector(TillRegistry.UnknownShop.selector, 99));
        registry.shop(99);
    }

    // ---------- paying ----------

    function _signPay(uint256 sid, bytes32 order, uint256 amount, uint256 validBefore)
        internal
        view
        returns (uint8 v, bytes32 r, bytes32 s)
    {
        Signing.Auth memory a = Signing.Auth({
            from: customer,
            to: address(till),
            value: amount,
            validAfter: 0,
            validBefore: validBefore,
            nonce: till.paymentNonce(sid, order)
        });
        return Signing.signReceive(vm, customerKey, token.DOMAIN_SEPARATOR(), a);
    }

    function test_payWithAuthorization_customerNeedsNoGas() public {
        (uint8 v, bytes32 r, bytes32 s) = _signPay(shopId, ORDER, PRICE, block.timestamp + 1 hours);
        vm.expectEmit(true, true, true, true, address(till));
        emit Till.Paid(shopId, ORDER, customer, PRICE, payout);
        vm.prank(relayer);
        till.payWithAuthorization(shopId, ORDER, customer, PRICE, 0, block.timestamp + 1 hours, v, r, s);

        assertEq(token.balanceOf(payout), PRICE);
        assertEq(token.balanceOf(address(till)), 0);
        assertEq(customer.balance, 0);
        Till.Payment memory p = till.paymentOf(shopId, ORDER);
        assertEq(p.payer, customer);
        assertEq(p.amount, PRICE);
        assertEq(p.paidAt, block.timestamp);
        assertTrue(till.isPaid(shopId, ORDER));
    }

    function test_payWithAuthorization_signatureCannotPayAnotherOrder() public {
        (uint8 v, bytes32 r, bytes32 s) = _signPay(shopId, ORDER, PRICE, block.timestamp + 1 hours);
        vm.prank(relayer);
        vm.expectRevert();
        till.payWithAuthorization(shopId, keccak256("other-order"), customer, PRICE, 0, block.timestamp + 1 hours, v, r, s);
    }

    function test_payWithAuthorization_signatureCannotChangeAmount() public {
        (uint8 v, bytes32 r, bytes32 s) = _signPay(shopId, ORDER, PRICE, block.timestamp + 1 hours);
        vm.prank(relayer);
        vm.expectRevert();
        till.payWithAuthorization(shopId, ORDER, customer, PRICE * 2, 0, block.timestamp + 1 hours, v, r, s);
    }

    function test_pay_orderPaidOnlyOnce() public {
        vm.startPrank(customer);
        token.approve(address(till), 2 * PRICE);
        till.pay(shopId, ORDER, PRICE);
        vm.expectRevert(abi.encodeWithSelector(Till.AlreadyPaid.selector, shopId, ORDER));
        till.pay(shopId, ORDER, PRICE);
        vm.stopPrank();
    }

    function test_pay_sameOrderIdAtTwoShopsIsFine() public {
        vm.prank(stranger);
        uint256 otherShop = registry.registerShop("Other", stranger);
        vm.startPrank(customer);
        token.approve(address(till), 2 * PRICE);
        till.pay(shopId, ORDER, PRICE);
        till.pay(otherShop, ORDER, PRICE);
        vm.stopPrank();
        assertEq(token.balanceOf(stranger), PRICE);
    }

    function test_pay_goesToRegisteredPayoutNotCaller() public {
        vm.prank(shopOwner);
        registry.setPayout(shopId, shopOwner);
        vm.startPrank(customer);
        token.approve(address(till), PRICE);
        till.pay(shopId, ORDER, PRICE);
        vm.stopPrank();
        assertEq(token.balanceOf(shopOwner), PRICE);
        assertEq(token.balanceOf(payout), 0);
    }

    function test_pay_pausedShopRefusesPayments() public {
        vm.prank(shopOwner);
        registry.setActive(shopId, false);
        vm.startPrank(customer);
        token.approve(address(till), PRICE);
        vm.expectRevert(abi.encodeWithSelector(Till.ShopPaused.selector, shopId));
        till.pay(shopId, ORDER, PRICE);
        vm.stopPrank();
    }

    function test_pay_unknownShopAndZeroAmount() public {
        vm.startPrank(customer);
        token.approve(address(till), PRICE);
        vm.expectRevert(abi.encodeWithSelector(TillRegistry.UnknownShop.selector, 42));
        till.pay(42, ORDER, PRICE);
        vm.expectRevert(Till.ZeroAmount.selector);
        till.pay(shopId, ORDER, 0);
        vm.stopPrank();
    }

    // ---------- refunds ----------

    function _paid() internal {
        vm.startPrank(customer);
        token.approve(address(till), PRICE);
        till.pay(shopId, ORDER, PRICE);
        vm.stopPrank();
    }

    function test_refund_cashierRefundsToPayer() public {
        _paid();
        vm.prank(payout);
        token.approve(address(till), type(uint256).max);
        uint256 before = token.balanceOf(customer);
        vm.prank(cashier);
        till.refund(shopId, ORDER, 2_500_000);
        assertEq(token.balanceOf(customer), before + 2_500_000);
        assertEq(till.paymentOf(shopId, ORDER).refunded, 2_500_000);
    }

    function test_refund_neverMoreThanPaid() public {
        _paid();
        vm.prank(payout);
        token.approve(address(till), type(uint256).max);
        vm.startPrank(cashier);
        till.refund(shopId, ORDER, 10e6);
        vm.expectRevert(abi.encodeWithSelector(Till.RefundTooLarge.selector, PRICE - 10e6));
        till.refund(shopId, ORDER, 3e6);
        till.refund(shopId, ORDER, PRICE - 10e6);
        vm.stopPrank();
        assertEq(till.paymentOf(shopId, ORDER).refunded, PRICE);
    }

    function test_refund_strangerCannotRefund() public {
        _paid();
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(Till.NotShopOperator.selector, shopId));
        till.refund(shopId, ORDER, 1e6);
    }

    function test_refund_unpaidOrder() public {
        vm.prank(cashier);
        vm.expectRevert(abi.encodeWithSelector(Till.NotPaid.selector, shopId, ORDER));
        till.refund(shopId, ORDER, 1e6);
    }

    function test_refundWithAuthorization_shopSignsOnceNoGas() public {
        _paid();
        uint256 amount = 5e6;
        Signing.Auth memory a = Signing.Auth({
            from: payout,
            to: address(till),
            value: amount,
            validAfter: 0,
            validBefore: block.timestamp + 1 hours,
            nonce: till.refundNonce(shopId, ORDER)
        });
        (uint8 v, bytes32 r, bytes32 s) = Signing.signReceive(vm, payoutKey, token.DOMAIN_SEPARATOR(), a);
        uint256 before = token.balanceOf(customer);
        vm.prank(relayer);
        till.refundWithAuthorization(shopId, ORDER, amount, 0, block.timestamp + 1 hours, v, r, s);
        assertEq(token.balanceOf(customer), before + amount);
        // The same signature cannot refund twice: the nonce moved on.
        vm.prank(relayer);
        vm.expectRevert();
        till.refundWithAuthorization(shopId, ORDER, amount, 0, block.timestamp + 1 hours, v, r, s);
    }
}
