// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title TillRegistry
/// @notice Shops register here once. Customers and AI agents pay a shop id, never a bare address,
///         so the money always goes to the payout address the shop's owner registered.
/// @dev Cashier devices are "operators": they can refund on the shop's behalf but can never move
///      the payout address or add other operators. Only the owner can.
contract TillRegistry {
    struct Shop {
        address owner;
        address payout;
        bool active;
        string name;
    }

    uint256 public shopCount;
    mapping(uint256 shopId => Shop) private _shops;
    mapping(uint256 shopId => mapping(address operator => bool)) public isOperator;

    event ShopRegistered(uint256 indexed shopId, address indexed owner, address payout, string name);
    event PayoutChanged(uint256 indexed shopId, address payout);
    event ShopRenamed(uint256 indexed shopId, string name);
    event ShopActiveChanged(uint256 indexed shopId, bool active);
    event OperatorChanged(uint256 indexed shopId, address indexed operator, bool allowed);
    event OwnershipTransferred(uint256 indexed shopId, address indexed newOwner);

    error NotShopOwner(uint256 shopId);
    error UnknownShop(uint256 shopId);
    error ZeroAddress();
    error EmptyName();

    modifier onlyShopOwner(uint256 shopId) {
        if (_shops[shopId].owner != msg.sender) revert NotShopOwner(shopId);
        _;
    }

    /// @notice Register a shop owned by the caller. Shop ids start at 1.
    function registerShop(string calldata name, address payout) external returns (uint256 shopId) {
        if (bytes(name).length == 0) revert EmptyName();
        if (payout == address(0)) revert ZeroAddress();
        shopId = ++shopCount;
        _shops[shopId] = Shop({owner: msg.sender, payout: payout, active: true, name: name});
        emit ShopRegistered(shopId, msg.sender, payout, name);
    }

    function setPayout(uint256 shopId, address payout) external onlyShopOwner(shopId) {
        if (payout == address(0)) revert ZeroAddress();
        _shops[shopId].payout = payout;
        emit PayoutChanged(shopId, payout);
    }

    function rename(uint256 shopId, string calldata name) external onlyShopOwner(shopId) {
        if (bytes(name).length == 0) revert EmptyName();
        _shops[shopId].name = name;
        emit ShopRenamed(shopId, name);
    }

    /// @notice A paused shop takes no new payments. Refunds of earlier payments still work.
    function setActive(uint256 shopId, bool active) external onlyShopOwner(shopId) {
        _shops[shopId].active = active;
        emit ShopActiveChanged(shopId, active);
    }

    function setOperator(uint256 shopId, address operator, bool allowed) external onlyShopOwner(shopId) {
        if (operator == address(0)) revert ZeroAddress();
        isOperator[shopId][operator] = allowed;
        emit OperatorChanged(shopId, operator, allowed);
    }

    function transferOwnership(uint256 shopId, address newOwner) external onlyShopOwner(shopId) {
        if (newOwner == address(0)) revert ZeroAddress();
        _shops[shopId].owner = newOwner;
        emit OwnershipTransferred(shopId, newOwner);
    }

    function shop(uint256 shopId) external view returns (Shop memory s) {
        s = _shops[shopId];
        if (s.owner == address(0)) revert UnknownShop(shopId);
    }

    /// @notice Owner or one of the shop's cashier devices.
    function canOperate(uint256 shopId, address account) public view returns (bool) {
        return _shops[shopId].owner == account || isOperator[shopId][account];
    }

    /// @dev Used by Till when a payment comes in. Reverts for unknown shops; returns `active` for the caller to check.
    function payoutOf(uint256 shopId) external view returns (address payout, bool active) {
        Shop storage s = _shops[shopId];
        if (s.owner == address(0)) revert UnknownShop(shopId);
        return (s.payout, s.active);
    }
}
