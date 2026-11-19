// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {TillAgentRegistry} from "../src/TillAgentRegistry.sol";

contract TillAgentRegistryTest is Test {
    TillAgentRegistry reg;
    address owner = makeAddr("owner");
    address stranger = makeAddr("stranger");
    address wallet;
    uint256 walletKey;

    function setUp() public {
        reg = new TillAgentRegistry();
        (wallet, walletKey) = makeAddrAndKey("agentWallet");
    }

    function _sig(uint256 key, uint256 agentId, address w, uint256 deadline) internal view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, reg.walletDigest(agentId, w, deadline));
        return abi.encodePacked(r, s, v);
    }

    function test_register_setsOwnerUriAndWallet() public {
        vm.prank(owner);
        uint256 id = reg.register("data:application/json;base64,e30=");
        assertEq(id, 1);
        assertEq(reg.ownerOf(id), owner);
        assertEq(reg.tokenURI(id), "data:application/json;base64,e30=");
        assertEq(reg.getAgentWallet(id), owner, "registering account is the wallet by default");
        assertEq(reg.totalAgents(), 1);
    }

    function test_register_withMetadata() public {
        TillAgentRegistry.MetadataEntry[] memory m = new TillAgentRegistry.MetadataEntry[](1);
        m[0] = TillAgentRegistry.MetadataEntry("role", bytes("purchasing"));
        vm.prank(owner);
        uint256 id = reg.register("uri", m);
        assertEq(string(reg.getMetadata(id, "role")), "purchasing");
    }

    function test_ownerLinksWalletWithItsSignature() public {
        vm.prank(owner);
        uint256 id = reg.register("uri");
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig = _sig(walletKey, id, wallet, deadline);
        vm.prank(owner);
        reg.setAgentWallet(id, wallet, deadline, sig);
        assertEq(reg.getAgentWallet(id), wallet);
        assertEq(reg.getMetadata(id, "agentWallet"), abi.encodePacked(wallet));
    }

    function test_cantLinkAWalletYouDontControl() public {
        vm.prank(owner);
        uint256 id = reg.register("uri");
        (, uint256 otherKey) = makeAddrAndKey("other");
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig = _sig(otherKey, id, wallet, deadline); // signed by someone else
        vm.prank(owner);
        vm.expectRevert(TillAgentRegistry.BadWalletSignature.selector);
        reg.setAgentWallet(id, wallet, deadline, sig);
    }

    function test_walletSignatureIsBoundToTheAgent() public {
        vm.startPrank(owner);
        uint256 a = reg.register("a");
        uint256 b = reg.register("b");
        vm.stopPrank();
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sigForA = _sig(walletKey, a, wallet, deadline);
        vm.prank(owner);
        vm.expectRevert(TillAgentRegistry.BadWalletSignature.selector);
        reg.setAgentWallet(b, wallet, deadline, sigForA);
    }

    function test_expiredWalletSignatureRejected() public {
        vm.prank(owner);
        uint256 id = reg.register("uri");
        uint256 deadline = block.timestamp + 1 hours;
        bytes memory sig = _sig(walletKey, id, wallet, deadline);
        vm.warp(deadline + 1);
        vm.prank(owner);
        vm.expectRevert(TillAgentRegistry.SignatureExpired.selector);
        reg.setAgentWallet(id, wallet, deadline, sig);
    }

    function test_strangersCantEdit() public {
        vm.prank(owner);
        uint256 id = reg.register("uri");
        vm.startPrank(stranger);
        vm.expectRevert(abi.encodeWithSelector(TillAgentRegistry.NotAuthorized.selector, id));
        reg.setAgentURI(id, "evil");
        vm.expectRevert(abi.encodeWithSelector(TillAgentRegistry.NotAuthorized.selector, id));
        reg.setMetadata(id, "role", "evil");
        vm.expectRevert(abi.encodeWithSelector(TillAgentRegistry.NotAuthorized.selector, id));
        reg.unsetAgentWallet(id);
        vm.stopPrank();
    }

    function test_walletKeyIsReservedInMetadata() public {
        vm.prank(owner);
        uint256 id = reg.register("uri");
        vm.prank(owner);
        vm.expectRevert(TillAgentRegistry.ReservedKey.selector);
        reg.setMetadata(id, "agentWallet", abi.encodePacked(stranger));
    }

    function test_transferClearsTheLinkedWallet() public {
        vm.prank(owner);
        uint256 id = reg.register("uri");
        assertEq(reg.getAgentWallet(id), owner);
        vm.prank(owner);
        reg.transferFrom(owner, stranger, id);
        assertEq(reg.ownerOf(id), stranger);
        assertEq(reg.getAgentWallet(id), address(0), "new owner must link a wallet again");
    }

    function test_ownerCanUpdateUriAndUnsetWallet() public {
        vm.prank(owner);
        uint256 id = reg.register("v1");
        vm.startPrank(owner);
        reg.setAgentURI(id, "v2");
        reg.unsetAgentWallet(id);
        vm.stopPrank();
        assertEq(reg.tokenURI(id), "v2");
        assertEq(reg.getAgentWallet(id), address(0));
    }

    function test_unknownAgentReverts() public {
        vm.expectRevert();
        reg.getAgentWallet(42);
    }
}
