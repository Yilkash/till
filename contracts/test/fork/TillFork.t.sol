// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Till} from "../../src/Till.sol";
import {TillRegistry} from "../../src/TillRegistry.sol";
import {AgentVault} from "../../src/AgentVault.sol";
import {Signing} from "../Signing.sol";

interface ITUSD8 is IERC20 {
    function DOMAIN_SEPARATOR() external view returns (bytes32);
}

/// @notice Till against the REAL tUSD8 on a local fork of Aevum testnet. No funds needed: `deal`
///         writes balances into the fork only. Run with: make test-fork
contract TillForkTest is Test {
    ITUSD8 constant TUSD8 = ITUSD8(0x456569838f1d43009A91ebA4263147Afd7233483);

    TillRegistry registry;
    Till till;
    address payout = makeAddr("payout");
    uint256 shopId;

    function setUp() public {
        assertEq(block.chainid, 44005, "run with --fork-url aevum");
        registry = new TillRegistry();
        till = new Till(TUSD8, registry);
        shopId = registry.registerShop("Fork Cafe", payout);
    }

    function test_realTusd8_customerPaysWithoutGas() public {
        (address customer, uint256 key) = makeAddrAndKey("customer");
        deal(address(TUSD8), customer, 20e6);
        bytes32 orderId = keccak256("fork-order");
        uint256 validBefore = block.timestamp + 1 hours;
        Signing.Auth memory a = Signing.Auth({
            from: customer,
            to: address(till),
            value: 12_500_000,
            validAfter: 0,
            validBefore: validBefore,
            nonce: till.paymentNonce(shopId, orderId)
        });
        (uint8 v, bytes32 r, bytes32 s) = Signing.signReceive(vm, key, TUSD8.DOMAIN_SEPARATOR(), a);
        vm.prank(makeAddr("relayer"));
        till.payWithAuthorization(shopId, orderId, customer, 12_500_000, 0, validBefore, v, r, s);
        assertEq(TUSD8.balanceOf(payout), 12_500_000);
        assertEq(TUSD8.balanceOf(customer), 7_500_000);
        assertTrue(till.isPaid(shopId, orderId));
    }

    function test_realTusd8_agentPaysThroughVault() public {
        address owner = makeAddr("owner");
        (address agent, uint256 agentKey) = makeAddrAndKey("agent");
        AgentVault vault = new AgentVault(TUSD8, till, owner);
        deal(address(TUSD8), address(vault), 100e6);
        uint256[] memory shops = new uint256[](1);
        shops[0] = shopId;
        vm.prank(owner);
        vault.setAgent(
            agent,
            AgentVault.Policy({
                active: true,
                anyShop: false,
                validUntil: uint64(block.timestamp + 30 days),
                periodSeconds: 7 days,
                maxPerPayment: 50e6,
                budgetPerPeriod: 80e6,
                approvalAbove: 0
            }),
            shops
        );
        bytes32 orderId = keccak256("rice");
        uint256 deadline = block.timestamp + 10 minutes;
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(agentKey, vault.intentDigest(agent, shopId, orderId, 30e6, deadline));
        vm.prank(makeAddr("relayer"));
        (bool paid,) = vault.payByAgent(agent, shopId, orderId, 30e6, deadline, abi.encodePacked(r, s, v));
        assertTrue(paid);
        assertEq(TUSD8.balanceOf(payout), 30e6);
        assertEq(till.paymentOf(shopId, orderId).payer, address(vault));
    }
}
