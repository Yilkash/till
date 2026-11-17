// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {AgentVault} from "./AgentVault.sol";
import {Till} from "./Till.sol";

/// @title AgentVaultFactory
/// @notice Anyone can open an AgentVault for themselves in one transaction. Each owner's money
///         stays in their own vault, never pooled with other people's.
contract AgentVaultFactory {
    IERC20 public immutable token;
    Till public immutable till;

    mapping(address owner => address[] vaults) private _vaultsOf;

    event VaultCreated(address indexed owner, address vault);

    constructor(IERC20 token_, Till till_) {
        token = token_;
        till = till_;
    }

    function createVault() external returns (AgentVault vault) {
        vault = new AgentVault(token, till, msg.sender);
        _vaultsOf[msg.sender].push(address(vault));
        emit VaultCreated(msg.sender, address(vault));
    }

    function vaultsOf(address owner) external view returns (address[] memory) {
        return _vaultsOf[owner];
    }
}
