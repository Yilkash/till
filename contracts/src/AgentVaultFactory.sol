// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Permit} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Permit.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {AgentVault} from "./AgentVault.sol";
import {Till} from "./Till.sol";

/// @title AgentVaultFactory
/// @notice Anyone can open an AgentVault for themselves. Each owner's money stays in their own
///         vault, never pooled with other people's. `createVaultWithAgent` does the whole setup in
///         one transaction: open the vault, give an agent its rules, and move money in.
contract AgentVaultFactory {
    using SafeERC20 for IERC20;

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
        _record(msg.sender, vault);
    }

    /// @notice Open a vault, give `agent` its rules and move `amount` of the caller's tokens into it.
    /// @dev The caller signs an EIP-2612 permit for this factory (no separate approve transaction).
    ///      If the permit was already used (say someone copied it from the mempool), an existing
    ///      allowance still works. The factory is the vault's owner only inside this call, then hands
    ///      ownership to the caller.
    function createVaultWithAgent(
        address agent,
        AgentVault.Policy calldata policy,
        uint256[] calldata shops,
        uint256 amount,
        uint256 deadline,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external returns (AgentVault vault) {
        vault = new AgentVault(token, till, address(this));
        vault.setAgent(agent, policy, shops);
        vault.transferOwnership(msg.sender);
        _record(msg.sender, vault);
        if (amount > 0) {
            try IERC20Permit(address(token)).permit(msg.sender, address(this), amount, deadline, v, r, s) {} catch {}
            token.safeTransferFrom(msg.sender, address(vault), amount);
        }
    }

    function vaultsOf(address owner) external view returns (address[] memory) {
        return _vaultsOf[owner];
    }

    function _record(address owner, AgentVault vault) private {
        _vaultsOf[owner].push(address(vault));
        emit VaultCreated(owner, address(vault));
    }
}
