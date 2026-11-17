// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Till} from "../src/Till.sol";
import {TillRegistry} from "../src/TillRegistry.sol";
import {AgentVault} from "../src/AgentVault.sol";
import {MockUSD8} from "../src/mocks/MockUSD8.sol";

contract AgentVaultTest is Test {
    MockUSD8 token;
    TillRegistry registry;
    Till till;
    AgentVault vault;

    address owner = makeAddr("owner");
    address agent;
    uint256 agentKey;
    address relayer = makeAddr("relayer");
    address supplierPayout = makeAddr("supplierPayout");
    address scamPayout = makeAddr("scamPayout");
    uint256 supplier;
    uint256 scamShop;

    uint256 constant WEEK = 7 days;

    function setUp() public {
        (agent, agentKey) = makeAddrAndKey("agent");
        token = new MockUSD8();
        registry = new TillRegistry();
        till = new Till(IERC20(address(token)), registry);
        vault = new AgentVault(IERC20(address(token)), till, owner);
        supplier = registry.registerShop("Rice Supplier", supplierPayout);
        scamShop = registry.registerShop("Totally Legit Rice", scamPayout);
        token.mint(address(vault), 500e6);

        uint256[] memory shops = new uint256[](1);
        shops[0] = supplier;
        vm.prank(owner);
        vault.setAgent(agent, _policy(), shops);
    }

    function _policy() internal view returns (AgentVault.Policy memory) {
        return AgentVault.Policy({
            active: true,
            anyShop: false,
            validUntil: uint64(block.timestamp + 30 days),
            periodSeconds: uint64(WEEK),
            maxPerPayment: 80e6,
            budgetPerPeriod: 100e6,
            approvalAbove: 60e6
        });
    }

    function _sign(uint256 shopId, bytes32 orderId, uint256 amount, uint256 deadline) internal view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(agentKey, vault.intentDigest(agent, shopId, orderId, amount, deadline));
        return abi.encodePacked(r, s, v);
    }

    function _pay(uint256 shopId, bytes32 orderId, uint256 amount) internal returns (bool, uint256) {
        uint256 deadline = block.timestamp + 10 minutes;
        bytes memory sig = _sign(shopId, orderId, amount, deadline);
        vm.prank(relayer);
        return vault.payByAgent(agent, shopId, orderId, amount, deadline, sig);
    }

    // ---------- the happy path ----------

    function test_agentPaysApprovedShopWithinBudget() public {
        (bool paid,) = _pay(supplier, keccak256("rice-1"), 50e6);
        assertTrue(paid);
        assertEq(token.balanceOf(supplierPayout), 50e6);
        assertEq(vault.remainingBudget(agent), 50e6);
        Till.Payment memory p = till.paymentOf(supplier, keccak256("rice-1"));
        assertEq(p.payer, address(vault));
        assertEq(p.amount, 50e6);
        assertEq(token.allowance(address(vault), address(till)), 0);
    }

    // ---------- the rules hold even if the agent is tricked ----------

    function test_blocks_shopNotOnList() public {
        uint256 deadline = block.timestamp + 10 minutes;
        bytes memory sig = _sign(scamShop, keccak256("x"), 10e6, deadline);
        vm.prank(relayer);
        vm.expectRevert(abi.encodeWithSelector(AgentVault.ShopNotAllowed.selector, agent, scamShop));
        vault.payByAgent(agent, scamShop, keccak256("x"), 10e6, deadline, sig);
        assertEq(token.balanceOf(scamPayout), 0);
    }

    function test_blocks_overPaymentCap() public {
        uint256 deadline = block.timestamp + 10 minutes;
        bytes memory sig = _sign(supplier, keccak256("big"), 90e6, deadline);
        vm.prank(relayer);
        vm.expectRevert(abi.encodeWithSelector(AgentVault.OverPaymentCap.selector, 80e6));
        vault.payByAgent(agent, supplier, keccak256("big"), 90e6, deadline, sig);
    }

    function test_blocks_overWeeklyBudget_thenResetsNextWeek() public {
        _pay(supplier, keccak256("a"), 50e6);
        _pay(supplier, keccak256("b"), 40e6);
        uint256 deadline = block.timestamp + 10 minutes;
        bytes memory sig = _sign(supplier, keccak256("c"), 20e6, deadline);
        vm.prank(relayer);
        vm.expectRevert(abi.encodeWithSelector(AgentVault.OverBudget.selector, 10e6));
        vault.payByAgent(agent, supplier, keccak256("c"), 20e6, deadline, sig);

        vm.warp(block.timestamp + WEEK);
        (bool paid,) = _pay(supplier, keccak256("c"), 20e6);
        assertTrue(paid);
        assertEq(vault.remainingBudget(agent), 80e6);
    }

    function test_blocks_expiredKey() public {
        vm.warp(block.timestamp + 31 days);
        uint256 deadline = block.timestamp + 10 minutes;
        bytes memory sig = _sign(supplier, keccak256("late"), 10e6, deadline);
        vm.prank(relayer);
        vm.expectRevert(abi.encodeWithSelector(AgentVault.AgentExpired.selector, agent));
        vault.payByAgent(agent, supplier, keccak256("late"), 10e6, deadline, sig);
    }

    function test_blocks_revokedAgent() public {
        vm.prank(owner);
        vault.revokeAgent(agent);
        uint256 deadline = block.timestamp + 10 minutes;
        bytes memory sig = _sign(supplier, keccak256("r"), 10e6, deadline);
        vm.prank(relayer);
        vm.expectRevert(abi.encodeWithSelector(AgentVault.AgentNotActive.selector, agent));
        vault.payByAgent(agent, supplier, keccak256("r"), 10e6, deadline, sig);
    }

    function test_blocks_frozenVault() public {
        vm.prank(owner);
        vault.setFrozen(true);
        uint256 deadline = block.timestamp + 10 minutes;
        bytes memory sig = _sign(supplier, keccak256("f"), 10e6, deadline);
        vm.prank(relayer);
        vm.expectRevert(AgentVault.VaultFrozen.selector);
        vault.payByAgent(agent, supplier, keccak256("f"), 10e6, deadline, sig);
    }

    function test_blocks_forgedSignature() public {
        (, uint256 otherKey) = makeAddrAndKey("attacker");
        uint256 deadline = block.timestamp + 10 minutes;
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(otherKey, vault.intentDigest(agent, supplier, keccak256("z"), 10e6, deadline));
        vm.prank(relayer);
        vm.expectRevert(AgentVault.BadSignature.selector);
        vault.payByAgent(agent, supplier, keccak256("z"), 10e6, deadline, abi.encodePacked(r, s, v));
    }

    function test_blocks_relayerChangingAmountOrShop() public {
        uint256 deadline = block.timestamp + 10 minutes;
        bytes memory sig = _sign(supplier, keccak256("o"), 10e6, deadline);
        vm.startPrank(relayer);
        vm.expectRevert(AgentVault.BadSignature.selector);
        vault.payByAgent(agent, supplier, keccak256("o"), 11e6, deadline, sig);
        vm.expectRevert(AgentVault.BadSignature.selector);
        vault.payByAgent(agent, scamShop, keccak256("o"), 10e6, deadline, sig);
        vm.stopPrank();
    }

    function test_blocks_replayAndExpiredIntent() public {
        // Fixed times: with via-IR, `block.timestamp + x` in a test can be re-read after vm.warp.
        vm.warp(1_000_000);
        uint256 deadline = 1_000_600;
        bytes memory sig = _sign(supplier, keccak256("once"), 10e6, deadline);
        vm.prank(relayer);
        vault.payByAgent(agent, supplier, keccak256("once"), 10e6, deadline, sig);
        vm.prank(relayer);
        vm.expectRevert(AgentVault.IntentAlreadyUsed.selector);
        vault.payByAgent(agent, supplier, keccak256("once"), 10e6, deadline, sig);

        bytes memory sig2 = _sign(supplier, keccak256("old"), 10e6, deadline);
        vm.warp(1_000_601);
        vm.prank(relayer);
        vm.expectRevert(AgentVault.IntentExpired.selector);
        vault.payByAgent(agent, supplier, keccak256("old"), 10e6, deadline, sig2);
    }

    // ---------- a person approves big payments ----------

    function test_bigPaymentWaitsForOwner_thenApproved() public {
        (bool paid, uint256 id) = _pay(supplier, keccak256("bulk"), 75e6);
        assertFalse(paid);
        assertEq(token.balanceOf(supplierPayout), 0);
        assertEq(vault.request(id).status, 1);

        vm.prank(relayer);
        vm.expectRevert(AgentVault.NotOwner.selector);
        vault.approve(id);

        vm.prank(owner);
        vault.approve(id);
        assertEq(token.balanceOf(supplierPayout), 75e6);
        assertEq(vault.request(id).status, 2);
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(AgentVault.NotPending.selector, id));
        vault.approve(id);
    }

    function test_bigPaymentRejected() public {
        (, uint256 id) = _pay(supplier, keccak256("bulk"), 75e6);
        vm.prank(owner);
        vault.reject(id);
        assertEq(vault.request(id).status, 3);
        assertEq(token.balanceOf(supplierPayout), 0);
    }

    function test_approvalStillChecksRules_frozenBlocksIt() public {
        (, uint256 id) = _pay(supplier, keccak256("bulk"), 75e6);
        vm.startPrank(owner);
        vault.setFrozen(true);
        vm.expectRevert(AgentVault.VaultFrozen.selector);
        vault.approve(id);
        vm.stopPrank();
    }

    // ---------- refunds come back to the vault ----------

    function test_refundReturnsToVault() public {
        vm.prank(address(this));
        registry.setOperator(supplier, address(this), true);
        _pay(supplier, keccak256("rice-2"), 30e6);
        vm.prank(supplierPayout);
        token.approve(address(till), type(uint256).max);
        uint256 before = token.balanceOf(address(vault));
        till.refund(supplier, keccak256("rice-2"), 30e6);
        assertEq(token.balanceOf(address(vault)), before + 30e6);
    }

    // ---------- owner controls ----------

    function test_onlyOwnerControls() public {
        vm.startPrank(relayer);
        vm.expectRevert(AgentVault.NotOwner.selector);
        vault.setFrozen(true);
        vm.expectRevert(AgentVault.NotOwner.selector);
        vault.withdraw(relayer, 1);
        vm.expectRevert(AgentVault.NotOwner.selector);
        vault.revokeAgent(agent);
        vm.stopPrank();
        vm.prank(owner);
        vault.withdraw(owner, 100e6);
        assertEq(token.balanceOf(owner), 100e6);
    }

    function test_badPolicyRejected() public {
        AgentVault.Policy memory p = _policy();
        p.maxPerPayment = 200e6; // above the period budget
        vm.prank(owner);
        vm.expectRevert(AgentVault.BadPolicy.selector);
        vault.setAgent(agent, p, new uint256[](0));
    }
}
